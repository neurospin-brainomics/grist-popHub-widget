// =====================================================
// Navigation bar shared by the widget pages (home, dashboard, admin, compute).
// Load it AFTER version.js and BEFORE the widget script:  <script src="nav.js?v=0.1.0"></script>
// The widget scripts themselves do not change: this file inserts the bar at the top of the page.
//
// No server name is written in this file. The address of the Grist document and the numbers of the pages
// are found by the page itself, in this order:
//   1. nav-config.js (optional, next to this file, not committed: copy nav-config.example.js) wins;
//   2. otherwise the address is deduced from the Grist plugin API (grist.docApi.getAccessToken() gives the server,
//      the organisation and the document id; getDocName() the name), and each page number is looked up by the
//      NAME of the Grist page (PAGES[].gristPage) in the table of views, falling back on the default number below.
// This works on any server and after a copy of the document. It needs the access level "full" (the three boards
// have it); home.js asks for "full" too (without it, its buttons stay grey and need nav-config.js).
// =====================================================
(function () {
    const SELF_SRC = document.currentScript ? document.currentScript.src : "";

    // Defaults of the settings; nav-config.js may override them (window.NAV_CONFIG)
    //   docUrl : address of the Grist document up to and NOT including "/p/<page>"
    //   suffix : "?style=singlePage" for the PI view; "" for the normal Grist interface
    //   openIn : "tab" = each board opens in a new browser tab (default); "top" = replace the current Grist page
    // The "Home/Edit" button always opens the document itself (docUrl, normal Grist interface) in a new tab.
    const settings = { docUrl: "", suffix: "?style=singlePage", openIn: "tab" };

    // gristPage = name of the page in the Grist document; pageId = its number (after "/p/" in the Grist URL),
    // used only when the name is not found
    // doc: true = the button opens the document itself (no page number), always in a new tab
    const PAGES = [
        { key: "home",      label: "Home/Edit",          file: "home.html",      doc: true,                      pageId: 0,  color: "#6b6b6b" },
        { key: "dashboard", label: "Dashboard",          file: "dashboard.html", gristPage: "PI-Dashboard",      pageId: 14, color: "#a8713a" },
        { key: "admin",     label: "Institutions",       file: "admin.html",     gristPage: "PI-Institution",    pageId: 16, color: "#2f6fdb" },
        { key: "compute",   label: "Storage & compute",  file: "compute.html",   gristPage: "PI-StorageCompute", pageId: 19, color: "#3b8a4a" },
        // the Grist page "PI-Summary" (a custom widget on summary.html; the name is compared without case)
        { key: "summary",   label: "Summary",            file: "summary.html",   gristPage: "PI-Summary",        pageId: 23, color: "#8a5a2b" }
    ];

    function pageUrl(p) { return p.doc ? settings.docUrl : settings.docUrl + "/p/" + p.pageId + settings.suffix; }
    const usable = p => !!(settings.docUrl && (p.doc || p.pageId));
    const inNewTab = p => p.doc || settings.openIn === "tab";
    const current = (PAGES.find(p => location.pathname.split("/").pop() === p.file) || {}).key;
    const listeners = [];
    window.APP_NAV = {
        pages: PAGES, pageUrl: pageUrl, usable: usable, current: current, go: null,
        onChange: function (fn) { listeners.push(fn); }      // called when the address or a page number is found
    };

    // ---- Document address from what Grist gives -------------------------------------------------------
    // baseUrl looks like  https://host/o/<org>/api/docs/<docId>  (or https://org.host/api/docs/<docId>); the page
    // address is  <that prefix>/<docId>/<slug>  where the slug is the document name with symbols replaced by "-".
    // Returns "" when baseUrl has another shape.
    function docUrlFromToken(info, docName) {
        const m = /^(.*)\/api\/docs\/([^/?#]+)\/?$/.exec(String((info && info.baseUrl) || ""));
        if (!m) return "";
        const slug = String(docName || "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "doc";
        return m[1] + "/" + m[2] + "/" + slug;
    }
    window.APP_NAV.docUrlFromToken = docUrlFromToken;

    // ---- Optional configuration file ------------------------------------------------------------------
    const fixedPages = new Set();   // pages whose number comes from nav-config.js
    let docUrlFromConfig = false;
    function applyConfig(cfg) {
        if (!cfg || typeof cfg !== "object") return;
        if (typeof cfg.docUrl === "string" && cfg.docUrl.trim()) { settings.docUrl = cfg.docUrl.trim().replace(/\/+$/, ""); docUrlFromConfig = true; }
        if (typeof cfg.suffix === "string") settings.suffix = cfg.suffix;
        if (cfg.openIn === "tab" || cfg.openIn === "top") settings.openIn = cfg.openIn;
        PAGES.forEach(function (p) {
            const n = cfg.pages ? Number(cfg.pages[p.key]) : NaN;
            if (Number.isFinite(n) && n > 0) { p.pageId = n; fixedPages.add(p.key); }
        });
    }
    const configLoaded = new Promise(function (resolve) {
        const base = SELF_SRC.replace(/[^/]*$/, "");
        if (!base) { resolve(); return; }
        const script = document.createElement("script");
        script.src = base + "nav-config.js?t=" + Date.now();      // optional file: a 404 here is normal
        script.onload = function () { applyConfig(window.NAV_CONFIG); resolve(); };
        script.onerror = function () { resolve(); };
        document.head.appendChild(script);
    });
    configLoaded.then(() => repaint());   // an address / page numbers from nav-config.js are usable at once

    // ---- Resolution through the Grist plugin API -------------------------------------------------------
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // The API only answers once the widget has called grist.ready() and its access level is set: try a few times
    async function retry(fn) {
        let last;
        for (const delay of [0, 500, 1000, 2000, 4000]) {
            if (delay) await sleep(delay);
            try { return await fn(); } catch (e) { last = e; }
        }
        throw last;
    }

    async function resolveFromGrist() {
        const api = window.grist && window.grist.docApi;
        if (!api) throw new Error("the Grist plugin API is not loaded");
        let how = "";
        if (!settings.docUrl) {
            const info = await retry(() => api.getAccessToken({ readOnly: true }));
            let name = "";
            try { name = await api.getDocName(); } catch (e) { /* the slug falls back on "doc" */ }
            const url = docUrlFromToken(info, name);
            if (!url) throw new Error("unexpected access token address: " + (info && info.baseUrl));
            settings.docUrl = url;
            how = "deduced from Grist";
        } else {
            how = "from nav-config.js";
        }
        console.info("nav.js: Grist document " + settings.docUrl + " (" + how + ")");

        // Page numbers by page name (best effort: the default numbers stay when the table cannot be read)
        try {
            const views = await retry(() => api.fetchTable("_grist_Views"));
            const idByName = new Map();
            (views.name || []).forEach((n, i) => idByName.set(String(n).trim().toLowerCase(), views.id[i]));
            PAGES.forEach(function (p) {
                if (fixedPages.has(p.key) || !p.gristPage) return;
                const id = idByName.get(p.gristPage.toLowerCase());
                if (id) p.pageId = id;
                else console.warn("nav.js: no Grist page named \"" + p.gristPage + "\", page number " + p.pageId + " kept.");
            });
        } catch (e) {
            console.info("nav.js: page numbers not looked up by name (" + ((e && e.message) || e) + "), default numbers kept.");
        }
    }

    // ---- Bar -----------------------------------------------------------------------------------------------
    const style = document.createElement("style");
    style.textContent = `
.app-nav { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; align-items: center; }
.app-nav a { text-decoration: none; font-size: 13px; padding: 5px 12px; border-radius: 16px; color: var(--nav-color);
    background: rgba(255,255,255,.7); box-shadow: inset 0 0 0 1px var(--nav-color); cursor: pointer; }
.app-nav a:hover { background: #fff; }
.app-nav a.current { background: var(--nav-color); color: #fff; cursor: default; }
.app-nav a.disabled { opacity: .45; pointer-events: none; }
.app-nav .nav-notice { font-size: 12px; color: #7a1020; }`;
    document.head.appendChild(style);

    function go(p, ev) {
        ev.preventDefault();
        const url = pageUrl(p);
        if (inNewTab(p)) { window.open(url, "_blank", "noopener"); return; }
        try { window.top.location.href = url; } catch (e) { /* blocked: see the timer below */ }
        // if the browser blocked the navigation, this page is still alive 1.2 s later: offer a new tab
        setTimeout(function () {
            const bar = document.querySelector(".app-nav");
            if (!bar || bar.querySelector(".nav-notice")) return;
            const note = document.createElement("span");
            note.className = "nav-notice";
            note.textContent = "The browser blocks direct page changes. ";
            const link = document.createElement("a");
            link.href = url; link.target = "_blank"; link.rel = "noopener"; link.textContent = "Open in a new tab";
            note.appendChild(link);
            bar.appendChild(note);
        }, 1200);
    }

    window.APP_NAV.go = go;

    let resolving = true;
    const links = new Map();   // page key -> <a>
    function paint(p, a) {
        a.removeAttribute("href");
        a.removeAttribute("target");
        a.removeAttribute("rel");
        a.onclick = null;
        a.title = "";
        if (p.key === current) { a.className = "current"; return; }
        if (usable(p)) {
            a.className = "";
            a.href = pageUrl(p);
            if (inNewTab(p)) { a.target = "_blank"; a.rel = "noopener"; }   // a plain link: opens in a new tab
            else a.onclick = ev => go(p, ev);
            return;
        }
        a.className = "disabled";
        a.title = resolving ? "Looking for the Grist address…"
            : !settings.docUrl ? "Grist address not found (see nav-config.example.js)"
            : "No Grist page set for this button (see nav-config.example.js)";   // the Home/Edit button never reaches this
    }
    function repaint() {
        PAGES.forEach(p => { const a = links.get(p.key); if (a) paint(p, a); });
        listeners.forEach(fn => { try { fn(); } catch (e) { console.error("nav.js listener:", e); } });
    }

    function build() {
        if (document.querySelector(".app-nav")) return;
        const bar = document.createElement("nav");
        bar.className = "app-nav";
        PAGES.forEach(function (p) {
            const a = document.createElement("a");
            a.textContent = p.label;
            a.style.setProperty("--nav-color", p.color);
            links.set(p.key, a);
            paint(p, a);
            bar.appendChild(a);
        });
        document.body.insertBefore(bar, document.body.firstChild);
    }
    if (document.body) build(); else document.addEventListener("DOMContentLoaded", build);

    // ---- Start: once the configuration file is read and the widget has called grist.ready() --------------
    let started = false;
    function start() {
        if (started) return;
        started = true;
        configLoaded.then(function () {
            if (docUrlFromConfig && !window.grist) { resolving = false; repaint(); return; }
            return resolveFromGrist();
        }).catch(function (e) {
            console.warn("nav.js: could not find the Grist address (" + ((e && e.message) || e) + "). " +
                "Create nav-config.js (see nav-config.example.js).");
        }).then(function () {
            resolving = false;
            repaint();
        });
    }
    try {
        if (window.grist && typeof window.grist.ready === "function") {
            const original = window.grist.ready;
            window.grist.ready = function () {
                const result = original.apply(this, arguments);
                setTimeout(start, 0);
                return result;
            };
        }
    } catch (e) { /* not writable: the timer below starts the search */ }
    setTimeout(start, 3000);   // a page that never calls grist.ready()
})();
