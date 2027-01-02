/* stash-browser UI: built from ui/src, do not edit. */
;(function () {
var React = window.PluginApi.React;
(() => {
  // src/lib/api.js
  var PLUGIN_ID = "stashBrowser";
  var RESULT_KEYS = ["missing_scenes", "scanned"];
  function graphqlUrl() {
    const base = document.querySelector("base");
    return `${base ? base.getAttribute("href") : "/"}graphql`;
  }
  async function graphql(query, variables) {
    const response = await fetch(graphqlUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables })
    });
    if (!response.ok) throw new Error(`Stash request failed: HTTP ${response.status}`);
    const result = await response.json();
    if (result.errors && result.errors.length > 0) throw new Error(result.errors[0].message);
    return result.data;
  }
  function parseOperationOutput(raw) {
    if (!raw) throw new Error("No response from plugin");
    let output;
    try {
      output = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch (e) {
      throw new Error("Invalid response from plugin");
    }
    if (output && output.error && !RESULT_KEYS.some((key) => key in output)) {
      throw new Error(output.error);
    }
    return output;
  }
  async function runOperation(args, fetchGraphql = graphql) {
    const data = await fetchGraphql(
      `mutation RunPluginOperation($plugin_id: ID!, $args: Map) {
       runPluginOperation(plugin_id: $plugin_id, args: $args)
     }`,
      { plugin_id: PLUGIN_ID, args }
    );
    return parseOperationOutput(data && data.runPluginOperation);
  }
  function describeFailure(output) {
    if (!output || !output.error) return "";
    let msg = String(output.error);
    if (output.auth_error && !/api key/i.test(msg)) {
      msg += " Check the stash-box API key in Settings > Metadata Providers.";
    }
    if (output.rate_limited) {
      const wait = output.retry_after;
      msg += wait !== void 0 && wait !== null ? ` The stash-box is rate-limited, try again in ${wait} s.` : " The stash-box is rate-limited, try again shortly.";
    }
    return msg;
  }
  var getEndpoints = () => runOperation({ operation: "get_all_endpoints" });
  var searchEntities = (entityType, text, endpoint) => runOperation({ operation: "search_entities", entity_type: entityType, text, endpoint, limit: 10 });
  var browseScenes = (args) => runOperation({ operation: "browse_scenes", ...args });
  var browseEntities = (args) => runOperation({ operation: "browse_entities", ...args });
  var getEntity = (entityType, entityId, endpoint) => runOperation({ operation: "get_entity", entity_type: entityType, entity_id: entityId, endpoint });
  var getTagCategories = (endpoint) => runOperation({ operation: "get_tag_categories", endpoint });
  var addManyToWhisparr = (items, endpoint) => runOperation({ operation: "add_many_to_whisparr", items, endpoint });
  var getScene = (sceneId, endpoint, refresh = false) => runOperation({ operation: "get_scene", scene_id: sceneId, endpoint, ...refresh ? { refresh: true } : {} });
  var findStashdbMatches = (sceneId, endpoint, refresh = false) => runOperation({
    operation: "find_stashdb_matches",
    scene_id: sceneId,
    endpoint,
    ...refresh ? { refresh: true } : {}
  });
  var getWhisparrOptions = () => runOperation({ operation: "get_whisparr_options" });
  var listSceneScrapers = () => runOperation({ operation: "list_scene_scrapers" });
  var scrapeScenes = (scraperId, query) => runOperation({ operation: "scrape_scenes", scraper_id: scraperId, query });
  var getWhisparrQueue = () => runOperation({ operation: "whisparr_queue" });
  var cancelWhisparrDownload = (movieId) => runOperation({ operation: "whisparr_cancel", movie_id: movieId });
  var removeFromWhisparr = (movieId, mode) => runOperation({ operation: "whisparr_remove", movie_id: movieId, mode });
  function addOptionArgs(options) {
    const args = {};
    const o = options || {};
    if (o.qualityProfile !== void 0 && o.qualityProfile !== null && o.qualityProfile !== "") args.quality_profile = o.qualityProfile;
    if (o.rootFolder) args.root_folder = o.rootFolder;
    if (typeof o.searchOnAdd === "boolean") args.search_on_add = o.searchOnAdd;
    return args;
  }
  var addToWhisparr = (stashId, title, endpoint, options) => runOperation({
    operation: "add_to_whisparr",
    stash_id: stashId,
    title,
    endpoint,
    ...addOptionArgs(options)
  });

  // src/lib/listquery.js
  function writeSourceText(q, f) {
    if (f.source) q.set("src", f.source);
    if (f.text) q.set("q", f.text);
  }
  function readSourceText(q) {
    return { source: q.get("src") || "", text: q.get("q") || "" };
  }
  function sourceTextArgs(f) {
    const args = {};
    if (f.source) args.endpoint = f.source;
    if (f.text.trim()) args.text = f.text.trim();
    return args;
  }

  // src/lib/entities.js
  var KIND_LABELS = {
    performer: { one: "performer", many: "performers" },
    studio: { one: "studio", many: "studios" },
    tag: { one: "tag", many: "tags" }
  };
  var SORT_LABELS = {
    NAME: "Name",
    SCENE_COUNT: "Number of scenes",
    POPULARITY: "Popularity",
    BIRTHDATE: "Birth date",
    DEBUT: "First scene",
    LAST_SCENE: "Latest scene",
    CAREER_START_YEAR: "Career start",
    CREATED_AT: "Added to stash-box",
    UPDATED_AT: "Last updated"
  };
  var SORTS_BY_KIND = {
    performer: ["SCENE_COUNT", "NAME", "POPULARITY", "LAST_SCENE", "DEBUT", "BIRTHDATE", "CAREER_START_YEAR", "CREATED_AT", "UPDATED_AT"],
    studio: ["NAME", "CREATED_AT", "UPDATED_AT"],
    tag: ["NAME", "CREATED_AT", "UPDATED_AT"]
  };
  var DESC_FIRST = /* @__PURE__ */ new Set(["SCENE_COUNT", "POPULARITY", "CREATED_AT", "UPDATED_AT", "LAST_SCENE"]);
  var GENDERS = [
    { value: "FEMALE", label: "Female" },
    { value: "MALE", label: "Male" },
    { value: "TRANSGENDER_FEMALE", label: "Trans female" },
    { value: "TRANSGENDER_MALE", label: "Trans male" },
    { value: "NON_BINARY", label: "Non-binary" },
    { value: "INTERSEX", label: "Intersex" },
    { value: "UNKNOWN", label: "Unknown" }
  ];
  var entitySorts = (kind) => SORTS_BY_KIND[kind].map((value) => ({ value, label: SORT_LABELS[value] }));
  var defaultSort = (kind) => SORTS_BY_KIND[kind][0];
  var defaultDirection = (sort) => DESC_FIRST.has(sort) ? "DESC" : "ASC";
  function entityDirections(sort) {
    if (sort === "NAME") return [{ value: "ASC", label: "A to Z" }, { value: "DESC", label: "Z to A" }];
    return [{ value: "DESC", label: "Most / newest first" }, { value: "ASC", label: "Least / oldest first" }];
  }
  function defaultEntityFilters(kind) {
    const sort = defaultSort(kind);
    return { source: "", text: "", sort, dir: defaultDirection(sort), gender: "", topLevel: false, category: "" };
  }
  function entityFiltersToQuery(kind, f) {
    const d = defaultEntityFilters(kind);
    const q = new URLSearchParams();
    writeSourceText(q, f);
    if (f.sort !== d.sort) q.set("esort", f.sort);
    if (f.dir !== defaultDirection(f.sort)) q.set("edir", f.dir);
    if (kind === "performer" && f.gender) q.set("gender", f.gender);
    if (kind === "studio" && f.topLevel) q.set("top", "1");
    if (kind === "tag" && f.category) q.set("cat", f.category);
    return q.toString();
  }
  function queryToEntityFilters(kind, search) {
    const q = new URLSearchParams(search || "");
    const f = { ...defaultEntityFilters(kind), ...readSourceText(q) };
    if (SORTS_BY_KIND[kind].includes(q.get("esort"))) f.sort = q.get("esort");
    f.dir = defaultDirection(f.sort);
    if (q.get("edir") === "ASC" || q.get("edir") === "DESC") f.dir = q.get("edir");
    if (kind === "performer" && GENDERS.some((g) => g.value === q.get("gender"))) f.gender = q.get("gender");
    if (kind === "studio") f.topLevel = q.get("top") === "1";
    if (kind === "tag") f.category = q.get("cat") || "";
    return f;
  }
  function entityFiltersToArgs(kind, f) {
    const args = { entity_type: kind, sort: f.sort, direction: f.dir, ...sourceTextArgs(f) };
    if (kind === "performer" && f.gender) args.gender = f.gender;
    if (kind === "studio" && f.topLevel) args.top_level = true;
    if (kind === "tag" && f.category) args.category_id = f.category;
    return args;
  }
  var entityFiltersKey = (kind, f) => JSON.stringify(entityFiltersToArgs(kind, f));
  function activeEntityFilterCount(kind, f) {
    return [
      f.text.trim(),
      kind === "performer" && f.gender,
      kind === "studio" && f.topLevel,
      kind === "tag" && f.category
    ].filter(Boolean).length;
  }
  function clearEntityFilters(kind, f) {
    return { ...defaultEntityFilters(kind), source: f.source, sort: f.sort, dir: f.dir };
  }
  function describeEntityCount({ shown, total, kind }) {
    const n = (x) => x.toLocaleString();
    const noun = KIND_LABELS[kind][shown === 1 ? "one" : "many"];
    return typeof total === "number" && total > shown ? `Showing ${n(shown)} of ${n(total)} ${KIND_LABELS[kind].many}` : `Showing ${n(shown)} ${noun}`;
  }
  function entitySubtitle(kind, e) {
    if (kind === "performer") {
      const count = e.scene_count != null ? `${e.scene_count.toLocaleString()} scene${e.scene_count === 1 ? "" : "s"}` : "";
      return [e.disambiguation, count].filter(Boolean).join(" \xB7 ");
    }
    if (kind === "studio") return e.parent ? `Part of ${e.parent.name}` : "";
    return e.category ? e.category.name : "";
  }
  function humanize(value) {
    const text = String(value || "").replace(/_/g, " ").trim().toLowerCase();
    return text ? text[0].toUpperCase() + text.slice(1) : "";
  }
  var GENDER_LABEL = Object.fromEntries(GENDERS.map((g) => [g.value, g.label]));
  function measurements(e) {
    const size = e.band_size ? `${e.band_size}${e.cup_size || ""}` : "";
    const parts = [size, e.waist_size, e.hip_size];
    return parts.some(Boolean) ? parts.map((p) => p || "?").join("-") : "";
  }
  function career(e) {
    const from = e.career_start_year;
    const to = e.career_end_year;
    if (from && to) return `${from} - ${to}`;
    if (from) return `${from} - present`;
    return to ? `until ${to}` : "";
  }
  var bodyMods = (list) => (Array.isArray(list) ? list : []).map((m) => [m.location, m.description].filter(Boolean).join(": ")).filter(Boolean).join("; ");
  function performerFacts(e) {
    const rows = [
      ["Gender", GENDER_LABEL[e.gender] || humanize(e.gender)],
      ["Born", e.birth_date ? `${e.birth_date}${e.age != null && !e.death_date ? ` (${e.age})` : ""}` : ""],
      ["Died", e.death_date || ""],
      ["Country", e.country || ""],
      ["Ethnicity", humanize(e.ethnicity)],
      ["Hair", humanize(e.hair_color)],
      ["Eyes", humanize(e.eye_color)],
      ["Height", e.height ? `${e.height} cm` : ""],
      ["Measurements", measurements(e)],
      ["Breasts", humanize(e.breast_type)],
      ["Career", career(e)],
      ["Tattoos", bodyMods(e.tattoos)],
      ["Piercings", bodyMods(e.piercings)]
    ];
    return rows.filter(([, value]) => value);
  }

  // src/lib/filters.js
  var SORTS = [
    { value: "DATE", label: "Release date" },
    { value: "TITLE", label: "Title" },
    { value: "CREATED_AT", label: "Added to stash-box" },
    { value: "UPDATED_AT", label: "Last updated" },
    { value: "TRENDING", label: "Trending" },
    { value: "POPULARITY", label: "Popularity" },
    { value: "DURATION", label: "Duration" }
  ];
  var TRENDING_NOTE = "Trending only includes scenes with activity on the stash-box in the last 7 days.";
  var DEFAULT_FILTERS = Object.freeze({
    source: "",
    // stash-box endpoint URL; "" = the plugin's default
    text: "",
    sort: "DATE",
    dir: "DESC",
    view: "all",
    // "all" | "missing"
    performers: [],
    // [{id, name}]
    studios: [],
    tags: [],
    excluded: [],
    // tags to leave out
    tagMode: "any",
    // "any" | "all"
    from: "",
    to: "",
    favPerformers: false,
    favStudios: false,
    favTags: false
  });
  var ENTITY_PARAM = { performers: "p", studios: "s", tags: "t", excluded: "x" };
  var SORT_VALUES = new Set(SORTS.map((s) => s.value));
  var ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  function directionFor(sort) {
    if (sort === "TITLE") {
      return { hidden: false, options: [{ value: "DESC", label: "Z to A" }, { value: "ASC", label: "A to Z" }] };
    }
    if (sort === "DURATION") {
      return { hidden: false, options: [{ value: "DESC", label: "Longest first" }, { value: "ASC", label: "Shortest first" }] };
    }
    return {
      hidden: sort === "TRENDING",
      options: [{ value: "DESC", label: "Newest / most first" }, { value: "ASC", label: "Oldest / least first" }]
    };
  }
  function packEntity(e) {
    return `${e.id}|${e.name || ""}`;
  }
  function unpackEntity(value) {
    const i = value.indexOf("|");
    const id = (i < 0 ? value : value.slice(0, i)).trim();
    return id ? { id, name: i < 0 ? id : value.slice(i + 1) || id } : null;
  }
  function filtersToQuery(f) {
    const q = new URLSearchParams();
    const d = DEFAULT_FILTERS;
    writeSourceText(q, f);
    if (f.sort !== d.sort) q.set("sort", f.sort);
    if (f.dir !== d.dir) q.set("dir", f.dir);
    if (f.view !== d.view) q.set("view", f.view);
    for (const [key, param] of Object.entries(ENTITY_PARAM)) {
      for (const e of f[key]) q.append(param, packEntity(e));
    }
    if (f.tagMode !== d.tagMode) q.set("tagmode", f.tagMode);
    if (f.from) q.set("from", f.from);
    if (f.to) q.set("to", f.to);
    if (f.favPerformers) q.set("favp", "1");
    if (f.favStudios) q.set("favs", "1");
    if (f.favTags) q.set("favt", "1");
    return q.toString();
  }
  function queryToFilters(search) {
    const q = new URLSearchParams(search || "");
    const d = DEFAULT_FILTERS;
    const f = { ...d, performers: [], studios: [], tags: [], excluded: [], ...readSourceText(q) };
    f.sort = SORT_VALUES.has(q.get("sort")) ? q.get("sort") : d.sort;
    f.dir = q.get("dir") === "ASC" ? "ASC" : "DESC";
    f.view = q.get("view") === "missing" ? "missing" : "all";
    for (const [key, param] of Object.entries(ENTITY_PARAM)) {
      const seen = /* @__PURE__ */ new Set();
      for (const raw of q.getAll(param)) {
        const e = unpackEntity(raw);
        if (e && !seen.has(e.id)) {
          seen.add(e.id);
          f[key].push(e);
        }
      }
    }
    f.tagMode = q.get("tagmode") === "all" ? "all" : "any";
    f.from = ISO_DATE.test(q.get("from") || "") ? q.get("from") : "";
    f.to = ISO_DATE.test(q.get("to") || "") ? q.get("to") : "";
    f.favPerformers = q.get("favp") === "1";
    f.favStudios = q.get("favs") === "1";
    f.favTags = q.get("favt") === "1";
    return f;
  }
  function filtersToArgs(f) {
    const ids = (list) => list.map((e) => e.id);
    const args = {
      ...sourceTextArgs(f),
      sort: f.sort,
      direction: f.dir,
      view: f.view,
      tag_mode: f.tagMode === "all" ? "INCLUDES_ALL" : "INCLUDES"
    };
    if (f.performers.length) args.performer_ids = ids(f.performers);
    if (f.studios.length) args.studio_ids = ids(f.studios);
    if (f.tags.length) args.tag_ids = ids(f.tags);
    if (f.excluded.length) args.excluded_tag_ids = ids(f.excluded);
    if (f.from) args.date_from = f.from;
    if (f.to) args.date_to = f.to;
    if (f.favPerformers) args.favorite_performers = true;
    if (f.favStudios) args.favorite_studios = true;
    if (f.favTags) args.favorite_tags = true;
    return args;
  }
  function filtersKey(f) {
    return JSON.stringify(filtersToArgs(f));
  }
  function activeFilterCount(f) {
    return [
      f.text.trim(),
      f.performers.length,
      f.studios.length,
      f.tags.length,
      f.excluded.length,
      f.from,
      f.to,
      f.favPerformers,
      f.favStudios,
      f.favTags
    ].filter(Boolean).length;
  }
  function clearFilters(f) {
    return {
      ...DEFAULT_FILTERS,
      performers: [],
      studios: [],
      tags: [],
      excluded: [],
      source: f.source,
      sort: f.sort,
      dir: f.dir,
      view: f.view
    };
  }

  // src/hooks.js
  var PAGE_SIZE = 48;
  var errorText = (e) => e && e.message || String(e);
  function useAsync(load, deps, enabled = true) {
    const [state, setState] = React.useState({ data: null, loading: enabled, error: "" });
    React.useEffect(() => {
      if (!enabled) return void 0;
      let live = true;
      setState({ data: null, loading: true, error: "" });
      load().then((data) => live && setState({ data, loading: false, error: "" })).catch((e) => live && setState({ data: null, loading: false, error: errorText(e) }));
      return () => {
        live = false;
      };
    }, [enabled, ...deps]);
    return state;
  }
  function usePolling(fn, ms, active = true) {
    const latest = React.useRef(fn);
    latest.current = fn;
    React.useEffect(() => {
      if (!active) return void 0;
      const timer = setInterval(() => {
        if (typeof document === "undefined" || !document.hidden) latest.current();
      }, ms);
      return () => clearInterval(timer);
    }, [ms, active]);
  }
  function useEndpoints() {
    const { data, loading, error } = useAsync(() => getEndpoints(), []);
    return {
      loading,
      error,
      endpoints: data && data.available_endpoints || [],
      defaultEndpoint: data && data.default_endpoint || ""
    };
  }
  function useScenes(filters, enabled) {
    const key = filtersKey(filters);
    const [state, setState] = React.useState({
      scenes: [],
      meta: null,
      cursor: null,
      hasMore: false,
      loading: false,
      error: "",
      warning: ""
    });
    const token = React.useRef(0);
    const filtersRef = React.useRef(filters);
    filtersRef.current = filters;
    const load = React.useCallback(async (cursor) => {
      const mine = ++token.current;
      setState((s) => ({ ...s, loading: true, error: cursor ? s.error : "", warning: "" }));
      try {
        const out = await browseScenes({
          ...filtersToArgs(filtersRef.current),
          page_size: PAGE_SIZE,
          cursor: cursor || void 0
        });
        if (mine !== token.current) return;
        const failure = describeFailure(out);
        setState((s) => ({
          scenes: cursor ? [...s.scenes, ...out.missing_scenes || []] : out.missing_scenes || [],
          meta: out,
          cursor: out.cursor || null,
          hasMore: !!out.has_more,
          loading: false,
          error: "",
          warning: failure
        }));
      } catch (e) {
        if (mine !== token.current) return;
        setState((s) => ({ ...s, loading: false, error: errorText(e) }));
      }
    }, []);
    React.useEffect(() => {
      if (!enabled) return void 0;
      setState({ scenes: [], meta: null, cursor: null, hasMore: false, loading: true, error: "", warning: "" });
      load(null);
      return () => {
        token.current++;
      };
    }, [key, enabled, load]);
    const loadMore = React.useCallback(() => {
      if (state.cursor && !state.loading) load(state.cursor);
    }, [state.cursor, state.loading, load]);
    const retry = React.useCallback(() => load(state.scenes.length ? state.cursor : null), [load, state.cursor, state.scenes.length]);
    const patchScene = React.useCallback((stashId, patch) => {
      setState((s) => ({
        ...s,
        scenes: s.scenes.map((x) => x.stash_id === stashId ? { ...x, ...patch } : x)
      }));
    }, []);
    const patchMany = React.useCallback((stashIds, patch) => {
      const ids = new Set(stashIds);
      setState((s) => ({ ...s, scenes: s.scenes.map((x) => ids.has(x.stash_id) ? { ...x, ...patch } : x) }));
    }, []);
    return { ...state, loadMore, retry, patchScene, patchMany };
  }
  function useEntities(kind, filters, extraArgs, enabled = true) {
    const extraKey = JSON.stringify(extraArgs || {});
    const key = `${entityFiltersKey(kind, filters)}|${extraKey}`;
    const [state, setState] = React.useState({ items: [], total: 0, page: 0, hasMore: false, loading: false, error: "" });
    const token = React.useRef(0);
    const argsRef = React.useRef(null);
    argsRef.current = { ...entityFiltersToArgs(kind, filters), ...extraArgs || {} };
    const load = React.useCallback(async (page) => {
      const mine = ++token.current;
      setState((s) => ({ ...s, loading: true, error: "" }));
      try {
        const out = await browseEntities({ ...argsRef.current, page, per_page: PAGE_SIZE });
        if (mine !== token.current) return;
        setState((s) => ({
          items: page > 1 ? [...s.items, ...out.items || []] : out.items || [],
          total: out.count || 0,
          page,
          hasMore: !!out.has_more,
          loading: false,
          error: ""
        }));
      } catch (e) {
        if (mine !== token.current) return;
        setState((s) => ({ ...s, loading: false, error: errorText(e) }));
      }
    }, []);
    React.useEffect(() => {
      if (!enabled) return void 0;
      setState({ items: [], total: 0, page: 0, hasMore: false, loading: true, error: "" });
      load(1);
      return () => {
        token.current++;
      };
    }, [key, enabled, load]);
    const loadMore = React.useCallback(() => {
      if (state.hasMore && !state.loading) load(state.page + 1);
    }, [state.hasMore, state.loading, state.page, load]);
    const retry = React.useCallback(() => load(Math.max(1, state.page + (state.items.length ? 1 : 0))), [load, state.page, state.items.length]);
    return { ...state, loadMore, retry };
  }
  function useEntity(kind, id, endpoint) {
    const { data, loading, error } = useAsync(() => getEntity(kind, id, endpoint || void 0), [kind, id, endpoint]);
    return { entity: data ? data.entity : null, boxUrl: data && data.stashdb_url || "", loading, error };
  }
  function useScene(id, endpoint) {
    const [state, setState] = React.useState({ data: null, loading: true, error: "" });
    const [tick, setTick] = React.useState(0);
    const fresh = React.useRef(false);
    React.useEffect(() => {
      let live = true;
      const refresh = fresh.current;
      fresh.current = false;
      setState((s) => tick === 0 ? { data: null, loading: true, error: "" } : { ...s, loading: true });
      getScene(id, endpoint || void 0, refresh).then((r) => live && setState({ data: r, loading: false, error: "" })).catch((e) => live && setState((s) => ({ data: tick === 0 ? null : s.data, loading: false, error: errorText(e) })));
      return () => {
        live = false;
      };
    }, [id, endpoint, tick]);
    const reload = React.useCallback((opts) => {
      fresh.current = !!(opts && opts.fresh === true);
      setTick((n) => n + 1);
    }, []);
    return { ...state, reload };
  }
  function useStashdbMatches(id, endpoint, attempt) {
    return useAsync(() => findStashdbMatches(id, endpoint || void 0, attempt > 1), [id, endpoint, attempt], attempt > 0);
  }
  function useWhisparrAction(notify, afterwards) {
    const [busy, setBusy] = React.useState(false);
    const act = async (task, describe2) => {
      setBusy(true);
      try {
        notify(describe2(await task()), "success");
      } catch (e) {
        notify(`Whisparr: ${errorText(e)}`, "danger");
      } finally {
        setBusy(false);
        afterwards();
      }
    };
    return [busy, act];
  }
  function useWhisparrQueue(intervalMs = 15e3) {
    const [state, setState] = React.useState({ data: null, loading: true, error: "" });
    const [tick, setTick] = React.useState(0);
    React.useEffect(() => {
      let live = true;
      setState((s) => ({ ...s, loading: true }));
      getWhisparrQueue().then((r) => live && setState({ data: r, loading: false, error: "" })).catch((e) => live && setState((s) => ({ data: s.data, loading: false, error: errorText(e) })));
      return () => {
        live = false;
      };
    }, [tick]);
    const reload = React.useCallback(() => setTick((n) => n + 1), []);
    usePolling(reload, intervalMs);
    return { ...state, reload };
  }
  function useWhisparrOptions(enabled) {
    const { data, loading, error } = useAsync(() => getWhisparrOptions(), [], enabled);
    return { options: data, loading, error };
  }
  function useSceneScrapers() {
    const { data, loading, error } = useAsync(() => listSceneScrapers(), []);
    return { scrapers: data && data.scrapers || [], loading, error };
  }
  function useScrapedScenes(scraper, text, attempt = 0) {
    const key = `${attempt}:${scraper}:${text}`;
    const [stopped, setStopped] = React.useState("");
    const isStopped = stopped === key;
    const { data, loading, error } = useAsync(
      () => scrapeScenes(scraper, text),
      [scraper, text, attempt],
      !!(scraper && text) && !isStopped
    );
    return {
      scenes: data && data.scenes || [],
      truncated: !!(data && data.truncated),
      loaded: !!data,
      loading,
      error,
      stopped: isStopped,
      stop: () => setStopped(key)
    };
  }
  function useTagCategories(endpoint, enabled) {
    const { data } = useAsync(() => getTagCategories(endpoint || void 0), [endpoint], enabled);
    return data && data.categories || [];
  }
  function useCommittedText(value, commit) {
    const [text, setText] = React.useState(value);
    const lastCommitted = React.useRef(value);
    React.useEffect(() => {
      if (value !== lastCommitted.current) {
        lastCommitted.current = value;
        setText(value);
      }
    }, [value]);
    React.useEffect(() => {
      if (text === lastCommitted.current) return void 0;
      const timer = setTimeout(() => {
        lastCommitted.current = text;
        commit(text);
      }, 450);
      return () => clearTimeout(timer);
    }, [text]);
    return [text, setText];
  }
  function useEntitySuggestions(kind, text, endpoint) {
    const [state, setState] = React.useState({ items: [], loading: false, error: "" });
    React.useEffect(() => {
      const term = text.trim();
      if (!term) {
        setState({ items: [], loading: false, error: "" });
        return void 0;
      }
      let live = true;
      setState((s) => ({ ...s, loading: true }));
      const timer = setTimeout(() => {
        searchEntities(kind, term, endpoint || void 0).then((r) => live && setState({ items: r.items || [], loading: false, error: "" })).catch((e) => live && setState({ items: [], loading: false, error: errorText(e) }));
      }, 250);
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }, [kind, text, endpoint]);
    return state;
  }
  function useOnVisible(ref, onVisible, active) {
    React.useEffect(() => {
      const el = ref.current;
      if (!el || !active || typeof IntersectionObserver === "undefined") return void 0;
      const obs = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) onVisible();
      }, { rootMargin: "400px" });
      obs.observe(el);
      return () => obs.disconnect();
    }, [ref, onVisible, active]);
  }

  // src/lib/route.js
  var TABS = [
    { tab: "scenes", label: "Scenes", kind: null },
    { tab: "performers", label: "Performers", kind: "performer" },
    { tab: "studios", label: "Studios", kind: "studio" },
    { tab: "tags", label: "Tags", kind: "tag" },
    // Community scene scrapers run by Stash; not a stash-box page, so no entity kind
    { tab: "scraper", label: "Scraper", kind: null },
    // Whisparr's download queue; not a stash-box page, so no entity kind
    { tab: "downloads", label: "Downloads", kind: null }
  ];
  var TAB_VALUES = new Set(TABS.map((t) => t.tab));
  function parseRoute(search) {
    const q = new URLSearchParams(search || "");
    const tab = TAB_VALUES.has(q.get("tab")) ? q.get("tab") : "scenes";
    const kind = TABS.find((t) => t.tab === tab).kind;
    const id = (q.get("id") || "").trim();
    return { tab, kind, id };
  }
  var isScenePage = (route) => route.tab === "scenes" && !!route.id;
  function withRoute(route, pageQuery) {
    const out = new URLSearchParams();
    if (route.tab && route.tab !== "scenes") out.set("tab", route.tab);
    if (route.id) out.set("id", route.id);
    for (const [key, value] of new URLSearchParams(pageQuery || "")) {
      if (key !== "tab" && key !== "id") out.append(key, value);
    }
    return out.toString();
  }
  function tabQuery(tab, source) {
    return withRoute({ tab, id: "" }, source ? new URLSearchParams({ src: source }).toString() : "");
  }
  function entityQuery(tab, id, source) {
    return withRoute({ tab, id }, source ? new URLSearchParams({ src: source }).toString() : "");
  }
  function missingEntityQuery(tab, id, source) {
    const page = new URLSearchParams();
    if (source) page.set("src", source);
    page.set("view", "missing");
    return withRoute({ tab, id }, page.toString());
  }
  var sceneQuery = (id, source) => entityQuery("scenes", id, source);
  var LOCAL_PAGE = /\/(performers|studios|tags)\/(\d+)(?:\/|$)/;
  function localEntityPage(pathname) {
    const match = LOCAL_PAGE.exec(pathname || "");
    if (!match) return null;
    const tab = match[1];
    return { tab, kind: TABS.find((t) => t.tab === tab).kind, id: match[2] };
  }
  function pickStashBoxLink(data) {
    const usable = (data && data.available_endpoints || []).filter((e) => e && e.stash_id && !/theporndb/i.test(e.endpoint || ""));
    const chosen = usable.find((e) => e.endpoint === data.default_endpoint) || usable[0];
    return chosen ? { endpoint: chosen.endpoint, stashId: chosen.stash_id } : null;
  }

  // src/stash.js
  var BASE_PATH = "/plugins/stash-browser";
  var api = () => window.PluginApi;
  function routerHooks() {
    const rr = api().libraries && api().libraries.ReactRouterDOM || {};
    return { useHistory: rr.useHistory, useLocation: rr.useLocation };
  }
  function useSearchState() {
    const { useHistory, useLocation } = routerHooks();
    const [, rerender] = React.useReducer((n) => n + 1, 0);
    const history = useHistory ? useHistory() : null;
    const location = useLocation ? useLocation() : null;
    React.useEffect(() => {
      if (history) return void 0;
      window.addEventListener("popstate", rerender);
      return () => window.removeEventListener("popstate", rerender);
    }, [history]);
    const search = (location ? location.search : window.location.search).replace(/^\?/, "");
    const pathname = location ? location.pathname : window.location.pathname;
    const setSearch = React.useCallback((query, { replace = false } = {}) => {
      const target = `${pathname}${query ? `?${query}` : ""}`;
      if (history) {
        (replace ? history.replace : history.push)(target);
      } else {
        window.history[replace ? "replaceState" : "pushState"](null, "", target);
        rerender();
      }
    }, [history, pathname]);
    return [search, setSearch];
  }
  function localPagePath(kind, id) {
    const base = document.querySelector("base");
    return `${base ? base.getAttribute("href") : "/"}${kind}s/${encodeURIComponent(id)}`;
  }
  function localScenePath(id) {
    const base = document.querySelector("base");
    return `${base ? base.getAttribute("href") : "/"}scenes/${encodeURIComponent(id)}`;
  }
  function setPageTitle(title) {
    const set = () => {
      document.title = title;
    };
    set();
    setTimeout(set, 50);
    setTimeout(set, 300);
  }
  function registerRoute(component) {
    api().register.route(BASE_PATH, component);
  }
  var NAV_CONTENT_HREFS = ["/scenes", "/images", "/groups", "/scenes/markers", "/galleries", "/performers", "/studios", "/tags"];
  function setupNavLink() {
    const add = () => {
      if (document.querySelector(".sb-nav-link")) return;
      const items = NAV_CONTENT_HREFS.map((href) => document.querySelector(`nav a[href="${href}"]`)).filter(Boolean).map((a) => a.closest("li") || a);
      if (!items.length) return;
      const source = items.find((el) => !el.classList.contains("active") && !el.querySelector(".active")) || items[0];
      const anchor = items[items.length - 1];
      if (!source.parentNode || !anchor.parentNode) return;
      const clone = source.cloneNode(true);
      clone.classList.add("sb-nav-link");
      clone.classList.remove("active");
      clone.querySelectorAll(".active").forEach((el) => el.classList.remove("active"));
      const link = clone.matches("a") ? clone : clone.querySelector("a");
      if (!link) return;
      link.classList.remove("active");
      link.href = BASE_PATH;
      link.title = "Browse stash-box scenes";
      link.replaceChildren(browserNavIcon(link), document.createTextNode("Stash Browser"));
      anchor.parentNode.insertBefore(clone, anchor.nextSibling);
    };
    watchPage(add);
  }
  function browserNavIcon(link) {
    const NS = "http://www.w3.org/2000/svg";
    const model = link.querySelector("svg");
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 512 512");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.classList.add("sb-nav-icon");
    if (model) {
      svg.setAttribute("class", `${model.getAttribute("class") || ""} sb-nav-icon`.trim());
      for (const attr of ["width", "height", "style"]) {
        const value = model.getAttribute(attr);
        if (value) svg.setAttribute(attr, value);
      }
    } else {
      svg.setAttribute("width", "1em");
      svg.setAttribute("height", "1em");
    }
    const shapes = [
      ["circle", { cx: 256, cy: 256, r: 216 }],
      ["ellipse", { cx: 256, cy: 256, rx: 100, ry: 216 }],
      ["line", { x1: 40, y1: 256, x2: 472, y2: 256 }],
      ["path", { d: "M 80 160 H 432 M 80 352 H 432" }]
    ];
    for (const [tag, attrs] of shapes) {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries({ ...attrs, fill: "none", stroke: "currentColor", "stroke-width": 40 })) {
        el.setAttribute(k, String(v));
      }
      svg.appendChild(el);
    }
    return svg;
  }
  function watchPage(add) {
    let last = window.location.href;
    new MutationObserver(() => {
      if (window.location.href !== last) {
        last = window.location.href;
        [100, 500, 1e3].forEach((ms) => setTimeout(add, ms));
      }
    }).observe(document.body, { childList: true, subtree: true });
    [100, 500, 1e3, 2e3].forEach((ms) => setTimeout(add, ms));
    add();
  }
  async function openMissingScenes(page, button) {
    const label = button.textContent;
    const fail = (message) => {
      button.textContent = message;
      setTimeout(() => {
        button.textContent = label;
        button.disabled = false;
      }, 4e3);
    };
    button.disabled = true;
    button.textContent = "Looking up...";
    try {
      const data = await runOperation({ operation: "get_endpoints", entity_type: page.kind, entity_id: page.id });
      const link = pickStashBoxLink(data);
      if (!link) return fail(`This ${page.kind} has no stash-box link`);
      const query = missingEntityQuery(page.tab, link.stashId, link.endpoint);
      window.location.assign(`${BASE_PATH}?${query}`);
    } catch (e) {
      fail(`Could not open: ${e.message}`);
    }
  }
  function setupEntityPageButton() {
    const add = () => {
      const page = localEntityPage(window.location.pathname);
      const existing = document.querySelector(".sb-open-button");
      if (!page) {
        if (existing) existing.remove();
        return;
      }
      const container = document.querySelector(".detail-header-buttons") || document.querySelector(".performer-head, .studio-head, .tag-head");
      if (!container) return;
      if (existing) {
        if (container.contains(existing)) return;
        existing.remove();
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sb-open-button btn btn-secondary";
      btn.title = "Scenes on its stash-box that you don't have yet";
      btn.textContent = "Missing scenes";
      btn.addEventListener("click", () => openMissingScenes(localEntityPage(window.location.pathname) || page, btn));
      container.appendChild(btn);
    };
    watchPage(add);
  }

  // src/components/Link.jsx
  var NavContext = React.createContext({ go: () => {
  }, source: "", back: null });
  function AppLink({ query, className, children, title }) {
    const { go } = React.useContext(NavContext);
    const onClick = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      go(query);
    };
    return /* @__PURE__ */ React.createElement("a", { href: `${BASE_PATH}${query ? `?${query}` : ""}`, className, title, onClick }, children);
  }
  function EntityLink({ tab, entity, className }) {
    const { source } = React.useContext(NavContext);
    return /* @__PURE__ */ React.createElement(AppLink, { query: entityQuery(tab, entity.id, source), className }, entity.name);
  }

  // src/components/EntityCard.jsx
  var TAB_OF = { performer: "performers", studio: "studios", tag: "tags" };
  function EntityCard({ kind, entity }) {
    const { source } = React.useContext(NavContext);
    const query = entityQuery(TAB_OF[kind], entity.id, source);
    const subtitle = entitySubtitle(kind, entity);
    const inLibrary = entity.local_id != null;
    const badge = inLibrary && /* @__PURE__ */ React.createElement("span", { className: "sb-badge sb-badge-owned", title: "In your Stash library" }, "In library");
    if (kind === "tag") {
      return /* @__PURE__ */ React.createElement("div", { className: "card sb-entity sb-entity-tag" }, /* @__PURE__ */ React.createElement(AppLink, { query, className: "sb-entity-name", title: entity.name }, entity.name, inLibrary && /* @__PURE__ */ React.createElement("span", { className: "sb-inline-mark", title: "In your Stash library" }, " \u2713")), subtitle && /* @__PURE__ */ React.createElement("div", { className: "sb-entity-sub" }, subtitle), entity.description && /* @__PURE__ */ React.createElement("div", { className: "sb-entity-desc", title: entity.description }, entity.description));
    }
    return /* @__PURE__ */ React.createElement("div", { className: `card sb-entity sb-entity-${kind}` }, /* @__PURE__ */ React.createElement(AppLink, { query, className: "sb-entity-thumb", title: entity.name }, entity.image ? /* @__PURE__ */ React.createElement("img", { src: entity.image, alt: "", loading: "lazy" }) : /* @__PURE__ */ React.createElement("span", { className: "sb-thumb-empty" }, "No image"), badge), /* @__PURE__ */ React.createElement("div", { className: "sb-entity-body" }, /* @__PURE__ */ React.createElement(AppLink, { query, className: "sb-entity-name", title: entity.name }, entity.name), subtitle && /* @__PURE__ */ React.createElement("div", { className: "sb-entity-sub", title: subtitle }, subtitle)));
  }

  // src/components/ui.jsx
  var CONTROL = "form-control form-control-sm text-input btn-secondary";
  function Field({ label, children, className }) {
    return /* @__PURE__ */ React.createElement("label", { className: `sb-field ${className || ""}` }, /* @__PURE__ */ React.createElement("span", { className: "sb-field-label" }, label), children);
  }
  function Loading({ children }) {
    return /* @__PURE__ */ React.createElement("div", { className: "sb-loading" }, /* @__PURE__ */ React.createElement("div", { className: "sb-spinner" }), children);
  }
  function ErrorNotice({ children, onRetry }) {
    return /* @__PURE__ */ React.createElement("div", { className: "alert alert-danger sb-notice" }, children, onRetry && " ", onRetry && /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-sm btn-outline-light", onClick: onRetry }, "Retry"));
  }

  // src/components/EntityList.jsx
  function EntityFilterBar({ kind, filters, onChange, endpoint }) {
    const [text, setText] = useCommittedText(filters.text, (value) => onChange({ text: value }, { replace: true }));
    const categories = useTagCategories(endpoint, kind === "tag");
    const count = activeEntityFilterCount(kind, filters);
    const sorts = entitySorts(kind);
    return /* @__PURE__ */ React.createElement("div", { className: "sb-filters" }, /* @__PURE__ */ React.createElement("div", { className: "sb-row" }, /* @__PURE__ */ React.createElement(Field, { label: "Search", className: "sb-grow" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        className: CONTROL,
        type: "search",
        value: text,
        placeholder: `Name or alias of a ${KIND_LABELS[kind].one}...`,
        onChange: (e) => setText(e.target.value)
      }
    )), kind === "performer" && /* @__PURE__ */ React.createElement(Field, { label: "Gender" }, /* @__PURE__ */ React.createElement("select", { className: CONTROL, value: filters.gender, onChange: (e) => onChange({ gender: e.target.value }) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Any"), GENDERS.map((g) => /* @__PURE__ */ React.createElement("option", { key: g.value, value: g.value }, g.label)))), kind === "tag" && categories.length > 0 && /* @__PURE__ */ React.createElement(Field, { label: "Category" }, /* @__PURE__ */ React.createElement("select", { className: CONTROL, value: filters.category, onChange: (e) => onChange({ category: e.target.value }) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Any"), categories.map((c) => /* @__PURE__ */ React.createElement("option", { key: c.id, value: c.id }, c.name)))), sorts.length > 1 && /* @__PURE__ */ React.createElement(Field, { label: "Sort" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: filters.sort,
        onChange: (e) => onChange({ sort: e.target.value, dir: void 0 })
      },
      sorts.map((s) => /* @__PURE__ */ React.createElement("option", { key: s.value, value: s.value }, s.label))
    )), /* @__PURE__ */ React.createElement(Field, { label: "Order" }, /* @__PURE__ */ React.createElement("select", { className: CONTROL, value: filters.dir, onChange: (e) => onChange({ dir: e.target.value }) }, entityDirections(filters.sort).map((o) => /* @__PURE__ */ React.createElement("option", { key: o.value, value: o.value }, o.label)))), kind === "studio" && /* @__PURE__ */ React.createElement("div", { className: "sb-checks" }, /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "checkbox",
        checked: filters.topLevel,
        onChange: (e) => onChange({ topLevel: e.target.checked })
      }
    ), " Top-level studios only"))), count > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-row" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-link btn-sm", onClick: () => onChange(clearEntityFilters(kind, filters)) }, "Clear ", count, " filter", count > 1 ? "s" : "")));
  }
  function EntityGrid({ kind, list }) {
    const sentinel = React.useRef(null);
    useOnVisible(sentinel, list.loadMore, list.hasMore && !list.loading && !list.error);
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: `sb-grid sb-grid-${kind}` }, list.items.map((e) => /* @__PURE__ */ React.createElement(EntityCard, { key: e.id, kind, entity: e }))), list.loading && /* @__PURE__ */ React.createElement(Loading, null, "Loading..."), /* @__PURE__ */ React.createElement("div", { ref: sentinel, className: "sb-sentinel" }), list.hasMore && !list.loading && /* @__PURE__ */ React.createElement("div", { className: "sb-more-row" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary", onClick: list.loadMore }, "Load more")));
  }
  function EntityList({ kind, search, route, go, endpoint, supported }) {
    const filters = React.useMemo(() => queryToEntityFilters(kind, search), [kind, search]);
    const list = useEntities(kind, filters, null, supported);
    const change = React.useCallback((patch, opts) => {
      const next = { ...filters, ...patch };
      if (patch.sort && patch.dir === void 0) next.dir = queryToEntityFilters(kind, `esort=${patch.sort}`).dir;
      go(withRoute(route, entityFiltersToQuery(kind, next)), opts);
    }, [filters, go, route, kind]);
    if (!supported) {
      return /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "This stash-box has no ", KIND_LABELS[kind].many, " to browse here. Choose another source.");
    }
    const empty = !list.loading && !list.error && list.items.length === 0;
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(EntityFilterBar, { kind, filters, onChange: change, endpoint: filters.source || endpoint }), !list.error && list.page > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-count" }, describeEntityCount({ shown: list.items.length, total: list.total, kind })), list.error && /* @__PURE__ */ React.createElement(ErrorNotice, { onRetry: list.retry }, list.error), /* @__PURE__ */ React.createElement(EntityGrid, { kind, list }), empty && /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "No ", KIND_LABELS[kind].many, " match these filters."));
  }

  // src/lib/whisparr.js
  var percent = (s) => s.progress ? ` ${s.progress}%` : "";
  var STATUS_INFO = {
    downloaded: {
      badge: () => ({ label: "Downloaded", title: "In Whisparr, file downloaded" }),
      sentence: () => "Whisparr has downloaded the file.",
      cancellable: false
    },
    downloading: {
      badge: (s) => ({ label: `Downloading${percent(s)}`, title: "Whisparr is downloading it" }),
      sentence: (s) => `Whisparr is downloading it${percent(s) ? `:${percent(s)}` : ""}${s.eta ? `, about ${s.eta} left` : ""}.`,
      cancellable: true
    },
    queued: {
      badge: () => ({ label: "Queued", title: "In the Whisparr download queue" }),
      sentence: () => "It is in Whisparr's download queue.",
      cancellable: true
    },
    stalled: {
      badge: (s) => ({ label: `Stalled${percent(s)}`, title: s.error || "The download stalled" }),
      sentence: (s) => `The download has stalled${percent(s) ? ` at${percent(s)}` : ""}${s.error ? `: ${s.error}` : "."}`,
      cancellable: true
    },
    waiting: {
      badge: () => ({ label: "Waiting", title: "Waiting in Whisparr" }),
      sentence: () => "It is in Whisparr and monitored, but nothing has been downloaded or queued yet. Search for it in Whisparr.",
      cancellable: false
    }
  };
  var MONITORED = {
    badge: () => ({ label: "In Whisparr", title: "Monitored in Whisparr" }),
    sentence: () => "It is monitored in Whisparr."
  };
  var infoFor = (status) => STATUS_INFO[status && status.status];
  function whisparrBadge(status) {
    const s = status || {};
    const info = infoFor(s);
    return { kind: info ? s.status : "whisparr", ...(info || MONITORED).badge(s) };
  }
  function describeWhisparrStatus(status) {
    return (infoFor(status) || MONITORED).sentence(status || {});
  }
  var CANCELLABLE_STATUSES = Object.keys(STATUS_INFO).filter((k) => STATUS_INFO[k].cancellable);
  function isStillMoving(status) {
    return !!status && status.status !== "downloaded";
  }
  var WHISPARR_REFRESH_MS = 2e4;
  function whisparrAction(scene, { whisparrConfigured, isStashdb: onStashdb }) {
    if (!whisparrConfigured) return { kind: "none" };
    if (scene.library_status !== "missing" && scene.library_status !== void 0) return { kind: "none" };
    if (scene.in_whisparr) return { kind: "none" };
    if (!onStashdb) return { kind: "hint", text: "Whisparr needs StashDB" };
    return { kind: "add" };
  }
  function describeWhisparrAdd(scene, result) {
    const title = scene && scene.title ? scene.title : "scene";
    if (result && result.already_exists) return `"${title}" is already in Whisparr`;
    if (result && result.search_triggered === false) {
      const why = result.search_error ? ` (${result.search_error})` : "";
      return `Added "${title}" to Whisparr without starting a search${why}`;
    }
    return `Added "${title}" to Whisparr`;
  }
  function describeCancel(result, title) {
    return result && result.removed ? `Cancelled the download of "${title}"` : `"${title}" had nothing queued`;
  }
  function initialAddChoices(options) {
    const o = options || {};
    const defaults = o.defaults || {};
    const profiles = o.quality_profiles || [];
    const roots = o.root_folders || [];
    const profile = profiles.find((p) => p.id === defaults.quality_profile) || profiles[0];
    const root = roots.includes(defaults.root_folder) ? defaults.root_folder : roots[0];
    return {
      qualityProfile: profile ? profile.id : "",
      rootFolder: root || "",
      searchOnAdd: !!defaults.search_on_add
    };
  }
  function describeQueue(items) {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return "Nothing is downloading or queued in Whisparr.";
    const count = (s) => list.filter((i) => i.status === s).length;
    return ["downloading", "queued", "stalled"].map((status) => [count(status), status]).filter(([n]) => n > 0).map(([n, status]) => `${n} ${status}`).join(", ");
  }

  // src/lib/scene.js
  var SITE_LINKS_VISIBLE = 2;
  function isStashdb(url) {
    if (!url) return false;
    try {
      return new URL(String(url).trim()).hostname.toLowerCase() === "stashdb.org";
    } catch (e) {
      return false;
    }
  }
  function isTpdb(url) {
    try {
      return /(^|\.)theporndb\.net$/i.test(new URL(String(url).trim()).hostname);
    } catch (e) {
      return false;
    }
  }
  function splitSiteLinks(urls, visible = SITE_LINKS_VISIBLE) {
    const seen = /* @__PURE__ */ new Set();
    const links = [];
    for (const u of Array.isArray(urls) ? urls : []) {
      if (!u || typeof u.url !== "string" || !/^https?:\/\//i.test(u.url)) continue;
      const site = String(u.site || "").trim() || u.url;
      if (seen.has(site)) continue;
      seen.add(site);
      links.push({ site, url: u.url });
    }
    return { shown: links.slice(0, visible), more: links.slice(visible) };
  }
  function statusBadge(scene) {
    if (scene.library_status === "owned") {
      return { kind: "owned", label: "In library", title: "A scene in your library has this stash-box ID" };
    }
    if (scene.library_status === "owned_fingerprint") {
      return { kind: "owned", label: "In library", title: "Matched to a file in your library by fingerprint" };
    }
    if (scene.in_whisparr) return whisparrBadge(scene.whisparr_status);
    return { kind: "missing", label: "Missing", title: "Not in your library" };
  }
  function formatDate(dateStr) {
    if (!dateStr) return "";
    const [year, month, day] = String(dateStr).split("-").map(Number);
    if (!year || !month || !day) return String(dateStr);
    return new Date(year, month - 1, day).toLocaleDateString(void 0, {
      year: "numeric",
      month: "short",
      day: "numeric"
    });
  }
  function formatDuration(seconds) {
    if (!seconds) return "";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor(seconds % 3600 / 60);
    const secs = Math.floor(seconds % 60);
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
  }
  function sceneFacts(scene) {
    const rows = [];
    const add = (label, value) => {
      if (value) rows.push([label, value]);
    };
    add("Released", formatDate(scene.release_date));
    if (scene.production_date && scene.production_date !== scene.release_date) add("Produced", formatDate(scene.production_date));
    add("Duration", formatDuration(scene.duration));
    add("Code", scene.code);
    add("Director", scene.director);
    add("Added to stash-box", formatDate(scene.created));
    return rows;
  }
  function describeFingerprints(list) {
    const rows = Array.isArray(list) ? list.filter((r) => r && r.count > 0) : [];
    if (!rows.length) return "";
    const most = Math.max(...rows.map((r) => r.submissions || 0));
    const counts = rows.map((r) => `${r.count} ${r.algorithm}`).join(", ");
    return most > 1 ? `${counts} (most submitted ${most}x)` : counts;
  }
  function describeCount({ shown, total, view, complete }) {
    const n = (x) => x.toLocaleString();
    const noun = `${view === "missing" ? "missing " : ""}scene${shown === 1 ? "" : "s"}`;
    if (typeof total === "number" && total >= shown && !complete) {
      return `Showing ${n(shown)} ${noun} (${n(total)} matching on the stash-box)`;
    }
    return `Showing ${n(shown)} ${noun}`;
  }

  // src/lib/bulk.js
  var SCAN_PAGE_SIZE = 100;
  var SEND_BATCH_SIZE = 10;
  var MAX_CONSECUTIVE_FAILURES = 5;
  async function scanMissing({ browse, args, onProgress, isCancelled }) {
    const found = /* @__PURE__ */ new Map();
    let inWhisparr = 0;
    let cursor = null;
    let searchOnAdd = false;
    let stoppedBecause = "";
    let complete = false;
    const seenCursors = /* @__PURE__ */ new Set();
    while (!isCancelled()) {
      let out;
      try {
        out = await browse({ ...args, view: "missing", page_size: SCAN_PAGE_SIZE, cursor: cursor || void 0 });
      } catch (e) {
        stoppedBecause = e.message || String(e);
        break;
      }
      searchOnAdd = !!out.whisparr_search_on_add;
      for (const scene of out.missing_scenes || []) {
        if (scene.in_whisparr) inWhisparr++;
        else if (!found.has(scene.stash_id)) found.set(scene.stash_id, { stash_id: scene.stash_id, title: scene.title });
      }
      if (onProgress) onProgress({ found: found.size, inWhisparr });
      if (out.error) {
        stoppedBecause = out.error;
        break;
      }
      if (!out.has_more || !out.cursor) {
        complete = true;
        break;
      }
      if (seenCursors.has(out.cursor)) {
        stoppedBecause = "The stash-box returned the same page twice";
        break;
      }
      seenCursors.add(out.cursor);
      cursor = out.cursor;
    }
    return { scenes: [...found.values()], inWhisparr, complete, stoppedBecause, whisparrSearchOnAdd: searchOnAdd };
  }
  async function sendScenes({ scenes, addMany, batchSize = SEND_BATCH_SIZE, onProgress, isCancelled }) {
    const report = { total: scenes.length, done: 0, added: 0, existing: 0, failed: [], okIds: [], cancelled: false, aborted: "" };
    let streak = 0;
    for (let i = 0; i < scenes.length; i += batchSize) {
      if (isCancelled()) {
        report.cancelled = true;
        break;
      }
      const batch = scenes.slice(i, i + batchSize);
      let rows;
      try {
        const out = await addMany(batch);
        rows = Array.isArray(out.results) ? out.results : [];
        if (!rows.length) throw new Error(out.error || "No result from Whisparr");
      } catch (e) {
        rows = batch.map((s) => ({ stash_id: s.stash_id, title: s.title, success: false, error: e.message || String(e) }));
      }
      for (const row of rows) {
        if (row.success) {
          streak = 0;
          report.okIds.push(row.stash_id);
          if (row.already_exists) report.existing++;
          else report.added++;
        } else {
          streak++;
          report.failed.push({ title: row.title, error: row.error || "Unknown error" });
        }
      }
      report.done = Math.min(scenes.length, i + batch.length);
      if (onProgress) onProgress({ ...report });
      if (streak >= MAX_CONSECUTIVE_FAILURES) {
        report.aborted = `Stopped after ${streak} failures in a row: ${report.failed[report.failed.length - 1].error}`;
        break;
      }
    }
    return report;
  }
  function describeConfirm({ count, inWhisparr, searchOnAdd, complete, stoppedBecause }) {
    const lines = [];
    lines.push({ kind: "text", text: `Add ${count.toLocaleString()} scene${count === 1 ? "" : "s"} to Whisparr?` });
    if (inWhisparr > 0) {
      lines.push({ kind: "info", text: `${inWhisparr.toLocaleString()} already in Whisparr, skipped.` });
    }
    lines.push(searchOnAdd ? { kind: "warning", text: `Search on Add is ON: Whisparr will search for each scene as it is added (${count.toLocaleString()} searches).` } : { kind: "info", text: "Search on Add is off: the scenes are added and monitored; nothing downloads until you search in Whisparr." });
    if (!complete && stoppedBecause) {
      lines.push({ kind: "warning", text: `The scan stopped early (${stoppedBecause}), so this is only the scenes found so far.` });
    }
    return lines;
  }

  // src/components/BulkSend.jsx
  function Lines({ lines }) {
    return lines.map((line, i) => /* @__PURE__ */ React.createElement("p", { key: i, className: line.kind === "text" ? "sb-bulk-lead" : `sb-bulk-${line.kind}` }, line.text));
  }
  function Progress({ done, total }) {
    const pct = total ? Math.round(done / total * 100) : 0;
    return /* @__PURE__ */ React.createElement("div", { className: "progress sb-bulk-progress", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100 }, /* @__PURE__ */ React.createElement("div", { className: "progress-bar", style: { width: `${pct}%` } }));
  }
  function BulkSend({ mode, scenes, filters, endpoint, searchOnAdd, onClose, onDone }) {
    const [phase, setPhase] = React.useState(mode === "filter" ? "scan" : "confirm");
    const [found, setFound] = React.useState(
      mode === "filter" ? null : { scenes, inWhisparr: 0, complete: true, stoppedBecause: "", whisparrSearchOnAdd: !!searchOnAdd }
    );
    const [scanProgress, setScanProgress] = React.useState({ found: 0, inWhisparr: 0 });
    const [progress, setProgress] = React.useState({ done: 0, total: 0, added: 0, existing: 0, failed: [] });
    const [report, setReport] = React.useState(null);
    const [stopping, setStopping] = React.useState(false);
    const cancelled = React.useRef(false);
    const isCancelled = () => cancelled.current;
    React.useEffect(() => {
      cancelled.current = false;
      return () => {
        cancelled.current = true;
      };
    }, []);
    React.useEffect(() => {
      if (mode !== "filter") return;
      scanMissing({ browse: browseScenes, args: filtersToArgs(filters), onProgress: setScanProgress, isCancelled }).then((result) => {
        if (cancelled.current) return;
        setFound(result);
        setPhase(result.scenes.length ? "confirm" : "nothing");
      });
    }, []);
    const start = () => {
      setPhase("send");
      setProgress({ done: 0, total: found.scenes.length, added: 0, existing: 0, failed: [] });
      sendScenes({
        scenes: found.scenes,
        addMany: (items) => addManyToWhisparr(items, endpoint),
        onProgress: setProgress,
        isCancelled
      }).then((result) => {
        setReport(result);
        setPhase("done");
        if (result.okIds.length) onDone(result.okIds);
      });
    };
    const cancelSend = () => {
      cancelled.current = true;
      setStopping(true);
    };
    const close = () => {
      cancelled.current = true;
      onClose();
    };
    const count = found ? found.scenes.length : 0;
    return /* @__PURE__ */ React.createElement("div", { className: "sb-modal-backdrop" }, /* @__PURE__ */ React.createElement("div", { className: "sb-modal card", role: "dialog", "aria-modal": "true", "aria-label": "Send to Whisparr" }, /* @__PURE__ */ React.createElement("h2", null, "Send to Whisparr"), phase === "scan" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "Collecting the missing scenes for these filters..."), /* @__PURE__ */ React.createElement("p", { className: "sb-bulk-info" }, "Found ", scanProgress.found.toLocaleString(), scanProgress.inWhisparr > 0 ? ` (${scanProgress.inWhisparr.toLocaleString()} already in Whisparr, skipped)` : ""), /* @__PURE__ */ React.createElement(Loading, null), /* @__PURE__ */ React.createElement("div", { className: "sb-modal-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary", onClick: close }, "Cancel"))), phase === "nothing" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, found.stoppedBecause ? `No missing scenes were found before the scan stopped: ${found.stoppedBecause}.` : `Nothing to send: ${found.inWhisparr > 0 ? "every missing scene is already in Whisparr." : "no missing scenes for these filters."}`), /* @__PURE__ */ React.createElement("div", { className: "sb-modal-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-primary", onClick: close }, "Close"))), phase === "confirm" && found && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Lines, { lines: describeConfirm({
      count,
      inWhisparr: found.inWhisparr,
      searchOnAdd: found.whisparrSearchOnAdd,
      complete: found.complete,
      stoppedBecause: found.stoppedBecause
    }) }), /* @__PURE__ */ React.createElement("p", { className: "sb-bulk-info" }, "Keep this page open while it runs. You can cancel; scenes already sent stay in Whisparr, and running this again skips them."), /* @__PURE__ */ React.createElement("div", { className: "sb-modal-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary", onClick: close }, "Cancel"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-primary", onClick: start }, "Add ", count.toLocaleString(), " scene", count === 1 ? "" : "s"))), phase === "send" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "Adding ", progress.done.toLocaleString(), " of ", progress.total.toLocaleString(), "..."), /* @__PURE__ */ React.createElement(Progress, { done: progress.done, total: progress.total }), /* @__PURE__ */ React.createElement("p", { className: "sb-bulk-info" }, progress.added.toLocaleString(), " added \xB7 ", progress.existing.toLocaleString(), " already there \xB7 ", progress.failed.length.toLocaleString(), " failed"), /* @__PURE__ */ React.createElement("div", { className: "sb-modal-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary", disabled: stopping, onClick: cancelSend }, stopping ? "Stopping after this batch..." : "Cancel"))), phase === "done" && report && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "sb-bulk-lead" }, report.cancelled ? "Cancelled. " : report.aborted ? "Stopped. " : "Done. ", report.added.toLocaleString(), " added, ", report.existing.toLocaleString(), " already in Whisparr,", " ", report.failed.length.toLocaleString(), " failed", report.done < report.total ? `, ${(report.total - report.done).toLocaleString()} not sent` : "", "."), report.aborted && /* @__PURE__ */ React.createElement("p", { className: "sb-bulk-warning" }, report.aborted), report.failed.length > 0 && /* @__PURE__ */ React.createElement("details", { className: "sb-bulk-failures" }, /* @__PURE__ */ React.createElement("summary", null, report.failed.length, " failed"), /* @__PURE__ */ React.createElement("ul", null, report.failed.slice(0, 50).map((f, i) => /* @__PURE__ */ React.createElement("li", { key: i }, /* @__PURE__ */ React.createElement("strong", null, f.title), ": ", f.error))), report.failed.length > 50 && /* @__PURE__ */ React.createElement("p", { className: "sb-bulk-info" }, "and ", report.failed.length - 50, " more")), /* @__PURE__ */ React.createElement("div", { className: "sb-modal-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-primary", onClick: close }, "Close")))));
  }

  // src/components/EntityPicker.jsx
  var LABELS = { performer: "performer", studio: "studio", tag: "tag" };
  function describe(kind, item) {
    if (kind === "performer") {
      const bits = [item.disambiguation, item.scene_count != null ? `${item.scene_count} scenes` : ""];
      return bits.filter(Boolean).join(" \xB7 ");
    }
    if (kind === "studio") return item.parent ? `part of ${item.parent.name}` : "";
    return item.category ? item.category.name : "";
  }
  function EntityPicker({ kind, endpoint, placeholder, selectedIds, onPick, disabled }) {
    const [text, setText] = React.useState("");
    const [open, setOpen] = React.useState(false);
    const { items, loading, error } = useEntitySuggestions(kind, text, endpoint);
    const choices = items.filter((i) => !selectedIds.includes(i.id));
    const pick = (item) => {
      onPick({ id: item.id, name: item.name });
      setText("");
      setOpen(false);
    };
    return /* @__PURE__ */ React.createElement("div", { className: "sb-picker" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        className: CONTROL,
        type: "search",
        value: text,
        disabled,
        placeholder: placeholder || `Add ${LABELS[kind]}...`,
        "aria-label": `Search ${LABELS[kind]}`,
        onChange: (e) => {
          setText(e.target.value);
          setOpen(true);
        },
        onFocus: () => setOpen(true),
        onBlur: () => setTimeout(() => setOpen(false), 150),
        onKeyDown: (e) => {
          if (e.key === "Enter" && choices[0]) {
            e.preventDefault();
            pick(choices[0]);
          }
          if (e.key === "Escape") setOpen(false);
        }
      }
    ), open && text.trim() && /* @__PURE__ */ React.createElement("ul", { className: "sb-suggest", role: "listbox" }, loading && /* @__PURE__ */ React.createElement("li", { className: "sb-suggest-note" }, "Searching..."), error && /* @__PURE__ */ React.createElement("li", { className: "sb-suggest-note sb-suggest-error" }, error), !loading && !error && choices.length === 0 && /* @__PURE__ */ React.createElement("li", { className: "sb-suggest-note" }, "No matches"), choices.map((item) => /* @__PURE__ */ React.createElement("li", { key: item.id, role: "option" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "sb-suggest-item", onMouseDown: (e) => {
      e.preventDefault();
      pick(item);
    } }, /* @__PURE__ */ React.createElement("span", null, item.name), /* @__PURE__ */ React.createElement("small", null, describe(kind, item)))))));
  }

  // src/components/FilterBar.jsx
  function Chips({ items, variant, onRemove }) {
    return /* @__PURE__ */ React.createElement(React.Fragment, null, items.map((e) => /* @__PURE__ */ React.createElement("span", { key: e.id, className: `sb-chip sb-chip-${variant}`, title: e.id }, variant === "exclude" ? "not " : "", e.name, /* @__PURE__ */ React.createElement("button", { type: "button", "aria-label": `Remove ${e.name}`, onClick: () => onRemove(e.id) }, "\xD7"))));
  }
  function FilterBar({ filters, onChange, endpoint, entitiesSupported, hide }) {
    const hidden = new Set(hide || []);
    const [text, setText] = useCommittedText(filters.text, (value) => onChange({ text: value }, { replace: true }));
    const direction = directionFor(filters.sort);
    const count = activeFilterCount(filters);
    const add = (key) => (entity) => {
      if (!filters[key].some((e) => e.id === entity.id)) onChange({ [key]: [...filters[key], entity] });
    };
    const remove = (key) => (id) => onChange({ [key]: filters[key].filter((e) => e.id !== id) });
    const ids = (key) => filters[key].map((e) => e.id);
    return /* @__PURE__ */ React.createElement("div", { className: "sb-filters" }, /* @__PURE__ */ React.createElement("div", { className: "sb-row" }, /* @__PURE__ */ React.createElement(Field, { label: "Search", className: "sb-grow" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        className: CONTROL,
        type: "search",
        value: text,
        placeholder: "Title, performer, studio...",
        onChange: (e) => setText(e.target.value)
      }
    )), /* @__PURE__ */ React.createElement(Field, { label: "Show" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: filters.view,
        onChange: (e) => onChange({ view: e.target.value })
      },
      /* @__PURE__ */ React.createElement("option", { value: "all" }, "All scenes"),
      /* @__PURE__ */ React.createElement("option", { value: "missing" }, "Only missing")
    )), /* @__PURE__ */ React.createElement(Field, { label: "Sort" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: filters.sort,
        onChange: (e) => onChange({ sort: e.target.value })
      },
      SORTS.map((s) => /* @__PURE__ */ React.createElement("option", { key: s.value, value: s.value }, s.label))
    )), !direction.hidden && /* @__PURE__ */ React.createElement(Field, { label: "Order" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: filters.dir,
        onChange: (e) => onChange({ dir: e.target.value })
      },
      direction.options.map((o) => /* @__PURE__ */ React.createElement("option", { key: o.value, value: o.value }, o.label))
    ))), /* @__PURE__ */ React.createElement("div", { className: "sb-row" }, /* @__PURE__ */ React.createElement(Field, { label: "Released from" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        className: CONTROL,
        type: "date",
        value: filters.from,
        max: filters.to || void 0,
        onChange: (e) => onChange({ from: e.target.value })
      }
    )), /* @__PURE__ */ React.createElement(Field, { label: "to" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        className: CONTROL,
        type: "date",
        value: filters.to,
        min: filters.from || void 0,
        onChange: (e) => onChange({ to: e.target.value })
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "sb-checks" }, !hidden.has("performers") && /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "checkbox",
        checked: filters.favPerformers,
        onChange: (e) => onChange({ favPerformers: e.target.checked })
      }
    ), " Favorite performers"), !hidden.has("studios") && /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "checkbox",
        checked: filters.favStudios,
        onChange: (e) => onChange({ favStudios: e.target.checked })
      }
    ), " Favorite studios"), !hidden.has("tags") && /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "checkbox",
        checked: filters.favTags,
        onChange: (e) => onChange({ favTags: e.target.checked })
      }
    ), " Favorite tags"))), /* @__PURE__ */ React.createElement("div", { className: "sb-row sb-pickers" }, !hidden.has("performers") && /* @__PURE__ */ React.createElement("div", { className: "sb-picker-col" }, /* @__PURE__ */ React.createElement(
      EntityPicker,
      {
        kind: "performer",
        endpoint,
        disabled: !entitiesSupported,
        selectedIds: ids("performers"),
        onPick: add("performers")
      }
    ), /* @__PURE__ */ React.createElement(Chips, { items: filters.performers, variant: "include", onRemove: remove("performers") })), !hidden.has("studios") && /* @__PURE__ */ React.createElement("div", { className: "sb-picker-col" }, /* @__PURE__ */ React.createElement(
      EntityPicker,
      {
        kind: "studio",
        endpoint,
        disabled: !entitiesSupported,
        selectedIds: ids("studios"),
        onPick: add("studios")
      }
    ), /* @__PURE__ */ React.createElement(Chips, { items: filters.studios, variant: "include", onRemove: remove("studios") })), !hidden.has("tags") && /* @__PURE__ */ React.createElement("div", { className: "sb-picker-col" }, /* @__PURE__ */ React.createElement(
      EntityPicker,
      {
        kind: "tag",
        endpoint,
        disabled: !entitiesSupported,
        placeholder: "Add tag...",
        selectedIds: ids("tags"),
        onPick: add("tags")
      }
    ), /* @__PURE__ */ React.createElement(Chips, { items: filters.tags, variant: "include", onRemove: remove("tags") }), filters.tags.length > 1 && /* @__PURE__ */ React.createElement(
      "select",
      {
        className: `${CONTROL} sb-tagmode`,
        value: filters.tagMode,
        "aria-label": "Match any or all of the tags",
        onChange: (e) => onChange({ tagMode: e.target.value })
      },
      /* @__PURE__ */ React.createElement("option", { value: "any" }, "Any of these tags"),
      /* @__PURE__ */ React.createElement("option", { value: "all" }, "All of these tags")
    )), /* @__PURE__ */ React.createElement("div", { className: "sb-picker-col" }, /* @__PURE__ */ React.createElement(
      EntityPicker,
      {
        kind: "tag",
        endpoint,
        disabled: !entitiesSupported,
        placeholder: "Exclude tag...",
        selectedIds: ids("excluded"),
        onPick: add("excluded")
      }
    ), /* @__PURE__ */ React.createElement(Chips, { items: filters.excluded, variant: "exclude", onRemove: remove("excluded") }))), count > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-row" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-link btn-sm", onClick: () => onChange(clearFilters(filters)) }, "Clear ", count, " filter", count > 1 ? "s" : "")));
  }

  // src/components/SceneCard.jsx
  function SiteLinks({ urls }) {
    const { shown, more } = splitSiteLinks(urls);
    return /* @__PURE__ */ React.createElement(React.Fragment, null, shown.map((l) => /* @__PURE__ */ React.createElement(
      "a",
      {
        key: l.url,
        className: "btn btn-secondary btn-sm sb-link",
        href: l.url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: l.url
      },
      l.site
    )), more.length > 0 && /* @__PURE__ */ React.createElement("details", { className: "sb-more" }, /* @__PURE__ */ React.createElement("summary", { className: "btn btn-secondary btn-sm", title: "More sites" }, "+", more.length), /* @__PURE__ */ React.createElement("div", { className: "sb-more-list" }, more.map((l) => /* @__PURE__ */ React.createElement(
      "a",
      {
        key: l.url,
        className: "btn btn-secondary btn-sm sb-link",
        href: l.url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: l.url
      },
      l.site
    )))));
  }
  function WhisparrButton({ scene, endpoint, onAdded, notify }) {
    const [busy, setBusy] = React.useState(false);
    const add = async () => {
      setBusy(true);
      try {
        const result = await addToWhisparr(scene.stash_id, scene.title, endpoint);
        onAdded(scene.stash_id);
        notify(describeWhisparrAdd(scene, result), "success");
      } catch (e) {
        notify(`Could not add "${scene.title}": ${e.message}`, "danger");
        setBusy(false);
      }
    };
    return /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-primary btn-sm sb-whisparr", disabled: busy, onClick: add }, busy ? "Adding..." : "Add to Whisparr");
  }
  function SceneCard({ scene, ctx, selected, onToggle }) {
    const { source } = React.useContext(NavContext);
    const badge = statusBadge(scene);
    const action = whisparrAction(scene, ctx);
    const date = formatDate(scene.release_date);
    const duration = formatDuration(scene.duration);
    const performers = scene.performers || [];
    return /* @__PURE__ */ React.createElement("div", { className: `card sb-card${selected ? " sb-card-selected" : ""}` }, /* @__PURE__ */ React.createElement("div", { className: "sb-thumb" }, onToggle && action.kind === "add" && /* @__PURE__ */ React.createElement("label", { className: "sb-select", title: "Select to send several scenes to Whisparr at once" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "checkbox",
        checked: !!selected,
        onChange: () => onToggle(scene),
        "aria-label": `Select ${scene.title}`
      }
    )), ctx.detail ? /* @__PURE__ */ React.createElement(AppLink, { query: sceneQuery(scene.stash_id, source), className: "sb-thumb-link" }, scene.thumbnail ? /* @__PURE__ */ React.createElement("img", { src: scene.thumbnail, alt: "", loading: "lazy" }) : /* @__PURE__ */ React.createElement("div", { className: "sb-thumb-empty" }, "No image")) : scene.thumbnail ? /* @__PURE__ */ React.createElement("img", { src: scene.thumbnail, alt: "", loading: "lazy" }) : /* @__PURE__ */ React.createElement("div", { className: "sb-thumb-empty" }, "No image"), /* @__PURE__ */ React.createElement("span", { className: `sb-badge sb-badge-${badge.kind}`, title: badge.title }, badge.label), duration && /* @__PURE__ */ React.createElement("span", { className: "sb-duration" }, duration)), /* @__PURE__ */ React.createElement("div", { className: "sb-info" }, /* @__PURE__ */ React.createElement("div", { className: "sb-title", title: scene.title }, ctx.detail ? /* @__PURE__ */ React.createElement(AppLink, { query: sceneQuery(scene.stash_id, source) }, scene.title) : scene.title), /* @__PURE__ */ React.createElement("div", { className: "sb-meta" }, scene.studio && (scene.studio.id ? /* @__PURE__ */ React.createElement(EntityLink, { tab: "studios", entity: scene.studio, className: "sb-studio" }) : /* @__PURE__ */ React.createElement("span", { className: "sb-studio" }, scene.studio.name)), date && /* @__PURE__ */ React.createElement("span", null, date)), performers.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-performers", title: performers.map((p) => p.name).join(", ") }, performers.map((p, i) => /* @__PURE__ */ React.createElement(React.Fragment, { key: p.id || i }, i > 0 && ", ", p.id ? /* @__PURE__ */ React.createElement(EntityLink, { tab: "performers", entity: p }) : p.name)))), /* @__PURE__ */ React.createElement("div", { className: "sb-actions" }, action.kind === "add" && /* @__PURE__ */ React.createElement(WhisparrButton, { scene, endpoint: ctx.endpoint, onAdded: ctx.onAdded, notify: ctx.notify }), action.kind === "hint" && /* @__PURE__ */ React.createElement("span", { className: "sb-hint" }, action.text), /* @__PURE__ */ React.createElement(
      "a",
      {
        className: "btn btn-secondary btn-sm sb-link",
        href: `${ctx.boxUrl}/scenes/${scene.stash_id}`,
        target: "_blank",
        rel: "noopener noreferrer"
      },
      "View"
    ), /* @__PURE__ */ React.createElement(SiteLinks, { urls: scene.urls })));
  }

  // src/components/SceneBrowser.jsx
  function noFavoritesText(types, box) {
    const list = (types || []).map(String);
    const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}` : list[0];
    return `You have no favorite ${joined} linked to ${box || "this stash-box"}, so this filter matches no scenes.`;
  }
  function Notices({ meta, filters }) {
    if (!meta) return null;
    const notes = [];
    if (meta.unsupported_filters && meta.unsupported_filters.length) {
      notes.push(["warning", `${meta.stashdb_name} can't filter by ${meta.unsupported_filters.join(", ")}; those filters were ignored.`]);
    }
    if (meta.empty_filter_types && meta.empty_filter_types.length) {
      notes.push(["info", noFavoritesText(meta.empty_filter_types, meta.stashdb_name)]);
    }
    if (meta.whisparr_error) {
      notes.push(["warning", `Whisparr status unavailable: ${meta.whisparr_error}. Run Test Whisparr Connection.`]);
    }
    if (meta.favorites_limited) {
      notes.push(["info", `Only your first ${meta.favorites_query_limit || 10} favorite performers/studios are searched on ThePornDB (most engaged first).`]);
    }
    if (filters.sort === "TRENDING") notes.push(["info", TRENDING_NOTE]);
    if (meta.excluded_tags_applied) notes.push(["info", "Your excluded-tags setting is applied."]);
    if (meta.fingerprint_matching !== false && meta.fingerprint_index === false) {
      notes.push(["info", `No fingerprint index for ${meta.stashdb_name} yet, so scenes you have without a ${meta.stashdb_name} ID show as missing. Build it from Settings > Tasks (Build Fingerprint Index).`]);
    } else if (meta.fingerprint_index && meta.fingerprint_index_complete === false) {
      notes.push(["info", "The fingerprint index is incomplete: its last build stopped early. Rebuild it from Settings > Tasks."]);
    }
    return notes.map(([kind, text]) => /* @__PURE__ */ React.createElement("div", { key: text, className: `alert alert-${kind} sb-notice` }, text));
  }
  function SceneBrowser({ search, route, go, defaultEndpoint, notify, pinned }) {
    const filters = React.useMemo(() => queryToFilters(search), [search]);
    const effective = React.useMemo(
      () => pinned ? { ...filters, [pinned.key]: [pinned.entity, ...filters[pinned.key]] } : filters,
      [filters, pinned]
    );
    const scenes = useScenes(effective, true);
    const sentinel = React.useRef(null);
    const [selected, setSelected] = React.useState(() => /* @__PURE__ */ new Map());
    const change = React.useCallback((patch, opts) => {
      go(withRoute(route, filtersToQuery({ ...filters, ...patch })), opts);
    }, [filters, go, route]);
    const endpoint = filters.source || defaultEndpoint;
    const meta = scenes.meta;
    const onStashdb = meta ? !!meta.is_stashdb : isStashdb(endpoint);
    const listKey = JSON.stringify([endpoint, effective]);
    React.useEffect(() => {
      setSelected(/* @__PURE__ */ new Map());
    }, [listKey]);
    const ctx = React.useMemo(() => ({
      endpoint,
      boxUrl: meta ? meta.stashdb_url : "",
      notify,
      whisparrConfigured: !!(meta && meta.whisparr_configured),
      isStashdb: onStashdb,
      detail: !isTpdb(endpoint),
      // ThePornDB has no scene lookup, so its cards don't open a scene page
      onAdded: (stashId) => scenes.patchScene(stashId, { in_whisparr: true, whisparr_status: { status: "monitored" } })
    }), [endpoint, notify, meta, onStashdb, scenes.patchScene]);
    const toggle = React.useCallback((scene) => {
      setSelected((current) => {
        const next = new Map(current);
        if (next.has(scene.stash_id)) next.delete(scene.stash_id);
        else next.set(scene.stash_id, { stash_id: scene.stash_id, title: scene.title });
        return next;
      });
    }, []);
    const canSend = ctx.whisparrConfigured && onStashdb;
    const addable = scenes.scenes.filter((s) => s.library_status === "missing" && !s.in_whisparr);
    const selectLoaded = () => setSelected(new Map(addable.map((s) => [s.stash_id, { stash_id: s.stash_id, title: s.title }])));
    const [bulk, setBulk] = React.useState(null);
    const onBulkDone = React.useCallback((okIds) => {
      scenes.patchMany(okIds, { in_whisparr: true, whisparr_status: { status: "monitored" } });
      setSelected((current) => {
        const next = new Map(current);
        okIds.forEach((id) => next.delete(id));
        return next;
      });
    }, [scenes.patchMany]);
    useOnVisible(sentinel, scenes.loadMore, scenes.hasMore && !scenes.loading && !scenes.error && !scenes.warning);
    const empty = !scenes.loading && !scenes.error && scenes.scenes.length === 0;
    const hide = pinned ? [pinned.key] : [];
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(
      FilterBar,
      {
        filters,
        onChange: change,
        endpoint: filters.source,
        hide,
        entitiesSupported: !isTpdb(endpoint)
      }
    ), /* @__PURE__ */ React.createElement(Notices, { meta, filters }), scenes.warning && /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, scenes.warning), meta && !scenes.error && /* @__PURE__ */ React.createElement("div", { className: "sb-count-row" }, /* @__PURE__ */ React.createElement("div", { className: "sb-count" }, describeCount({ shown: scenes.scenes.length, total: meta.total_on_stashdb, view: filters.view, complete: meta.is_complete })), canSend && /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        className: "btn btn-primary btn-sm",
        onClick: () => setBulk({ mode: "filter" }),
        title: "Collect every scene these filters match that you don't have, and add them to Whisparr"
      },
      "Send all missing to Whisparr"
    )), scenes.error && /* @__PURE__ */ React.createElement(ErrorNotice, { onRetry: scenes.retry }, scenes.error), /* @__PURE__ */ React.createElement("div", { className: "sb-grid" }, scenes.scenes.map((scene) => /* @__PURE__ */ React.createElement(
      SceneCard,
      {
        key: scene.stash_id,
        scene,
        ctx,
        selected: selected.has(scene.stash_id),
        onToggle: canSend ? toggle : void 0
      }
    ))), scenes.loading && /* @__PURE__ */ React.createElement(Loading, null, "Loading scenes..."), empty && !scenes.warning && /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, filters.view === "missing" && meta && meta.is_complete ? "Nothing missing for these filters." : "No scenes match these filters."), /* @__PURE__ */ React.createElement("div", { ref: sentinel, className: "sb-sentinel" }), scenes.hasMore && !scenes.loading && /* @__PURE__ */ React.createElement("div", { className: "sb-more-row" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary", onClick: scenes.loadMore }, "Load more")), canSend && selected.size > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-selection-bar", role: "region", "aria-label": "Selected scenes" }, /* @__PURE__ */ React.createElement("span", null, selected.size, " selected"), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        className: "btn btn-primary btn-sm",
        onClick: () => setBulk({ mode: "selected", scenes: [...selected.values()] })
      },
      "Send ",
      selected.size,
      " to Whisparr"
    ), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: selectLoaded }, "Select all ", addable.length, " loaded"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-link btn-sm", onClick: () => setSelected(/* @__PURE__ */ new Map()) }, "Clear")), bulk && /* @__PURE__ */ React.createElement(
      BulkSend,
      {
        mode: bulk.mode,
        scenes: bulk.scenes,
        filters: effective,
        endpoint,
        searchOnAdd: !!(meta && meta.whisparr_search_on_add),
        onClose: () => setBulk(null),
        onDone: onBulkDone
      }
    ));
  }

  // src/components/EntityDetail.jsx
  var PIN_KEY = { performer: "performers", studio: "studios", tag: "tags" };
  var BOX_PATH = { performer: "performers", studio: "studios", tag: "tags" };
  var STUDIO_FILTERS = defaultEntityFilters("studio");
  function Facts({ rows }) {
    if (!rows.length) return null;
    return /* @__PURE__ */ React.createElement("dl", { className: "sb-facts" }, rows.map(([label, value]) => /* @__PURE__ */ React.createElement(React.Fragment, { key: label }, /* @__PURE__ */ React.createElement("dt", null, label), /* @__PURE__ */ React.createElement("dd", null, value))));
  }
  function SubStudios({ id, source }) {
    const list = useEntities("studio", STUDIO_FILTERS, { parent_id: id, endpoint: source || void 0 });
    if (list.page === 0 || !list.loading && list.items.length === 0) return null;
    return /* @__PURE__ */ React.createElement("details", { className: "sb-substudios", open: list.total <= 12 }, /* @__PURE__ */ React.createElement("summary", null, "Sub-studios (", list.total.toLocaleString(), ")"), /* @__PURE__ */ React.createElement(EntityGrid, { kind: "studio", list }));
  }
  function EntityDetail({ kind, tab, id, search, route, go, defaultEndpoint, notify, supported }) {
    const source = new URLSearchParams(search).get("src") || "";
    const { entity, boxUrl, loading, error } = useEntity(kind, id, source);
    React.useEffect(() => {
      if (entity) setPageTitle(`${entity.name} | Stash Browser`);
    }, [entity]);
    const label = KIND_LABELS[kind];
    const back = /* @__PURE__ */ React.createElement("div", { className: "sb-back" }, /* @__PURE__ */ React.createElement(AppLink, { query: tabQuery(tab, source) }, "\u2190 All ", label.many));
    if (!supported) {
      return /* @__PURE__ */ React.createElement(React.Fragment, null, back, /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "This stash-box has no ", label.many, " to browse here. Choose another source."));
    }
    if (loading) return /* @__PURE__ */ React.createElement(React.Fragment, null, back, /* @__PURE__ */ React.createElement(Loading, null, "Loading ", label.one, "..."));
    if (error || !entity) {
      return /* @__PURE__ */ React.createElement(React.Fragment, null, back, /* @__PURE__ */ React.createElement(ErrorNotice, null, error || `That ${label.one} was not found.`));
    }
    const boxLink = boxUrl ? `${boxUrl}/${BOX_PATH[kind]}/${kind === "tag" ? encodeURIComponent(entity.name) : entity.id}` : "";
    const facts = kind === "performer" ? performerFacts(entity) : [];
    const pinned = { key: PIN_KEY[kind], entity: { id: entity.id, name: entity.name } };
    return /* @__PURE__ */ React.createElement(React.Fragment, null, back, /* @__PURE__ */ React.createElement("div", { className: `card sb-detail sb-detail-${kind}` }, kind !== "tag" && /* @__PURE__ */ React.createElement("div", { className: "sb-detail-image" }, entity.image ? /* @__PURE__ */ React.createElement("img", { src: entity.image, alt: "" }) : /* @__PURE__ */ React.createElement("span", { className: "sb-thumb-empty" }, "No image")), /* @__PURE__ */ React.createElement("div", { className: "sb-detail-info" }, /* @__PURE__ */ React.createElement("h2", null, entity.name, entity.disambiguation && /* @__PURE__ */ React.createElement("small", { className: "sb-detail-dis" }, " (", entity.disambiguation, ")")), entity.deleted && /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "This ", label.one, " was deleted on the stash-box."), entity.merged_into_id && /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "Merged into another performer.", " ", /* @__PURE__ */ React.createElement(AppLink, { query: entityQuery(tab, entity.merged_into_id, source) }, "Open it")), kind === "studio" && entity.parent && /* @__PURE__ */ React.createElement("div", { className: "sb-detail-line" }, "Part of ", /* @__PURE__ */ React.createElement(AppLink, { query: entityQuery("studios", entity.parent.id, source) }, entity.parent.name)), kind === "tag" && entity.category && /* @__PURE__ */ React.createElement("div", { className: "sb-detail-line" }, "Category: ", entity.category.name), kind === "tag" && entity.description && /* @__PURE__ */ React.createElement("p", { className: "sb-detail-desc" }, entity.description), entity.aliases.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-detail-line sb-detail-aliases" }, "Also known as ", entity.aliases.join(", ")), kind === "performer" && entity.scene_count != null && /* @__PURE__ */ React.createElement("div", { className: "sb-detail-line" }, entity.scene_count.toLocaleString(), " scenes on the stash-box"), /* @__PURE__ */ React.createElement(Facts, { rows: facts }), /* @__PURE__ */ React.createElement("div", { className: "sb-detail-links" }, entity.local_id != null && /* @__PURE__ */ React.createElement(
      "a",
      {
        className: "btn btn-success btn-sm sb-link sb-local-link",
        href: localPagePath(kind, entity.local_id),
        title: "Open it in your Stash"
      },
      "In your library"
    ), boxLink && /* @__PURE__ */ React.createElement("a", { className: "btn btn-secondary btn-sm sb-link", href: boxLink, target: "_blank", rel: "noopener noreferrer" }, "Open on stash-box"), (entity.urls || []).map((u) => /* @__PURE__ */ React.createElement(
      "a",
      {
        key: u.url,
        className: "btn btn-secondary btn-sm sb-link",
        href: u.url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: u.url
      },
      u.site
    ))))), kind === "studio" && /* @__PURE__ */ React.createElement(SubStudios, { id: entity.id, source }), /* @__PURE__ */ React.createElement("h3", { className: "sb-section" }, "Scenes"), /* @__PURE__ */ React.createElement(
      SceneBrowser,
      {
        search,
        route,
        go,
        defaultEndpoint,
        notify,
        pinned
      }
    ));
  }

  // src/components/Gallery.jsx
  function Gallery({ images, title }) {
    const [index, setIndex] = React.useState(0);
    const list = images || [];
    if (list.length === 0) return /* @__PURE__ */ React.createElement("div", { className: "sb-scene-image" }, /* @__PURE__ */ React.createElement("span", { className: "sb-thumb-empty" }, "No image"));
    const current = list[Math.min(index, list.length - 1)];
    return /* @__PURE__ */ React.createElement("div", { className: "sb-scene-media" }, /* @__PURE__ */ React.createElement("div", { className: "sb-scene-image" }, /* @__PURE__ */ React.createElement("a", { href: current.url, target: "_blank", rel: "noopener noreferrer", title: "Open the full image" }, /* @__PURE__ */ React.createElement("img", { src: current.url, alt: title }))), list.length > 1 && /* @__PURE__ */ React.createElement("div", { className: "sb-scene-thumbs" }, list.map((img, i) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: `${i}:${img.url}`,
        type: "button",
        className: `sb-scene-thumb${i === index ? " sb-scene-thumb-active" : ""}`,
        onClick: () => setIndex(i),
        "aria-label": `Image ${i + 1} of ${list.length}`
      },
      /* @__PURE__ */ React.createElement("img", { src: img.url, alt: "", loading: "lazy" })
    ))));
  }

  // src/lib/match.js
  function matchLabel(kind) {
    if (kind === "fingerprint") return "Same file";
    if (kind === "code") return "Same code";
    return "Looks similar";
  }
  function matchSummary(result) {
    const exact = result && result.exact || [];
    const similar = result && result.candidates || [];
    if (exact.length) {
      const how = exact[0].match === "fingerprint" ? "the same file fingerprint" : "the same code";
      return exact.length === 1 ? `Found on StashDB: it has ${how}.` : `${exact.length} scenes on StashDB match (${how}). Check which one you want.`;
    }
    if (similar.length) {
      return `No exact match on StashDB. ${similar.length === 1 ? "1 scene looks" : `${similar.length} scenes look`} similar: open View to compare it with this one, then send the right one.`;
    }
    return "Nothing on StashDB looks like this scene. It is probably not on StashDB yet, so Whisparr can't get it.";
  }
  function matchFacts(scene, formatDate2, formatDuration2) {
    return [
      formatDate2(scene.release_date),
      scene.studio && scene.studio.name,
      formatDuration2(scene.duration),
      scene.code
    ].filter(Boolean).join(" \xB7 ");
  }

  // src/components/AddForm.jsx
  function AddForm({ scene, endpoint, notify, onAdded }) {
    const { options, loading, error } = useWhisparrOptions(true);
    const [choices, setChoices] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => {
      if (options) setChoices(initialAddChoices(options));
    }, [options]);
    if (loading || !options && !error) return /* @__PURE__ */ React.createElement(Loading, null, "Asking Whisparr...");
    if (error || options.error) {
      return /* @__PURE__ */ React.createElement(ErrorNotice, null, "Could not read Whisparr's settings: ", error || options.error);
    }
    if (!choices) return null;
    const set = (patch) => setChoices((c) => ({ ...c, ...patch }));
    const ready = choices.qualityProfile !== "" && choices.rootFolder !== "";
    const add = async () => {
      setBusy(true);
      try {
        const result = await addToWhisparr(scene.stash_id, scene.title, endpoint, choices);
        notify(describeWhisparrAdd(scene, result), "success");
        onAdded();
      } catch (e) {
        notify(`Could not add "${scene.title}": ${e.message}`, "danger");
        setBusy(false);
      }
    };
    return /* @__PURE__ */ React.createElement("div", { className: "sb-add-form" }, /* @__PURE__ */ React.createElement("label", { className: "sb-field" }, /* @__PURE__ */ React.createElement("span", { className: "sb-field-label" }, "Quality profile"), /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: choices.qualityProfile,
        onChange: (e) => set({ qualityProfile: Number(e.target.value) }),
        disabled: busy
      },
      options.quality_profiles.map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: p.id }, p.name))
    )), /* @__PURE__ */ React.createElement("label", { className: "sb-field" }, /* @__PURE__ */ React.createElement("span", { className: "sb-field-label" }, "Root folder"), /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: choices.rootFolder,
        onChange: (e) => set({ rootFolder: e.target.value }),
        disabled: busy
      },
      options.root_folders.map((r) => /* @__PURE__ */ React.createElement("option", { key: r, value: r }, r))
    )), /* @__PURE__ */ React.createElement("label", { className: "sb-add-search" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "checkbox",
        checked: choices.searchOnAdd,
        disabled: busy,
        onChange: (e) => set({ searchOnAdd: e.target.checked })
      }
    ), " ", "Search for it right away"), !ready && /* @__PURE__ */ React.createElement("div", { className: "sb-hint" }, "Whisparr has no ", options.quality_profiles.length ? "root folder" : "quality profile", " to choose."), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-primary sb-whisparr", disabled: busy || !ready, onClick: add }, busy ? "Adding..." : "Add to Whisparr"));
  }

  // src/components/Modal.jsx
  function Modal({ title, onClose, wide, children }) {
    const close = React.useRef(onClose);
    close.current = onClose;
    React.useEffect(() => {
      const onKey = (e) => {
        if (e.key === "Escape") close.current();
      };
      document.addEventListener("keydown", onKey);
      return () => document.removeEventListener("keydown", onKey);
    }, []);
    return /* @__PURE__ */ React.createElement("div", { className: "sb-modal-backdrop", onMouseDown: (e) => {
      if (e.target === e.currentTarget) onClose();
    } }, /* @__PURE__ */ React.createElement("div", { className: `sb-modal card${wide ? " sb-modal-wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": title }, /* @__PURE__ */ React.createElement("div", { className: "sb-modal-head" }, /* @__PURE__ */ React.createElement("h2", null, title), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: onClose }, "Close")), children));
  }

  // src/components/ConfirmButton.jsx
  function ConfirmButton({ label, confirmLabel, onConfirm, disabled, className }) {
    const [armed, setArmed] = React.useState(false);
    React.useEffect(() => {
      if (!armed) return void 0;
      const timer = setTimeout(() => setArmed(false), 5e3);
      return () => clearTimeout(timer);
    }, [armed]);
    return /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        className,
        disabled,
        onClick: () => {
          if (!armed) {
            setArmed(true);
            return;
          }
          setArmed(false);
          onConfirm();
        }
      },
      armed ? confirmLabel : label
    );
  }

  // src/components/WhisparrPanel.jsx
  function WhisparrActions({ movieId, title, status, notify, reload }) {
    const [busy, act] = useWhisparrAction(notify, () => reload({ fresh: true }));
    if (movieId === void 0 || movieId === null) return null;
    const cancellable = CANCELLABLE_STATUSES.includes(status && status.status);
    return /* @__PURE__ */ React.createElement("div", { className: "sb-whisparr-actions" }, cancellable && /* @__PURE__ */ React.createElement(
      ConfirmButton,
      {
        className: "btn btn-secondary btn-sm",
        disabled: busy,
        label: "Cancel download",
        confirmLabel: "Click again to cancel",
        onConfirm: () => act(
          () => cancelWhisparrDownload(movieId),
          (r) => describeCancel(r, title)
        )
      }
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        disabled: busy,
        onClick: () => act(
          () => removeFromWhisparr(movieId, "unmonitor"),
          () => `"${title}" is unmonitored: Whisparr won't download it again`
        )
      },
      "Unmonitor"
    ), /* @__PURE__ */ React.createElement(
      ConfirmButton,
      {
        className: "btn btn-danger btn-sm",
        disabled: busy,
        label: "Delete from Whisparr",
        confirmLabel: "Click again to delete",
        onConfirm: () => act(
          () => removeFromWhisparr(movieId, "delete"),
          () => `Deleted "${title}" from Whisparr`
        )
      }
    ));
  }
  function WhisparrPanel({ data, scene, notify, reload, loading, foreign }) {
    const w = data.whisparr;
    let body;
    if (data.library_status !== "missing") {
      body = /* @__PURE__ */ React.createElement("p", null, "You already have this scene, so there is nothing to add.");
    } else if (!w.configured) {
      body = /* @__PURE__ */ React.createElement("p", null, "Whisparr is not set up. Enter its URL and API key in the plugin settings to send scenes to it.");
    } else if (!data.is_stashdb) {
      body = foreign || /* @__PURE__ */ React.createElement("p", null, "Whisparr matches scenes by StashDB ID, so only StashDB scenes can be sent to it.");
    } else if (w.error) {
      body = /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "Whisparr status unavailable: ", w.error);
    } else if (w.in_whisparr) {
      body = /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, describeWhisparrStatus(w.status)), /* @__PURE__ */ React.createElement(
        WhisparrActions,
        {
          movieId: w.status && w.status.whisparr_id,
          title: scene.title,
          status: w.status,
          notify,
          reload
        }
      ), /* @__PURE__ */ React.createElement("div", { className: "sb-whisparr-refresh" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => reload({ fresh: true }), disabled: loading }, loading ? "Refreshing..." : "Refresh status"), isStillMoving(w.status) && /* @__PURE__ */ React.createElement("span", { className: "sb-hint" }, "Updates every ", WHISPARR_REFRESH_MS / 1e3, " seconds while this page is open.")));
    } else {
      body = /* @__PURE__ */ React.createElement(AddForm, { scene, endpoint: data.endpoint, notify, onAdded: () => reload({ fresh: true }) });
    }
    return /* @__PURE__ */ React.createElement("section", { className: "sb-scene-whisparr", "aria-label": "Whisparr" }, /* @__PURE__ */ React.createElement("h3", { className: "sb-section" }, "Whisparr"), body);
  }

  // src/components/StashdbMatches.jsx
  var stateOf = (item, live) => ({
    library_status: item.library_status,
    in_whisparr: item.in_whisparr,
    whisparr_status: item.whisparr_status,
    ...live[item.scene.stash_id] || {}
  });
  function SceneColumn({ heading, scene, link }) {
    const facts = sceneFacts(scene);
    const names = (scene.performers || []).map((p) => p.name).filter(Boolean);
    return /* @__PURE__ */ React.createElement("div", { className: "sb-compare-col" }, /* @__PURE__ */ React.createElement("h3", { className: "sb-compare-heading" }, heading), /* @__PURE__ */ React.createElement(Gallery, { images: scene.images, title: scene.title }), /* @__PURE__ */ React.createElement("div", { className: "sb-compare-title" }, scene.title), scene.studio && /* @__PURE__ */ React.createElement("div", { className: "sb-detail-line" }, /* @__PURE__ */ React.createElement("span", { className: "sb-studio" }, scene.studio.name)), facts.length > 0 && /* @__PURE__ */ React.createElement("dl", { className: "sb-facts" }, facts.map(([label, value]) => /* @__PURE__ */ React.createElement(React.Fragment, { key: label }, /* @__PURE__ */ React.createElement("dt", null, label), /* @__PURE__ */ React.createElement("dd", null, value)))), names.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-compare-performers" }, names.join(", ")), link && /* @__PURE__ */ React.createElement("a", { className: "btn btn-secondary btn-sm sb-link", href: link, target: "_blank", rel: "noopener noreferrer" }, "Open on StashDB"));
  }
  function MatchView({ match, source, sourceName, endpoint, notify, onState }) {
    const id = match.scene.stash_id;
    const { data, loading, error, reload } = useScene(id, endpoint);
    React.useEffect(() => {
      if (data) onState(id, { library_status: data.library_status, in_whisparr: data.whisparr.in_whisparr, whisparr_status: data.whisparr.status });
    }, [data]);
    return /* @__PURE__ */ React.createElement(React.Fragment, null, match.reasons.length > 0 && /* @__PURE__ */ React.createElement("p", { className: "sb-compare-why" }, "Suggested because: ", match.reasons.join(", "), "."), /* @__PURE__ */ React.createElement("div", { className: "sb-compare" }, /* @__PURE__ */ React.createElement(SceneColumn, { heading: `This scene (${sourceName})`, scene: source }), data ? /* @__PURE__ */ React.createElement(SceneColumn, { heading: "On StashDB", scene: data.scene, link: `${data.stashdb_url}/scenes/${id}` }) : /* @__PURE__ */ React.createElement("div", { className: "sb-compare-col" }, /* @__PURE__ */ React.createElement("h3", { className: "sb-compare-heading" }, "On StashDB"), loading ? /* @__PURE__ */ React.createElement(Loading, null, "Loading scene...") : /* @__PURE__ */ React.createElement(ErrorNotice, { onRetry: () => reload() }, error))), data && /* @__PURE__ */ React.createElement(WhisparrPanel, { data, scene: data.scene, notify, reload, loading }));
  }
  function MatchRow({ item, live, onView, children }) {
    const scene = item.scene;
    const badge = statusBadge(stateOf(item, live));
    return /* @__PURE__ */ React.createElement("li", { className: "sb-match card" }, /* @__PURE__ */ React.createElement("div", { className: "sb-match-thumb" }, scene.thumbnail ? /* @__PURE__ */ React.createElement("img", { src: scene.thumbnail, alt: "", loading: "lazy" }) : /* @__PURE__ */ React.createElement("span", { className: "sb-thumb-empty" }, "No image")), /* @__PURE__ */ React.createElement("div", { className: "sb-match-body" }, /* @__PURE__ */ React.createElement("div", { className: "sb-match-title" }, scene.title), /* @__PURE__ */ React.createElement("div", { className: "sb-match-facts" }, matchFacts(scene, formatDate, formatDuration)), scene.performers.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-match-performers" }, scene.performers.join(", ")), /* @__PURE__ */ React.createElement("div", { className: "sb-match-why" }, /* @__PURE__ */ React.createElement("span", { className: `sb-match-kind sb-match-kind-${item.match}` }, matchLabel(item.match)), item.reasons.filter((r) => !/^Same (file|code)/.test(r)).map((r) => /* @__PURE__ */ React.createElement("span", { key: r, className: "sb-match-reason" }, r))), /* @__PURE__ */ React.createElement("div", { className: "sb-match-actions" }, badge.kind !== "missing" && /* @__PURE__ */ React.createElement("span", { className: `sb-badge-inline sb-badge-${badge.kind}`, title: badge.title }, badge.label), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => onView(item) }, "View")), children));
  }
  function ExactAction({ item, live, endpoint, whisparrError, notify, onAdded }) {
    const state = stateOf(item, live);
    if (state.library_status !== "missing") {
      return /* @__PURE__ */ React.createElement("p", { className: "sb-match-note" }, "You already have this scene (it is in your library under its StashDB ID).");
    }
    if (state.in_whisparr) return /* @__PURE__ */ React.createElement("p", { className: "sb-match-note" }, describeWhisparrStatus(state.whisparr_status));
    if (whisparrError) return /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "Whisparr status unavailable: ", whisparrError);
    return /* @__PURE__ */ React.createElement(AddForm, { scene: item.scene, endpoint, notify, onAdded: () => onAdded(item.scene.stash_id) });
  }
  function StashdbMatches({ scene, endpoint, sourceName, notify }) {
    const [attempt, setAttempt] = React.useState(0);
    const [viewing, setViewing] = React.useState(null);
    const [live, setLive] = React.useState({});
    const { data, loading, error } = useStashdbMatches(scene.stash_id, endpoint, attempt);
    const patch = (id, state) => setLive((l) => ({ ...l, [id]: state }));
    if (attempt === 0) {
      return /* @__PURE__ */ React.createElement("div", { className: "sb-matches" }, /* @__PURE__ */ React.createElement("p", null, "Whisparr matches scenes by StashDB ID, and this scene is from ", sourceName, ". Look for the same scene on StashDB to send that one."), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-primary", onClick: () => setAttempt(1) }, "Find on StashDB"));
    }
    if (loading) return /* @__PURE__ */ React.createElement("div", { className: "sb-matches" }, /* @__PURE__ */ React.createElement(Loading, null, "Looking for it on StashDB..."));
    if (error || !data) {
      return /* @__PURE__ */ React.createElement("div", { className: "sb-matches" }, /* @__PURE__ */ React.createElement(ErrorNotice, { onRetry: () => setAttempt((n) => n + 1) }, error || "No answer from StashDB."));
    }
    const exact = data.exact || [];
    const similar = data.candidates || [];
    const shown = exact.length ? exact : similar;
    const view = (item) => setViewing(item);
    const rows = (items) => items.map((item) => /* @__PURE__ */ React.createElement(MatchRow, { key: item.scene.stash_id, item, live, onView: view }, item.match !== "similar" && /* @__PURE__ */ React.createElement(
      ExactAction,
      {
        item,
        live,
        endpoint: data.endpoint,
        whisparrError: data.whisparr.error,
        notify,
        onAdded: (id) => patch(id, { in_whisparr: true, whisparr_status: { status: "monitored" } })
      }
    )));
    return /* @__PURE__ */ React.createElement("div", { className: "sb-matches" }, data.partial_error && /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "Some lookups failed, so this list may be incomplete: ", data.partial_error), /* @__PURE__ */ React.createElement("p", { className: "sb-match-lead" }, matchSummary(data)), shown.length > 0 && /* @__PURE__ */ React.createElement("ul", { className: "sb-match-list" }, rows(shown)), exact.length > 0 && similar.length > 0 && /* @__PURE__ */ React.createElement("details", { className: "sb-match-more" }, /* @__PURE__ */ React.createElement("summary", null, similar.length, " other scene", similar.length === 1 ? "" : "s", " that look similar"), /* @__PURE__ */ React.createElement("ul", { className: "sb-match-list" }, rows(similar))), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => {
      setViewing(null);
      setAttempt((n) => n + 1);
    } }, "Search again"), viewing && /* @__PURE__ */ React.createElement(Modal, { title: "Is this the same scene?", wide: true, onClose: () => setViewing(null) }, /* @__PURE__ */ React.createElement(
      MatchView,
      {
        match: viewing,
        source: data.source,
        sourceName,
        endpoint: data.endpoint,
        notify,
        onState: patch
      }
    )));
  }

  // src/components/SceneDetail.jsx
  function BackBar({ source }) {
    const { back } = React.useContext(NavContext);
    return /* @__PURE__ */ React.createElement("div", { className: "sb-back" }, back ? /* @__PURE__ */ React.createElement("a", { href: "#back", onClick: (e) => {
      e.preventDefault();
      back();
    } }, "\u2190 Back") : /* @__PURE__ */ React.createElement(AppLink, { query: tabQuery("scenes", source) }, "\u2190 All scenes"));
  }
  function SceneBody({ id, source, notify }) {
    const { data, loading, error, reload } = useScene(id, source);
    const scene = data && data.scene;
    React.useEffect(() => {
      if (scene) setPageTitle(`${scene.title} | Stash Browser`);
    }, [scene]);
    const moving = !!(data && data.whisparr.in_whisparr && isStillMoving(data.whisparr.status));
    usePolling(() => reload({ fresh: true }), WHISPARR_REFRESH_MS, moving);
    const back = /* @__PURE__ */ React.createElement(BackBar, { source });
    if (!data && loading) return /* @__PURE__ */ React.createElement(React.Fragment, null, back, /* @__PURE__ */ React.createElement(Loading, null, "Loading scene..."));
    if (!data) return /* @__PURE__ */ React.createElement(React.Fragment, null, back, /* @__PURE__ */ React.createElement(ErrorNotice, null, error || "That scene was not found."));
    const badge = statusBadge({
      library_status: data.library_status,
      in_whisparr: data.whisparr.in_whisparr,
      whisparr_status: data.whisparr.status
    });
    const facts = sceneFacts(scene);
    const fingerprints = describeFingerprints(scene.fingerprints);
    const links = splitSiteLinks(scene.urls, Infinity).shown;
    const performers = scene.performers || [];
    return /* @__PURE__ */ React.createElement(React.Fragment, null, back, error && /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "Could not refresh: ", error), /* @__PURE__ */ React.createElement("div", { className: "card sb-detail sb-scene-detail" }, /* @__PURE__ */ React.createElement(Gallery, { images: scene.images, title: scene.title }), /* @__PURE__ */ React.createElement("div", { className: "sb-detail-info" }, /* @__PURE__ */ React.createElement("h2", null, scene.title), scene.deleted && /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "This scene was deleted on the stash-box."), /* @__PURE__ */ React.createElement("div", { className: "sb-scene-status" }, /* @__PURE__ */ React.createElement("span", { className: `sb-badge-inline sb-badge-${badge.kind}`, title: badge.title }, badge.label), data.local_id && /* @__PURE__ */ React.createElement(
      "a",
      {
        className: "btn btn-success btn-sm sb-link sb-local-link",
        href: localScenePath(data.local_id),
        title: "Open it in your Stash"
      },
      "Open in your library"
    )), scene.studio && /* @__PURE__ */ React.createElement("div", { className: "sb-detail-line" }, scene.studio.id ? /* @__PURE__ */ React.createElement(EntityLink, { tab: "studios", entity: scene.studio, className: "sb-studio" }) : /* @__PURE__ */ React.createElement("span", { className: "sb-studio" }, scene.studio.name), scene.studio.parent && /* @__PURE__ */ React.createElement("span", { className: "sb-scene-parent" }, " of ", /* @__PURE__ */ React.createElement(AppLink, { query: entityQuery("studios", scene.studio.parent.id, source) }, scene.studio.parent.name))), facts.length > 0 && /* @__PURE__ */ React.createElement("dl", { className: "sb-facts" }, facts.map(([label, value]) => /* @__PURE__ */ React.createElement(React.Fragment, { key: label }, /* @__PURE__ */ React.createElement("dt", null, label), /* @__PURE__ */ React.createElement("dd", null, value))), fingerprints && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("dt", null, "Fingerprints"), /* @__PURE__ */ React.createElement("dd", null, fingerprints))), scene.details && /* @__PURE__ */ React.createElement("p", { className: "sb-scene-details" }, scene.details), /* @__PURE__ */ React.createElement("div", { className: "sb-detail-links" }, /* @__PURE__ */ React.createElement(
      "a",
      {
        className: "btn btn-secondary btn-sm sb-link",
        href: `${data.stashdb_url}/scenes/${scene.stash_id}`,
        target: "_blank",
        rel: "noopener noreferrer"
      },
      "Open on stash-box"
    ), links.map((l) => /* @__PURE__ */ React.createElement(
      "a",
      {
        key: l.url,
        className: "btn btn-secondary btn-sm sb-link",
        href: l.url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: l.url
      },
      l.site
    ))))), performers.length > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("h3", { className: "sb-section" }, "Performers"), /* @__PURE__ */ React.createElement("ul", { className: "sb-scene-performers" }, performers.map((p, i) => /* @__PURE__ */ React.createElement("li", { key: p.id || i }, p.id ? /* @__PURE__ */ React.createElement(EntityLink, { tab: "performers", entity: p }) : p.name, p.disambiguation && /* @__PURE__ */ React.createElement("small", null, " (", p.disambiguation, ")"), p.as && p.as !== p.name && /* @__PURE__ */ React.createElement("small", { className: "sb-scene-as" }, " as ", p.as))))), scene.tags.length > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("h3", { className: "sb-section" }, "Tags"), /* @__PURE__ */ React.createElement("div", { className: "sb-scene-tags" }, scene.tags.map((t) => /* @__PURE__ */ React.createElement(
      AppLink,
      {
        key: t.id,
        query: entityQuery("tags", t.id, source),
        className: "sb-tag-chip",
        title: t.category ? `${t.category}` : void 0
      },
      t.name
    )))), /* @__PURE__ */ React.createElement(
      WhisparrPanel,
      {
        data,
        scene,
        notify,
        reload,
        loading,
        foreign: /* @__PURE__ */ React.createElement(StashdbMatches, { scene, endpoint: data.endpoint, sourceName: data.stashdb_name, notify })
      }
    ));
  }
  function SceneDetail({ id, source, notify, supported }) {
    if (!supported) {
      return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(BackBar, { source }), /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "This stash-box has no scene pages here. Choose another source."));
    }
    return /* @__PURE__ */ React.createElement(SceneBody, { id, source, notify });
  }

  // src/lib/scraper.js
  function readScraperState(search) {
    const q = new URLSearchParams(search || "");
    return { scraper: q.get("scraper") || "", text: (q.get("q") || "").trim() };
  }
  function scraperQuery({ scraper, text, source }) {
    const page = new URLSearchParams();
    if (source) page.set("src", source);
    if (scraper) page.set("scraper", scraper);
    if (text && text.trim()) page.set("q", text.trim());
    return withRoute({ tab: "scraper", id: "" }, page.toString());
  }
  function pickScraper(scrapers, wanted) {
    const list = Array.isArray(scrapers) ? scrapers : [];
    return (list.find((s) => s.id === wanted) || list[0] || { id: "" }).id;
  }
  function findOnBoxQuery(scene, source) {
    const text = String(scene && scene.title || "").trim();
    if (!text) return null;
    return withRoute({ tab: "scenes", id: "" }, filtersToQuery({ ...DEFAULT_FILTERS, source: source || "", text }));
  }

  // src/components/ScraperSearch.jsx
  function ScrapedCard({ scene, source, boxName }) {
    const findQuery = findOnBoxQuery(scene, source);
    const meta = [scene.studio, formatDate(scene.release_date), formatDuration(scene.duration), scene.code].filter(Boolean);
    const title = scene.title || "Untitled";
    return /* @__PURE__ */ React.createElement("div", { className: "card sb-card" }, /* @__PURE__ */ React.createElement("div", { className: "sb-thumb" }, scene.thumbnail ? /* @__PURE__ */ React.createElement("img", { src: scene.thumbnail, alt: "", loading: "lazy", referrerPolicy: "no-referrer" }) : /* @__PURE__ */ React.createElement("div", { className: "sb-thumb-empty" }, "No image")), /* @__PURE__ */ React.createElement("div", { className: "sb-info" }, /* @__PURE__ */ React.createElement("div", { className: "sb-title", title }, title), meta.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-meta" }, meta.map((m, i) => /* @__PURE__ */ React.createElement("span", { key: `${i}:${m}` }, m))), scene.performers.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "sb-performers", title: scene.performers.join(", ") }, scene.performers.join(", ")), scene.details && /* @__PURE__ */ React.createElement("div", { className: "sb-scraped-details", title: scene.details }, scene.details)), /* @__PURE__ */ React.createElement("div", { className: "sb-actions" }, findQuery && /* @__PURE__ */ React.createElement(
      AppLink,
      {
        query: findQuery,
        className: "btn btn-primary btn-sm sb-whisparr",
        title: `Search ${boxName} for "${scene.title}"`
      },
      "Find on ",
      boxName
    ), /* @__PURE__ */ React.createElement(SiteLinks, { urls: scene.urls })));
  }
  function ScraperSearch({ search, go, source, boxName }) {
    const { scrapers, loading: listLoading, error: listError } = useSceneScrapers();
    const searched = React.useMemo(() => readScraperState(search), [search]);
    const [draft, setDraft] = React.useState(searched);
    React.useEffect(() => {
      setDraft(searched);
    }, [searched]);
    const chosen = pickScraper(scrapers, draft.scraper);
    const active = searched.text ? pickScraper(scrapers, searched.scraper) : "";
    const [attempt, setAttempt] = React.useState(0);
    const found = useScrapedScenes(active, searched.text, attempt);
    const submit = (e) => {
      e.preventDefault();
      const text = draft.text.trim();
      if (!chosen || !text) return;
      if (chosen === active && text === searched.text) setAttempt((n) => n + 1);
      else go(scraperQuery({ scraper: chosen, text, source }));
    };
    if (listError) return /* @__PURE__ */ React.createElement(ErrorNotice, null, "Could not read the scrapers from Stash: ", listError);
    if (listLoading) return /* @__PURE__ */ React.createElement(Loading, null, "Loading scrapers...");
    if (scrapers.length === 0) {
      return /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "No scene scraper that searches by title is installed in Stash. Install one under Settings > Metadata Providers > Available Scrapers (community scrapers), then reload this page.");
    }
    const name = (scrapers.find((s) => s.id === active) || {}).name;
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("form", { className: "sb-filters", onSubmit: submit }, /* @__PURE__ */ React.createElement("div", { className: "sb-row" }, /* @__PURE__ */ React.createElement(Field, { label: "Scraper" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: chosen,
        onChange: (e) => setDraft({ ...draft, scraper: e.target.value })
      },
      scrapers.map((s) => /* @__PURE__ */ React.createElement("option", { key: s.id, value: s.id }, s.name))
    )), /* @__PURE__ */ React.createElement(Field, { label: "Scene title", className: "sb-grow" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        className: CONTROL,
        type: "search",
        value: draft.text,
        autoFocus: true,
        placeholder: "Title of the scene to look up...",
        onChange: (e) => setDraft({ ...draft, text: e.target.value })
      }
    )), /* @__PURE__ */ React.createElement("button", { type: "submit", className: "btn btn-primary btn-sm", disabled: !draft.text.trim() }, "Search"))), /* @__PURE__ */ React.createElement("div", { className: "alert alert-info sb-notice" }, "A scraped scene has no ", boxName || "stash-box", ` ID, so it can't be sent to Whisparr from here. Use "Find on `, boxName || "the stash-box", '" to open the matching scene, then add that one.'), active && found.error && /* @__PURE__ */ React.createElement(ErrorNotice, { onRetry: () => setAttempt((n) => n + 1) }, found.error), active && found.stopped && /* @__PURE__ */ React.createElement("div", { className: "sb-count" }, "Stopped waiting for ", name || "the scraper", ". It may still be running in Stash; press Search to ask again."), active && !found.stopped && !found.loaded && !found.error && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Loading, null, "Asking ", name || "the scraper", "... a slow site can take up to 2 minutes."), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: found.stop }, "Stop waiting")), active && found.loaded && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "sb-count" }, found.scenes.length === 0 ? `${name} found nothing for "${searched.text}".` : `${name} found ${found.scenes.length} scene${found.scenes.length === 1 ? "" : "s"}${found.truncated ? " (showing the first ones)" : ""}.`), /* @__PURE__ */ React.createElement("div", { className: "sb-grid" }, found.scenes.map((scene, i) => /* @__PURE__ */ React.createElement(ScrapedCard, { key: `${i}:${scene.title}`, scene, source, boxName: boxName || "stash-box" })))));
  }

  // src/components/WhisparrQueue.jsx
  function Progress2({ value }) {
    if (!value) return null;
    const pct = Math.max(0, Math.min(100, Number(value) || 0));
    return /* @__PURE__ */ React.createElement(
      "div",
      {
        className: "sb-progress",
        role: "progressbar",
        "aria-valuemin": 0,
        "aria-valuemax": 100,
        "aria-valuenow": pct,
        "aria-label": `${pct}% downloaded`
      },
      /* @__PURE__ */ React.createElement("div", { className: "sb-progress-bar", style: { width: `${pct}%` } })
    );
  }
  function QueueRow({ item, endpoint, onCancel, busy }) {
    const badge = statusBadge({ in_whisparr: true, library_status: "missing", whisparr_status: item });
    const cancellable = CANCELLABLE_STATUSES.includes(item.status);
    return /* @__PURE__ */ React.createElement("li", { className: "sb-queue-item" }, /* @__PURE__ */ React.createElement("div", { className: "sb-queue-main" }, /* @__PURE__ */ React.createElement(AppLink, { query: sceneQuery(item.stash_id, endpoint), className: "sb-queue-title" }, item.title), /* @__PURE__ */ React.createElement("span", { className: `sb-badge-inline sb-badge-${badge.kind}`, title: badge.title }, badge.label), item.eta && /* @__PURE__ */ React.createElement("span", { className: "sb-queue-eta" }, "about ", item.eta, " left"), item.error && /* @__PURE__ */ React.createElement("div", { className: "sb-queue-error" }, item.error), /* @__PURE__ */ React.createElement(Progress2, { value: item.progress })), cancellable && /* @__PURE__ */ React.createElement(
      ConfirmButton,
      {
        className: "btn btn-secondary btn-sm",
        disabled: busy,
        label: "Cancel download",
        confirmLabel: "Click again to cancel",
        onConfirm: () => onCancel(item)
      }
    ));
  }
  function WhisparrQueue({ notify }) {
    const { data, loading, error, reload } = useWhisparrQueue(WHISPARR_REFRESH_MS);
    const [busy, act] = useWhisparrAction(notify, reload);
    const cancel = (item) => act(() => cancelWhisparrDownload(item.whisparr_id), (r) => describeCancel(r, item.title));
    const items = data && data.items || [];
    let body;
    if (!data && loading) {
      body = /* @__PURE__ */ React.createElement(Loading, null, "Asking Whisparr...");
    } else if (!data) {
      body = /* @__PURE__ */ React.createElement(ErrorNotice, null, "Could not read the Whisparr queue: ", error);
    } else if (!data.configured) {
      body = /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "Whisparr is not set up. Enter its URL and API key in the plugin settings.");
    } else if (items.length === 0) {
      body = /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "Nothing is downloading or queued in Whisparr right now.");
    } else {
      body = /* @__PURE__ */ React.createElement("ul", { className: "sb-queue" }, items.map((item) => /* @__PURE__ */ React.createElement(
        QueueRow,
        {
          key: item.whisparr_id ?? item.stash_id,
          item,
          endpoint: data.endpoint,
          onCancel: cancel,
          busy
        }
      )));
    }
    return /* @__PURE__ */ React.createElement("section", { className: "sb-downloads", "aria-label": "Whisparr downloads" }, /* @__PURE__ */ React.createElement("div", { className: "sb-downloads-head" }, /* @__PURE__ */ React.createElement("h2", { className: "sb-section" }, "Whisparr downloads"), data && data.configured && /* @__PURE__ */ React.createElement("span", { className: "sb-hint" }, describeQueue(items)), /* @__PURE__ */ React.createElement("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: reload, disabled: loading || busy }, loading ? "Refreshing..." : "Refresh")), data && data.configured && /* @__PURE__ */ React.createElement("p", { className: "sb-hint" }, "Updates every ", WHISPARR_REFRESH_MS / 1e3, " seconds while this page is open."), error && data && /* @__PURE__ */ React.createElement("div", { className: "alert alert-warning sb-notice" }, "Could not refresh: ", error), body);
  }

  // src/components/App.jsx
  function Toasts({ toasts, dismiss }) {
    return /* @__PURE__ */ React.createElement("div", { className: "sb-toasts", "aria-live": "polite" }, toasts.map((t) => /* @__PURE__ */ React.createElement("div", { key: t.id, className: `sb-toast sb-toast-${t.kind}`, onClick: () => dismiss(t.id) }, t.text)));
  }
  function App() {
    const [search, setSearch] = useSearchState();
    const route = React.useMemo(() => parseRoute(search), [search]);
    const { endpoints, defaultEndpoint, loading: endpointsLoading, error: endpointsError } = useEndpoints();
    const noSources = !endpointsLoading && !endpointsError && endpoints.length === 0;
    const [toasts, setToasts] = React.useState([]);
    React.useEffect(() => {
      setPageTitle("Stash Browser | Stash");
    }, [route.tab]);
    React.useEffect(() => {
      window.scrollTo(0, 0);
    }, [route.tab, route.id]);
    const source = new URLSearchParams(search).get("src") || "";
    const endpoint = source || defaultEndpoint;
    const entitiesSupported = !isTpdb(endpoint);
    const notify = React.useCallback((text, kind) => {
      const id = Math.random().toString(36).slice(2);
      setToasts((t) => [...t, { id, text, kind }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6e3);
    }, []);
    const dismiss = (id) => setToasts((t) => t.filter((x) => x.id !== id));
    const navigated = React.useRef(false);
    const go = React.useCallback((query, opts) => {
      if (!(opts && opts.replace)) navigated.current = true;
      setSearch(query, opts);
    }, [setSearch]);
    const nav = React.useMemo(
      () => ({ go, source, back: navigated.current ? () => window.history.back() : null }),
      [go, source, search]
    );
    const changeSource = (value) => go(tabQuery(route.tab, value === defaultEndpoint ? "" : value));
    let body;
    if (noSources) {
      body = /* @__PURE__ */ React.createElement("div", { className: "sb-empty" }, "No stash-box is configured in Stash. Add one under Settings > Metadata Providers > Stash-box Endpoints, then reload this page.");
    } else if (isScenePage(route)) {
      body = /* @__PURE__ */ React.createElement(
        SceneDetail,
        {
          key: route.id,
          id: route.id,
          source,
          notify,
          supported: entitiesSupported
        }
      );
    } else if (route.kind && route.id) {
      body = /* @__PURE__ */ React.createElement(
        EntityDetail,
        {
          key: `${route.kind}:${route.id}`,
          kind: route.kind,
          tab: route.tab,
          id: route.id,
          search,
          route,
          go,
          defaultEndpoint,
          notify,
          supported: entitiesSupported
        }
      );
    } else if (route.kind) {
      body = /* @__PURE__ */ React.createElement(
        EntityList,
        {
          key: route.kind,
          kind: route.kind,
          search,
          route,
          go,
          endpoint,
          supported: entitiesSupported
        }
      );
    } else if (route.tab === "scraper") {
      const box = endpoints.find((ep) => ep.endpoint === endpoint);
      body = /* @__PURE__ */ React.createElement(ScraperSearch, { search, go, source, boxName: box ? box.name : "" });
    } else if (route.tab === "downloads") {
      body = /* @__PURE__ */ React.createElement(WhisparrQueue, { notify });
    } else {
      body = /* @__PURE__ */ React.createElement(SceneBrowser, { search, route, go, defaultEndpoint, notify });
    }
    return /* @__PURE__ */ React.createElement(NavContext.Provider, { value: nav }, /* @__PURE__ */ React.createElement("div", { className: "sb-page" }, /* @__PURE__ */ React.createElement("div", { className: "sb-header" }, /* @__PURE__ */ React.createElement("h1", null, "Stash Browser"), /* @__PURE__ */ React.createElement("label", { className: "sb-source" }, /* @__PURE__ */ React.createElement("span", { className: "sb-field-label" }, "Source"), /* @__PURE__ */ React.createElement(
      "select",
      {
        className: CONTROL,
        value: endpoint || "",
        onChange: (e) => changeSource(e.target.value)
      },
      endpoints.length === 0 && /* @__PURE__ */ React.createElement("option", { value: "" }, endpointsError ? "Unavailable" : endpointsLoading ? "Loading..." : "None configured"),
      endpoints.map((ep) => /* @__PURE__ */ React.createElement("option", { key: ep.endpoint, value: ep.endpoint }, ep.name))
    ))), endpointsError && /* @__PURE__ */ React.createElement(ErrorNotice, null, "Could not load stash-box sources: ", endpointsError), /* @__PURE__ */ React.createElement("nav", { className: "sb-tabs", "aria-label": "Stash Browser sections" }, TABS.map((t) => /* @__PURE__ */ React.createElement(
      AppLink,
      {
        key: t.tab,
        query: tabQuery(t.tab, source),
        className: `sb-tab${route.tab === t.tab ? " sb-tab-active" : ""}`
      },
      t.label
    ))), body, /* @__PURE__ */ React.createElement(Toasts, { toasts, dismiss })));
  }

  // src/index.jsx
  registerRoute(App);
  setupNavLink();
  setupEntityPageButton();
})();
})();
