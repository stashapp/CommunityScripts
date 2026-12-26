"""Whisparr v3 HTTP client, status cache and TLS setting."""

import json
import re
import urllib.request
import urllib.parse
import urllib.error
import ssl
import os
import time
import hashlib
import tempfile

import log
import plugin_data
import stash_client
import stashbox_api
import paging


# Whisparr: verified unless the user opts out (whisparrSkipTlsVerify) for a self-signed cert
WHISPARR_SSL_CONTEXT = stashbox_api.create_ssl_context()


def configure_tls(plugin_settings):
    """Apply TLS-related plugin settings."""
    global WHISPARR_SSL_CONTEXT
    if plugin_settings.get("whisparrSkipTlsVerify"):
        WHISPARR_SSL_CONTEXT = stashbox_api.create_ssl_context(verify=False)


class WhisparrError(Exception):
    """A failed Whisparr request. `url` never contains the API key (it is sent in a header).

    tls: "certificate" when the certificate could not be verified (self-signed), "handshake"
    for another TLS failure (HTTPS to a plain HTTP port), None otherwise.
    """

    def __init__(self, message, status=None, url=None, body="", tls=None):
        super().__init__(message)
        self.status = status
        self.url = url
        self.body = (body or "")[:300]
        self.tls = tls


def normalize_whisparr_url(raw):
    """Turn what a user typed into the Whisparr base URL (scheme + host + optional URL Base)."""
    url = (raw or "").strip()
    if not url:
        return ""
    if "://" not in url:
        url = "http://" + url
    url = url.split("#", 1)[0].split("?", 1)[0]
    url = re.sub(r"/api(/.*)?$", "", url.rstrip("/"), flags=re.IGNORECASE)
    return url.rstrip("/")


def whisparr_url_setting(settings):
    """The Whisparr URL setting, stripped and normalized ('' when unset)."""
    return normalize_whisparr_url(str((settings or {}).get("whisparrUrl") or "").strip())


def whisparr_credentials(settings):
    """(URL, API key) from the settings; each is '' when unset."""
    return whisparr_url_setting(settings), (settings or {}).get("whisparrApiKey", "")


def whisparr_search_on_add(settings):
    """The 'Search on Add' setting (off unless set)."""
    return bool((settings or {}).get("whisparrSearchOnAdd", False))


def whisparr_root_folder_setting(settings):
    """The Whisparr root folder setting, stripped ('' when unset)."""
    return str((settings or {}).get("whisparrRootFolder") or "").strip()


def _whisparr_detail(body):
    """Pull Whisparr's validation messages out of an error body; else a raw snippet."""
    snippet = (body or "")[:300]
    try:
        parsed = json.loads(body)
    except (ValueError, TypeError):
        return snippet
    items = parsed if isinstance(parsed, list) else [parsed]
    texts = []
    for item in items:
        if isinstance(item, dict):
            text = item.get("errorMessage") or item.get("message")
            if text:
                texts.append(str(text))
    return "; ".join(texts) if texts else snippet


