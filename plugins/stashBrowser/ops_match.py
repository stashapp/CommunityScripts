"""Find a scene of another stash-box on StashDB, so it can be sent to Whisparr.

Whisparr v3 only knows StashDB ids, so a scene from FansDB, JAVStash, PMVStash... can't be sent as
it is. This looks for the same scene on StashDB:

- exact: the same file fingerprint, or the same studio code. Safe enough to offer "Send".
- similar: found by title, date, length and performers. The UI shows why each looks alike and lets
  the user open it and decide; nothing here guesses on the user's behalf.
"""

import datetime
import difflib
import re

import fingerprints
import library
import log
import ops_browse
import scene_format
import stash_client
import stashbox_api
import theporndb_api
import whisparr_client

MAX_CANDIDATES = 8        # similar scenes offered
MIN_SCORE = 3.0           # below this a scene is not similar enough to offer
MAX_FINGERPRINTS = 20     # of the source scene's fingerprints, the most submitted ones are asked
MAX_FINGERPRINT_SCENES = 5
SEARCH_PER_PAGE = 25
MAX_TITLE_QUERY = 150
MIN_CODE_LENGTH = 4       # shorter codes ("1", "A2") match too many unrelated scenes
FINGERPRINT_ALGORITHMS = ("MD5", "OSHASH", "PHASH")
SUMMARY_PERFORMERS = 4

_NOT_WORD = re.compile(r"[\W_]+")


def _words(text):
    """Lower-cased words of a text, for comparing titles and names across stash-boxes."""
    return _NOT_WORD.sub(" ", str(text or "").casefold()).strip()


def _code_key(code):
    return _NOT_WORD.sub("", str(code or "").casefold())


def _similar(a, b):
    """0..1: how alike two texts are (0 when either is empty)."""
    a, b = _words(a), _words(b)
    return difflib.SequenceMatcher(None, a, b).ratio() if a and b else 0.0


def _days_apart(a, b):
    """Whole days between two YYYY-MM-DD dates, or None when either isn't one."""
    try:
        return abs((datetime.date.fromisoformat(str(a)[:10]) - datetime.date.fromisoformat(str(b)[:10])).days)
    except ValueError:
        return None


def _performer_names(scene):
    names = set()
    for p in scene.get("performers") or []:
        name = _words(p.get("name")) if isinstance(p, dict) else ""
        if name:
            names.add(name)
    return names


def same_code(source, candidate):
    """Whether both scenes carry the same studio code (case and punctuation ignored)."""
    a, b = _code_key(source.get("code")), _code_key(candidate.get("code"))
    return len(a) >= MIN_CODE_LENGTH and a == b


def score_match(source, candidate):
    """How likely two format_scene dicts are the same scene: (score, [reason]).

    Reasons are what the UI shows next to the scene, so the user can judge for themselves.
    """
    score, reasons = 0.0, []

    days = _days_apart(source.get("release_date"), candidate.get("release_date"))
    if days == 0:
        score += 3
        reasons.append("Same release date")
    elif days is not None and days <= 3:
        score += 1
        reasons.append(f"Release dates {days} day{'s' if days != 1 else ''} apart")

    similarity = _similar(source.get("title"), candidate.get("title"))
    if similarity >= 0.5:
        score += similarity * 4
        reasons.append(f"Title {round(similarity * 100)}% alike")

    a, b = source.get("duration") or 0, candidate.get("duration") or 0
    if a > 0 and b > 0:
        diff, longest = abs(a - b), max(a, b)
        if diff <= max(10, longest * 0.02):
            score += 2
            reasons.append("Same length" if diff == 0 else f"Length within {diff} s")
        elif diff <= longest * 0.05:
            score += 1
            reasons.append(f"Length within {diff} s")

    shared = len(_performer_names(source) & _performer_names(candidate))
    if shared:
        score += min(shared, 3)
        reasons.append(f"{shared} shared performer{'s' if shared != 1 else ''}")

    studio_a = (source.get("studio") or {}).get("name")
    studio_b = (candidate.get("studio") or {}).get("name")
    if _similar(studio_a, studio_b) >= 0.8:
        score += 1
        reasons.append("Same studio")

    return round(score, 1), reasons


