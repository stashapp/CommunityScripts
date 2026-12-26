"""Browse operations for the stash-box pages (Scenes, Performers, Studios, Tags) and bulk send.

These sit on top of missing_scenes (config, library index, Whisparr status, paging) and
stashbox_api (queries). missing_scenes imports this module lazily, so there is no cycle.
"""

import datetime
import hashlib
import json
import re

import fingerprints
import library
import log
import ops_whisparr
import paging
import scene_format
import stash_client
import stashbox_api
import theporndb_api
import whisparr_client

_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_IDS = 50           # per filter; a longer list is cut (the UI offers far fewer)
MAX_TEXT = 200

VIEW_ALL = "all"
VIEW_MISSING = "missing"

# Library status of a scene, for its badge
OWNED = "owned"                      # a local scene carries its stash id
OWNED_FINGERPRINT = "owned_fingerprint"  # matched by file fingerprint only
NOT_OWNED = "missing"


def _clean_ids(value):
    """A list of non-empty id strings (at most MAX_IDS), from a list or a comma list."""
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, (list, tuple)):
        return []
    out = []
    for item in value:
        item = str(item).strip() if item is not None else ""
        if item and item not in out:
            out.append(item)
    return out[:MAX_IDS]


def _clean_date(value):
    """'YYYY-MM-DD' or None."""
    if not isinstance(value, str) or not _ISO_DATE.match(value.strip()):
        return None
    try:
        datetime.date.fromisoformat(value.strip())
    except ValueError:
        return None
    return value.strip()


def _shift(day, days):
    return (datetime.date.fromisoformat(day) + datetime.timedelta(days=days)).isoformat()


def date_criterion(date_from, date_to, direction="DESC"):
    """The one server-side date criterion for a range, or None.

    stash-box takes a single date criterion, so only one end goes to the server (a day
    wider, since it is unknown whether GREATER_THAN/LESS_THAN include the day itself).
    With both ends, the one the date-sorted list starts from is sent (the upper end for
    newest first, the lower end for oldest first), so the wanted scenes come first and
    cut_past_range can stop the listing. scene_in_date_range checks both ends exactly.
    """
    send_to = date_to and (not date_from or direction == "DESC")
    if send_to:
        return {"value": _shift(date_to, 1), "modifier": "LESS_THAN"}
    if date_from:
        return {"value": _shift(date_from, -1), "modifier": "GREATER_THAN"}
    return None


def cut_past_range(scenes, date_from, date_to, direction):
    """(scenes up to the end of the date range, True when the list was cut).

    For a date-sorted page: newest first, everything after the first scene older than
    date_from is out of range for good; oldest first, likewise after one newer than
    date_to. Scenes without a date sort last and are dropped by scene_in_date_range.
    """
    for i, scene in enumerate(scenes):
        day = (scene.get("release_date") or "")[:10]
        if not day:
            continue
        if (direction == "DESC" and date_from and day < date_from) or \
           (direction == "ASC" and date_to and day > date_to):
            return scenes[:i], True
    return scenes, False


def scene_in_date_range(scene, date_from, date_to):
    if not date_from and not date_to:
        return True
    day = (scene.get("release_date") or "")[:10]
    if not day:
        return False
    return (not date_from or day >= date_from) and (not date_to or day <= date_to)


def filters_key(box_endpoint, filters):
    """A short stable digest of the filters, carried in the cursor so a cursor from one
    search can't be used for another."""
    blob = json.dumps({"e": box_endpoint, **filters}, sort_keys=True, separators=(",", ":"))
    return hashlib.md5(blob.encode("utf-8")).hexdigest()[:16]


def _pick_box(plugin_settings, endpoint):
    """(box config, error dict) for the requested endpoint."""
    boxes = stash_client.get_stashbox_config()
    if not boxes:
        return None, {"error": "No stash-box endpoints configured in Stash settings"}
    target = endpoint or plugin_settings.get("stashBoxEndpoint", "").strip()
    if not target:
        return boxes[0], None
    for box in boxes:
        if box["endpoint"] == target:
            return box, None
    return None, {"error": f"Stash-box endpoint '{target}' not found"}


