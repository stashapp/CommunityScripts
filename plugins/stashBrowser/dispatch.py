"""Plugin entry: loads the settings, then runs a Stash hook, a task, or a UI operation."""

import json

import fingerprints
import hooks
import log
import ops_browse
import ops_match
import ops_scraper
import ops_whisparr
import plugin_data
import stash_client
import tasks
import whisparr_client
from paging import PAGE_SIZE_DEFAULT

# A response with one of these keys carries results the UI renders even with an error:
# scenes, or a fingerprint index build's counts.
RESULT_KEYS = ("missing_scenes", "scanned")


def load_settings():
    """The stashBrowser plugin settings from Stash; {} when they can't be read."""
    try:
        data = stash_client.stash_graphql("query Configuration { configuration { plugins } }")
        plugins = ((data or {}).get("configuration") or {}).get("plugins") or {}
        return plugins.get("stashBrowser") or {}
    except Exception as e:
        log.LogWarning(f"Could not load plugin settings: {e}")
        return {}


# ---- hooks and tasks ---------------------------------------------------------------

HOOKS = {
    "Scene.Update.Post": lambda context, settings: hooks.handle_scene_update_hook(context, settings),
    "Scene.Destroy.Post": lambda context, settings: hooks.handle_scene_destroy_hook(context, settings),
}

TASKS = {
    "test_whisparr": ("Test Whisparr Connection", lambda settings: tasks.task_test_whisparr(settings)),
    "build_fingerprint_index": ("Build Fingerprint Index",
                                lambda settings: fingerprints.task_build_fingerprint_index(settings)),
}


def run_hook(hook_context, settings):
    hook_type = hook_context.get("type", "")
    log.LogDebug(f"Hook triggered: {hook_type}")
    handler = HOOKS.get(hook_type)
    if handler is None:
        return {"success": True, "message": f"Unhandled hook type: {hook_type}"}
    return handler(hook_context, settings)


def run_task(mode, settings):
    name, handler = TASKS[mode]
    log.LogInfo(f"Running task: {name}")
    return handler(settings)


# ---- UI operations: (settings, args) -> result ---------------------------------------

def _browse_scenes(settings, args):
    return ops_browse.browse_scenes(
        settings,
        endpoint=args.get("endpoint"),
        page_size=args.get("page_size") or PAGE_SIZE_DEFAULT,
        cursor=args.get("cursor"),
        sort=args.get("sort", "DATE"),
        direction=args.get("direction", "DESC"),
        view=args.get("view", "all"),
        text=args.get("text"),
        performer_ids=args.get("performer_ids"),
        studio_ids=args.get("studio_ids"),
        tag_ids=args.get("tag_ids"),
        tag_mode=args.get("tag_mode", "INCLUDES"),
        excluded_tag_ids=args.get("excluded_tag_ids"),
        date_from=args.get("date_from"),
        date_to=args.get("date_to"),
        favorite_performers=bool(args.get("favorite_performers")),
        favorite_studios=bool(args.get("favorite_studios")),
        favorite_tags=bool(args.get("favorite_tags")),
    )


def _search_entities(settings, args):
    return ops_browse.search_entities(
        settings,
        entity_type=args.get("entity_type", ""),
        text=args.get("text", ""),
        endpoint=args.get("endpoint"),
        limit=args.get("limit", 10),
    )


def _browse_entities(settings, args):
    return ops_browse.browse_entities(
        settings,
        entity_type=args.get("entity_type", ""),
        endpoint=args.get("endpoint"),
        page=args.get("page", 1),
        per_page=args.get("per_page", 48),
        text=args.get("text"),
        sort=args.get("sort"),
        direction=args.get("direction"),
        gender=args.get("gender"),
        top_level=bool(args.get("top_level")),
        parent_id=args.get("parent_id"),
        category_id=args.get("category_id"),
    )


def _get_entity(settings, args):
    return ops_browse.get_entity(
        settings,
        entity_type=args.get("entity_type", ""),
        entity_id=args.get("entity_id", ""),
        endpoint=args.get("endpoint"),
    )


