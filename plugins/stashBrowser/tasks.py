"""Stash task entry points (Settings > Tasks)."""


import log
import whisparr_client


def test_whisparr_connection(settings):
    """Check the Whisparr settings against the real service.

    Returns {ok, app, version, url, root_folders, quality_profiles, problems}. `ok` is true only
    when `problems` is empty. `url` is the normalized base URL (never the API key).
    """
    settings = settings or {}
    raw_url = str(settings.get("whisparrUrl") or "").strip()
    api_key = str(settings.get("whisparrApiKey") or "").strip()
    result = {"ok": False, "app": None, "version": None, "url": whisparr_client.normalize_whisparr_url(raw_url),
              "root_folders": [], "quality_profiles": [], "problems": []}
    problems = result["problems"]

    if not raw_url:
        problems.append("Whisparr URL is empty. Set it in the plugin settings.")
    if not api_key:
        problems.append("Whisparr API Key is empty. Set it in the plugin settings.")
    if problems:
        return result
    url = result["url"]

    try:
        status = whisparr_client.whisparr_request(url, api_key, "system/status")
    except whisparr_client.WhisparrError as e:
        if e.status == 401:
            problems.append("API key rejected (HTTP 401). Copy it from Whisparr Settings > General > Security.")
        elif e.status == 404:
            problems.append(f"Not found at {url}/api/v3 (HTTP 404); check URL Base and include it in the "
                            "Whisparr URL if Whisparr uses one.")
        elif e.tls == "certificate":
            problems.append(f"Whisparr's certificate at {url} can't be verified (self-signed?). Turn on "
                            "'Whisparr: Skip TLS Verification' (whisparrSkipTlsVerify) in the plugin "
                            "settings, or give Whisparr a certificate Stash trusts.")
        elif e.tls == "handshake":
            problems.append(f"The TLS handshake with {url} failed. If Whisparr doesn't serve HTTPS on this "
                            "port, change the Whisparr URL to http://.")
        elif e.status is None and e.body:
            problems.append(f"{url} is the wrong service: it did not answer with JSON. Use the address "
                            "of Whisparr itself.")
        elif e.status is None:
            problems.append(f"Can't reach Whisparr at {url}. Check the address, port and that Whisparr is running.")
        else:
            problems.append(f"Whisparr answered HTTP {e.status} at {url}.")
        return result

    if not isinstance(status, dict):
        problems.append(f"{url} is the wrong service: unexpected answer from system/status.")
        return result
    app = str(status.get("appName") or "")
    result["app"] = app or None
    result["version"] = status.get("version")
    if app and app.lower() != "whisparr":
        problems.append(f"{url} is the wrong service: it is {app}, not Whisparr.")
        return result
    if str(result["version"] or "").startswith("2."):
        problems.append(f"Whisparr v3 is required; this is v{result['version']}. Use the v3 (eros) image.")

    try:
        roots = whisparr_client.whisparr_request(url, api_key, "rootfolder")
        profiles = whisparr_client.whisparr_request(url, api_key, "qualityprofile")
    except whisparr_client.WhisparrError as e:
        problems.append(str(e))
        return result
    result["root_folders"] = [r.get("path") for r in roots or [] if isinstance(r, dict) and r.get("path")]
    result["quality_profiles"] = [{"id": q.get("id"), "name": q.get("name")}
                                  for q in profiles or [] if isinstance(q, dict)]

    root = whisparr_client.whisparr_root_folder_setting(settings)
    if root and root not in result["root_folders"]:
        problems.append(f"Root folder '{root}' is not in Whisparr. Valid: "
                        f"{', '.join(result['root_folders']) or 'none configured'}.")
    profile = settings.get("whisparrQualityProfile")
    if profile not in (None, ""):
        try:
            profile_id = int(profile)
        except (TypeError, ValueError):
            profile_id = None
        if profile_id not in [q["id"] for q in result["quality_profiles"]]:
            valid = ", ".join(f"{q['id']}: {q['name']}" for q in result["quality_profiles"])
            problems.append(f"Quality profile {profile} does not exist in Whisparr. Valid: {valid or 'none'}.")

    result["ok"] = not problems
    return result


def task_test_whisparr(plugin_settings):
    """Task: test the Whisparr connection and log a readable summary."""
    result = test_whisparr_connection(plugin_settings)
    if result["ok"]:
        log.LogInfo(f"Whisparr OK: {result['app']} {result['version']} at {result['url']}; "
                    f"{len(result['root_folders'])} root folder(s), "
                    f"{len(result['quality_profiles'])} quality profile(s)")
    else:
        for problem in result["problems"]:
            log.LogWarning(f"Whisparr: {problem}")
    return result