class _Search:
    """A normalized browse request: the filters, the stash-box, and what counts as a hit."""

    def __init__(self, plugin_settings, box, sort, direction, view, tag_mode, text, performer_ids,
                 studio_ids, tag_ids, request_excluded, date_from, date_to):
        self.settings = plugin_settings
        self.url, self.api_key = box["endpoint"], box.get("api_key", "")
        self.name = box.get("name", "StashDB")
        self.is_tpdb = theporndb_api.is_theporndb(self.url)
        self.sort, self.direction, self.view, self.tag_mode = sort, direction, view, tag_mode
        self.text, self.performer_ids, self.studio_ids, self.tag_ids = text, performer_ids, studio_ids, tag_ids
        self.request_excluded, self.date_from, self.date_to = request_excluded, date_from, date_to

        # Excluded tags: the plugin setting plus this request's
        setting = plugin_settings.get("excludedTags", "").strip()
        setting_ids = [t.strip() for t in setting.split(",") if t.strip()] if setting else []
        self.excluded = list(dict.fromkeys(request_excluded + setting_ids))

        self.unsupported = []
        if self.is_tpdb:
            # ThePornDB's REST API: favorites-style performer/studio only
            for name, given in (("text", self.text), ("tags", self.tag_ids),
                                ("excluded tags", self.request_excluded), ("dates", date_from or date_to)):
                if given:
                    self.unsupported.append(name)
            self.text, self.tag_ids, self.request_excluded = None, [], []
            self.date_from = self.date_to = None
            self.excluded = []

        filters = {"text": self.text, "performers": self.performer_ids, "studios": self.studio_ids,
                   "tags": self.tag_ids, "tag_mode": tag_mode, "excluded": self.excluded,
                   "from": self.date_from, "to": self.date_to, "view": view}
        self.key = filters_key(self.url, filters)

        # Excludes go to the server only when no tag include takes the single `tags` criterion
        self.server_excludes = self.excluded if not self.tag_ids else None
        self.client_excludes = set(self.excluded) if self.tag_ids else set()
        self.criterion = date_criterion(self.date_from, self.date_to, direction)
        # With a date-sorted list the range ends somewhere; stop there instead of paging on
        self.cut_at_range_end = sort == "DATE" and not self.is_tpdb and bool(self.date_from or self.date_to)
        self.favorites_limited = False
        self.local_ids, self.fingerprint_ids, self.fingerprint_fields = set(), set(), {}

    def load_library(self):
        """What the user owns, by stash id and by fingerprint."""
        self.local_ids = library.get_or_build_cache(self.url)
        self.fingerprint_ids, self.fingerprint_fields = fingerprints.fingerprint_ownership(
            self.url, self.settings, self.local_ids)

    def cursor_binding(self):
        return {"endpoint": self.url, "sort": self.sort, "direction": self.direction, "filters": self.key}

    def fetch_page(self, p):
        if self.is_tpdb:
            result = theporndb_api.query_scenes_browse(
                self.api_key, page=p, per_page=100, sort=self.sort, direction=self.direction,
                performer_ids=self.performer_ids or None, studio_ids=self.studio_ids or None,
                plugin_settings=self.settings)
            if result and result.get("favorites_limited"):
                self.favorites_limited = True
            return result
        result = stashbox_api.query_scenes_search(
            self.url, self.api_key, page=p, per_page=100, sort=self.sort, direction=self.direction,
            text=self.text, performer_ids=self.performer_ids, studio_ids=self.studio_ids,
            tag_ids=self.tag_ids, tag_mode=self.tag_mode, excluded_tag_ids=self.server_excludes,
            date_criterion=self.criterion, plugin_settings=self.settings)
        if self.cut_at_range_end:
            kept, cut = cut_past_range(result["scenes"], self.date_from, self.date_to, self.direction)
            if cut:
                result = {**result, "scenes": kept, "has_more": False}
        return result

    def wanted(self, scene):
        return (not paging.scene_has_excluded_tags(scene, self.client_excludes)
                and scene_in_date_range(scene, self.date_from, self.date_to))

    def owned_status(self, scene):
        scene_id = scene.get("id")
        if scene_id in self.local_ids:
            return OWNED
        if scene_id in self.fingerprint_ids:
            return OWNED_FINGERPRINT
        return NOT_OWNED

    def qualifies(self, scene):
        if not scene.get("id") or not self.wanted(scene):
            return False
        return self.view == VIEW_ALL or self.owned_status(scene) == NOT_OWNED

    def filters_active(self):
        return bool(self.text or self.performer_ids or self.studio_ids or self.tag_ids
                    or self.request_excluded or self.date_from or self.date_to)