def _summary(scene):
    """What the match list shows of a StashDB scene."""
    studio = scene.get("studio")
    names = [p.get("name") for p in scene.get("performers") or [] if isinstance(p, dict) and p.get("name")]
    return {
        "stash_id": scene["stash_id"], "title": scene["title"], "release_date": scene.get("release_date"),
        "duration": scene.get("duration"), "code": scene.get("code"), "thumbnail": scene.get("thumbnail"),
        "studio": {"name": studio["name"]} if studio and studio.get("name") else None,
        "performers": names[:SUMMARY_PERFORMERS],
    }


def _stashdb_box():
    for box in stash_client.get_stashbox_config() or []:
        if stash_client.is_stashdb_endpoint(box.get("endpoint", "")):
            return box
    return None


def _fingerprint_inputs(raw):
    """The source scene's fingerprints as stash-box takes them, the most submitted first."""
    rows = [fp for fp in raw.get("fingerprints") or []
            if isinstance(fp, dict) and fp.get("hash") and str(fp.get("algorithm")).upper() in FINGERPRINT_ALGORITHMS]
    rows.sort(key=lambda fp: -(fp.get("submissions") or 0))
    return [{"hash": fp["hash"], "algorithm": str(fp["algorithm"]).upper()} for fp in rows[:MAX_FINGERPRINTS]]


def _gather(plugin_settings, target, raw, source):
    """The StashDB scenes that might be the source scene: ({id: {scene, fingerprint}}, [errors]).

    A query that fails is skipped and reported, so one flaky call doesn't lose the others.
    """
    url, key = target["endpoint"], target.get("api_key", "")
    found, errors = {}, []

    def add(stashdb_scene, fingerprint=False):
        sid = stashdb_scene.get("id")
        if sid:
            entry = found.setdefault(sid, {"scene": stashdb_scene, "fingerprint": False})
            entry["fingerprint"] = entry["fingerprint"] or fingerprint

    def attempt(call):
        try:
            return call()
        except stashbox_api.StashBoxAPIError as e:
            log.LogWarning(f"StashDB match lookup: {e}")
            errors.append(e)
            return None

    inputs = _fingerprint_inputs(raw)
    if inputs:
        groups = attempt(lambda: stashbox_api.find_scenes_by_fingerprints(
            url, key, [inputs], plugin_settings=plugin_settings))
        for hit in (groups[0] if groups else [])[:MAX_FINGERPRINT_SCENES]:
            full = attempt(lambda: stashbox_api.find_scene(url, key, hit["id"], plugin_settings=plugin_settings))
            if full:
                add(full, fingerprint=True)

    def search(**kwargs):
        page = attempt(lambda: stashbox_api.query_scenes_search(
            url, key, per_page=SEARCH_PER_PAGE, plugin_settings=plugin_settings, **kwargs))
        for hit in (page or {}).get("scenes", []):
            add(hit)

    title = str(source.get("title") or "").strip()[:MAX_TITLE_QUERY]
    code = str(source.get("code") or "").strip()
    date = str(source.get("release_date") or "")[:10]
    if len(_code_key(code)) >= MIN_CODE_LENGTH:
        search(text=code)
    if title and date:
        search(text=title, date_criterion={"value": date, "modifier": "EQUALS"})
    if title:
        search(text=title)
    return found, errors


def _rank(source, found):
    """(exact, similar): the scenes that are the same by fingerprint or code, and those that look alike."""
    exact, similar = [], []
    for sid, entry in found.items():
        if entry["scene"].get("deleted"):
            continue
        scene = scene_format.format_scene(entry["scene"], sid)
        score, reasons = score_match(source, scene)
        if entry["fingerprint"]:
            how = "fingerprint"
            reasons.insert(0, "Same file fingerprint")
        elif same_code(source, scene):
            how = "code"
            reasons.insert(0, f"Same code ({scene['code']})")
        else:
            how = None
        item = {"scene": _summary(scene), "match": how or "similar", "score": score, "reasons": reasons}
        if how:
            exact.append(item)
        elif score >= MIN_SCORE:
            similar.append(item)
    exact.sort(key=lambda i: (i["match"] != "fingerprint", -i["score"]))
    similar.sort(key=lambda i: -i["score"])
    return exact, similar[:MAX_CANDIDATES]


