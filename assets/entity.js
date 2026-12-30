/* NBA Content Stream — per-entity page logic.
 *
 * Each pre-rendered players/{slug}.html or teams/{slug}.html includes
 * a <meta name="ncs-entity"> tag with `kind` (player|team) and `slug`.
 * This script reads it, fetches data/index/{players|teams}/{slug}.json,
 * renders the cards + mini-chart, then live-merges fresh items filtered
 * to this entity.
 */
(function () {
  "use strict";

  const ncs = window.NCS;
  const config = window.NCS_CONFIG;

  const meta = document.querySelector('meta[name="ncs-entity"]');
  if (!meta) return;
  const KIND = meta.dataset.kind; // "player" or "team"
  const SLUG = meta.dataset.slug;

  const els = {
    summary: document.getElementById("summary"),
    feed: document.getElementById("feed"),
    empty: document.getElementById("empty"),
    chart: document.getElementById("chart"),
    pills: document.getElementById("pills"),
    search: document.getElementById("q"),
    suggest: document.getElementById("suggest"),
  };

  let MANIFEST_SLUGS = null;
  let ARCHIVE_ITEMS = [];
  let LIVE_ITEMS = [];
  let LIVE_STATUS = null;
  let SOURCE_FILTER = new Set([
    "bluesky",
    "google-news",
    "reddit",
    "substack",
    "youtube",
  ]);

  const cardOptions = () => ({ pathPrefix: "../", manifestSlugs: MANIFEST_SLUGS });
  // common.js and this file are cached apart for up to an hour, so this one can
  // arrive first after an update: then the stories show in one long list.
  const LIST = ncs.createFeedList
    ? ncs.createFeedList(els.feed, cardOptions)
    : {
        sources: null,
        reset() {},
        render(list) {
          els.feed.replaceChildren(...list.slice(0, 500).map((it) => ncs.renderCard(it, cardOptions())));
        },
      };

  function matchesEntity(item) {
    const arr = item[KIND + "s"] || []; // players / teams
    return arr.indexOf(SLUG) >= 0;
  }

  function applyFilter(items) {
    return items.filter((it) => SOURCE_FILTER.has(it.source));
  }

  function render() {
    const merged = ncs.mergeItems(ARCHIVE_ITEMS, LIVE_ITEMS.filter(matchesEntity));
    const filtered = applyFilter(merged);
    els.empty.style.display = filtered.length === 0 ? "block" : "none";
    LIST.render(filtered);
    const liveCount = LIVE_ITEMS.filter(matchesEntity).length;
    const dot = liveCount ? '<span class="live-dot"></span>' : "";
    els.summary.innerHTML = `${dot}showing <strong>${filtered.length}</strong> of <strong>${merged.length}</strong> mentions${liveCount ? ` · <strong>${liveCount}</strong> live` : ""}`;
  }

  // ---------------------------------------------------------------------
  // Mini-chart: bar chart of mentions per day, last 14 days
  // ---------------------------------------------------------------------

  function renderChart(items) {
    if (!els.chart) return;
    const days = 14;
    // Bucket counts by UTC date string.
    const counts = new Map();
    for (let i = 0; i < days; i++) {
      const d = new Date(Date.now() - i * 86400 * 1000);
      counts.set(d.toISOString().slice(0, 10), 0);
    }
    for (const it of items) {
      const key = (it.published_at || "").slice(0, 10);
      if (counts.has(key)) counts.set(key, counts.get(key) + 1);
    }
    const dates = Array.from(counts.keys()).reverse(); // oldest -> newest
    const values = dates.map((d) => counts.get(d));
    const maxV = Math.max(1, ...values);

    const W = 600,
      H = 80,
      pad = 4;
    const barW = (W - pad * 2) / dates.length;

    let svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">`;
    values.forEach((v, i) => {
      const x = pad + i * barW + 1;
      const h = (v / maxV) * (H - 18);
      const y = H - 12 - h;
      svg += `<rect class="bar" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${(barW - 2).toFixed(2)}" height="${Math.max(1, h).toFixed(2)}"><title>${dates[i]}: ${v}</title></rect>`;
    });
    // Date labels: first + middle + last
    const labelIdx = [0, Math.floor(dates.length / 2), dates.length - 1];
    for (const i of labelIdx) {
      const x = pad + i * barW + barW / 2;
      svg += `<text x="${x.toFixed(2)}" y="${H - 2}" text-anchor="middle">${dates[i].slice(5)}</text>`;
    }
    svg += "</svg>";
    els.chart.innerHTML = svg;
  }

  // ---------------------------------------------------------------------
  // Bootstrap
  // ---------------------------------------------------------------------

  // Fix 6 (polish-5): single TRENDING strip mixing players + teams.
  // Previously two rows ate vertical space; now one group of pills
  // with both kinds interleaved by count desc. Each pill is a link
  // to that entity's page, excluding the current one.
  function renderNavRail(manifest) {
    const railEl = document.getElementById("nav-rail");
    if (!railEl) return;
    const TOTAL = 12;
    const players = (manifest.players || [])
      .filter((p) => !(KIND === "player" && p.slug === SLUG))
      .map((p) => ({ ...p, _kind: "player" }));
    const teams = (manifest.teams || [])
      .filter((t) => !(KIND === "team" && t.slug === SLUG))
      .map((t) => ({ ...t, _kind: "team" }));
    // Interleave players + teams sorted by count desc, capped at TOTAL.
    const merged = players.concat(teams)
      .sort((a, b) => (b.count || 0) - (a.count || 0))
      .slice(0, TOTAL);
    const renderPill = (e) =>
      `<a class="rail-pill rail-pill-${e._kind}" href="../${e._kind}s/${ncs.escapeHtml(e.slug)}.html">${ncs.escapeHtml(e.name)}<span class="rail-count">${e.count}</span></a>`;
    railEl.innerHTML = `
      <div class="rail-section">
        <div class="rail-label">Trending</div>
        <div class="rail-pills">${merged.map(renderPill).join("")}</div>
      </div>
    `;
    // on phones: four of them, then the rest on a tap (styles.css)
    if (ncs.cutTrending) ncs.cutTrending(railEl.querySelector(".rail-pills"));
  }

  async function loadArchive() {
    const idxKey = KIND === "player" ? "players" : "teams";
    // Cluster C: preload canonical alongside index files. Sets
    // window.NCS_Canonical synchronously available to visualAvatarHtml.
    const [manifest, entityIdx] = await Promise.all([
      fetch(window.NCS_dataUrl("data/index/manifest.json")).then((r) => r.json()),
      fetch(window.NCS_dataUrl(`data/index/${idxKey}/${SLUG}.json`)).then((r) => r.json()),
      ncs.loadCanonical(),
    ]);
    MANIFEST_SLUGS = ncs.manifestSlugSets(manifest);
    ARCHIVE_ITEMS = entityIdx.items || [];
    ncs.attachSearch(els.search, els.suggest, manifest, "../");
    let started = false;
    ncs.attachSourcePills(els.pills, (state) => {
      SOURCE_FILTER = state;
      if (started) LIST.reset();
      render();
    }, LIST.sources);
    started = true;
    // Polish-9 (Fix 2): live-fetch status badge — same wiring as feed.js.
    LIVE_STATUS = ncs.attachLiveStatus(els.pills);
    renderChart(ARCHIVE_ITEMS);
    renderNavRail(manifest);
    render();
  }

  async function loadLive() {
    if (!config.LIVE_MERGE_ENABLED) return;
    if (window.NCS_DEBUG) console.debug("[NCS-AVATAR-TRACE]", "entity:loadLive:start");
    if (LIVE_STATUS) LIVE_STATUS.begin();
    try {
      LIVE_ITEMS = await ncs.liveMerge({
        // Polish-10 (Fix 1): per-chunk progress to the badge —
        // same wiring as feed.js.
        onBskyProgress: (p) => {
          if (!LIVE_STATUS || !p || !p.total) return;
          LIVE_STATUS.progress((p.done / p.total) * 100);
        },
      });
      // Entity pages filter live items to those tagged to THIS slug;
      // report the filtered count so the badge isn't misleading.
      const filteredCount = LIVE_ITEMS.filter((it) => {
        const tagged = (KIND === "player" ? it.players : it.teams) || [];
        return tagged.indexOf(SLUG) >= 0;
      }).length;
      if (LIVE_STATUS) LIVE_STATUS.end({ count: filteredCount });
    } catch (e) {
      console.warn("live merge failed:", e);
      LIVE_ITEMS = [];
      if (LIVE_STATUS) LIVE_STATUS.error();
    }
    if (window.NCS_DEBUG) {
      console.debug("[NCS-AVATAR-TRACE]", "entity:loadLive:done", {
        live_count: LIVE_ITEMS.length,
        cache_size: (window.NCS_AvatarCache || new Map()).size,
      });
    }
    render();
  }

  loadArchive()
    .then(loadLive)
    .catch((err) => {
      console.error("entity load failed:", err);
      if (els.empty) {
        els.empty.style.display = "block";
        els.empty.textContent = "Could not load content. Check the console.";
      }
    });
})();