def _favorites_to_ids(plugin_settings, box_url, flags, id_lists):
    """Extend each id list with the library's favorites of its type when its flag is set and
    no explicit ids were given. Returns the type with no favorites ("performers"...), else None."""
    favorite_limit = int(plugin_settings.get("favoriteLimit") or 100)
    for flag, kind, current in zip(flags, ("performer", "studio", "tag"), id_lists):
        if not flag or current:
            continue
        favorites = library.get_favorite_stash_ids_limited(kind, box_url, limit=favorite_limit)
        if not favorites:
            return kind + "s"
        current.extend(favorites)
    return None


def browse_scenes(plugin_settings, endpoint=None, page_size=paging.PAGE_SIZE_DEFAULT, cursor=None,
                  sort="DATE", direction="DESC", view=VIEW_ALL, text=None,
                  performer_ids=None, studio_ids=None, tag_ids=None, tag_mode="INCLUDES",
                  excluded_tag_ids=None, date_from=None, date_to=None,
                  favorite_performers=False, favorite_studios=False, favorite_tags=False):
    """Scenes of a stash-box, filtered, each marked with its library and Whisparr status.

    Args:
        view: "all" lists every scene; "missing" only those the library doesn't have.
        text: free-text search.
        performer_ids, studio_ids, tag_ids: stash-box ids; a scene matches any performer
            or studio listed; tag_mode "INCLUDES" matches any tag, "INCLUDES_ALL" all.
        excluded_tag_ids: scenes with any of these tags are left out (added to the
            plugin's excludedTags setting).
        date_from, date_to: 'YYYY-MM-DD', inclusive.
        favorite_*: restrict to the library's favorites of that type. Explicit ids for the
            same type win (the favorites flag is then ignored).

    Returns:
        A dict with `missing_scenes` holding the scenes (all
        of them in the "all" view), each with `library_status`. Also `view`,
        `unsupported_filters` (filters this stash-box can't apply) and `filters_active`.
    """
    page_size = min(max(1, int(page_size or paging.PAGE_SIZE_DEFAULT)), paging.PAGE_SIZE_MAX)
    if sort not in stashbox_api.SCENE_SORTS:
        sort = "DATE"
    if direction not in ("ASC", "DESC"):
        direction = "DESC"
    view = VIEW_MISSING if view == VIEW_MISSING else VIEW_ALL
    tag_mode = "INCLUDES_ALL" if tag_mode == "INCLUDES_ALL" else "INCLUDES"
    text = (text or "").strip()[:MAX_TEXT] or None
    id_lists = [_clean_ids(performer_ids), _clean_ids(studio_ids), _clean_ids(tag_ids)]
    date_from, date_to = _clean_date(date_from), _clean_date(date_to)
    if date_from and date_to and date_from > date_to:
        date_from, date_to = date_to, date_from

    box, err = _pick_box(plugin_settings, endpoint)
    if err:
        return err
    empty_for = _favorites_to_ids(
        plugin_settings, box["endpoint"], (favorite_performers, favorite_studios, favorite_tags), id_lists)
    if empty_for:
        return _empty_browse_result(box.get("name", "StashDB"), box["endpoint"], plugin_settings, [empty_for])

    search = _Search(plugin_settings, box, sort, direction, view, tag_mode, text, *id_lists,
                     _clean_ids(excluded_tag_ids), date_from, date_to)

    if cursor:
        try:
            state = paging.parse_cursor(cursor, search.cursor_binding())
        except paging.CursorError as e:
            log.LogWarning(f"Rejected cursor: {e}")
            return {"error": str(e)}
        page, offset = state["stashdb_page"], state["offset"]
    else:
        page, offset = 1, 0

    search.load_library()
    counter = paging._FingerprintCounter(search.fingerprint_ids, search.wanted)
    result = paging._fill_page(
        search.fetch_page, search.qualifies, page_size, page, offset, plugin_settings,
        search.cursor_binding(), search.name,
        passed_over=counter if (search.fingerprint_ids and view == VIEW_MISSING) else None)
    first_page_failed = "error" in result and not result.get("partial")

    whisparr_configured, whisparr_map, whisparr_error = whisparr_client.whisparr_statuses(
        plugin_settings, search.url, lookup=not first_page_failed)

    scenes = []
    for scene in result["scenes"]:
        sid = scene.get("id")
        formatted = scene_format.format_scene(scene, sid)
        formatted["library_status"] = search.owned_status(scene)
        formatted["whisparr_status"] = whisparr_map.get(sid)
        formatted["in_whisparr"] = sid in whisparr_map
        scenes.append(formatted)

    return {
        "stashdb_name": search.name,
        "stashdb_url": search.url.replace("/graphql", ""),
        "is_stashdb": stash_client.is_stashdb_endpoint(search.url),
        "view": view,
        "total_on_stashdb": result["total_on_stashdb"],
        "missing_count_loaded": len(scenes),
        "cursor": result["next_cursor"],
        "has_more": result["next_cursor"] is not None,
        "is_complete": result["is_complete"],
        "missing_scenes": scenes,
        "whisparr_configured": whisparr_configured,
        "whisparr_search_on_add": whisparr_client.whisparr_search_on_add(plugin_settings),
        **({"whisparr_error": whisparr_error} if whisparr_error else {}),
        "filters_active": search.filters_active(),
        "active_filter_tag_ids": list(search.tag_ids),
        "unsupported_filters": search.unsupported,
        "excluded_tags_applied": bool(search.excluded) and not search.is_tpdb,
        **({"favorites_limited": search.favorites_limited,
            "favorites_query_limit": theporndb_api.MAX_BROWSE_QUERIES} if search.is_tpdb else {}),
        "cache_info": library._get_cache_info(search.url),
        "owned_by_fingerprint": counter.count,
        **search.fingerprint_fields,
        **{key: result[key] for key in paging.FETCH_FAILURE_KEYS if key in result},
    }


