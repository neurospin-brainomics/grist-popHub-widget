// =====================================================
// Storage and compute widget, data model "StoreNCompute + Implementations".
// The widget is bound to StoreNCompute (one card per platform). A platform can host several
// resources; for each of them the table Implementations keeps the practical implementation and
// operation details (one row per platform x resource pair). Implementations and Resources are
// read directly (docApi.fetchTable), not through mapped slots, like admin.js / dashboard.js do.
// Left pane: the platform cards (HubCommon.buildCard: head / scrollable list of the hosted resources, six rows
// visible / buttons). A row = tick or arrow (Status), resource, LastReview. "Open" shows the Implementation text
// of the selected resource in the right pane, "Access" its Operation text. Right pane by default: the platform.
// Default theme: green (see themes.js, ?theme=...). Card colour = one green per Country.
// Slot names are free: map them to the real columns of StoreNCompute in the creator panel.
// =====================================================
const { statusClass, implementationMark, buildCard, el, text, readTable, choices, referenceRowId, attachmentIds, formatDate, formatShortDate, loadMarkdown, fillMarkdown, paintCard, pickColors, readAttachmentNames, bindPdfLinks } = window.HubCommon;   // shared helpers (hub-common.js)

const SLOTS = { name: "Name", description: "Description", country: "Country", extra: "Extraterritorial",
                accessHowTo: "AccessHowTo", accessFiles: "AccessHowToAttachment" };

// The Implementations table (real table id and column ids, case does not matter)
const IMPL = {
    table: "Implementations",
    platform: "Platform",            // Reference to StoreNCompute
    resource: "Resource",            // Reference to Resources
    status: "Status",                // Choice: Planned / In progress / Operational / Retired
    location: "Location",            // where the resource sits on the platform (path, bucket, project...)
    size: "SizeTB",                  // volume in TB (Numeric)
    implementation: "Implementation",// practical implementation (Markdown)
    operation: "Operation",          // operation: who does what, how (Markdown)
    responsible: "Responsible",
    review: "LastReview",            // Date
    attachment: "Attachments"        // Attachments (runbooks, PDF...): the PDFs of the row, linked from the Markdown
                                     // texts with [text](pdf:file name.pdf) or [text](pdf:2) (see HubCommon.bindPdfLinks)
};
// The Resources table, only for the name and the category of a resource
const RESOURCES = { table: "Resources", name: "Name", category: "Category" };

grist.ready({
    columns: [
        SLOTS.name,
        { name: SLOTS.description, optional: true },
        { name: SLOTS.country, optional: true },
        { name: SLOTS.extra, optional: true, title: "Extraterritorial" },
        { name: SLOTS.accessHowTo, optional: true, title: "AccessHowTo (Markdown text)" },
        { name: SLOTS.accessFiles, optional: true, title: "AccessHowToAttachment (Attachments)" }
    ],
    // "full" is required to read OTHER tables (Implementations, Resources) with docApi.fetchTable.
    // The widget only reads: it never writes to the document.
    requiredAccess: "full",
    allowSelectBy: true
});

const { VERSION, showFatal } = HubCommon.initWidget("compute.js", "StoreNCompute + Implementations");

// Colours by Country (green family, compared without case). bg = card tint, accent = left edge /
// selection / badge, ink = dark text. A country not listed here gets one of COUNTRY_FALLBACK,
// always the same for the same name. A row without country keeps the theme's default green.
const COUNTRY_COLORS = {
    "fr": { bg: "#DDEFD8", accent: "#2F7D3B", ink: "#164A20" },   // forest green
    "eu": { bg: "#D6F0E4", accent: "#13966A", ink: "#0A573B" },   // emerald
    "us": { bg: "#E9F0CD", accent: "#76981C", ink: "#43560B" }    // olive / lime
};
const COUNTRY_FALLBACK = [
    { bg: "#D8EDEA", accent: "#2A8C82", ink: "#0F514B" },         // teal green
    { bg: "#EFF2D4", accent: "#98A61F", ink: "#575F0B" },         // pistachio
    { bg: "#DEEBDF", accent: "#5B8C5A", ink: "#2C4F2B" },         // sage
    { bg: "#E2F3D2", accent: "#4E9A2E", ink: "#245414" }          // fresh green
];
function countryColors(country) {
    const key = String(country || "").trim().toLowerCase();
    if (!key) return null;
    if (pickColors(COUNTRY_COLORS, key)) return pickColors(COUNTRY_COLORS, key);
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return COUNTRY_FALLBACK[h % COUNTRY_FALLBACK.length];
}