def _attach_status(items, plugin_settings, target, refresh):
    """Add where each StashDB scene stands in the library and Whisparr; returns the Whisparr summary."""
    url = target["endpoint"]
    local_ids = library.get_or_build_cache(url)
    fingerprint_ids, _ = fingerprints.fingerprint_ownership(url, plugin_settings, local_ids)
    configured, status_map, error = whisparr_client.whisparr_statuses(plugin_settings, url, refresh=refresh)
    for item in items:
        sid = item["scene"]["stash_id"]
        item["library_status"] = (ops_browse.OWNED if sid in local_ids
                                  else ops_browse.OWNED_FINGERPRINT if sid in fingerprint_ids
                                  else ops_browse.NOT_OWNED)
        item["in_whisparr"] = sid in status_map
        item["whisparr_status"] = status_map.get(sid)
    whisparr = {"configured": configured}
    if error:
        whisparr["error"] = error
    return whisparr


def find_stashdb_matches(plugin_settings, scene_id, endpoint=None, refresh=False):
    """Look for a scene of another stash-box on StashDB.

    Args:
        scene_id, endpoint: the scene and the stash-box it is from (not StashDB, not ThePornDB).
        refresh: ask Whisparr for the statuses now instead of its one-minute cache.

    Returns:
        {source, endpoint, stashdb_name, stashdb_url, exact, candidates, whisparr: {configured, error?},
         partial_error?} or {error}. `source` is the scene as get_scene shows it. `exact` are StashDB
         scenes with the same fingerprint or code; `candidates` are the similar ones, best first. Each is
         {scene, match: fingerprint|code|similar, score, reasons, library_status, in_whisparr,
         whisparr_status}. partial_error says some lookups failed and the list may be short.
    """
    scene_id = str(scene_id or "").strip()
    if not scene_id:
        return {"error": "scene_id is required"}
    box, err = ops_browse._pick_box(plugin_settings, endpoint)
    if err:
        return err
    box_url = box["endpoint"]
    if theporndb_api.is_theporndb(box_url):
        return {"error": "ThePornDB has no scene pages here", "unsupported": True}
    if stash_client.is_stashdb_endpoint(box_url):
        return {"error": "This scene is already on StashDB."}
    target = _stashdb_box()
    if target is None:
        return {"error": "StashDB is not set up in Stash (Settings > Metadata Providers), "
                         "so there is nothing to look the scene up in."}

    try:
        raw = stashbox_api.find_scene(box_url, box.get("api_key", ""), scene_id, plugin_settings=plugin_settings)
    except stashbox_api.StashBoxAPIError as e:
        return ops_browse._entity_failure(e, box)
    if raw is None:
        return {"error": f"That scene was not found on {box.get('name', 'the stash-box')}"}
    source = ops_browse.format_scene_detail(raw)

    found, errors = _gather(plugin_settings, target, raw, source)
    if errors and not found:
        return ops_browse._entity_failure(errors[0], target)
    exact, similar = _rank(source, found)
    whisparr = _attach_status(exact + similar, plugin_settings, target, refresh) if (exact or similar) \
        else {"configured": bool(all(whisparr_client.whisparr_credentials(plugin_settings)))}

    out = {
        "source": source, "endpoint": target["endpoint"],
        "stashdb_name": target.get("name", "StashDB"), "stashdb_url": target["endpoint"].replace("/graphql", ""),
        "exact": exact, "candidates": similar, "whisparr": whisparr,
    }
    if errors:
        out["partial_error"] = ops_browse._entity_failure(errors[0], target)["error"]
    return out