def search_entities(plugin_settings, entity_type, text, endpoint=None, limit=10):
    """Suggestions for the filter chips: performers, studios or tags matching `text`.

    Returns {"items": [...], "count": n} or {"error": ...}. ThePornDB has no such lookup.
    """
    if entity_type not in stashbox_api.ENTITY_QUERIES:
        return {"error": f"Unknown entity type: {entity_type}"}
    box, err = _pick_box(plugin_settings, endpoint)
    if err:
        return err
    if theporndb_api.is_theporndb(box["endpoint"]):
        return {"error": "ThePornDB can't suggest performers, studios or tags", "unsupported": True}
    text = (text or "").strip()[:MAX_TEXT]
    try:
        page = stashbox_api.query_entities(
            box["endpoint"], box.get("api_key", ""), entity_type, text=text or None,
            per_page=min(max(1, int(limit or 10)), 25), plugin_settings=plugin_settings)
    except stashbox_api.StashBoxAPIError as e:
        return {"error": paging._fetch_error_message(e, box.get("name", "StashDB"), 1),
                "auth_error": e.is_auth_error, "rate_limited": e.is_rate_limited}
    return {"items": page["items"], "count": page["count"]}


# ---- Performers, studios, tags ----------------------------------------------------------

GENDERS = ("MALE", "FEMALE", "TRANSGENDER_MALE", "TRANSGENDER_FEMALE", "INTERSEX", "NON_BINARY", "UNKNOWN")
ENTITIES_PER_PAGE_MAX = 100
MAX_PAGE = 100          # stash-box serves at most 100 pages of a query
BULK_BATCH_MAX = 25     # scenes per add_many_to_whisparr call


def _pick_image(images, portrait=False):
    """URL of the best image: a portrait one first for people, else a landscape one."""
    images = [i for i in (images or []) if isinstance(i, dict) and i.get("url")]
    for img in images:
        wide = (img.get("width") or 0) > (img.get("height") or 0)
        if wide != portrait:
            return img["url"]
    return images[0]["url"] if images else None


def format_entity(entity_type, raw):
    """A stash-box performer/studio/tag as the UI uses it: the fields as stash-box names
    them, plus `image` (best image URL) in place of `images`."""
    out = {key: value for key, value in raw.items() if key != "images"}
    out["image"] = _pick_image(raw.get("images"), portrait=entity_type == "performer")
    out["aliases"] = [a for a in (raw.get("aliases") or []) if isinstance(a, str)]
    if "urls" in raw:
        urls = []
        for u in raw.get("urls") or []:
            if isinstance(u, dict) and isinstance(u.get("url"), str) \
                    and u["url"].lower().startswith(("http://", "https://")):
                site = u.get("site") if isinstance(u.get("site"), dict) else {}
                urls.append({"url": u["url"], "site": site.get("name") or u["url"]})
        out["urls"] = urls
    return out