// Extraterritoriality: "No" is calm, "Possibly" a warning, "Yes" an alert (compared without case).
function extraLevel(text) {
    const t = String(text || "").trim().toLowerCase();
    if (!t) return "";
    if (["no", "non", "false"].includes(t)) return "no";
    if (["yes", "oui", "true"].includes(t)) return "yes";
    return "maybe";
}

HubCommon.injectBaseStyles({ listBg: "#dcebd9", detailBg: "#cbe1c6", detailMin: "300px" });   // overridden by the theme (themes.js)
(function injectStyles() {
    const style = document.createElement("style");
    style.textContent = `
.access-box { margin-top: 10px; padding-top: 8px; border-top: 1px dashed rgba(0,0,0,.2); font-size: 13px; }
.access-box .access-title { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #666; margin-bottom: 3px; }
.access-box .access-text { color: #333; line-height: 1.4; white-space: pre-line; max-height: 180px; overflow: auto; }
.access-box .access-text.md { white-space: normal; }
.access-box a { color: #1f5fcf; }
.access-files { margin-top: 6px; }
.access-files a { display: inline-block; margin-right: 12px; }
.platform-desc { margin-top: 8px; color: #555; line-height: 1.4; white-space: pre-line; }
.platform-desc.md { white-space: normal; }
.badges { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; }
.badge.country { background: var(--card-accent, var(--theme-accent)); color: #fff; }
.badge.extra { background: rgba(255,255,255,.75); color: #444; box-shadow: inset 0 0 0 1px #9aa59a; }
.badge.extra.maybe { color: #7a4b00; box-shadow: inset 0 0 0 1px #d49a1a; background: #fff6df; }
.badge.extra.yes { color: #7a1020; box-shadow: inset 0 0 0 1px #c23a4e; background: #fdeaed; }
.platform-detail { position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow: auto;
    background: var(--card-bg, var(--theme-card)); border-left: 6px solid var(--card-accent, var(--theme-accent));
    border-radius: 10px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
.platform-detail h2 { margin: 10px 0 0; font-size: 20px; color: var(--card-ink, var(--theme-ink)); }
.platform-detail h4 { margin: 14px 0 4px; font-size: 13px; color: var(--card-ink, var(--theme-ink)); }
.platform-detail .label { margin-top: 14px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #777; }
.platform-detail .platform-desc { color: #444; }
.impl-meta { display: flex; align-items: center; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
.impl-cat { font-size: 12px; color: #666; }
.impl-status { font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 10px; background: #eee; color: #444; }
.impl-status.ok { background: #dff3e4; color: #14663a; }
.impl-status.doing { background: #fff1cf; color: #7a4b00; }
.impl-status.planned { background: #e7ecf3; color: #3b4a60; }
.impl-status.retired { background: #eceaea; color: #777; text-decoration: line-through; }
.facts { display: grid; grid-template-columns: max-content 1fr; gap: 3px 12px; margin: 8px 0 4px; font-size: 13px; }
.facts dt { color: #777; }
.facts dd { margin: 0; color: #222; word-break: break-word; }
.impl-text { color: #333; line-height: 1.45; white-space: pre-line; }
.impl-text.md { white-space: normal; }
.impl-attach { margin-top: 10px; font-size: 13px; }
.impl-attach a { margin-right: 12px; color: #1f5fcf; }
@media (max-width: 760px) { .platform-detail { position: static; } }
`;
    document.head.appendChild(style);
})();

