"""Local Stash access: connection, GraphQL, stash-box config and local entity lookups."""

import json
import sys
import urllib.request
import urllib.parse
import urllib.error

import log
import stashbox_api


# The plugin's own Stash server runs on this host. With HTTPS its cert names a public
# host while we connect via localhost, so hostname checks would fail. Don't verify.
STASH_SSL_CONTEXT = stashbox_api.create_ssl_context(verify=False)


# Global to cache the connection info (stdin can only be read once)
_stash_connection = None


_input_data = None


def get_stash_connection():
    """Get Stash connection details from plugin input."""
    global _stash_connection, _input_data

    if _stash_connection is not None:
        return _stash_connection

    # These are passed by the Stash plugin system
    try:
        if _input_data is None:
            _input_data = json.loads(sys.stdin.read())
        server_connection = _input_data.get("server_connection", {})

        # Handle 0.0.0.0 binding - can't connect TO 0.0.0.0, use localhost instead
        # See: https://github.com/stashapp/stash/issues/5103
        host = server_connection.get("Host", "localhost")
        if host == "0.0.0.0":
            host = "localhost"

        _stash_connection = {
            "url": server_connection.get("Scheme", "http") + "://" +
                   host + ":" +
                   str(server_connection.get("Port", 9999)) + "/graphql",
            "api_key": server_connection.get("SessionCookie", {}).get("Value"),
        }
        return _stash_connection
    except Exception as e:
        log.LogError(f"Failed to get Stash connection: {e}")
        _stash_connection = {"url": "http://localhost:9999/graphql", "api_key": None}
        return _stash_connection


def set_input_data(data):
    """Use input Stash already sent (entry.py parsed it) instead of reading stdin."""
    global _input_data
    _input_data = data


def get_input_data():
    """Get the full input data from stdin (cached)."""
    global _input_data
    if _input_data is None:
        _input_data = json.loads(sys.stdin.read())
    return _input_data


def _has_data(data):
    """True when a GraphQL answer carries at least one non-null top-level field."""
    return isinstance(data, dict) and any(value is not None for value in data.values())


def stash_graphql(query, variables=None, timeout=30, strict=False):
    """Make a GraphQL request to local Stash instance.

    By default GraphQL errors are only logged and the (possibly empty) data is returned. With
    `strict` they raise RuntimeError with Stash's message, for callers that show it (a scraper
    that failed), unless the answer still carries data: partial data is returned (errors logged).
    `timeout` is in seconds."""
    conn = get_stash_connection()
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    # Use session cookie if available
    if conn.get("api_key"):
        headers["Cookie"] = f"session={conn['api_key']}"

    data = json.dumps({
        "query": query,
        "variables": variables or {}
    }).encode("utf-8")

    req = urllib.request.Request(conn["url"], data=data, headers=headers, method="POST")

    try:
        with urllib.request.urlopen(req, timeout=timeout, context=STASH_SSL_CONTEXT) as response:
            result = json.loads(response.read().decode("utf-8"))
            if "errors" in result:
                log.LogWarning(f"Stash GraphQL errors: {result['errors']}")
                if strict and not _has_data(result.get("data")):
                    first = (result["errors"] or [{}])[0]
                    raise RuntimeError(str(first.get("message") or "Stash returned an error"))
            return result.get("data")
    except Exception as e:
        log.LogError(f"Stash request error: {e}")
        raise


def get_stashbox_config():
    """Get configured stash-box endpoints from Stash settings."""
    query = """
    query Configuration {
        configuration {
            general {
                stashBoxes {
                    endpoint
                    api_key
                    name
                }
            }
        }
    }
    """
    data = stash_graphql(query)
    if data and "configuration" in data:
        return data["configuration"]["general"].get("stashBoxes", [])
    return []


def is_stashdb_endpoint(url):
    """True when a stash-box URL is StashDB's (host stashdb.org, any case, slash or port).

    Whisparr v3 stores and looks up StashDB scene IDs only, so every Whisparr action checks this.
    """
    text = str(url or "").strip().lower().rstrip("/")
    if not text:
        return False
    if "://" not in text:
        text = "https://" + text
    try:
        return urllib.parse.urlsplit(text).hostname == "stashdb.org"
    except ValueError:
        return False


def get_available_endpoints_for_entity(entity_stash_ids):
    """Get stash-box endpoints that both the entity is linked to AND are configured in Stash.

    Args:
        entity_stash_ids: List of {endpoint, stash_id} dicts from the entity

    Returns:
        List of {endpoint, name, stash_id} dicts for valid endpoints
    """
    configured_boxes = get_stashbox_config()
    if not configured_boxes:
        return []

    # Build lookup of configured endpoints
    configured_lookup = {box["endpoint"]: box for box in configured_boxes}

    available = []
    for sid in entity_stash_ids:
        endpoint = sid.get("endpoint")
        if endpoint in configured_lookup:
            box = configured_lookup[endpoint]
            available.append({
                "endpoint": endpoint,
                "name": box.get("name", endpoint),
                "stash_id": sid.get("stash_id")
            })

    return available


def get_local_performer(performer_id):
    """Get a performer from local Stash with their stash_ids."""
    query = """
    query FindPerformer($id: ID!) {
        findPerformer(id: $id) {
            id
            name
            stash_ids {
                endpoint
                stash_id
            }
        }
    }
    """
    data = stash_graphql(query, {"id": performer_id})
    if data:
        return data.get("findPerformer")
    return None


def get_local_studio(studio_id):
    """Get a studio from local Stash with their stash_ids."""
    query = """
    query FindStudio($id: ID!) {
        findStudio(id: $id) {
            id
            name
            stash_ids {
                endpoint
                stash_id
            }
        }
    }
    """
    data = stash_graphql(query, {"id": studio_id})
    if data:
        return data.get("findStudio")
    return None


def get_local_tag(tag_id):
    """Get a tag from local Stash with its stash_ids."""
    query = """
    query FindTag($id: ID!) {
        findTag(id: $id) {
            id
            name
            stash_ids {
                endpoint
                stash_id
            }
        }
    }
    """
    data = stash_graphql(query, {"id": tag_id})
    if data:
        return data.get("findTag")
    return None
