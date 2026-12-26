# Stash Browser

Browse StashDB (and any other stash-box configured in Stash, plus ThePornDB) from inside Stash, see which scenes you
already have, and send the ones you don't to Whisparr v3. A fork of carrotwaxr's
[missingScenes](https://github.com/carrotwaxr/stash-plugins) plugin (MIT).

Open it at `/plugins/stash-browser` in Stash (the plugin also adds buttons to Stash's own pages).

## What it does

- **Scenes**: filter by text, performers, studios, tags (any/all, exclude), date range and favorites; show everything or only
  scenes you are missing. Each card shows its status: in your library (by stash ID or fingerprint), in Whisparr (monitored,
  queued, downloading, stalled, downloaded) or missing.
- **Performers, Studios, Tags**: browse and filter; each has a page with its scenes. Items you already have are marked, and
  the performer/studio/tag pages of Stash itself get a **Missing scenes** button that opens that page here, showing only the
  scenes you don't have yet.
- **Scene page**: images, studio, performers, tags, links, fingerprints, and the Whisparr panel (choose quality profile and
  root folder, add; or see its progress, cancel, unmonitor, delete).
- **Send to Whisparr**: one scene, the ticked cards, or **Send all missing** for the current filter (asks for confirmation, shows
  progress, can be cancelled, safe to re-run).
- **Downloads**: what Whisparr is downloading, queued or has stalled, refreshed every 20 seconds.
- **Scraper**: search a community scene scraper installed in Stash (Settings > Metadata Providers > Available Scrapers; it must
  support searching by title) and look the result up on the stash-box with **Find on ...**. Scraped scenes have no stash-box ID,
  so they can't be sent to Whisparr directly.
- Whisparr only knows StashDB IDs, so a scene from another stash-box (JAVStash, FansDB...) can't be sent as it is. Its scene page
  has **Find on StashDB**: it looks for the same scene on StashDB by file fingerprint and studio code (an exact match shows the
  send form right there), or by title, date, length and performers (similar scenes: press **View** to compare it with yours in a
  dialog, without leaving the page, and send from there). A scene that isn't on StashDB can't be sent.

## Install

In Stash, open Settings > Plugins > Available Plugins, expand **Community (stable)**, tick **Stash Browser** and press
**Install**. To install by hand, copy this folder to `<Stash config>/plugins/stashBrowser/`, then Settings > Plugins >
Reload plugins.

Requirements: Stash v0.32 (the version it is developed against), Python 3.10 or newer where Stash runs (the official Docker
image has it; no pip packages needed), and at least one stash-box under Settings > Metadata Providers. Whisparr v3 is
optional.

Do not run it next to the original `missingScenes` plugin (both hook `Scene.Update.Post`). The plugin keeps its state in
`<Stash config>/plugin_data/stashBrowser/`.

## Settings (Settings > Plugins)

| Setting | Meaning |
|---|---|
| Default Stash-Box Endpoint | The source selected first; empty uses the first configured stash-box |
| Whisparr URL / API Key | Whisparr v3 (include the URL base if set); leave empty to turn Whisparr off |
| Whisparr Quality Profile ID / Root Folder | Defaults for adding scenes (the scene page lets you choose per scene) |
| Whisparr: Skip TLS Verification | Only for an HTTPS Whisparr with a self-signed certificate |
| Search on Add | Start a search when adding (off: scenes are only added and monitored) |
| Request Delay / Max Retries | Pause between stash-box requests and retries on 429/5xx (defaults 0.5 s, 3) |
| Answer Cache (seconds) | How long stash-box answers are kept on disk so paging back and forth doesn't call the stash-box again (default 300; 0 turns it off) |
| Excluded Tags | Stash-box tag IDs hidden from every result |
| Favorite Limit | Most favorites used per type for the favorites filters (default 100) |
| Ignore Fingerprint Matches | Count only scenes linked by stash ID as owned |

## Tasks and hooks

- **Build Fingerprint Index**: looks up your scenes that have no stash ID for a stash-box (untagged, or tagged on another box)
  by phash/oshash/md5, so the scenes they match count as owned. Later runs only look up new or changed scenes.
- **Test Whisparr Connection**: checks the URL, API key, version, root folder and quality profile and logs what is wrong.
- Hooks keep the local indexes current when a scene's stash IDs change or a scene is deleted.

## When something goes wrong

- **429 / rate limited**: the plugin waits for `Retry-After`, retries up to Max Retries, then reports it; raise Request Delay if it happens often.
- **API key refused**: the page says to check the stash-box's key in Stash.
- **Whisparr down or not set up**: cards still show, just without a Whisparr status; run Test Whisparr Connection.
- No stash-box configured: the page says where to add one (Settings > Metadata Providers > Stash-box Endpoints).
- Cancel and delete in Whisparr need a second click; delete does not remove downloaded files.

Vietnamese version: [README.vi.md](README.vi.md). Source code, issues and developer docs:
[github.com/tamvcspk/stash-browser](https://github.com/tamvcspk/stash-browser).
