"""Turns a stash-box scene into the dict the UI renders."""

import urllib.request
import urllib.parse
import urllib.error



def format_scene(scene, stash_id):
    """Format a StashDB scene for the frontend."""
    # Get the best image (prefer landscape for thumbnails)
    images = [i for i in (scene.get("images") or []) if isinstance(i, dict)]
    thumbnail = None
    if images:
        # Try to find a landscape image first
        for img in images:
            if (img.get("width") or 0) > (img.get("height") or 0):
                thumbnail = img.get("url")
                break
        if not thumbnail:
            thumbnail = images[0].get("url")

    # Format performers
    performers = []
    for perf in scene.get("performers") or []:
        if not isinstance(perf, dict):
            continue
        p = perf.get("performer") or {}
        performers.append({
            "id": p.get("id"),
            "name": p.get("name"),
            "disambiguation": p.get("disambiguation"),
            "gender": p.get("gender"),
            "as": perf.get("as")
        })

    # Get studio
    studio = scene.get("studio")
    studio_info = None
    if studio:
        studio_info = {
            "id": studio.get("id"),
            "name": studio.get("name")
        }

    # Get primary URL
    urls = []
    for u in scene.get("urls") or []:
        if not isinstance(u, dict) or not u.get("url"):
            continue
        site = (u.get("site") or {}).get("name") if isinstance(u.get("site"), dict) else None
        urls.append({"url": u["url"], "site": site or (urllib.parse.urlparse(u["url"]).hostname or u["url"])})
    primary_url = urls[0]["url"] if urls else None

    # Format tags
    tags = [
        {"id": t.get("id"), "name": t.get("name")}
        for t in scene.get("tags", [])
        if t.get("id") and t.get("name")
    ]

    return {
        "stash_id": stash_id,
        "title": scene.get("title") or "Unknown Title",
        "details": scene.get("details"),
        "release_date": scene.get("release_date"),
        "duration": scene.get("duration"),
        "code": scene.get("code"),
        "director": scene.get("director"),
        "thumbnail": thumbnail,
        "studio": studio_info,
        "performers": performers,
        "tags": tags,
        "url": primary_url,
        "urls": urls,
    }
