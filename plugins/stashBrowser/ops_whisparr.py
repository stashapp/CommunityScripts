"""Whisparr operations for the UI (Phase 5): the download queue, cancelling a download, and
removing a scene (unmonitor or delete).

The status these read is Whisparr's own (movie list + download queue), so the UI always asks
with a fresh read: the 60-second status cache is dropped first, and every change drops it again.
"""

import log
import stash_client
import whisparr_client

# Statuses that mean "Whisparr is moving this scene towards a file" (a queue item exists)
QUEUE_STATUSES = ("downloading", "queued", "stalled")
# Shown first: stalled needs attention, then what is actively moving
QUEUE_ORDER = {"stalled": 0, "downloading": 1, "queued": 2}
REMOVE_MODES = ("unmonitor", "delete")


def _whisparr(plugin_settings):
    """(url, api_key, configured) from the plugin settings."""
    url, key = whisparr_client.whisparr_credentials(plugin_settings)
    return url, key, bool(url and key)


def _movie_id(value):
    """Whisparr's numeric movie id from the UI's value, or None when it is not one."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _stashdb_endpoint():
    """The StashDB endpoint configured in Stash (Whisparr only knows StashDB IDs), or None.

    Only a label for the links: a Stash that can't answer just leaves it out.
    """
    try:
        boxes = stash_client.get_stashbox_config()
    except Exception as e:
        log.LogWarning(f"Could not read the stash-box list for the Whisparr queue: {e}")
        return None
    for box in boxes or []:
        if stash_client.is_stashdb_endpoint(box.get("endpoint", "")):
            return box["endpoint"]
    return None


def get_queue(plugin_settings):
    """The scenes Whisparr is downloading, queued or has stalled, fresh from Whisparr.

    Returns {configured, endpoint, items: [{stash_id, title, whisparr_id, status, progress?,
    eta?, error?}], count, stalled}, or {error} when Whisparr can't be read. `endpoint` is the
    StashDB the stash_ids belong to. Items with the most attention needed come first.
    """
    url, key, configured = _whisparr(plugin_settings)
    if not configured:
        return {"configured": False, "endpoint": None, "items": [], "count": 0, "stalled": 0}
    whisparr_client.invalidate_whisparr_status(url)
    try:
        status_map = whisparr_client.whisparr_get_status_map(url, key)
        movies = whisparr_client.whisparr_get_all_scenes(url, key)
    except whisparr_client.WhisparrError as e:
        return {"error": str(e)}
    titles = {m.get("stashId"): m.get("title") for m in movies
              if isinstance(m, dict) and m.get("stashId")}

    items = []
    for stash_id, entry in status_map.items():
        if entry.get("status") not in QUEUE_STATUSES:
            continue
        item = {"stash_id": stash_id, "title": titles.get(stash_id) or stash_id,
                "whisparr_id": entry.get("whisparr_id"), "status": entry["status"]}
        for field in ("progress", "eta", "error"):
            if entry.get(field) not in (None, ""):
                item[field] = entry[field]
        items.append(item)
    items.sort(key=lambda i: (QUEUE_ORDER[i["status"]], i["title"].lower()))
    return {
        "configured": True,
        "endpoint": _stashdb_endpoint(),
        "items": items,
        "count": len(items),
        "stalled": sum(1 for i in items if i["status"] == "stalled"),
    }


def _cancel_queue_items(url, key, movie_id):
    """Remove every queue item of one movie from Whisparr and its download client. Returns the count."""
    queue = whisparr_client.whisparr_get_queue(url, key)
    queue_ids = [item.get("id") for item in queue
                 if item.get("movieId") == movie_id and item.get("id") is not None]
    for queue_id in queue_ids:
        # No blocklist: a cancelled download can be retried by searching again
        whisparr_client.whisparr_request(url, key, f"queue/{int(queue_id)}?removeFromClient=true&blocklist=false",
                            method="DELETE")
    return len(queue_ids)


def cancel_download(plugin_settings, movie_id):
    """Cancel a scene's download in Whisparr. The scene stays monitored (search again later).

    Returns {success, removed} (removed = queue items deleted; 0 when nothing was queued),
    or {error}.
    """
    url, key, configured = _whisparr(plugin_settings)
    if not configured:
        return {"error": "Whisparr is not set up in the plugin settings."}
    movie = _movie_id(movie_id)
    if movie is None:
        return {"error": "A Whisparr movie id is required."}
    try:
        removed = _cancel_queue_items(url, key, movie)
    except whisparr_client.WhisparrError as e:
        return {"error": str(e)}
    finally:
        whisparr_client.invalidate_whisparr_status(url)
    return {"success": True, "removed": removed}


def remove_scene(plugin_settings, movie_id, mode):
    """Take a scene out of Whisparr's plans.

    mode "unmonitor": keep the scene in Whisparr but don't download it again. A download in
    progress is left alone (cancel it separately).
    mode "delete": cancel its queued downloads, then delete the scene from Whisparr. Files
    already downloaded are kept (Whisparr's deleteFiles is off).
    Returns {success, mode} or {error}.
    """
    url, key, configured = _whisparr(plugin_settings)
    if not configured:
        return {"error": "Whisparr is not set up in the plugin settings."}
    if mode not in REMOVE_MODES:
        return {"error": f"Unknown mode {mode!r}; use unmonitor or delete."}
    movie = _movie_id(movie_id)
    if movie is None:
        return {"error": "A Whisparr movie id is required."}
    try:
        if mode == "unmonitor":
            whisparr_client.whisparr_unmonitor_scene(url, key, movie)
        else:
            _cancel_queue_items(url, key, movie)
            whisparr_client.whisparr_delete_scene(url, key, movie, delete_files=False)
    except whisparr_client.WhisparrError as e:
        return {"error": str(e)}
    finally:
        whisparr_client.invalidate_whisparr_status(url)
    return {"success": True, "mode": mode}


def add_to_whisparr(stash_id, title, plugin_settings, endpoint=None, quality_profile=None,
                    root_folder=None, search_on_add=None):
    """Add a scene to Whisparr by its StashDB ID.

    Uses the same approach as Stasharr:
    1. Check if scene already exists (movie?stashId=X)
    2. Lookup scene in TPDB (lookup/scene?term=stash:X)
    3. Add scene to Whisparr (POST movie; with whisparrSearchOnAdd, Whisparr searches on add)
    4. For a scene already in Whisparr without a file, trigger a search if whisparrSearchOnAdd

    Args:
        stash_id: StashDB scene ID (UUID)
        title: Scene title (for logging/error messages)
        plugin_settings: Plugin configuration from Stash
        endpoint: stash-box endpoint the scene came from. Whisparr matches StashDB IDs only,
            so any other endpoint is refused without calling Whisparr. None or "" means StashDB.
        quality_profile, root_folder, search_on_add: choices for this one scene; None (or "")
            keeps the plugin setting.

    Returns:
        On success {success: True, message, search_triggered, already_exists?, scene?,
        search_error?}; search_error means the scene is in Whisparr but its search didn't start.
        On failure {error, whisparr_error?}: every op reports a failure as {error}, never success false.
    """
    # Older UI builds don't send the endpoint; treat that as StashDB, as they always did
    if str(endpoint or "").strip() and not stash_client.is_stashdb_endpoint(endpoint):
        msg = (f"Can't add '{title}' to Whisparr: Whisparr matches scenes by StashDB ID, and this "
               f"scene is from {endpoint}. Only StashDB scenes can be added.")
        log.LogWarning(msg)
        return {"error": msg}

    whisparr_url, whisparr_api_key = whisparr_client.whisparr_credentials(plugin_settings)
    if quality_profile in (None, ""):
        quality_profile = plugin_settings.get("whisparrQualityProfile") or 1  # Default to first profile
    try:
        quality_profile = int(quality_profile)
    except (TypeError, ValueError):
        return {"error": f"Quality profile must be a number, not {quality_profile!r}."}
    root_folder = str(root_folder or "").strip() or whisparr_client.whisparr_root_folder_setting(plugin_settings)
    if search_on_add is None:
        search_on_add = whisparr_client.whisparr_search_on_add(plugin_settings)  # off unless set: manual control
    search_on_add = bool(search_on_add)

    if not whisparr_url or not whisparr_api_key:
        return {"error": "Whisparr is not configured. Please set URL and API key in plugin settings."}

    if not root_folder:
        return {"error": "Whisparr root folder is not configured. Please set it in plugin settings."}

    try:
        # Step 1: Check if scene already exists in Whisparr
        existing_scene = whisparr_client.whisparr_get_scene_by_stash_id(whisparr_url, whisparr_api_key, stash_id)
        if existing_scene:
            if existing_scene.get("hasFile", False):
                return {
                    "success": True,
                    "message": f"Scene '{title}' already exists in Whisparr with file.",
                    "already_exists": True,
                    "search_triggered": False,
                }
            if not search_on_add:
                return {
                    "success": True,
                    "message": f"Scene '{title}' already in Whisparr (no file yet). Use Whisparr to search.",
                    "already_exists": True,
                    "search_triggered": False,
                }
            try:
                whisparr_client.whisparr_trigger_search(whisparr_url, whisparr_api_key, existing_scene["id"])
            except whisparr_client.WhisparrError as e:
                log.LogWarning(f"'{title}' is in Whisparr, but its search could not be started: {e}")
                return {
                    "success": True,
                    "message": f"Scene '{title}' already in Whisparr, but the search could not be started.",
                    "already_exists": True,
                    "search_triggered": False,
                    "search_error": str(e),
                }
            return {
                "success": True,
                "message": f"Scene '{title}' already in Whisparr. Triggered search.",
                "already_exists": True,
                "search_triggered": True,
            }

        # Step 2: Lookup scene in TPDB via Whisparr (raises WhisparrError with Whisparr's text)
        scene_data = whisparr_client.whisparr_lookup_scene(whisparr_url, whisparr_api_key, stash_id)
        if not scene_data:
            return {
                "error": f"Scene '{title}' not found in TPDB/Whisparr lookup. "
                         "It may not be indexed in ThePornDB yet, or the StashDB ID "
                         "doesn't have a matching TPDB entry. Try searching manually in Whisparr."
            }

        # Step 3: Add scene to Whisparr; addOptions.searchForMovie makes Whisparr search on add
        added_scene = whisparr_client.whisparr_add_scene(
            whisparr_url,
            whisparr_api_key,
            scene_data,
            quality_profile,
            root_folder,
            search_on_add=search_on_add
        )

        if not added_scene:
            return {"error": f"Whisparr accepted the request but returned nothing for '{title}'."}

        search_msg = " and triggered search" if search_on_add else " without a search"
        return {
            "success": True,
            "message": f"Added '{title}' to Whisparr{search_msg}.",
            "scene": added_scene,
            "search_triggered": search_on_add,
        }

    except whisparr_client.WhisparrError as e:
        log.LogError(f"Error adding scene to Whisparr: {e}")
        return {"error": str(e), "whisparr_error": str(e)}
    except Exception as e:
        log.LogError(f"Error adding scene to Whisparr: {e}")
        return {"error": str(e)}
