"""Fingerprint ownership: scenes owned without a stash id (phash/oshash/md5 matches)."""

import time
import sqlite3

import log
import plugin_data
import fingerprint_index
import stashbox_api
import stash_client


FINGERPRINT_LIST_PAGE = 1000


def fingerprint_ownership(endpoint, plugin_settings, local_ids):
    """The stash-box scenes owned by fingerprint only, and the response fields about it.

    The index counts when the ignoreFingerprintMatches setting is off (the default) and
    an index for this endpoint has been built (a partial build counts).

    Returns:
        (ids, fields): the index's matched scene ids not already in local_ids, and
        {fingerprint_matching, fingerprint_index, fingerprint_index_complete (with an index)}.
    """
    if plugin_settings.get("ignoreFingerprintMatches"):
        return set(), {"fingerprint_matching": False, "fingerprint_index": False}
    index = fingerprint_index.read_index(plugin_data.current_dir(), endpoint)
    if index is None:
        return set(), {"fingerprint_matching": True, "fingerprint_index": False}
    return {i for i in index["stash_ids"] if i not in local_ids}, {
        "fingerprint_matching": True,
        "fingerprint_index": True,
        "fingerprint_index_complete": index["complete"],
    }


def forget_fingerprint_matches(scene_id, endpoints):
    """Drop a local scene from each endpoint's fingerprint index, so its matches stop
    counting as owned. Best effort: a failure is logged, never raised."""
    for endpoint in endpoints:
        try:
            removed = fingerprint_index.forget_scene(plugin_data.current_dir(), endpoint, scene_id)
        except (sqlite3.Error, OSError) as e:
            log.LogWarning(f"Could not drop scene {scene_id} from the fingerprint index for {endpoint}: {e}")
            continue
        if removed:
            log.LogInfo(f"Scene {scene_id}: dropped {removed} fingerprint match(es) from the {endpoint} index")


def list_scenes_without_stash_id(endpoint):
    """Every local scene with no stash_id for the endpoint: id, updated_at, and its files'
    duration and fingerprints.

    Uses stash_id_endpoint {endpoint, modifier: IS_NULL}. Stash puts the endpoint in the
    LEFT JOIN on scene_stash_ids and keeps rows whose stash_id is NULL
    (pkg/sqlite/criterion_handlers.go, stashIDCriterionHandler), so this lists untagged
    scenes and scenes tagged only on other boxes.

    Raises:
        RuntimeError: Stash didn't answer.
    """
    scenes = []
    page = 1
    while True:
        result = stash_client.stash_graphql("""
            query FingerprintIndexScenes($filter: FindFilterType, $scene_filter: SceneFilterType) {
                findScenes(filter: $filter, scene_filter: $scene_filter) {
                    count
                    scenes {
                        id
                        updated_at
                        files {
                            duration
                            fingerprints {
                                type
                                value
                            }
                        }
                    }
                }
            }
        """, {
            "filter": {"page": page, "per_page": FINGERPRINT_LIST_PAGE, "sort": "id", "direction": "ASC"},
            "scene_filter": {"stash_id_endpoint": {"endpoint": endpoint, "modifier": "IS_NULL"}},
        })
        if not result:
            raise RuntimeError("Stash didn't answer the scene query (no response)")
        find_scenes = result.get("findScenes") or {}
        batch = find_scenes.get("scenes") or []
        scenes.extend(scene for scene in batch if isinstance(scene, dict))
        if not batch or page * FINGERPRINT_LIST_PAGE >= (find_scenes.get("count") or 0):
            return scenes
        page += 1


def build_fingerprint_index(plugin_settings, endpoint=None, progress=None):
    """Build or update the fingerprint index for one stash-box (the operation, and the task per box).

    Args:
        plugin_settings: Plugin configuration (request delay, retries)
        endpoint: stash-box GraphQL URL; default the stashBoxEndpoint setting, else the first box
        progress: optional progress(fraction), for the task

    Returns:
        fingerprint_index.build's counts (scanned, skipped, no_fingerprints, queried,
        remaining, matched, owned, partial, complete, and error/auth_error/rate_limited
        after a failed lookup) plus success, endpoint, stashdb_name and elapsed_ms.
        Just {"error"} when the stash-box isn't configured or Stash can't list the scenes.
    """
    boxes = stash_client.get_stashbox_config()
    if not boxes:
        return {"error": "No stash-box endpoints configured in Stash settings"}
    target = (endpoint or plugin_settings.get("stashBoxEndpoint") or "").strip()
    box = next((b for b in boxes if b.get("endpoint") == target), None) if target else boxes[0]
    if box is None:
        available = ", ".join(b.get("name") or b.get("endpoint", "") for b in boxes)
        return {"error": f"Stash-box endpoint '{target}' not found. Available: {available}"}

    url = box["endpoint"]
    name = box.get("name") or url
    started = time.time()
    try:
        scenes = list_scenes_without_stash_id(url)
    except Exception as e:
        msg = f"Could not list the local scenes without a {name} ID: {e}"
        log.LogError(msg)
        return {"error": msg}
    log.LogInfo(f"Fingerprint index for {name}: {len(scenes)} local scenes have no {name} ID")

    def lookup(batches):
        return stashbox_api.find_scenes_by_fingerprints(url, box.get("api_key", ""), batches,
                                                        plugin_settings=plugin_settings)

    try:
        result = fingerprint_index.build(
            plugin_data.current_dir(), url, scenes, lookup,
            request_delay=stashbox_api.get_config(plugin_settings, "request_delay"),
            box_name=name, progress=progress)
    except (sqlite3.Error, OSError) as e:
        msg = f"Could not write the fingerprint index for {name}: {e}"
        log.LogError(msg)
        return {"error": msg}

    result.update({
        "success": "error" not in result,
        "endpoint": url,
        "stashdb_name": name,
        "elapsed_ms": int((time.time() - started) * 1000),
    })
    summary = (f"Fingerprint index for {name}: {result['scanned']} scenes without a {name} ID, "
               f"{result['queried']} looked up, {result['skipped']} unchanged, "
               f"{result['no_fingerprints']} without fingerprints; {result['matched']} match "
               f"{result['owned']} {name} scenes")
    if "error" in result:
        log.LogWarning(f"{summary}. Stopped early: {result['error']}")
    else:
        log.LogInfo(summary)
    return result


def task_build_fingerprint_index(plugin_settings):
    """Task: build the fingerprint index for every configured stash-box.

    Returns {success, results: [build_fingerprint_index result per box]}; one box failing
    doesn't stop the others. Just {error, results: []} when no stash-box is configured.
    """
    boxes = stash_client.get_stashbox_config()
    if not boxes:
        msg = "No stash-box endpoints configured in Stash settings"
        log.LogWarning(msg)
        return {"error": msg, "results": []}
    results = []
    for i, box in enumerate(boxes):
        def progress(fraction, i=i):
            log.LogProgress((i + fraction) / len(boxes))
        result = build_fingerprint_index(plugin_settings, endpoint=box["endpoint"], progress=progress)
        result.setdefault("endpoint", box["endpoint"])
        results.append(result)
        log.LogProgress((i + 1) / len(boxes))
    return {"success": all(r.get("success") for r in results), "results": results}
