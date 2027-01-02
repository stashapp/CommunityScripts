"""Scraper tab: Stash's community scene scrapers, searched by name.

A scraped scene has no stash-box ID, so nothing here goes to Whisparr; the UI only helps the
user find the matching scene on a stash-box. Scrapers run inside Stash (`scrapeSingleScene`)
and fetch web pages, so a search can be slow and is never cached.
"""

import urllib.parse

import log
import stash_client

MAX_QUERY = 200
MAX_RESULTS = 25
SCRAPE_TIMEOUT = 120  # seconds; a scraper loads pages from the site it scrapes

LIST_SCRAPERS = """
query ListSceneScrapers {
  listScrapers(types: [SCENE]) { id name scene { supported_scrapes } }
}
"""

SCRAPE_SCENES = """
query ScrapeScenes($source: ScraperSourceInput!, $input: ScrapeSingleSceneInput!) {
  scrapeSingleScene(source: $source, input: $input) {
    title code details date duration image urls remote_site_id
    studio { name }
    performers { name }
    tags { name }
  }
}
"""


def _web_url(value):
    """The URL when it is http(s), else None: a scraper is third-party code and its links get opened."""
    text = str(value or "").strip()
    return text if text.lower().startswith(("http://", "https://")) else None


def _image(value):
    """An http(s) or inline image URL, else None."""
    text = str(value or "").strip()
    return text if _web_url(text) or text.lower().startswith("data:image/") else None


def _names(items):
    """Distinct non-empty names from a list of {name} dicts, in order."""
    names = []
    for item in items or []:
        name = str((item or {}).get("name") or "").strip() if isinstance(item, dict) else ""
        if name and name not in names:
            names.append(name)
    return names


def _format_scene(scene):
    urls = []
    for raw in scene.get("urls") or []:
        url = _web_url(raw)
        if url and not any(u["url"] == url for u in urls):
            urls.append({"url": url, "site": urllib.parse.urlparse(url).hostname or url})
    studio = scene.get("studio")
    return {
        "title": str(scene.get("title") or "").strip() or None,
        "code": scene.get("code") or None,
        "details": scene.get("details") or None,
        "release_date": scene.get("date") or None,
        "duration": scene.get("duration") if isinstance(scene.get("duration"), int) else None,
        "thumbnail": _image(scene.get("image")),
        "studio": (studio.get("name") or None) if isinstance(studio, dict) else None,
        "performers": _names(scene.get("performers")),
        "tags": _names(scene.get("tags")),
        "remote_site_id": scene.get("remote_site_id") or None,
        "urls": urls,
    }


def list_scene_scrapers():
    """The installed scene scrapers that can search by name: {scrapers: [{id, name}]}, by name."""
    try:
        data = stash_client.stash_graphql(LIST_SCRAPERS, strict=True)
    except Exception as e:
        return {"error": f"Could not read the scrapers from Stash: {e}"}
    scrapers = []
    for scraper in (data or {}).get("listScrapers") or []:
        supported = ((scraper or {}).get("scene") or {}).get("supported_scrapes") or []
        if "NAME" in supported and scraper.get("id"):
            scrapers.append({"id": str(scraper["id"]), "name": scraper.get("name") or str(scraper["id"])})
    scrapers.sort(key=lambda s: s["name"].lower())
    return {"scrapers": scrapers}


def scrape_scenes(scraper_id, query):
    """Scenes a scraper finds for a title: {scraper_id, query, scenes, truncated}."""
    scraper_id = str(scraper_id or "").strip()
    text = " ".join(str(query or "").split())[:MAX_QUERY]
    if not scraper_id:
        return {"error": "Choose a scraper"}
    if not text:
        return {"error": "Type a scene title to search for"}
    try:
        data = stash_client.stash_graphql(
            SCRAPE_SCENES, {"source": {"scraper_id": scraper_id}, "input": {"query": text}},
            timeout=SCRAPE_TIMEOUT, strict=True)
    except Exception as e:
        log.LogWarning(f"Scraper {scraper_id} failed for {text!r}: {e}")
        return {"error": f"The scraper failed: {e}"}
    found = [s for s in (data or {}).get("scrapeSingleScene") or [] if isinstance(s, dict)]
    return {
        "scraper_id": scraper_id,
        "query": text,
        "scenes": [_format_scene(s) for s in found[:MAX_RESULTS]],
        "truncated": len(found) > MAX_RESULTS,
    }