// Shared Markdown renderer: markdown.js (v2) and markdown-it.min.js must sit next to this file.
// Until it is loaded, or if it cannot be, texts are shown as plain text.
let md = null;
function mdPlain(text) { return window.HubMarkdown ? window.HubMarkdown.plain(text) : text; }
function mdFill(node, text) { fillMarkdown(node, text, md); }
loadMarkdown().then(function (instance) {
    md = instance;
    render();             // cards: plain-text version of the description
    updateSelection();    // detail pane: rendered Markdown
});


// =====================================================
// Implementations + Resources (read directly, cached in memory)
// fetchTable returns RAW cell values: a Reference is a row id, an Attachments cell is ["L", id, ...] or null.
// =====================================================
let implByPlatform = new Map();   // StoreNCompute row id -> implementations (table order)
let implError = null;             // message shown in the detail pane if the read failed
let implMissing = null;           // essential columns of Implementations that were not found (message), or null
let resourcesError = null;

// A row of Implementations as read from the table; the resource is resolved afterwards (loadDetails)
function mapImplementation(get, id) {
    const platformId = referenceRowId(get("platform"));
    if (!platformId) return null;
    const rawSize = get("size");
    return {
        id: id,
        platformId: platformId,
        resourceId: referenceRowId(get("resource")),
        resourceRaw: get("resource"),
        status: text(get("status")).trim(),
        location: text(get("location")).trim(),
        size: rawSize === null || rawSize === undefined || rawSize === "" || !Number.isFinite(Number(rawSize)) ? null : Number(rawSize),
        implementation: text(get("implementation")),
        operation: text(get("operation")),
        responsible: text(get("responsible")).trim(),
        review: get("review"),
        attachments: attachmentIds(get("attachment"))
    };
}

let attachmentNames = new Map();   // attachment id -> file name, to resolve the pdf: links

async function loadDetails() {
    const fail = err => ({ error: String((err && err.message) || err) });
    const [implRes, resRes, names] = await Promise.all([
        readTable(IMPL, mapImplementation, { required: ["platform"] }).catch(fail),
        readTable(RESOURCES, (get, id) => ({ id: id, name: text(get("name")), category: text(get("category")) })).catch(fail),
        readAttachmentNames()
    ]);
    attachmentNames = names;

    // Resources: row id -> { name, category }
    resourcesError = null;
    const resourcesById = new Map();
    if (resRes.rows) {
        resRes.rows.forEach(r => resourcesById.set(r.id, r));
    } else {
        resourcesError = resRes.error;
        console.error("Could not read the Resources table:", resRes.error);
    }

    if (!implRes.rows) {
        implError = implRes.error;
        implMissing = null;
        implByPlatform = new Map();
        console.error("Could not read the Implementations table:", implRes.error);
        return;
    }
    implError = null;
    // Only the essential columns are reported; Status, Location, SizeTB, Responsible, LastReview and the
    // attachments column are optional and silently ignored when absent.
    const missing = ["platform", "resource", "implementation", "operation"].filter(f => !implRes.keys[f]).map(f => IMPL[f]);
    implMissing = missing.length
        ? "Column(s) not found in “" + IMPL.table + "”: " + missing.join(", ") +
          ". Columns found: " + implRes.columns.filter(c => c !== "id" && c !== "manualSort" && !c.startsWith("gristHelper_")).join(", ") + "."
        : null;

    const byPlatform = new Map();
    for (const r of implRes.rows) {
        const resource = resourcesById.get(r.resourceId);
        r.resourceName = resource && resource.name ? resource.name
            : (typeof r.resourceRaw === "string" && r.resourceRaw ? r.resourceRaw
                : (r.resourceId ? "Resource #" + r.resourceId : "(resource not set)"));
        r.category = resource ? resource.category : "";
        if (!byPlatform.has(r.platformId)) byPlatform.set(r.platformId, []);
        byPlatform.get(r.platformId).push(r);
    }
    implByPlatform = byPlatform;
}


// =====================================================
// Cards (left pane)
// =====================================================
let platforms = [];
let accessToken = null;           // { baseUrl, token } for the AccessHowTo attachments, or null
let selectedId = null;        // StoreNCompute row id of the selected platform
let focusImpl = null;         // implementation id to open in the detail pane (click on a resource)
let cards = new Map();
let detailBody = null;