def _box_summary(box):
    url = box["endpoint"]
    return {"stashdb_name": box.get("name", "StashDB"), "stashdb_url": url.replace("/graphql", ""),
            "is_stashdb": stash_client.is_stashdb_endpoint(url)}


def _entity_box(plugin_settings, endpoint):
    """(box, error dict) for an entity page; ThePornDB has no entity queries."""
    box, err = _pick_box(plugin_settings, endpoint)
    if err:
        return None, err
    if theporndb_api.is_theporndb(box["endpoint"]):
        return None, {"error": "ThePornDB has no performer, studio or tag pages here", "unsupported": True}
    return box, None


def _entity_failure(e, box):
    return {"error": paging._fetch_error_message(e, box.get("name", "StashDB"), 1),
            "auth_error": e.is_auth_error, "rate_limited": e.is_rate_limited}


# local Stash: (query field, filter argument, filter type, result list) per entity type
_LOCAL_LOOKUP = {
    "performer": ("findPerformers", "performer_filter", "PerformerFilterType", "performers"),
    "studio": ("findStudios", "studio_filter", "StudioFilterType", "studios"),
    "tag": ("findTags", "tag_filter", "TagFilterType", "tags"),
}


def local_entity_ids(entity_type, endpoint, stash_ids):
    """Which stash-box performers/studios/tags are in the local Stash.

    One local GraphQL request with an aliased lookup per id (ids of one page, so tens).
    A marker is a nicety: any failure returns {} rather than failing the page.

    Returns {stash_id: local id} for the ids that are linked locally.
    """
    stash_ids = [s for s in dict.fromkeys(stash_ids or []) if isinstance(s, str) and s]
    spec = _LOCAL_LOOKUP.get(entity_type)
    if not stash_ids or not spec:
        return {}
    field, arg, filter_type, result_key = spec
    params = ["$endpoint: String!"] + [f"$s{i}: String!" for i in range(len(stash_ids))]
    lookups = [
        f"e{i}: {field}({arg}: {{stash_id_endpoint: {{endpoint: $endpoint, stash_id: $s{i}, "
        f"modifier: EQUALS}}}}, filter: {{per_page: 1}}) {{ {result_key} {{ id }} }}"
        for i in range(len(stash_ids))]
    query = f"query LocalLookup({', '.join(params)}) {{ {' '.join(lookups)} }}"
    variables = {"endpoint": endpoint, **{f"s{i}": sid for i, sid in enumerate(stash_ids)}}
    try:
        data = stash_client.stash_graphql(query, variables) or {}
    except Exception as e:  # noqa: BLE001 - the marker is optional
        log.LogWarning(f"Could not check which {entity_type}s are in your library: {e}")
        return {}
    found = {}
    for i, sid in enumerate(stash_ids):
        rows = ((data.get(f"e{i}") or {}).get(result_key)) or []
        if rows and isinstance(rows[0], dict) and rows[0].get("id") is not None:
            found[sid] = str(rows[0]["id"])
    return found


def browse_entities(plugin_settings, entity_type, endpoint=None, page=1, per_page=48, text=None,
                    sort=None, direction=None, gender=None, top_level=False, parent_id=None,
                    category_id=None):
    """One page of performers, studios or tags of a stash-box.

    Args:
        text: match on name or alias.
        sort, direction: as the stash-box offers them for that type (stashbox_api.ENTITY_QUERIES);
            an unknown sort falls back to the type's default.
        gender: performers only, one of GENDERS.
        top_level: studios only, leave out studios that have a parent.
        parent_id: studios only, the sub-studios of this studio.
        category_id: tags only.

    Returns:
        {items, count, page, has_more, stashdb_name, stashdb_url, is_stashdb} or {error}.
    """
    if entity_type not in stashbox_api.ENTITY_QUERIES:
        return {"error": f"Unknown entity type: {entity_type}"}
    box, err = _entity_box(plugin_settings, endpoint)
    if err:
        return err
    try:
        page = min(max(1, int(page or 1)), MAX_PAGE)
        per_page = min(max(1, int(per_page or 48)), ENTITIES_PER_PAGE_MAX)
    except (TypeError, ValueError):
        return {"error": "page and per_page must be numbers"}
    text = (text or "").strip()[:MAX_TEXT] or None

    extra = {}
    if entity_type == "performer" and gender in GENDERS:
        extra["gender"] = gender
    elif entity_type == "studio":
        parent_id = str(parent_id or "").strip()
        if parent_id:
            extra["parent"] = {"value": [parent_id], "modifier": "INCLUDES"}
        elif top_level:
            extra["has_parent"] = False
    elif entity_type == "tag" and str(category_id or "").strip():
        extra["category_id"] = str(category_id).strip()

    try:
        result = stashbox_api.query_entities(
            box["endpoint"], box.get("api_key", ""), entity_type, text=text, page=page,
            per_page=per_page, sort=sort, direction=direction, extra_input=extra,
            plugin_settings=plugin_settings)
    except stashbox_api.StashBoxAPIError as e:
        return _entity_failure(e, box)
    items = [format_entity(entity_type, i) for i in result["items"]]
    local = local_entity_ids(entity_type, box["endpoint"], [i.get("id") for i in items])
    for item in items:
        item["local_id"] = local.get(item.get("id"))
    return {
        "items": items,
        "count": result["count"], "page": page, "has_more": result["has_more"],
        **_box_summary(box),
    }


