"""Stash hook handlers: keep the local indexes current."""


import log
from entry import SKIPPED_UPDATE, sets_stash_ids
import plugin_data
import fingerprint_index
import fingerprints
import library
import stash_client


def _find_scene_with_stash_ids(scene_id):
    """The local scene {id, title, stash_ids}, or None when Stash has no such scene."""
    data = stash_client.stash_graphql("""
        query FindScene($id: ID!) {
            findScene(id: $id) {
                id
                title
                stash_ids {
                    endpoint
                    stash_id
                }
            }
        }
    """, {"id": str(scene_id)})
    return (data or {}).get("findScene")


def _configured_endpoints(boxes):
    return [box["endpoint"] for box in boxes or [] if isinstance(box, dict) and box.get("endpoint")]


def handle_scene_update_hook(hook_context, plugin_settings):
    """Handle Scene.Update.Post: refresh the local indexes, and clean up Whisparr once a
    scene has its StashDB ID in Stash.

    hook_context is Stash's args.hookContext: {id, type, input, inputFields}. Nothing happens
    unless the update set stash_ids (inputFields). Then the local stash_id indexes are dropped
    (they may be stale), and the scene leaves the fingerprint index of every stash-box it now
    has a stash_id for (of every box when Stash no longer has it), so its matches stop counting
    as owned. With auto-cleanup on and Whisparr configured, the scene's StashDB ID is looked up
    in Whisparr. Whisparr keys on StashDB IDs, so other stash-boxes are ignored.
    Only an entry whose stashId equals that ID is touched, and not while it is in Whisparr's
    download queue. It is deleted, or unmonitored with unmonitorOnly.
    """
    hook_context = hook_context or {}
    # entry.py already answers these before loading this module; kept for direct callers
    if not sets_stash_ids(hook_context):
        log.LogDebug("Scene update did not set stash_ids; no Whisparr cleanup")
        return dict(SKIPPED_UPDATE)

    # scenesUpdate passes a list as input, so prefer the hook's own scene id
    hook_input = hook_context.get("input")
    scene_id = hook_context.get("id") or (hook_input.get("id") if isinstance(hook_input, dict) else None)
    if not scene_id:
        log.LogWarning("No scene ID in hook input")
        return {"success": False, "message": "No scene ID"}

    # The scene's stash_ids changed, so any box's local index may be missing it
    stashbox_configs = stash_client.get_stashbox_config() or []
    endpoints = _configured_endpoints(stashbox_configs)
    for endpoint in endpoints:
        library.invalidate_cache(endpoint)

    fetched = {}

    def load_scene():  # one Stash query, shared by the fingerprint index and Whisparr
        if "scene" not in fetched:
            fetched["scene"] = _find_scene_with_stash_ids(scene_id)
        return fetched["scene"]

    indexed = [e for e in endpoints if fingerprint_index.has_index(plugin_data.current_dir(), e)]
    if indexed:
        scene = load_scene()
        if scene is None:
            fingerprints.forget_fingerprint_matches(scene_id, indexed)  # gone from Stash
        else:
            tagged = {sid.get("endpoint") for sid in scene.get("stash_ids") or []
                      if isinstance(sid, dict) and sid.get("stash_id")}
            fingerprints.forget_fingerprint_matches(scene_id, [e for e in indexed if e in tagged])

    return {"success": True, "message": "Local indexes refreshed"}


def handle_scene_destroy_hook(hook_context, plugin_settings):
    """Handle Scene.Destroy.Post: forget a deleted scene in the local indexes.

    hook_context is Stash's args.hookContext: {id, type, input}; input holds the destroy
    options plus the scene's checksum, oshash and path. The stash_id indexes are dropped (the
    scene's stash_ids no longer count as owned) and the scene leaves every stash-box's
    fingerprint index. Whisparr is never touched: deleting a scene is not tagging it.
    """
    hook_context = hook_context or {}
    hook_input = hook_context.get("input")
    scene_id = hook_context.get("id")
    if scene_id in (None, "") and isinstance(hook_input, dict):
        scene_id = hook_input.get("id")
    if scene_id in (None, ""):
        log.LogWarning("No scene ID in the Scene.Destroy.Post hook")
        return {"success": False, "message": "No scene ID"}

    endpoints = _configured_endpoints(stash_client.get_stashbox_config())
    for endpoint in endpoints:
        library.invalidate_cache(endpoint)
    fingerprints.forget_fingerprint_matches(scene_id, endpoints)
    log.LogDebug(f"Scene {scene_id} deleted; dropped it from the local indexes")
    return {"success": True, "message": f"Scene {scene_id} dropped from the local indexes"}
