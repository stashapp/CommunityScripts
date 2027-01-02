"""What the user already owns: the stash_id cache and favorites lookups."""

import json
import os
import time
import tempfile

import log
import plugin_data
import stash_client


# In-memory cache: endpoint -> set of stash_ids
_local_stash_id_cache: dict[str, set[str]] = {}


# Metadata about the cache
_cache_metadata: dict[str, dict] = {}


# Disk cache configuration
CACHE_TTL_SECONDS = 300  # 5 minutes


def _get_cache_filepath(endpoint: str) -> str:
    """Get the file path for a cached endpoint's stash_ids."""
    return os.path.join(plugin_data.current_dir(), f".cache_stashids_{plugin_data.md5_hex(endpoint)[:12]}.json")


def _read_cache_from_disk(endpoint: str) -> set[str] | None:
    """Read cached stash_ids from disk if fresh enough. Returns None if stale/missing/corrupt."""
    filepath = _get_cache_filepath(endpoint)
    try:
        if not os.path.exists(filepath):
            return None
        mtime = os.path.getmtime(filepath)
        if time.time() - mtime > CACHE_TTL_SECONDS:
            log.LogDebug(f"Cache file expired for {endpoint}")
            return None
        with open(filepath, 'r') as f:
            data = json.load(f)
        ids = data.get("stash_ids") if isinstance(data, dict) else None
        if not isinstance(ids, list):
            log.LogWarning(f"Ignoring malformed cache file for {endpoint}; rebuilding")
            return None
        stash_ids = set(ids)
        log.LogInfo(f"Loaded {len(stash_ids)} stash_ids from disk cache for {endpoint}")
        return stash_ids
    except Exception as e:
        log.LogWarning(f"Failed to read the cache file ({e}); rebuilding")
        return None


def _write_cache_to_disk(endpoint: str, stash_ids: set[str]) -> None:
    """Write stash_ids to disk cache (unique temp file, then atomic replace)."""
    filepath = _get_cache_filepath(endpoint)
    tmp_path = None
    try:
        os.makedirs(os.path.dirname(filepath), exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(filepath), prefix=".cache_tmp_", suffix=".json")
        data = {"stash_ids": sorted(stash_ids), "endpoint": endpoint, "count": len(stash_ids)}
        with os.fdopen(fd, 'w') as f:
            json.dump(data, f)
        os.replace(tmp_path, filepath)
        tmp_path = None
        log.LogDebug(f"Wrote {len(stash_ids)} stash_ids to disk cache")
    except Exception as e:
        log.LogWarning(f"Failed to write cache to disk: {e}")
        if tmp_path:
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def invalidate_cache(endpoint: str) -> None:
    """Drop the in-memory and on-disk stash_id cache for an endpoint."""
    _local_stash_id_cache.pop(endpoint, None)
    _cache_metadata.pop(endpoint, None)
    try:
        os.remove(_get_cache_filepath(endpoint))
    except FileNotFoundError:
        pass
    except OSError as e:
        log.LogWarning(f"Could not remove the cache file: {e}")


def _get_cache_info(endpoint: str) -> dict:
    """Get cache metadata for API responses."""
    meta = _cache_metadata.get(endpoint, {})
    return {
        "source": meta.get("source", "unknown"),
        "count": meta.get("count", 0),
        "build_time_ms": meta.get("build_time_ms", 0),
    }


