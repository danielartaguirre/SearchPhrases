/* ============================================================================
 *  SearchPhrases — front-end application logic
 *  Reads the data globals defined in js/code.js (phraseData, friendData,
 *  dexData, tableHeaders, LANGUAGE_MAP) and renders the interactive UI.
 *  The data file is the source of truth and is never modified from here.
 * ========================================================================== */
(function () {
  "use strict";

  /* ---------- small helpers ---------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const BUG_RE = /\bBUGS?\??\b/i; // matches BUG, BUG:, "BUG", BUG?, BUGS

  // Inline SVG icons (Lucide-style, stroke = currentColor) — no emoji.
  const ICON = {
    copy: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    check: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    bug: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg>',
    chevron: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  };

  const scratch = document.createElement("div");
  function htmlToText(html) {
    if (!html) return "";
    scratch.innerHTML = String(html).replace(/<br\s*\/?>/gi, " ");
    return (scratch.textContent || "").replace(/\s+/g, " ").trim();
  }

  function slug(str) {
    return String(str).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  }

  const reduceMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- search-term highlighting (Google-style <mark>) ---------- */
  function unhighlight(root) {
    const marks = root.querySelectorAll("mark.hl");
    for (const m of marks) {
      const parent = m.parentNode;
      parent.replaceChild(document.createTextNode(m.textContent), m);
      parent.normalize(); // merge adjacent text nodes back together
    }
  }

  // wrap occurrences of `q` (already lowercased) in <mark>, walking text nodes
  // only so embedded HTML and phrase tokens with special chars stay intact
  function highlight(root, q) {
    unhighlight(root);
    if (!q) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue && n.nodeValue.toLowerCase().includes(q)) nodes.push(n);
    }
    for (const node of nodes) {
      const text = node.nodeValue, lower = text.toLowerCase();
      const frag = document.createDocumentFragment();
      let pos = 0, idx = lower.indexOf(q);
      while (idx !== -1) {
        if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
        const mark = document.createElement("mark");
        mark.className = "hl";
        mark.textContent = text.slice(idx, idx + q.length);
        frag.appendChild(mark);
        pos = idx + q.length;
        idx = lower.indexOf(q, pos);
      }
      if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  // highlight matches in the active data view; clear marks everywhere else
  function refreshHighlights() {
    const q = state.query.trim().toLowerCase();
    const onData = DATA_TABS.includes(state.tab);
    for (const tab of TABS) {
      const view = $(tab.view);
      const activeData = onData && tab.id === state.tab && q;
      for (const entry of $$(".entry", view)) {
        if (activeData && !entry.classList.contains("hide")) highlight(entry, q);
        else if (entry.querySelector("mark.hl")) unhighlight(entry);
      }
    }
  }

  // Re-trigger a one-shot CSS entrance animation on an element.
  function animateIn(el) {
    if (!el || reduceMotion()) return;
    el.classList.remove("view-enter");
    void el.offsetWidth; // force reflow so the animation restarts
    el.classList.add("view-enter");
  }

  // Display label for a category — drop the redundant "pokemon - " prefix.
  function displayCat(label) {
    return String(label).replace(/^pokemon\s*-\s*/i, "").trim() || label;
  }

  // Pull the first concrete example out of the Examples column, e.g.
  //   "'cp-1500', 'cp2500-1501'"  ->  "cp-1500"
  //   ">Fire"                     ->  ">Fire"
  function firstExample(examplesHtml) {
    const text = htmlToText(examplesHtml);
    if (!text) return "";
    const q = text.match(/'([^']+)'/) || text.match(/"([^"]+)"/);
    if (q) return q[1].trim();
    return text.split(/[,;]/)[0].trim();
  }

  /* ---------- the three data tabs ---------- */
  const TABS = [
    { id: "phrase", key: "phraseData", view: "#phraseView" },
    { id: "friend", key: "friendData", view: "#friendView" },
    { id: "dex",    key: "dexData",    view: "#dexView" },
  ];
  const DATA_TABS = TABS.map((t) => t.id);
  const INFO_TABS = ["link", "credit", "about"];

  /* ---------- application state ---------- */
  const state = {
    tab: "phrase",
    query: "",
    cats: new Set(), // selected category ids (empty = show all)
    bugs: false,
    lang: "English",
  };

  /* model[tabId] = { categories: [{id,label,desc,entries:[...]}], el, sections:Map } */
  const models = {};

  /* ============================================================
   *  PARSE: turn a flat data array into categories + entries
   * ============================================================ */
  function parseDataset(data) {
    const categories = [];
    let current = null;

    function ensureGeneral() {
      if (!current) {
        current = { id: "general", label: "General", desc: "", entries: [] };
        categories.push(current);
      }
    }

    for (const row of data || []) {
      const phrase = row[0] || "";
      const output = row[1] || "";
      const notes = row[2] || "";
      const examples = row[3] || "";
      const isHeader = !!row[4];

      if (isHeader) {
        current = { id: slug(phrase) || "section-" + categories.length, label: phrase, desc: notes, entries: [] };
        categories.push(current);
        continue;
      }

      ensureGeneral();
      const buggy = BUG_RE.test(output) || BUG_RE.test(notes);
      const phraseText = htmlToText(phrase);
      const isVariable = /[{}]/.test(phraseText); // shows a placeholder like {name}
      const example = firstExample(examples);
      const hasPrimary = !!(phraseText || htmlToText(output));
      const hasMore = !!(htmlToText(notes) || htmlToText(examples));
      const entry = {
        phrase, output, notes, examples, buggy,
        copy: phraseText,
        isVariable,
        example,
        // variable phrases can't be copied literally — copy an example instead
        copyValue: isVariable && example ? example : phraseText,
        copyIsExample: isVariable && !!example,
        expandable: hasPrimary && hasMore,
        noteOnly: !hasPrimary && hasMore,
        search: [phrase, output, notes, examples].map(htmlToText).join(" ").toLowerCase(),
      };
      current.entries.push(entry);
    }
    return categories;
  }

  /* ============================================================
   *  RENDER: build the DOM for one data view (once per language)
   * ============================================================ */
  function cell(kind, label, html, extra) {
    const div = document.createElement("div");
    div.className = "cell cell-" + kind + (html ? "" : " cell-empty");
    if (extra) div.classList.add(extra);
    const lab = document.createElement("span");
    lab.className = "cell-label";
    lab.textContent = label;
    div.appendChild(lab);
    const body = document.createElement("div");
    body.className = "cell-body";
    if (html) body.innerHTML = html;
    div.appendChild(body);
    return { wrap: div, body };
  }

  function buildView(tab) {
    const viewEl = $(tab.view);
    viewEl.innerHTML = "";
    const model = models[tab.id];
    model.el = viewEl;
    model.sections = new Map();

    for (const catg of model.categories) {
      const section = document.createElement("section");
      section.className = "cat-section";
      section.dataset.cat = catg.id;

      const head = document.createElement("div");
      head.className = "cat-head";
      const h = document.createElement("h2");
      h.className = "cat-title";
      h.textContent = displayCat(catg.label);
      head.appendChild(h);
      if (catg.desc) {
        const d = document.createElement("p");
        d.className = "cat-desc";
        d.innerHTML = catg.desc;
        head.appendChild(d);
      }
      section.appendChild(head);

      // desktop column header
      const colhead = document.createElement("div");
      colhead.className = "col-head";
      ["Phrase", "Output", "Notes", "Examples"].forEach((c) => {
        const s = document.createElement("span");
        s.textContent = c;
        colhead.appendChild(s);
      });
      section.appendChild(colhead);

      for (const entry of catg.entries) {
        const row = document.createElement("div");
        row.className = "entry";
        if (entry.expandable) row.classList.add("expandable");
        if (entry.noteOnly) row.classList.add("note-only");
        row.dataset.search = entry.search;
        if (entry.buggy) row.dataset.bug = "1";

        // phrase cell with copy + bug badge
        const pc = cell("phrase", "Phrase", "");
        const pwrap = document.createElement("div");
        pwrap.className = "phrase-wrap";
        if (entry.phrase) {
          const code = document.createElement("code");
          code.className = "phrase";
          code.innerHTML = entry.phrase;
          pwrap.appendChild(code);
        }
        if (entry.copy) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "copy-btn";
          btn.dataset.copy = entry.copyValue;
          if (entry.copyIsExample) {
            btn.dataset.example = "1";
            btn.setAttribute("aria-label", "Copy example for " + entry.copy + ": " + entry.copyValue);
            btn.title = "Copies an example (" + entry.copyValue + ") — edit as needed";
          } else {
            btn.setAttribute("aria-label", "Copy phrase: " + entry.copyValue);
            btn.title = "Copy phrase";
          }
          btn.innerHTML = "<span class='ic-copy'>" + ICON.copy + "</span><span class='ic-check'>" + ICON.check + "</span>";
          pwrap.appendChild(btn);
        }
        if (pwrap.childNodes.length) {
          pc.wrap.classList.remove("cell-empty");
          pc.body.appendChild(pwrap);
        }
        if (entry.buggy) {
          // sits on its own line, directly below the phrase token
          const badge = document.createElement("span");
          badge.className = "bug-badge";
          badge.title = "Has known bug(s) — see notes";
          badge.setAttribute("aria-label", "Has known bugs");
          badge.innerHTML = ICON.bug;
          pc.wrap.classList.remove("cell-empty");
          pc.body.appendChild(badge);
        }
        row.appendChild(pc.wrap);

        row.appendChild(cell("output", "Output", entry.output).wrap);
        row.appendChild(cell("notes", "Notes", entry.notes).wrap);
        row.appendChild(cell("examples", "Examples", entry.examples).wrap);

        // mobile expand control (hidden on desktop via CSS)
        if (entry.expandable) {
          const chev = document.createElement("button");
          chev.type = "button";
          chev.className = "chevron";
          chev.setAttribute("aria-expanded", "false");
          chev.setAttribute("aria-label", "Show notes and examples");
          chev.innerHTML = ICON.chevron;
          row.appendChild(chev);
        }

        section.appendChild(row);
      }

      model.sections.set(catg.id, section);
      viewEl.appendChild(section);
    }
  }

  /* ============================================================
   *  FILTER BAR (category chips) — rebuilt per active tab
   * ============================================================ */
  function buildFilterBar() {
    const bar = $("#filterChips");
    bar.innerHTML = "";
    const region = $("#filterRegion");
    if (INFO_TABS.includes(state.tab)) {
      region.classList.add("hide");
      return;
    }
    region.classList.remove("hide");
    const model = models[state.tab];

    // category chips are multi-selectable; clicking a selected one deselects it
    const makeChip = (label, value) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.dataset.cat = value;
      b.textContent = label;
      const active = state.cats.has(value);
      b.setAttribute("aria-pressed", String(active));
      if (active) b.classList.add("is-active");
      b.addEventListener("click", () => {
        if (state.cats.has(value)) state.cats.delete(value); // toggle off
        else state.cats.add(value);
        applyFilters();
        buildFilterBar();
        syncURL();
      });
      return b;
    };

    const allIds = model.categories.map((c) => c.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => state.cats.has(id));

    // "All" toggles select-all / deselect-all
    const allChip = document.createElement("button");
    allChip.type = "button";
    allChip.className = "chip chip-all" + (allSelected ? " is-active" : "");
    allChip.dataset.cat = "all";
    allChip.textContent = "All";
    allChip.setAttribute("aria-pressed", String(allSelected));
    allChip.addEventListener("click", () => {
      state.cats.clear();
      if (!allSelected) allIds.forEach((id) => state.cats.add(id)); // select all
      applyFilters();
      buildFilterBar();
      syncURL();
    });
    bar.appendChild(allChip);
    for (const c of model.categories) {
      bar.appendChild(makeChip(displayCat(c.label), c.id));
    }

    // "Show Only Bugs" switch (toggled via #bugSwitch, wired once in init).
    const bugCount = model.categories.reduce(
      (n, c) => n + c.entries.filter((e) => e.buggy).length, 0);
    const bugSwitch = $("#bugSwitch");
    bugSwitch.setAttribute("aria-checked", String(state.bugs));
    bugSwitch.classList.toggle("on", state.bugs);
    $("#bugCount").textContent = bugCount;

    // bugs-only overrides category filters: they are cleared and disabled
    $$("#filterChips .chip").forEach((c) => { c.disabled = state.bugs; });

    // reflect "a filter is active" on the (collapsed) toggle — drives the blue border.
    // Selecting all (or none) shows everything, so that doesn't count as narrowing.
    const narrowing = state.cats.size > 0 && state.cats.size < allIds.length;
    $("#filterToggle").classList.toggle("has-active", narrowing || state.bugs);
  }

  /* ============================================================
   *  APPLY FILTERS — toggle visibility of entries / sections
   * ============================================================ */
  function applyFilters() {
    const q = state.query.trim().toLowerCase();

    // info tabs: just show the matching article, hide data machinery
    const isInfo = INFO_TABS.includes(state.tab);
    document.body.classList.toggle("info-active", isInfo);

    $$(".data-view").forEach((v) => v.classList.toggle("hide", isInfo || v.dataset.tab !== state.tab));
    $$(".info-view").forEach((v) => v.classList.toggle("hide", v.dataset.tab !== state.tab));

    // tab / nav-link active styling
    $$(".tab, .navlink").forEach((t) => {
      const active = t.dataset.tab === state.tab;
      t.classList.toggle("is-active", active);
      t.setAttribute("aria-selected", String(active));
    });

    if (isInfo) {
      $("#emptyState").classList.add("hide");
      updateTabCounts();
      refreshHighlights();
      return;
    }

    const model = models[state.tab];
    let totalVisible = 0;

    for (const catg of model.categories) {
      const section = model.sections.get(catg.id);
      const catMatch = state.cats.size === 0 || state.cats.has(catg.id);
      let visibleInCat = 0;

      $$(".entry", section).forEach((row) => {
        let show = catMatch;
        if (show && state.bugs && row.dataset.bug !== "1") show = false;
        if (show && q && !row.dataset.search.includes(q)) show = false;
        row.classList.toggle("hide", !show);
        if (show) visibleInCat++;
      });

      section.classList.toggle("hide", visibleInCat === 0);
      totalVisible += visibleInCat;
    }

    $("#emptyState").classList.toggle("hide", totalVisible > 0);
    updateTabCounts();
    refreshHighlights();
  }

  /* show live match counts on data tabs when a search/bug filter is active */
  function updateTabCounts() {
    const q = state.query.trim().toLowerCase();
    const filtering = q.length > 0 || state.bugs;
    for (const tab of TABS) {
      const btn = $(`.tab[data-tab="${tab.id}"]`);
      let badge = btn.querySelector(".tab-count");
      if (!filtering) {
        if (badge) badge.remove();
        continue;
      }
      const model = models[tab.id];
      let count = 0;
      for (const c of model.categories) {
        for (const e of c.entries) {
          if (state.bugs && !e.buggy) continue;
          if (q && !e.search.includes(q)) continue;
          count++;
        }
      }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "tab-count";
        btn.appendChild(badge);
      }
      badge.textContent = count;
      badge.classList.toggle("is-zero", count === 0);
    }
  }

  function closeNav() {
    document.body.classList.remove("nav-open");
    const t = $("#navToggle"), s = $("#navScrim");
    if (t) { t.setAttribute("aria-expanded", "false"); t.setAttribute("aria-label", "Open menu"); }
    if (s) s.hidden = true;
  }

  /* ============================================================
   *  TAB SWITCHING
   * ============================================================ */
  function setTab(tabId, fromUser) {
    if (!DATA_TABS.includes(tabId) && !INFO_TABS.includes(tabId)) tabId = "phrase";
    state.tab = tabId;
    if (fromUser && DATA_TABS.includes(tabId)) {
      state.cats.clear(); // categories differ per tab
    }
    document.body.classList.toggle("info-active", INFO_TABS.includes(tabId));
    buildFilterBar();
    applyFilters();
    syncURL();
    const shown = document.querySelector(
      (INFO_TABS.includes(tabId) ? ".info-view" : ".data-view") + '[data-tab="' + tabId + '"]');
    animateIn(shown);
    if (fromUser) window.scrollTo({ top: 0 });
  }

  /* ============================================================
   *  CLIPBOARD
   * ============================================================ */
  let toastTimer = null;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1400);
  }

  function copyText(text, btn, isExample) {
    const done = () => {
      toast(isExample
        ? "Example “" + text + "” copied — edit it as you need"
        : "Copied  " + text);
      if (btn) {
        btn.classList.add("copied");
        setTimeout(() => btn.classList.remove("copied"), 1000);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) {}
    document.body.removeChild(ta);
  }

  /* ============================================================
   *  URL STATE  (?tab=&q=&cat=&bugs=1, plus legacy #hash)
   * ============================================================ */
  let suppressURL = false;
  function syncURL() {
    if (suppressURL) return;
    const p = new URLSearchParams();
    if (state.tab !== "phrase") p.set("tab", state.tab);
    if (state.query.trim()) p.set("q", state.query.trim());
    if (state.cats.size) p.set("cat", [...state.cats].join(","));
    if (state.bugs) p.set("bugs", "1");
    const qs = p.toString();
    const url = qs ? "?" + qs : location.pathname;
    // replaceState can throw on some protocols (e.g. file://) — never let URL
    // syncing break filtering.
    try { history.replaceState(null, "", url); } catch (e) {}
  }

  function readURL() {
    const p = new URLSearchParams(location.search);
    let tab = p.get("tab");
    const hash = (location.hash || "").replace("#", "").toLowerCase();
    if (!tab && hash) {
      const all = DATA_TABS.concat(INFO_TABS);
      tab = all.find((t) => hash.includes(t)) || null;
    }
    if (tab) state.tab = tab;
    if (p.get("q")) state.query = p.get("q");
    if (p.get("cat")) state.cats = new Set(p.get("cat").split(",").filter(Boolean));
    if (p.get("bugs") === "1") state.bugs = true;
  }

  /* ============================================================
   *  THEME
   * ============================================================ */
  function currentTheme() {
    // light is the default; only an explicit dark choice overrides it
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }
  let themeAnimTimer = null;
  function toggleTheme() {
    const next = currentTheme() === "dark" ? "light" : "dark";
    const root = document.documentElement;
    if (!reduceMotion()) {
      root.classList.add("theme-anim"); // enable a brief color cross-fade
      clearTimeout(themeAnimTimer);
      themeAnimTimer = setTimeout(() => root.classList.remove("theme-anim"), 360);
    }
    root.setAttribute("data-theme", next);
    try { localStorage.setItem("sp-theme", next); } catch (e) {}
  }

  /* ============================================================
   *  LANGUAGE
   * ============================================================ */
  function langData(lang) {
    const map = (typeof LANGUAGE_MAP !== "undefined" && LANGUAGE_MAP) || {};
    const strs = map[lang] || map["English"] || {};
    return {
      phraseData: strs.phraseData || (typeof phraseData !== "undefined" ? phraseData : []),
      friendData: strs.friendData || (typeof friendData !== "undefined" ? friendData : []),
      dexData: strs.dexData || (typeof dexData !== "undefined" ? dexData : []),
    };
  }

  function buildAll() {
    const data = langData(state.lang);
    models.phrase = { categories: parseDataset(data.phraseData) };
    models.friend = { categories: parseDataset(data.friendData) };
    models.dex = { categories: parseDataset(data.dexData) };
    for (const tab of TABS) buildView(tab);
  }

  function initLanguage() {
    const map = (typeof LANGUAGE_MAP !== "undefined" && LANGUAGE_MAP) || { English: {} };
    const langs = Object.keys(map);
    const sel = $("#languageModal");
    sel.innerHTML = langs.map((l) => `<option value="${l}">${l}</option>`).join("");
    sel.value = state.lang;
    if (langs.length > 1) $("#langWrap").classList.remove("hide");
    sel.addEventListener("change", () => {
      state.lang = sel.value;
      buildAll();
      buildFilterBar();
      applyFilters();
    });
  }

  /* ============================================================
   *  WIRING
   * ============================================================ */
  function init() {
    readURL();
    if (!DATA_TABS.includes(state.tab) && !INFO_TABS.includes(state.tab)) state.tab = "phrase";

    buildAll();
    initLanguage();

    // tabs + top-right nav links
    $$(".tab, .navlink").forEach((t) => {
      t.addEventListener("click", () => {
        setTab(t.dataset.tab, true);
        closeNav();
      });
    });

    // brand + breadcrumb act as "home" (back to Phrases)
    $("#brandHome").addEventListener("click", () => { setTab("phrase", true); closeNav(); });
    $("#backToHome").addEventListener("click", () => setTab("phrase", true));

    // mobile hamburger menu
    const navToggle = $("#navToggle");
    const scrim = $("#navScrim");
    navToggle.addEventListener("click", () => {
      const open = !document.body.classList.contains("nav-open");
      document.body.classList.toggle("nav-open", open);
      navToggle.setAttribute("aria-expanded", String(open));
      navToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      scrim.hidden = !open;
    });
    scrim.addEventListener("click", closeNav);

    // collapsible filters (all viewports) — expanded by default on desktop,
    // collapsed by default on smaller screens.
    const filterToggle = $("#filterToggle");
    const setFilters = (open) => {
      document.body.classList.toggle("filters-open", open);
      filterToggle.setAttribute("aria-expanded", String(open));
    };
    setFilters(false); // collapsed by default on every viewport
    filterToggle.addEventListener("click", () => {
      setFilters(!document.body.classList.contains("filters-open"));
    });

    // "Show Only Bugs" switch — clears & disables other filters while on
    $("#bugSwitch").addEventListener("click", () => {
      state.bugs = !state.bugs;
      if (state.bugs) state.cats.clear();
      applyFilters();
      buildFilterBar();
      syncURL();
    });

    // search
    const search = $("#search");
    search.value = state.query;
    const onInput = () => {
      state.query = search.value;
      $("#searchClear").classList.toggle("hide", search.value.length === 0);
      applyFilters();
      syncURL();
    };
    search.addEventListener("input", onInput);
    $("#searchClear").addEventListener("click", () => {
      search.value = "";
      state.query = "";
      $("#searchClear").classList.add("hide");
      applyFilters();
      syncURL();
      search.focus();
    });

    // delegated clicks across data views: copy buttons + mobile expand
    $(".main").addEventListener("click", (e) => {
      const btn = e.target.closest(".copy-btn");
      if (btn && btn.dataset.copy != null) {
        copyText(btn.dataset.copy, btn, btn.dataset.example === "1");
        return;
      }
      if (e.target.closest("a")) return; // let links work normally
      const row = e.target.closest(".entry.expandable");
      if (row) {
        const open = row.classList.toggle("is-open");
        const chev = row.querySelector(".chevron");
        if (chev) chev.setAttribute("aria-expanded", String(open));
      }
    });

    // theme
    $("#themeToggle").addEventListener("click", toggleTheme);

    // empty-state reset
    $("#emptyReset").addEventListener("click", () => {
      state.query = ""; state.cats.clear(); state.bugs = false;
      search.value = "";
      $("#searchClear").classList.add("hide");
      buildFilterBar(); applyFilters(); syncURL();
    });

    // keyboard: '/' focuses search, Esc clears/blurs
    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select";
      if (e.key === "/" && !typing) {
        e.preventDefault();
        search.focus();
        search.select();
      } else if (e.key === "Escape" && e.target === search) {
        if (search.value) {
          search.value = ""; state.query = "";
          $("#searchClear").classList.add("hide");
          applyFilters(); syncURL();
        } else {
          search.blur();
        }
      }
    });

    // initial paint
    $("#searchClear").classList.toggle("hide", search.value.length === 0);
    buildFilterBar();
    applyFilters();
    animateIn(document.querySelector(
      (INFO_TABS.includes(state.tab) ? ".info-view" : ".data-view") + '[data-tab="' + state.tab + '"]'));
  }

  let started = false;
  function start() {
    if (started) return; // guard against DOMContentLoaded firing more than once
    started = true;
    init();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
