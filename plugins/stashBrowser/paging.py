"""Cursor and paging helpers shared by the browse operations."""

import json
import base64
import time

import log
import stashbox_api


def encode_cursor(state: dict) -> str:
    """Encode pagination state as a base64 cursor string."""
    json_str = json.dumps(state, separators=(',', ':'))
    return base64.urlsafe_b64encode(json_str.encode('utf-8')).decode('ascii')


def decode_cursor(cursor: str) -> dict | None:
    """Decode a base64 cursor string back to pagination state.

    Returns None if cursor is invalid, empty, or None.
    """
    if not cursor:
        return None
    try:
        json_str = base64.urlsafe_b64decode(cursor.encode('ascii')).decode('utf-8')
        return json.loads(json_str)
    except Exception:
        return None


class CursorError(ValueError):
    """A pagination cursor that can't be used for this request (message is for the UI)."""


_CURSOR_FIELD_LABELS = {
    "entity_type": "entity type",
    "entity_stash_id": "performer, studio or tag",
    "endpoint": "stash-box endpoint",
    "sort": "sort order",
    "direction": "sort direction",
    "filters": "set of filters",
}


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def parse_cursor(cursor, expected: dict) -> dict:
    """Decode a pagination cursor and check that it belongs to this request.

    Args:
        cursor: the cursor string the UI sent back
        expected: {field: value} the cursor must carry (entity, endpoint, ...)

    Returns:
        The cursor state, with int `stashdb_page` from 1 to MAX_STASHDB_PAGE and int
        `offset` >= 0.

    Raises:
        CursorError: unreadable, a bad page or offset, past the page limit, or made for
            another request.
    """
    state = decode_cursor(cursor)
    if not isinstance(state, dict):
        raise CursorError("Invalid pagination cursor (unreadable). Start a new search.")
    page, offset = state.get("stashdb_page"), state.get("offset")
    if not (_is_int(page) and page >= 1 and _is_int(offset) and offset >= 0):
        raise CursorError("Invalid pagination cursor (page and offset must be whole numbers). "
                          "Start a new search.")
    if page > MAX_STASHDB_PAGE:
        raise CursorError(f"This search reached the stash-box's page limit ({MAX_STASHDB_PAGE} pages "
                          f"of 100 scenes), so later scenes can't be listed. Narrow it with a "
                          f"favorites filter or another sort order.")
    for key in ("sort", "direction"):
        if key in state and not isinstance(state[key], str):
            raise CursorError(f"Invalid pagination cursor (bad {key}). Start a new search.")
    for key, want in expected.items():
        if state.get(key) != want:
            label = _CURSOR_FIELD_LABELS.get(key, key)
            raise CursorError(f"This pagination cursor is for a different {label}. Start a new search.")
    return state


# Safety limits
MAX_PAGES_PER_REQUEST = 50  # Max StashDB pages to fetch in one request


MAX_STASHDB_PAGE = 1000  # Absolute limit (100,000 scenes)


PAGE_SIZE_MAX = 100


PAGE_SIZE_DEFAULT = 50


def scene_has_excluded_tags(scene, excluded_tag_ids):
    """Check if a scene has any excluded tags.

    Args:
        scene: Scene object from StashDB
        excluded_tag_ids: Set of tag stash_ids to exclude, or None/empty if not filtering

    Returns:
        True if scene has at least one excluded tag (should be filtered out)
    """
    if not excluded_tag_ids:
        return False

    scene_tag_ids = {t.get("id") for t in scene.get("tags", []) if t.get("id")}
    return bool(scene_tag_ids & excluded_tag_ids)


# Keys a fill result carries after a stash-box failure; the responses pass them through.
FETCH_FAILURE_KEYS = ("error", "partial", "auth_error", "rate_limited", "retry_after")


def _fetch_error_message(error, box_name, page):
    """A message for the UI naming the box and saying what to do."""
    if error.is_auth_error:
        return (f"{box_name} refused the request ({error}). Check the {box_name} API key in "
                f"Settings > Metadata Providers > Stash-box Endpoints.")
    if error.is_rate_limited:
        return (f"{box_name} is rate limiting requests ({error}). Retry later, "
                f"or raise the Request Delay plugin setting.")
    return f"{box_name} request for page {page} failed: {error}"