function countryBadges(values) {
    const box = el("div", "badges");
    values.forEach(v => box.appendChild(el("span", "badge country", v)));
    return box;
}
function extraBadge(text) {
    const box = el("div", "badges");
    box.appendChild(el("span", "badge extra " + extraLevel(text), "Extraterritoriality: " + text));
    return box;
}

// "How to access" block of a platform card (text in Markdown + attachments). A click on a link
// must not select the card, hence the stopPropagation.
function buildAccessBox(p) {
    const hasFiles = p.accessFiles.length > 0;
    if (!p.accessHowTo.trim() && !hasFiles) return null;
    const box = el("div", "access-box");
    box.appendChild(el("div", "access-title", "How to access"));
    if (p.accessHowTo.trim()) {
        const t = el("div", "access-text"); mdFill(t, p.accessHowTo); box.appendChild(t);
    }
    if (hasFiles) {
        const files = el("div", "access-files");
        if (accessToken) {
            p.accessFiles.forEach((id, n) => {
                const a = el("a", "", "Attachment" + (p.accessFiles.length > 1 ? " " + (n + 1) : ""));
                a.href = `${accessToken.baseUrl}/attachments/${id}/download?auth=${accessToken.token}`;
                a.target = "_blank";
                a.rel = "noopener";
                files.appendChild(a);
            });
        } else {
            files.appendChild(el("span", "empty-state", "Attachment unavailable (no token obtained)."));
        }
        box.appendChild(files);
    }
    box.addEventListener("click", function (event) { if (event.target.closest("a")) event.stopPropagation(); });
    return box;
}

let detailMode = "platform";   // right pane: "platform" | "open" (Implementation text) | "access" (Operation text)
let rowNodes = new Map();      // implementation id -> its row in a card

function implsOf(p) { return implError ? [] : (implByPlatform.get(p.id) || []); }

// The selection changed: show it at once, move the Grist cursor, then re-read the tables so that a recent edit
// shows up (the cards are redrawn, their scroll position is kept)
function reselect(p) {
    updateSelection();
    grist.setCursorPos({ rowId: p.id });
    loadDetails().then(() => { render(); updateSelection(); });
}
function pickPlatform(p) { selectedId = p.id; focusImpl = null; detailMode = "platform"; reselect(p); }   // click on the card
function pickImpl(p, impl) {                                                                              // click on a row
    if (selectedId !== p.id) detailMode = "platform";
    selectedId = p.id;
    focusImpl = impl.id;
    reselect(p);
}
function openDetail(p, mode) {   // "Open" / "Access": on the selected row, else on the first one
    const impls = implsOf(p);
    if (!impls.length) return;
    if (!impls.some(i => i.id === focusImpl)) focusImpl = impls[0].id;
    selectedId = p.id;
    detailMode = mode;
    reselect(p);
}

function render() {
    const host = document.getElementById("platforms");
    if (!platforms.length) { host.replaceChildren(el("div", "empty-state", "No platform to show.")); return; }
    const scroll = new Map();
    cards.forEach((node, id) => { const body = node.querySelector(".card-body"); if (body) scroll.set(id, body.scrollTop); });
    const fresh = new Map();
    rowNodes = new Map();
    const nodes = platforms.map(p => {
        const impls = implsOf(p);
        const built = buildCard({
            title: p.name,
            badges: p.country.map(v => el("span", "badge country", v)),
            subtitle: mdPlain(p.description).replace(/\s+/g, " ").trim(),
            warning: "",   // reserved: the date warning line
            items: impls.map(impl => ({
                state: implementationMark(impl.status),
                text: impl.resourceName,
                tip: impl.resourceName + (impl.status ? " · " + impl.status : ""),
                date: formatShortDate(impl.review),
                onSelect: () => pickImpl(p, impl)
            })),
            empty: implError ? "Table “" + IMPL.table + "” unreadable" : "No hosted resource",
            buttons: [
                { label: "Open", tip: "Implementation of the selected resource", disabled: !impls.length, onClick: () => openDetail(p, "open") },
                { label: "Access", tip: "How to access (Operation) the selected resource", disabled: !impls.length, onClick: () => openDetail(p, "access") }
            ]
        });
        impls.forEach((impl, i) => rowNodes.set(impl.id, built.rows[i]));
        paintCard(built.node, countryColors(p.country[0]));
        built.node.addEventListener("click", () => pickPlatform(p));
        fresh.set(p.id, built.node);
        return built.node;
    });
    cards = fresh;
    host.replaceChildren(...nodes);
    cards.forEach((node, id) => { const body = node.querySelector(".card-body"); if (body && scroll.has(id)) body.scrollTop = scroll.get(id); });
}