def get_entity(plugin_settings, entity_type, entity_id, endpoint=None):
    """A performer, studio or tag with its detail fields, for its page.

    Returns {entity, stashdb_name, stashdb_url, is_stashdb} or {error}.
    """
    if entity_type not in stashbox_api.ENTITY_DETAIL:
        return {"error": f"Unknown entity type: {entity_type}"}
    entity_id = str(entity_id or "").strip()
    if not entity_id:
        return {"error": "entity_id is required"}
    box, err = _entity_box(plugin_settings, endpoint)
    if err:
        return err
    try:
        raw = stashbox_api.find_entity(box["endpoint"], box.get("api_key", ""), entity_type,
                                       entity_id, plugin_settings=plugin_settings)
    except stashbox_api.StashBoxAPIError as e:
        return _entity_failure(e, box)
    if raw is None:
        return {"error": f"That {entity_type} was not found on {box.get('name', 'the stash-box')}"}
    entity = format_entity(entity_type, raw)
    entity["local_id"] = local_entity_ids(entity_type, box["endpoint"], [entity.get("id")]).get(entity.get("id"))
    return {"entity": entity, **_box_summary(box)}


def get_tag_categories(plugin_settings, endpoint=None):
    """Tag categories for the Tags page's filter: {categories: [{id, name, group}]} or {error}."""
    box, err = _entity_box(plugin_settings, endpoint)
    if err:
        return err
    try:
        categories = stashbox_api.query_tag_categories(
            box["endpoint"], box.get("api_key", ""), plugin_settings=plugin_settings)
    except stashbox_api.StashBoxAPIError as e:
        return _entity_failure(e, box)
    return {"categories": categories}


# ---- One scene's page -----------------------------------------------------------------

SCENE_IMAGES_MAX = 12


def local_scene_id(endpoint, stash_id):
    """The local Stash scene that carries this stash-box id, as a string, or None.

    A convenience link: any failure returns None.
    """
    query = ("query LocalScene($endpoint: String!, $stash_id: String!) { findScenes("
             "scene_filter: {stash_id_endpoint: {endpoint: $endpoint, stash_id: $stash_id, modifier: EQUALS}}, "
             "filter: {per_page: 1}) { scenes { id } } }")
    try:
        data = stash_client.stash_graphql(query, {"endpoint": endpoint, "stash_id": stash_id}) or {}
    except Exception as e:  # noqa: BLE001 - the link is optional
        log.LogWarning(f"Could not look the scene up in your library: {e}")
        return None
    rows = ((data.get("findScenes") or {}).get("scenes")) or []
    if rows and isinstance(rows[0], dict) and rows[0].get("id") is not None:
        return str(rows[0]["id"])
    return None


def summarize_fingerprints(fingerprints):
    """[{algorithm, count, submissions}] per algorithm: how many fingerprints the scene has and
    the most submissions any of them has (more submissions, more trustworthy)."""
    by_algo = {}
    for fp in fingerprints or []:
        if not isinstance(fp, dict) or not fp.get("algorithm"):
            continue
        row = by_algo.setdefault(str(fp["algorithm"]), {"algorithm": str(fp["algorithm"]),
                                                          "count": 0, "submissions": 0})
        row["count"] += 1
        row["submissions"] = max(row["submissions"], int(fp.get("submissions") or 0))
    return sorted(by_algo.values(), key=lambda r: r["algorithm"])