def whisparr_request(whisparr_url, api_key, endpoint, method="GET", payload=None):
    """Make a request to the Whisparr API. Raises WhisparrError on any failure."""
    url = f"{normalize_whisparr_url(whisparr_url)}/api/v3/{endpoint}"
    # The endpoint may carry a query but the key never goes in the URL
    headers = {
        "X-Api-Key": api_key,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    data = None
    if payload:
        data = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(url, data=data, headers=headers, method=method)

    log.LogDebug(f"[Whisparr] Starting {method} request to {endpoint}...")
    try:
        with urllib.request.urlopen(req, timeout=30, context=WHISPARR_SSL_CONTEXT) as response:
            body = response.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        try:
            err_body = e.read().decode("utf-8", errors="replace") if e.fp else ""
        except Exception:
            err_body = ""
        detail = _whisparr_detail(err_body)
        msg = f"Whisparr returned HTTP {e.code} for {method} {url}"
        if detail:
            msg += f": {detail}"
        log.LogError(msg)
        raise WhisparrError(msg, status=e.code, url=url, body=err_body) from None
    except urllib.error.URLError as e:
        tls = None
        if isinstance(e.reason, ssl.SSLCertVerificationError):
            tls = "certificate"
            msg = (f"Can't reach Whisparr at {url}: TLS certificate verification failed ({e.reason}). "
                   "If Whisparr uses a self-signed certificate, enable "
                   "'Whisparr: Skip TLS Verification' in the plugin settings.")
        elif isinstance(e.reason, ssl.SSLError):
            tls = "handshake"
            msg = (f"Can't reach Whisparr at {url}: the TLS handshake failed ({e.reason}). "
                   "If Whisparr doesn't serve HTTPS on this port, use http://.")
        else:
            msg = f"Can't reach Whisparr at {url}: {e.reason}"
        log.LogError(msg)
        raise WhisparrError(msg, url=url, tls=tls) from None
    except (OSError, ValueError) as e:  # timeouts, resets, bad URLs
        msg = f"Can't reach Whisparr at {url}: {e}"
        log.LogError(msg)
        raise WhisparrError(msg, url=url) from None

    log.LogDebug(f"[Whisparr] {method} {endpoint} completed successfully")
    # DELETE requests return empty body on success
    if not body or body.strip() == "":
        return None
    try:
        return json.loads(body)
    except ValueError:
        msg = (f"Whisparr at {url} did not return JSON. Check the Whisparr URL "
               "(it should be the address of Whisparr itself, plus any URL Base).")
        log.LogError(msg)
        raise WhisparrError(msg, url=url, body=body) from None


def whisparr_get_scene_by_stash_id(whisparr_url, api_key, stash_id):
    """Find a scene in Whisparr by its StashDB ID.

    Returns the scene dict whose stashId equals stash_id, or None if Whisparr has no such
    scene. Raises WhisparrError if the request fails.
    """
    endpoint = f"movie?stashId={urllib.parse.quote(stash_id)}"
    result = whisparr_request(whisparr_url, api_key, endpoint)
    if isinstance(result, list):
        for scene in result:
            if isinstance(scene, dict) and scene.get("stashId") == stash_id:
                return scene
    return None


def whisparr_lookup_scene(whisparr_url, api_key, stash_id):
    """Lookup a scene in TPDB via Whisparr by its StashDB ID (lookup/scene?term=stash:<id>).

    Returns the scene data to add, or None if nothing matches. When results carry a
    stashId, only the one equal to stash_id is used. Raises WhisparrError on failure.
    """
    endpoint = f"lookup/scene?term=stash:{urllib.parse.quote(stash_id)}"
    result = whisparr_request(whisparr_url, api_key, endpoint)
    if not isinstance(result, list):
        return None
    scenes = []
    for item in result:
        # The lookup returns a wrapper with a 'movie' field
        scene = item.get("movie") if isinstance(item, dict) and "movie" in item else item
        if isinstance(scene, dict):
            scenes.append(scene)
    for scene in scenes:
        if scene.get("stashId") == stash_id:
            return scene
    if any(scene.get("stashId") for scene in scenes):
        return None  # results identify other scenes; don't add the wrong one
    return scenes[0] if scenes else None


def whisparr_add_scene(whisparr_url, api_key, scene_data, quality_profile_id, root_folder, search_on_add=False):
    """Add a scene to Whisparr (POST movie). Returns the added scene; raises WhisparrError."""
    payload = {
        "foreignId": scene_data.get("foreignId"),
        "title": scene_data.get("title"),
        "qualityProfileId": quality_profile_id,
        "rootFolderPath": root_folder,
        "monitored": True,
        "tags": [],
        "addOptions": {
            "searchForMovie": search_on_add
        }
    }

    result = whisparr_request(whisparr_url, api_key, "movie", "POST", payload)
    log.LogInfo(f"Added scene to Whisparr: {scene_data.get('title')}")
    invalidate_whisparr_status(whisparr_url)
    return result


def whisparr_trigger_search(whisparr_url, api_key, movie_id):
    """Trigger a search for a specific scene in Whisparr. Raises WhisparrError on failure."""
    payload = {
        "name": "MoviesSearch",
        "movieIds": [movie_id]
    }
    result = whisparr_request(whisparr_url, api_key, "command", "POST", payload)
    log.LogInfo(f"Triggered search for movie {movie_id}")
    return result


def whisparr_get_all_scenes(whisparr_url, api_key):
    """Get all scenes from Whisparr (one request, no pagination). Raises WhisparrError."""
    scenes = whisparr_request(whisparr_url, api_key, "movie")
    if scenes is None:
        scenes = []
    if not isinstance(scenes, list):
        raise WhisparrError("Whisparr returned an unexpected reply for the movie list.",
                            url=normalize_whisparr_url(whisparr_url))
    log.LogInfo(f"Found {len(scenes)} scenes in Whisparr")
    return scenes


WHISPARR_QUEUE_PAGE_SIZE = 1000


WHISPARR_QUEUE_MAX_PAGES = 20


def whisparr_get_queue(whisparr_url, api_key):
    """Get Whisparr's whole download queue (every page). Raises WhisparrError.

    The queue decides what cleanup leaves alone, so it fails closed: a reply that isn't
    Whisparr's paging object with a list of item dicts, a totalRecords that the pages
    never reach, or more than WHISPARR_QUEUE_MAX_PAGES pages raises instead of giving
    a shorter queue.
    """
    base = normalize_whisparr_url(whisparr_url)
    records = []
    for page in range(1, WHISPARR_QUEUE_MAX_PAGES + 1):
        result = whisparr_request(whisparr_url, api_key,
                                  f"queue?page={page}&pageSize={WHISPARR_QUEUE_PAGE_SIZE}")
        batch = result.get("records") if isinstance(result, dict) else None
        if not isinstance(batch, list) or not all(isinstance(item, dict) for item in batch):
            raise WhisparrError("Whisparr returned an unexpected reply for the download queue "
                                "(no list of queue items), so nothing was changed.", url=base)
        records.extend(batch)
        total = result.get("totalRecords")
        if paging._is_int(total):
            if len(records) >= total:
                break
            if not batch:
                raise WhisparrError(f"Whisparr's download queue reports {total} items but returned "
                                    f"{len(records)}, so nothing was changed.", url=base)
        elif len(batch) < WHISPARR_QUEUE_PAGE_SIZE:
            break
    else:
        raise WhisparrError(f"Whisparr's download queue has more than "
                            f"{WHISPARR_QUEUE_MAX_PAGES * WHISPARR_QUEUE_PAGE_SIZE} items; "
                            "nothing was changed.", url=base)
    log.LogInfo(f"Found {len(records)} items in Whisparr queue")
    return records


WHISPARR_STATUS_TTL_SECONDS = 60


def _whisparr_status_path(whisparr_url):
    digest = hashlib.sha256(normalize_whisparr_url(whisparr_url).encode("utf-8")).hexdigest()[:16]
    return os.path.join(plugin_data.current_dir(), f"whisparr_status_{digest}.json")


def invalidate_whisparr_status(whisparr_url):
    """Drop the cached status map (after we change something in Whisparr)."""
    try:
        os.remove(_whisparr_status_path(whisparr_url))
    except OSError:
        pass


def _read_whisparr_status_cache(whisparr_url):
    try:
        with open(_whisparr_status_path(whisparr_url)) as f:
            data = json.load(f)
        if time.time() - float(data["ts"]) < WHISPARR_STATUS_TTL_SECONDS and isinstance(data["map"], dict):
            return data["map"]
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


def _write_whisparr_status_cache(whisparr_url, status_map):
    filepath = _whisparr_status_path(whisparr_url)
    tmp_path = None
    try:
        os.makedirs(os.path.dirname(filepath), exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(filepath), prefix=".whisparr_tmp_", suffix=".json")
        with os.fdopen(fd, "w") as f:
            json.dump({"ts": time.time(), "map": status_map}, f)
        os.replace(tmp_path, filepath)
        tmp_path = None
    except Exception as e:
        log.LogWarning(f"Failed to cache the Whisparr status: {e}")
        if tmp_path:
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def whisparr_get_status_map(whisparr_url, api_key):
    """Build a map of StashDB IDs to their Whisparr status (cached for 60s on disk).

    Combines the movie list and the download queue.

    Status values:
        - "downloading": Actively downloading (with progress %)
        - "queued": In queue, waiting to start
        - "stalled": In queue but stalled/warning
        - "waiting": In Whisparr, no file, not in queue (needs search)
        - "downloaded": Has file

    Returns:
        Dict mapping stash_id -> {"status", "progress", "eta", "error", "whisparr_id"}
        (progress/eta/error only where they apply).

    Raises:
        WhisparrError if Whisparr can't be queried (errors are never cached).
    """
    cached = _read_whisparr_status_cache(whisparr_url)
    if cached is not None:
        return cached

    status_map = {}

    log.LogDebug("[Whisparr] Fetching all scenes...")
    scenes = whisparr_get_all_scenes(whisparr_url, api_key)
    log.LogDebug(f"[Whisparr] Got {len(scenes)} scenes")

    # Build a map of whisparr movie ID -> stash_id for queue lookups
    whisparr_id_to_stash_id = {}

    for scene in scenes:
        # Whisparr stores the StashDB ID in stashId field directly (UUID format)
        stash_id = scene.get("stashId") or ""

        if not stash_id:
            continue

        whisparr_id = scene.get("id")
        has_file = scene.get("hasFile", False)

        whisparr_id_to_stash_id[whisparr_id] = stash_id

        # Initial status based on hasFile; "waiting" may be updated by the queue check
        status_map[stash_id] = {
            "status": "downloaded" if has_file else "waiting",
            "whisparr_id": whisparr_id
        }

    log.LogDebug("[Whisparr] Fetching queue...")
    queue = whisparr_get_queue(whisparr_url, api_key)
    log.LogDebug(f"[Whisparr] Got {len(queue)} queue items")

    for item in queue:
        movie_id = item.get("movieId")
        stash_id = whisparr_id_to_stash_id.get(movie_id)

        if not stash_id:
            continue

        # Any of these can be null in Whisparr's JSON
        queue_status = (item.get("status") or "").lower()
        tracked_state = (item.get("trackedDownloadState") or "").lower()
        error_message = item.get("errorMessage") or ""

        size = item.get("size") or 0
        size_left = item.get("sizeleft") or 0
        progress = 0
        if size > 0:
            progress = round(((size - size_left) / size) * 100, 1)

        eta = item.get("timeleft")

        if queue_status == "warning" or "stalled" in error_message.lower():
            status_map[stash_id] = {
                "status": "stalled",
                "progress": progress,
                "eta": eta,
                "error": error_message,
                "whisparr_id": movie_id
            }
        elif queue_status == "downloading" or tracked_state == "downloading":
            status_map[stash_id] = {
                "status": "downloading",
                "progress": progress,
                "eta": eta,
                "whisparr_id": movie_id
            }
        elif queue_status == "queued":
            status_map[stash_id] = {
                "status": "queued",
                "eta": eta,
                "whisparr_id": movie_id
            }
        else:
            # Some other queue state - mark as queued with progress info
            status_map[stash_id] = {
                "status": "queued",
                "progress": progress,
                "eta": eta,
                "whisparr_id": movie_id
            }

    log.LogInfo(f"Built status map for {len(status_map)} Whisparr scenes")
    _write_whisparr_status_cache(whisparr_url, status_map)
    return status_map


def _whisparr_status_for_response(whisparr_url, api_key):
    """(status_map, error_string) for attaching to a response; error is None on success."""
    try:
        return whisparr_get_status_map(whisparr_url, api_key), None
    except WhisparrError as e:
        return {}, str(e)
    except Exception as e:
        log.LogError(f"Unexpected error fetching the Whisparr status: {e}")
        return {}, f"Could not fetch the Whisparr status: {e}"


def whisparr_delete_scene(whisparr_url, api_key, movie_id, delete_files=False):
    """Delete a scene from Whisparr.

    Args:
        whisparr_url: Whisparr base URL
        api_key: Whisparr API key
        movie_id: Whisparr movie/scene ID
        delete_files: Whether to delete associated files (default False)

    Returns:
        True on success, raises on failure
    """
    endpoint = f"movie/{movie_id}?deleteFiles={'true' if delete_files else 'false'}"
    try:
        whisparr_request(whisparr_url, api_key, endpoint, method="DELETE")
    except WhisparrError as e:
        if e.status == 404:
            # Scene already deleted - that's fine
            log.LogInfo(f"Scene {movie_id} already removed from Whisparr (404)")
            invalidate_whisparr_status(whisparr_url)
            return True
        raise
    log.LogInfo(f"Deleted scene {movie_id} from Whisparr")
    invalidate_whisparr_status(whisparr_url)
    return True


def whisparr_unmonitor_scene(whisparr_url, api_key, movie_id):
    """Unmonitor a scene in Whisparr (keeps it but prevents re-downloading).

    Args:
        whisparr_url: Whisparr base URL
        api_key: Whisparr API key
        movie_id: Whisparr movie/scene ID

    Returns:
        Updated scene data, raises on failure
    """
    endpoint = f"movie/{movie_id}"
    scene = whisparr_request(whisparr_url, api_key, endpoint)
    if not isinstance(scene, dict):
        raise WhisparrError(f"Whisparr has no scene with id {movie_id} to unmonitor.",
                            url=f"{normalize_whisparr_url(whisparr_url)}/api/v3/{endpoint}")

    scene["monitored"] = False
    result = whisparr_request(whisparr_url, api_key, endpoint, method="PUT", payload=scene)
    log.LogInfo(f"Unmonitored scene {movie_id} in Whisparr")
    invalidate_whisparr_status(whisparr_url)
    return result


def whisparr_statuses(settings, box_url, refresh=False, lookup=True):
    """Whisparr's state for the scenes of one stash-box: (configured, {stash_id: status}, error).

    Whisparr keys on StashDB ids, so another box's scenes can't be in it and get an empty map.
    refresh drops the 60-second status cache first. lookup=False only reports `configured`.
    """
    url, key = whisparr_credentials(settings)
    configured = bool(url and key)
    if not (configured and lookup and stash_client.is_stashdb_endpoint(box_url)):
        return configured, {}, None
    if refresh:
        invalidate_whisparr_status(url)
    status_map, error = _whisparr_status_for_response(url, key)
    return configured, status_map, error