// =====================================================
// Detail pane (right): the platform, or "Open" / "Access" of one hosted resource
// =====================================================
let detailRequest = 0;

function fact(list, label, value) {
    if (value === "" || value === null || value === undefined) return;
    list.appendChild(el("dt", "", label));
    list.appendChild(el("dd", "", String(value)));
}

// Card of one resource: "open" = its Implementation text, "access" = its Operation text
function buildImplDetail(p, impl, mode, tokenInfo) {
    const box = el("div", "platform-detail");
    paintCard(box, countryColors(p.country[0]));
    const back = el("button", "card-btn", "← " + p.name);
    back.type = "button";
    back.addEventListener("click", function () { detailMode = "platform"; renderDetail(); });
    box.appendChild(back);

    box.appendChild(el("h2", "", impl.resourceName));
    const meta = el("div", "impl-meta");
    if (impl.category) meta.appendChild(el("span", "impl-cat", impl.category));
    if (impl.status) meta.appendChild(el("span", "impl-status " + statusClass(impl.status), impl.status));
    box.appendChild(meta);

    const facts = el("dl", "facts");
    fact(facts, "Location", impl.location);
    fact(facts, "Size", impl.size === null ? "" : impl.size + " TB");
    fact(facts, "Responsible", impl.responsible);
    fact(facts, "Last review", formatDate(impl.review));
    if (facts.children.length) box.appendChild(facts);

    box.appendChild(el("h4", "", mode === "open" ? "Implementation" : "How to access"));
    const content = mode === "open" ? impl.implementation : impl.operation;
    let cited = new Set();   // indexes of the attachments that a link of the text designates
    if (content.trim()) {
        const t = el("div", "impl-text"); mdFill(t, content);
        // [text](pdf:file name.pdf), [text](file name) or [text](pdf:2): the PDFs attached to this row open in the viewer
        cited = bindPdfLinks(t, impl.attachments.map(id => ({ id: id, name: attachmentNames.get(id) || "" })), impl.resourceName);
        box.appendChild(t);
    } else {
        box.appendChild(el("div", "empty-state", "Not filled in."));
    }
    if (tokenInfo && impl.attachments.length) {
        const attach = el("div", "impl-attach");
        impl.attachments.forEach((id, n) => {
            if (cited.has(n)) return;   // already reachable from a link of the text: only the other files are listed below
            const a = el("a", "", attachmentNames.get(id) || "Attachment" + (impl.attachments.length > 1 ? " " + (n + 1) : ""));
            a.href = `${tokenInfo.baseUrl}/attachments/${id}/download?auth=${tokenInfo.token}`;
            a.target = "_blank";
            a.rel = "noopener";
            attach.appendChild(a);
        });
        if (attach.children.length) box.appendChild(attach);
    }
    box.appendChild(el("div", "version-stamp", "compute.js " + VERSION));
    return box;
}