def format_scene_detail(raw):
    """A stash-box scene (stashbox_api.SCENE_DETAIL_FIELDS) as the scene page uses it."""
    scene = scene_format.format_scene(raw, raw.get("id"))
    images = [i for i in (raw.get("images") or []) if isinstance(i, dict) and i.get("url")]
    scene["images"] = [{"url": i["url"], "width": i.get("width"), "height": i.get("height")}
                       for i in images[:SCENE_IMAGES_MAX]]
    studio = raw.get("studio")
    if isinstance(studio, dict) and scene.get("studio"):
        parent = studio.get("parent")
        scene["studio"]["parent"] = ({"id": parent.get("id"), "name": parent.get("name")}
                                     if isinstance(parent, dict) and parent.get("id") else None)
    scene["tags"] = [
        {"id": t.get("id"), "name": t.get("name"),
         "category": (t.get("category") or {}).get("name") if isinstance(t.get("category"), dict) else None}
        for t in raw.get("tags") or [] if isinstance(t, dict) and t.get("id") and t.get("name")]
    scene["production_date"] = raw.get("production_date")
    scene["deleted"] = bool(raw.get("deleted"))
    scene["created"] = str(raw.get("created") or "")[:10] or None
    scene["updated"] = str(raw.get("updated") or "")[:10] or None
    scene["fingerprints"] = summarize_fingerprints(raw.get("fingerprints"))
    return scene


def get_scene(plugin_settings, scene_id, endpoint=None, refresh=False):
    """A scene with everything its page shows, plus where it stands in the library and Whisparr.

    Returns:
        {scene, library_status, local_id, whisparr: {configured, in_whisparr, status, error?},
         stashdb_name, stashdb_url, is_stashdb}, or {error}. Scene fields are those of
        format_scene_detail; the Whisparr status is at most a minute old (its cache) unless
        `refresh` asks Whisparr again.
        ThePornDB has no scene lookup here.
    """
    scene_id = str(scene_id or "").strip()
    if not scene_id:
        return {"error": "scene_id is required"}
    box, err = _pick_box(plugin_settings, endpoint)
    if err:
        return err
    box_url = box["endpoint"]
    if theporndb_api.is_theporndb(box_url):
        return {"error": "ThePornDB has no scene pages here", "unsupported": True}
    try:
        raw = stashbox_api.find_scene(box_url, box.get("api_key", ""), scene_id,
                                      plugin_settings=plugin_settings)
    except stashbox_api.StashBoxAPIError as e:
        return _entity_failure(e, box)
    if raw is None:
        return {"error": f"That scene was not found on {box.get('name', 'the stash-box')}"}
    scene = format_scene_detail(raw)
    sid = scene["stash_id"]

    local_ids = library.get_or_build_cache(box_url)
    fingerprint_ids, fingerprint_fields = fingerprints.fingerprint_ownership(box_url, plugin_settings, local_ids)
    if sid in local_ids:
        status = OWNED
    elif sid in fingerprint_ids:
        status = OWNED_FINGERPRINT
    else:
        status = NOT_OWNED

    configured, status_map, error = whisparr_client.whisparr_statuses(plugin_settings, box_url, refresh=refresh)
    whisparr = {"configured": configured, "in_whisparr": sid in status_map, "status": status_map.get(sid)}
    if error:
        whisparr["error"] = error

    return {
        "scene": scene,
        "library_status": status,
        "local_id": local_scene_id(box_url, sid) if status == OWNED else None,
        "whisparr": whisparr,
        "endpoint": box_url,
        **fingerprint_fields,
        **_box_summary(box),
    }


def get_whisparr_options(plugin_settings):
    """What a scene page offers when adding to Whisparr: its quality profiles and root folders,
    and the plugin's defaults for them and for Search on Add.

    Returns {configured, quality_profiles: [{id, name}], root_folders: [path],
    defaults: {quality_profile, root_folder, search_on_add}} or {error}.
    """
    url, key = whisparr_client.whisparr_credentials(plugin_settings)
    configured = bool(url and key)
    profile = plugin_settings.get("whisparrQualityProfile")
    try:
        profile = int(profile) if profile not in (None, "") else None
    except (TypeError, ValueError):
        profile = None
    out = {
        "configured": configured, "quality_profiles": [], "root_folders": [],
        "defaults": {"quality_profile": profile,
                     "root_folder": whisparr_client.whisparr_root_folder_setting(plugin_settings),
                     "search_on_add": whisparr_client.whisparr_search_on_add(plugin_settings)},
    }
    if not configured:
        return out
    try:
        roots = whisparr_client.whisparr_request(url, key, "rootfolder")
        profiles = whisparr_client.whisparr_request(url, key, "qualityprofile")
    except whisparr_client.WhisparrError as e:
        return {"error": str(e)}
    out["root_folders"] = [r["path"] for r in roots or [] if isinstance(r, dict) and r.get("path")]
    out["quality_profiles"] = [{"id": q.get("id"), "name": q.get("name")}
                               for q in profiles or [] if isinstance(q, dict) and q.get("id") is not None]
    return out


