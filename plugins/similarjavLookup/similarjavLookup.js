(function () {
  'use strict';

  const SIMILARJAV_ORIGIN = 'https://www.similarjav.com';
  const BUTTON_ID = 'similarjav-stash-lookup-btn';
  const REQUEST_TIMEOUT_MS = 5000;
  const MAX_API_ATTEMPTS = 5;

  function normalizeForCompare(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/['’`.()\-_]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractPerformerId(pathname) {
    const match = String(pathname || '').match(/^\/performers\/(\d+)(?:\/|$)/);
    return match ? match[1] : null;
  }

  function buildSearchCandidates(name, aliasList) {
    const rawNames = [];
    if (name) rawNames.push(name);
    if (Array.isArray(aliasList)) {
      for (const alias of aliasList) {
        if (alias) rawNames.push(alias);
      }
    }

    const ordered = [];
    const seen = new Set();

    function push(value) {
      const cleaned = String(value || '').replace(/\s+/g, ' ').trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      ordered.push(cleaned);
    }

    function pushWithOrderSwap(value) {
      push(value);
      const asciiWords = String(value || '').trim().split(/\s+/);
      if (asciiWords.length === 2 && asciiWords.every((w) => /^[A-Za-z][A-Za-z'-]*$/.test(w))) {
        push(`${asciiWords[1]} ${asciiWords[0]}`);
      }
    }

    for (const raw of rawNames) {
      const base = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!base) continue;

      const parenMatches = [];
      const withoutParens = base
        .replace(/[（(]([^()（）]+)[)）]/g, (_, inner) => {
          parenMatches.push(inner);
          return ' ';
        })
        .replace(/\s+/g, ' ')
        .trim();

      const segments = [withoutParens, ...parenMatches]
        .flatMap((part) => part.split(/[,，、/|]+/))
        .map((s) => s.trim())
        .filter(Boolean);

      for (const seg of segments) {
        pushWithOrderSwap(seg);
      }
    }

    return ordered;
  }

  function pickBestMatch(candidates, results) {
    if (!Array.isArray(results) || results.length === 0) return null;

    const normalizedCandidates = candidates.map(normalizeForCompare).filter(Boolean);
    for (const cand of normalizedCandidates) {
      const exact = results.find((row) => {
        if (!row || !row.slug) return false;
        const en = normalizeForCompare(row.name_en);
        const jp = normalizeForCompare(row.name_jp);
        return (en && en === cand) || (jp && jp === cand);
      });
      if (exact) return exact;
    }

    if (results.length === 1 && results[0] && results[0].slug) {
      return results[0];
    }

    return null;
  }

  async function resolveTargetUrl(candidates, searchFn) {
    let bestNonEmptyQuery = '';
    const tried = new Set();

    for (const query of candidates.slice(0, MAX_API_ATTEMPTS)) {
      const key = query.toLowerCase();
      if (tried.has(key)) continue;
      tried.add(key);

      const results = await searchFn(query);
      if (results.length > 0 && !bestNonEmptyQuery) {
        bestNonEmptyQuery = query;
      }
      const match = pickBestMatch(candidates, results);
      if (match && match.slug) {
        return `${SIMILARJAV_ORIGIN}/actress/${encodeURIComponent(match.slug)}`;
      }
    }

    const fallbackQuery = bestNonEmptyQuery || candidates[0] || '';
    if (!fallbackQuery) return `${SIMILARJAV_ORIGIN}/actresses`;
    return `${SIMILARJAV_ORIGIN}/actresses?q=${encodeURIComponent(fallbackQuery)}`;
  }

  async function fetchPerformerFromStash(performerId) {
    const query = `
      query FindPerformerForSimilarJAV($id: ID!) {
        findPerformer(id: $id) {
          id
          name
          alias_list
        }
      }
    `;
    try {
      const res = await fetch('/graphql', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables: { id: performerId } }),
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json && json.data ? json.data.findPerformer : null;
    } catch (_) {
      return null;
    }
  }

  async function querySimilarJavApi(query) {
    const url = `${SIMILARJAV_ORIGIN}/api/search?q=${encodeURIComponent(query)}`;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      // Plain GET with CORS-safelisted Accept header (no OPTIONS preflight needed).
      const res = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        headers: { Accept: 'application/json' },
        signal: controller ? controller.signal : undefined,
      });
      if (!res.ok) return [];
      const parsed = await res.json();
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function readFallbackDomName() {
    const heading =
      document.querySelector('.detail-header h2') ||
      document.querySelector('.detail-header h1') ||
      document.querySelector('.performer-head h2') ||
      document.querySelector('main h2') ||
      document.querySelector('h2');
    if (!heading) return '';
    // Clone and strip our own button if mounted inside heading.
    const clone = heading.cloneNode(true);
    const ownBtn = clone.querySelector(`#${BUTTON_ID}`);
    if (ownBtn) ownBtn.remove();
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function findMountTarget() {
    // Prefer Stash's Performer detail header action bar, then fall back to the performer heading.
    const actionBar =
      document.querySelector('.detail-header .detail-header-edit-buttons') ||
      document.querySelector('.detail-header .detail-header-buttons') ||
      document.querySelector('.detail-header .btn-toolbar') ||
      document.querySelector('.performer-head .detail-header-buttons');
    if (actionBar) return { container: actionBar, mode: 'toolbar' };

    const heading =
      document.querySelector('.detail-header h2') ||
      document.querySelector('.detail-header h1') ||
      document.querySelector('.performer-head h2');
    if (heading) return { container: heading, mode: 'heading' };

    return null;
  }

  function createButton(performerId, mode) {
    const btn = document.createElement('button');
    btn.id = BUTTON_ID;
    btn.type = 'button';
    btn.dataset.performerId = performerId;
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = 'Find Similar on SimilarJAV ↗';
    btn.title = 'Find similar JAV actresses on SimilarJAV';

    Object.assign(btn.style, {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      marginLeft: mode === 'heading' ? '10px' : '6px',
      verticalAlign: 'middle',
      whiteSpace: 'nowrap',
      userSelect: 'none',
      fontWeight: '600',
    });

    btn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (btn.disabled) return;

      const originalLabel = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Searching SimilarJAV…';

      // Open a tab synchronously inside the click gesture so browsers do not block the popup.
      let popup = null;
      try {
        popup = window.open('about:blank', '_blank');
        if (popup && popup.document) {
          popup.document.title = 'Searching SimilarJAV…';
        }
      } catch (_) {
        popup = null;
      }

      try {
        const performer = await fetchPerformerFromStash(performerId);
        const primaryName = (performer && performer.name) || readFallbackDomName();
        const aliases = (performer && performer.alias_list) || [];
        const candidates = buildSearchCandidates(primaryName, aliases);

        const targetUrl =
          candidates.length > 0
            ? await resolveTargetUrl(candidates, querySimilarJavApi)
            : `${SIMILARJAV_ORIGIN}/actresses`;

        if (popup && !popup.closed) {
          popup.opener = null;
          popup.location.replace(targetUrl);
        } else {
          window.open(targetUrl, '_blank', 'noopener,noreferrer');
        }
      } catch (_) {
        const fallbackName = readFallbackDomName();
        const fallbackUrl = fallbackName
          ? `${SIMILARJAV_ORIGIN}/actresses?q=${encodeURIComponent(fallbackName)}`
          : `${SIMILARJAV_ORIGIN}/actresses`;
        if (popup && !popup.closed) {
          popup.opener = null;
          popup.location.replace(fallbackUrl);
        } else {
          window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
        }
      } finally {
        btn.disabled = false;
        btn.textContent = originalLabel;
      }
    });

    return btn;
  }

  function syncButtonForCurrentRoute() {
    const performerId = extractPerformerId(window.location.pathname);
    const existing = document.getElementById(BUTTON_ID);

    if (!performerId) {
      if (existing) existing.remove();
      return;
    }

    if (existing && existing.dataset.performerId === performerId && document.contains(existing)) {
      return;
    }

    if (existing) existing.remove();

    const target = findMountTarget();
    if (!target) return;

    const btn = createButton(performerId, target.mode);
    target.container.appendChild(btn);
  }

  function init() {
    let scheduled = false;
    function scheduleSync() {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(() => {
        scheduled = false;
        syncButtonForCurrentRoute();
      });
    }

    if (window.PluginApi && window.PluginApi.Event) {
      window.PluginApi.Event.addEventListener('stash:location', scheduleSync);
    }

    const observer = new MutationObserver(() => {
      if (extractPerformerId(window.location.pathname)) {
        scheduleSync();
      }
    });

    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    scheduleSync();
  }

  // Export pure helpers when loaded under Node.js for unit testing.
  if (typeof window === 'undefined' && typeof module !== 'undefined' && module.exports) {
    module.exports = {
      normalizeForCompare,
      extractPerformerId,
      buildSearchCandidates,
      pickBestMatch,
      resolveTargetUrl,
    };
    return;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