async function renderDetail() {
    const myRequest = ++detailRequest;
    detailBody.replaceChildren();
    const p = platforms.find(x => x.id === selectedId);
    if (!p) { detailBody.appendChild(el("div", "empty-state", "Select a platform in the list.")); return; }

    const impls = implsOf(p);
    const impl = detailMode === "platform" ? null : impls.find(i => i.id === focusImpl) || null;
    if (!impl) detailMode = "platform";

    if (impl) {
        // Token only when this resource has an attachment
        let tokenInfo = null;
        if (impl.attachments.length) {
            try { tokenInfo = await grist.docApi.getAccessToken({ readOnly: true }); }
            catch (err) { console.error("Could not get attachment token:", err); }
            if (myRequest !== detailRequest) return;   // a newer render has started
        }
        detailBody.replaceChildren(buildImplDetail(p, impl, detailMode, tokenInfo));
        return;
    }

    const box = el("div", "platform-detail");
    paintCard(box, countryColors(p.country[0]));
    box.appendChild(el("h2", "", p.name));
    if (p.country.length) { box.appendChild(el("div", "label", "Country")); box.appendChild(countryBadges(p.country)); }
    if (p.extra) { box.appendChild(el("div", "label", "Extraterritoriality")); box.appendChild(extraBadge(p.extra)); }
    if (p.description) {
        box.appendChild(el("div", "label", "Description"));
        const d = el("div", "platform-desc"); mdFill(d, p.description); box.appendChild(d);
    }
    const access = buildAccessBox(p);
    if (access) box.appendChild(access);

    if (implError) {
        box.appendChild(el("div", "fatal-error",
            "Cannot read the table “" + IMPL.table + "” (full access required? table or column name?): " + implError));
    } else {
        if (implMissing) box.appendChild(el("div", "fatal-error", implMissing));
        if (resourcesError) box.appendChild(el("div", "fatal-error", "Table “" + RESOURCES.table + "” unreadable: " + resourcesError));
        box.appendChild(el("div", "empty-state", impls.length
            ? "Select a resource in the card, then “Open” (implementation) or “Access” (how to access)."
            : "No resource hosted on this platform."));
    }
    box.appendChild(el("div", "version-stamp", "compute.js " + VERSION));
    detailBody.replaceChildren(box);
}

function updateSelection() {
    cards.forEach((node, id) => node.classList.toggle("selected", id === selectedId));
    rowNodes.forEach((node, id) => node.classList.toggle("selected", id === focusImpl));
    renderDetail();
}

// Two panes, built once: the page's #platforms grid goes into the left one.
(function layout() {
    detailBody = el("div", "detail-host");
    document.getElementById("platforms").classList.add("card-grid");
    HubCommon.buildLayout(document.getElementById("platforms")).detailPane.appendChild(detailBody);
})();

let recordsRequest = 0;   // guards against overlapping updates
grist.onRecords(async function (records) {
    const myRequest = ++recordsRequest;
    try {
        const mapped = grist.mapColumnNames(records);
        if (!mapped) {
            document.getElementById("platforms").replaceChildren(el("div", "empty-state", "Map the widget columns in the creator panel."));
            return;
        }
        platforms = mapped.map(r => ({
            id: r.id,
            name: text(r[SLOTS.name]),
            description: text(r[SLOTS.description]),
            country: choices(r[SLOTS.country]),
            extra: text(r[SLOTS.extra]).trim(),
            accessHowTo: text(r[SLOTS.accessHowTo]),
            accessFiles: attachmentIds(r[SLOTS.accessFiles])
        }));
        // Token only when some platform has an access attachment
        accessToken = null;
        if (platforms.some(p => p.accessFiles.length)) {
            try { accessToken = await grist.docApi.getAccessToken({ readOnly: true }); }
            catch (err) { console.error("Could not get attachment token:", err); }
            if (myRequest !== recordsRequest) return;
        }
        await loadDetails();
        if (myRequest !== recordsRequest) return;   // a newer update has arrived
        if (selectedId == null || !platforms.some(p => p.id === selectedId)) {
            selectedId = platforms.length ? platforms[0].id : null;
            focusImpl = null;
            detailMode = "platform";
        }
        render();
        updateSelection();
    } catch (e) {
        showFatal(e.message);
    }
});

grist.onRecord(function (record) {
    if (record && record.id != null && record.id !== selectedId && cards.has(record.id)) {
        selectedId = record.id;
        focusImpl = null;
        detailMode = "platform";
        updateSelection();
    }
});