def add_many_to_whisparr(plugin_settings, items, endpoint=None):
    """Add up to BULK_BATCH_MAX scenes to Whisparr in one call (bulk send calls this in turn).

    Args:
        items: [{"stash_id", "title"}]; items past the cap are not touched (`skipped`).
    Returns:
        {results: [{stash_id, title, success, already_exists, search_triggered, error}],
         added, existing, failed, skipped}. "existing" scenes were in Whisparr already.
    """
    if not isinstance(items, list):
        return {"error": "items must be a list"}
    batch, skipped = items[:BULK_BATCH_MAX], max(0, len(items) - BULK_BATCH_MAX)
    results, added, existing, failed = [], 0, 0, 0
    for item in batch:
        item = item if isinstance(item, dict) else {}
        stash_id = str(item.get("stash_id") or "").strip()
        title = str(item.get("title") or "Unknown")
        if not stash_id:
            out = {"error": "stash_id is required"}
        else:
            out = ops_whisparr.add_to_whisparr(stash_id, title, plugin_settings, endpoint=endpoint)
        row = {"stash_id": stash_id, "title": title, "success": bool(out.get("success"))}
        if row["success"]:
            row["already_exists"] = bool(out.get("already_exists"))
            row["search_triggered"] = bool(out.get("search_triggered"))
            if out.get("search_error"):
                row["search_error"] = out["search_error"]
            if row["already_exists"]:
                existing += 1
            else:
                added += 1
        else:
            row["error"] = str(out.get("error") or "Unknown error")
            failed += 1
        results.append(row)
    return {"results": results, "added": added, "existing": existing, "failed": failed,
            "skipped": skipped}


def _empty_browse_result(stashdb_name, stashdb_url, plugin_settings, empty_filter_types):
    """Return empty result when a filter has no favorites."""
    return {
        "stashdb_name": stashdb_name,
        "stashdb_url": stashdb_url.replace("/graphql", ""),
        "total_on_stashdb": 0,
        "missing_count_loaded": 0,
        "cursor": None,
        "has_more": False,
        "is_complete": True,
        "missing_scenes": [],
        "whisparr_configured": bool(whisparr_client.whisparr_url_setting(plugin_settings) and
                                    plugin_settings.get("whisparrApiKey")),
        "filters_active": True,
        "excluded_tags_applied": False,
        "empty_filter_types": empty_filter_types
    }


def _default_endpoint(settings, endpoints):
    """The preferred stash-box (setting stashBoxEndpoint) when it is in the list, else the first."""
    preferred = (settings.get("stashBoxEndpoint") or "").strip()
    for ep in endpoints:
        if preferred and ep["endpoint"] == preferred:
            return preferred
    return endpoints[0]["endpoint"] if endpoints else None


def get_all_endpoints(settings):
    """Every configured stash-box and the default one (the source dropdown)."""
    endpoints = [{"endpoint": box["endpoint"], "name": box.get("name", box["endpoint"])}
                 for box in stash_client.get_stashbox_config()]
    return {"available_endpoints": endpoints, "default_endpoint": _default_endpoint(settings, endpoints)}


_LOCAL_ENTITY = {"performer": "get_local_performer", "studio": "get_local_studio", "tag": "get_local_tag"}


def get_endpoints(settings, entity_type, entity_id):
    """The stash-boxes a local performer/studio/tag is linked to (the 'Missing scenes' button)."""
    if not entity_id or not entity_type:
        return {"error": "entity_type and entity_id are required"}
    lookup = _LOCAL_ENTITY.get(entity_type)
    entity = getattr(stash_client, lookup)(entity_id) if lookup else None
    if not entity:
        return {"error": f"{entity_type.title()} not found: {entity_id}"}
    available = stash_client.get_available_endpoints_for_entity(entity.get("stash_ids", []))
    return {"entity_name": entity.get("name"), "available_endpoints": available,
            "default_endpoint": _default_endpoint(settings, available)}