def _get_scene(settings, args):
    return ops_browse.get_scene(
        settings, scene_id=args.get("scene_id", ""), endpoint=args.get("endpoint"),
        refresh=bool(args.get("refresh")))


def _add_to_whisparr(settings, args):
    stash_id = args.get("stash_id", "")
    if not stash_id:
        return {"error": "stash_id is required"}
    # Choices from a scene page; absent keys keep the plugin settings
    choices = {key: args[key] for key in ("quality_profile", "root_folder", "search_on_add") if key in args}
    # Older UI builds don't send the endpoint; add_to_whisparr treats a missing one as StashDB
    return ops_whisparr.add_to_whisparr(
        stash_id, args.get("title", "Unknown"), settings, endpoint=args.get("endpoint"), **choices)


OPERATIONS = {
    "browse_scenes": _browse_scenes,
    "search_entities": _search_entities,
    "browse_entities": _browse_entities,
    "get_entity": _get_entity,
    "get_tag_categories": lambda settings, args: ops_browse.get_tag_categories(
        settings, endpoint=args.get("endpoint")),
    "get_scene": _get_scene,
    "get_whisparr_options": lambda settings, args: ops_browse.get_whisparr_options(settings),
    "get_endpoints": lambda settings, args: ops_browse.get_endpoints(
        settings, args.get("entity_type", ""), args.get("entity_id", "")),
    "get_all_endpoints": lambda settings, args: ops_browse.get_all_endpoints(settings),
    "find_stashdb_matches": lambda settings, args: ops_match.find_stashdb_matches(
        settings, scene_id=args.get("scene_id", ""), endpoint=args.get("endpoint"),
        refresh=bool(args.get("refresh"))),
    "add_to_whisparr": _add_to_whisparr,
    "add_many_to_whisparr": lambda settings, args: ops_browse.add_many_to_whisparr(
        settings, args.get("items"), endpoint=args.get("endpoint")),
    "list_scene_scrapers": lambda settings, args: ops_scraper.list_scene_scrapers(),
    "scrape_scenes": lambda settings, args: ops_scraper.scrape_scenes(
        args.get("scraper_id"), args.get("query")),
    "whisparr_queue": lambda settings, args: ops_whisparr.get_queue(settings),
    "whisparr_cancel": lambda settings, args: ops_whisparr.cancel_download(settings, args.get("movie_id")),
    "whisparr_remove": lambda settings, args: ops_whisparr.remove_scene(
        settings, args.get("movie_id"), args.get("mode", "")),
}


def run_operation(operation, settings, args):
    if not operation:
        return {"success": True, "message": "No operation specified"}
    handler = OPERATIONS.get(operation)
    if handler is None:
        return {"error": f"Unknown operation: {operation}"}
    try:
        return handler(settings, args)
    except Exception as e:
        log.LogError(f"Operation failed: {e}")
        return {"error": str(e)}


def plugin_output(output):
    """Wrap output in the PluginOutput structure Stash expects. Stash drops `output` when
    `error` is set, so a failure that carries results or details the UI renders (partial
    scenes, a retry cursor, auth_error, a build's counts) goes out as output with its error."""
    if "error" in output and not any(key in output for key in RESULT_KEYS):
        return {"error": output["error"]}
    return {"output": output}


def main(input_data=None):
    """Entry point. input_data is the JSON input Stash sent, already parsed (entry.py passes
    it); read from stdin when None."""
    if input_data is not None:
        stash_client.set_input_data(input_data)
    try:
        input_data = stash_client.get_input_data()
    except json.JSONDecodeError as e:
        print(json.dumps({"error": f"Invalid JSON input: {e}"}))
        return

    plugin_data.configure(input_data.get("server_connection") or {})  # never raises
    settings = load_settings()
    whisparr_client.configure_tls(settings)
    args = input_data.get("args", {})

    hook_context = args.get("hookContext")
    if hook_context:
        print(json.dumps({"output": run_hook(hook_context, settings)}))
        return
    if args.get("mode") in TASKS:
        print(json.dumps({"output": run_task(args["mode"], settings)}))
        return
    print(json.dumps(plugin_output(run_operation(args.get("operation", ""), settings, args))))


if __name__ == "__main__":
    main()