def get_or_build_cache(endpoint: str, fresh: bool = False) -> set[str]:
    """Get or build the local stash_id cache for a given endpoint.

    Checks: 1) in-memory cache, 2) disk cache, 3) builds from scratch.
    With fresh=True it skips 1 and 2 and always builds from Stash (for decisions such as
    Whisparr cleanup, where an index up to CACHE_TTL_SECONDS old, or one another run
    wrote meanwhile, won't do); the result still replaces both caches.
    """
    from datetime import datetime

    # 1. Check in-memory cache (same process only)
    if not fresh and endpoint in _local_stash_id_cache:
        if endpoint not in _cache_metadata:
            _cache_metadata[endpoint] = {"source": "memory", "count": len(_local_stash_id_cache[endpoint])}
        return _local_stash_id_cache[endpoint]

    # 2. Check disk cache (survives across process invocations)
    disk_cache = None if fresh else _read_cache_from_disk(endpoint)
    if disk_cache is not None:
        _local_stash_id_cache[endpoint] = disk_cache
        _cache_metadata[endpoint] = {
            "count": len(disk_cache),
            "built_at": datetime.now().isoformat(),
            "source": "disk"
        }
        return disk_cache

    # 3. Build from scratch
    log.LogInfo(f"Building local stash_id cache for {endpoint}...")
    build_start = time.time()

    stash_ids = set()
    page = 1
    per_page = 1000

    while True:
        result = stash_client.stash_graphql("""
            query FindScenes($filter: FindFilterType, $scene_filter: SceneFilterType) {
                findScenes(filter: $filter, scene_filter: $scene_filter) {
                    count
                    scenes {
                        stash_ids {
                            endpoint
                            stash_id
                        }
                    }
                }
            }
        """, {
            "filter": {"page": page, "per_page": per_page},
            "scene_filter": {
                "stash_id_endpoint": {
                    "endpoint": endpoint,
                    "modifier": "NOT_NULL"
                }
            }
        })

        if not result:
            raise RuntimeError("Could not read scenes from Stash to build the local index (no response)")
        find_scenes = result.get("findScenes") or {}
        total_count = find_scenes.get("count", 0)
        scenes = find_scenes.get("scenes", [])

        for scene in scenes:
            for sid in scene.get("stash_ids", []):
                if sid.get("endpoint") == endpoint:
                    stash_ids.add(sid.get("stash_id"))

        if page * per_page >= total_count:
            break
        page += 1

    # Save to both memory and disk
    _local_stash_id_cache[endpoint] = stash_ids
    build_time_ms = int((time.time() - build_start) * 1000)
    _cache_metadata[endpoint] = {
        "count": len(stash_ids),
        "built_at": datetime.now().isoformat(),
        "source": "built",
        "build_time_ms": build_time_ms
    }
    _write_cache_to_disk(endpoint, stash_ids)

    log.LogInfo(f"Cache built: {len(stash_ids)} scenes with stash_ids for {endpoint} ({build_time_ms}ms)")
    return stash_ids


def get_favorite_stash_ids_limited(entity_type: str, endpoint: str, limit: int = 100) -> list[str]:
    """Get stash_ids for favorited entities, most engaged first, with a limit.

    Performers are ordered by last_o_at, studios and tags by scene count (descending).

    Args:
        entity_type: "performer", "studio", or "tag"
        endpoint: StashDB endpoint URL
        limit: Maximum number of favorites to return

    Returns:
        The stash_ids of the top favorites, in that order (no duplicates). Callers that
        test membership make a set of it; ThePornDB browse uses the first few.
    """
    # Determine sort field based on entity type
    if entity_type == "performer":
        sort_field = "last_o_at"
        query = """
        query FindFavoritePerformers($filter: FindFilterType) {
            findPerformers(
                filter: $filter
                performer_filter: { filter_favorites: true }
            ) {
                count
                performers {
                    id
                    name
                    stash_ids {
                        endpoint
                        stash_id
                    }
                }
            }
        }
        """
        result_key = "findPerformers"
        items_key = "performers"
    elif entity_type == "studio":
        sort_field = "scenes_count"
        query = """
        query FindFavoriteStudios($filter: FindFilterType) {
            findStudios(
                filter: $filter
                studio_filter: { favorite: true }
            ) {
                count
                studios {
                    id
                    name
                    stash_ids {
                        endpoint
                        stash_id
                    }
                }
            }
        }
        """
        result_key = "findStudios"
        items_key = "studios"
    elif entity_type == "tag":
        sort_field = "scenes_count"
        query = """
        query FindFavoriteTags($filter: FindFilterType) {
            findTags(
                filter: $filter
                tag_filter: { favorite: true }
            ) {
                count
                tags {
                    id
                    name
                    stash_ids {
                        endpoint
                        stash_id
                    }
                }
            }
        }
        """
        result_key = "findTags"
        items_key = "tags"
    else:
        log.LogWarning(f"Unknown entity type for favorites: {entity_type}")
        return []

    stash_ids = []
    collected = 0
    page = 1
    per_page = min(100, limit)  # Don't fetch more than needed

    while collected < limit:
        data = stash_client.stash_graphql(query, {
            "filter": {
                "page": page,
                "per_page": per_page,
                "sort": sort_field,
                "direction": "DESC"
            }
        })

        if not data or result_key not in data:
            break

        result = data[result_key]
        items = result.get(items_key, [])

        if not items:
            break

        for item in items:
            if collected >= limit:
                break
            for sid in item.get("stash_ids", []):
                if sid.get("endpoint") == endpoint:
                    if sid.get("stash_id") not in stash_ids:
                        stash_ids.append(sid.get("stash_id"))
                        collected += 1
                    break  # Only count once per entity

        total = result.get("count", 0)
        if page * per_page >= total:
            break

        page += 1

    log.LogInfo(f"Found {len(stash_ids)} favorite {entity_type}s (limit: {limit}) linked to {endpoint}")
    return stash_ids