def _fill_page(fetch_page, qualifies, page_size, start_page, start_offset,
               plugin_settings, cursor_state, box_name, passed_over=None):
    """Fetch stash-box pages from (start_page, start_offset) until page_size scenes qualify.

    Shared by the missing-scenes and browse views.

    Args:
        fetch_page: fetch_page(page) -> {"scenes", "count", "has_more"}. It raises
            StashBoxAPIError on a failure; a None result (ThePornDB's functions) is a
            failed page too.
        qualifies: qualifies(scene) -> True when the scene belongs in the results.
        page_size: how many qualifying scenes fill the page.
        start_page, start_offset: where to start (from the cursor).
        plugin_settings: for `stashbox_request_delay`, slept between pages.
        cursor_state: the fields every cursor from this request carries (sort, endpoint...).
        box_name: the stash-box's name, for error messages.
        passed_over: optional passed_over(scene), called once for each scene this request
            skips for good (didn't qualify, and the next cursor starts after it).

    Stops at a full page, the last stash-box page, MAX_PAGES_PER_REQUEST pages
    (with a cursor to carry on), MAX_STASHDB_PAGE (with a cursor, which parse_cursor
    turns into a "page limit" error), or a failed page.

    Returns:
        dict with scenes, total_on_stashdb (None when no page was fetched), next_cursor
        (None when nothing is left to fetch), is_complete and stashdb_pages_fetched.
        After a failure it also has error, partial, auth_error, rate_limited and, when
        known, retry_after. partial is True when pages were fetched before the failure;
        next_cursor then resumes at the failed page. A failed first page gives no cursor.
    """
    request_delay = stashbox_api.get_config(plugin_settings, "request_delay")
    collected = []
    total_on_stashdb = None
    pages_fetched = 0
    page, offset = start_page, start_offset
    is_complete = False
    resume = None  # (page, offset) the next request starts from
    failure = None

    while True:
        if page > MAX_STASHDB_PAGE:
            # The cursor goes on, so the next request says the limit was reached
            log.LogWarning(f"Reached the stash-box page limit ({MAX_STASHDB_PAGE}); stopping")
            if pages_fetched:
                resume = (page, offset)
            break
        if pages_fetched >= MAX_PAGES_PER_REQUEST:
            log.LogInfo(f"Checked {pages_fetched} {box_name} pages without filling the page; "
                        f"the cursor continues from page {page}")
            resume = (page, offset)
            break
        if pages_fetched and request_delay > 0:
            time.sleep(request_delay)

        try:
            result = fetch_page(page)
            if result is None:
                raise stashbox_api.StashBoxAPIError("no response (see the Stash log for the cause)")
        except stashbox_api.StashBoxAPIError as e:
            log.LogWarning(f"{box_name} page {page} failed: {e}")
            failure = e
            if pages_fetched:
                resume = (page, offset)
            break

        pages_fetched += 1
        total_on_stashdb = result.get("count") or 0
        scenes = result.get("scenes") or []
        if not scenes:
            is_complete = True
            break

        filled_at = None
        for i in range(offset, len(scenes)):
            if qualifies(scenes[i]):
                collected.append(scenes[i])
                if len(collected) >= page_size:
                    filled_at = i
                    break
            elif passed_over:
                passed_over(scenes[i])

        if filled_at is not None:
            # Resume after the last scene taken, unless nothing after it can qualify:
            # then a "Load more" would only come back empty.
            rest = scenes[filled_at + 1:]
            if any(qualifies(scene) for scene in rest):
                resume = (page, filled_at + 1)
            else:
                if passed_over:
                    for scene in rest:
                        passed_over(scene)
                if result.get("has_more"):
                    resume = (page + 1, 0)
                else:
                    is_complete = True
            break

        if not result.get("has_more"):
            is_complete = True
            break
        page += 1
        offset = 0

    next_cursor = None
    if resume is not None:
        next_cursor = encode_cursor({"stashdb_page": resume[0], "offset": resume[1], **cursor_state})

    out = {
        "scenes": collected,
        "total_on_stashdb": total_on_stashdb,
        "next_cursor": next_cursor,
        "is_complete": is_complete,
        "stashdb_pages_fetched": pages_fetched,
    }
    if failure is not None:
        out["error"] = _fetch_error_message(failure, box_name, page)
        out["partial"] = pages_fetched > 0
        out["auth_error"] = failure.is_auth_error
        out["rate_limited"] = failure.is_rate_limited
        if failure.retry_after is not None:
            out["retry_after"] = failure.retry_after
    return out


class _FingerprintCounter:
    """passed_over for _fill_page: counts the wanted scenes left out only because the
    fingerprint index owns them."""

    def __init__(self, fingerprint_ids, wanted):
        self.fingerprint_ids = fingerprint_ids
        self.wanted = wanted
        self.seen = set()

    def __call__(self, scene):
        scene_id = scene.get("id")
        if scene_id in self.fingerprint_ids and self.wanted(scene):
            self.seen.add(scene_id)

    @property
    def count(self):
        return len(self.seen)
