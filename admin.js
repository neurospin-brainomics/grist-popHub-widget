// =====================================================
// Administrative players + data holders widget, data model "AdminPlayers / DataHolder + AdminTransactions".
// The widget is bound to the AdminTransactions table: every row points EITHER to an administrative
// player (AdminPlayer -> table AdminPlayers) OR to a data holder (DataHolder -> table DataHolder), and
// has a step number (Step). The two tables stay separate; they are read directly (see PLAYERS and
// HOLDERS below), not through mapped slots, exactly like dashboard.js reads Campaigns. Left pane: one
// card per player / holder (HubCommon.buildCard, same card for both): head = name, role badges, country;
// list = its procedures ordered by step, "tick or arrow | Title | DueDate" (a procedure with a PDF opens it
// in a viewer, its ⓘ button opens its description); foot = the "Open" button. Right pane: the Description
// of the selected card.
// Default theme: blue (see themes.js, ?theme=...).
// Slot names = free names, mapped to the real columns of AdminTransactions in the creator panel.
// =====================================================
const { el, text, readTable, choices, referenceRowId, toMillis, formatShortDate, isLate, statusState, statusMark, buildCard, loadMarkdown, fillMarkdown, paintCard, pickColors, readUserNames, userNames, withNote, buildLastItem, sortByStep, actuatorsNote } = window.HubCommon;   // shared helpers (hub-common.js)

const SLOTS = {
    title: "Title",              // Title: text shown for each procedure
    player: "AdminPlayer",       // AdminPlayer: Reference to the AdminPlayers table (optional)
    holder: "DataHolder",        // DataHolder: Reference to the DataHolder table (optional)
    step: "Step",                // Step: order of the procedure inside its player (1, 2, 3...)
    start: "StartDate",          // StartDate (optional)
    due: "DueDate",              // DueDate (optional)
    attachment: "Attachments",   // Attachments: column holding the PDF(s) (optional)
    status: "Status",            // Status: "done" -> tick, "wip" -> arrow (optional, see STATUS_* below)
    description: "Description"   // Description of the procedure, shown as a tooltip (optional)
};

// The AdminPlayers table is read directly by this widget (docApi.fetchTable), NOT through a mapped
// slot: use the real Grist table id and column ids (case does not matter).
const PLAYERS = {
    table: "AdminPlayers",
    name: "Name",
    description: "Description",
    role: "Role",
    country: "Country",
    actuators: "Actuators"     // ReferenceList to Users (the names shown are Users.ShowName)
};

// (The Actuators references are turned into names with HubCommon.readUserNames / userNames: Users.ShowName.)

// A DataHolder row has no Role: its cards carry a "Data holder" badge instead and their own colour.
const HOLDERS = {
    table: "DataHolder",
    name: "Name",
    description: "Description",
    country: "Country",
    badge: "Data holder"
};
const HOLDER_COLORS = { bg: "#E3EFF1", accent: "#2F7F8C", ink: "#164A53" };   // teal blue

grist.ready({
    columns: [
        SLOTS.title,
        { name: SLOTS.player, optional: true },
        { name: SLOTS.holder, optional: true },
        SLOTS.step,
        { name: SLOTS.start, optional: true },
        { name: SLOTS.due, optional: true },
        { name: SLOTS.attachment, optional: true },
        { name: SLOTS.status, optional: true },
        { name: SLOTS.description, optional: true }
    ],
    // "full" is required to read OTHER tables (AdminPlayers, DataHolder) with docApi.fetchTable.
    // The widget only reads: it never writes to the document.
    requiredAccess: "full",
    allowSelectBy: true
});

const { VERSION, showFatal } = HubCommon.initWidget("admin.js", "modèle AdminPlayers / DataHolder + AdminTransactions");

// Colours by role (blue family, compared without case). bg = card tint, accent = left edge / selection,
// ink = text of the badge. The first role of a player colours its card; a player without role, or with
// a role not listed here, keeps the theme's default blue. Add a line here when a new Role choice appears.
const ROLE_COLORS = {
    "broker":   { bg: "#E1EDFD", accent: "#1F6FEB", ink: "#0B3A8C" },   // royal blue
    "premise":  { bg: "#D9F0F6", accent: "#0E8FB5", ink: "#07566E" },   // cyan blue
    "provider": { bg: "#E3E5FA", accent: "#4F5BD5", ink: "#262E8F" },   // indigo
    "sso":      { bg: "#D3E0EF", accent: "#2B4C7E", ink: "#14284A" },   // navy / steel
    "irb":      { bg: "#EBF5FE", accent: "#3F86CE", ink: "#265C94" }    // sky blue
};
function roleColors(role) {
    return pickColors(ROLE_COLORS, role);
}

// Colours of a card / pane: a data holder has its own colour, an admin player the colour of its first role
function entityColors(entity) {
    if (!entity) return null;
    return entity.kind === "holder" ? HOLDER_COLORS : roleColors(entity.role[0]);
}

HubCommon.injectBaseStyles({ listBg: "#dce8f5", detailBg: "#cddbf0", detailMin: "280px" });   // overridden by the theme (themes.js)
(function injectStyles() {
    const style = document.createElement("style");
    style.textContent = `
.badges { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; }
.badge { background: rgba(255,255,255,.75); color: var(--card-ink, var(--theme-ink));
    box-shadow: inset 0 0 0 1px var(--card-accent, var(--theme-accent)); }
.badge.role { background: var(--card-accent, var(--theme-accent)); color: #fff; box-shadow: none; }
.badge.country { box-shadow: none; background: var(--theme-accent); color: #fff; }
.proc-info { font: inherit; font-size: 12px; line-height: 1; cursor: pointer; padding: 1px 4px;
    border: 1px solid rgba(0,0,0,.25); border-radius: 10px; background: rgba(255,255,255,.8); color: var(--card-accent, var(--theme-accent)); }
.proc-info:hover, .proc-info.active { background: var(--card-accent, var(--theme-accent)); color: #fff; border-color: var(--card-accent, var(--theme-accent)); }
.note-pop { position: fixed; z-index: 40; width: min(420px, calc(100vw - 24px)); max-height: min(60vh, calc(100vh - 24px));
    display: flex; flex-direction: column; background: #fff; color: #222; border-radius: 10px;
    border-left: 6px solid var(--card-accent, var(--theme-accent)); box-shadow: 0 8px 28px rgba(0,0,0,.28); user-select: text; cursor: auto; }
.note-pop[hidden] { display: none; }
.note-head { display: flex; align-items: flex-start; gap: 8px; padding: 10px 10px 8px 12px; border-bottom: 1px solid rgba(0,0,0,.1); cursor: move; user-select: none; }
.note-title { flex: 1; min-width: 0; font-weight: 600; color: var(--card-ink, var(--theme-ink)); }
.note-meta { font-size: 12px; font-weight: 400; color: #666; margin-top: 2px; }
.note-close { flex: 0 0 auto; font: inherit; font-size: 16px; line-height: 1; cursor: pointer; border: 0; border-radius: 6px; background: none; color: #555; padding: 2px 7px; }
.note-close:hover { background: rgba(0,0,0,.08); color: #000; }
.note-body { padding: 4px 14px 12px; overflow: auto; user-select: text; cursor: text; }
.note-body .player-desc { margin-top: 8px; }
.player-detail { position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow: auto;
    background: var(--card-bg, var(--theme-card)); border-left: 6px solid var(--card-accent, var(--theme-accent));
    border-radius: 10px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
.player-head-line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding-bottom: 12px; margin-bottom: 14px;
    border-bottom: 1px solid rgba(0,0,0,.18); }   /* one line (both views), then a bar before the sections */
.player-head-line .badge { margin: 0; }
.player-detail h2 { margin: 0; font-size: 20px; color: var(--card-ink, var(--theme-ink)); }
.player-detail .label { margin-top: 14px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #777; }
.player-desc { margin-top: 8px; color: #444; line-height: 1.45; white-space: pre-line; }
@media (max-width: 760px) { .player-detail { position: static; } }
`;
    document.head.appendChild(style);
})();

// =====================================================
// AdminPlayers and DataHolder tables (read directly, cached in memory)
// Both kinds are "entities" shown as cards. Row ids of the two tables can be equal, so an entity is
// identified by its key: "admin:3" or "holder:3".
// =====================================================
let players = [];                 // all entities: the admin players first, then the data holders
let playersByKey = new Map();     // key -> entity
let adminById = new Map(), adminByName = new Map();
let holderById = new Map(), holderByName = new Map();
let playersError = null;          // message shown instead of the cards if NO table could be read
let tableWarnings = [];           // a table that failed while the other one is readable

// Reads one table into entities of the given kind ("admin" | "holder"). Throws on failure.
async function readEntities(config, kind, names) {
    const { rows } = await readTable(config, (get, id) => ({
        id: id,
        kind: kind,
        key: kind + ":" + id,
        name: text(get("name")),
        description: text(get("description")),
        role: kind === "admin" ? choices(get("role")) : [],
        country: choices(get("country")),
        actuators: kind === "admin" ? userNames(get("actuators"), names) : []
    }), { required: ["name"] });   // (config.badge is a label, not a column: it matches nothing)
    return rows;
}

async function loadPlayers() {
    const names = await readUserNames();   // optional: the Actuators stay empty if Users cannot be read
    const results = await Promise.all([
        readEntities(PLAYERS, "admin", names).then(v => ({ ok: true, v }), e => ({ ok: false, e })),
        readEntities(HOLDERS, "holder", names).then(v => ({ ok: true, v }), e => ({ ok: false, e }))
    ]);
    const [admins, holders] = results;
    const message = r => String((r.e && r.e.message) || r.e);
    tableWarnings = [];
    if (!admins.ok) { console.error("Could not read the AdminPlayers table:", admins.e); tableWarnings.push("« " + PLAYERS.table + " » : " + message(admins)); }
    if (!holders.ok) { console.error("Could not read the DataHolder table:", holders.e); tableWarnings.push("« " + HOLDERS.table + " » : " + message(holders)); }

    if (!admins.ok && !holders.ok) {
        playersError = tableWarnings.join(" ; ");
        return;   // keep the previous data in memory
    }
    playersError = null;

    const adminList = admins.ok ? admins.v : [];
    const holderList = holders.ok ? holders.v : [];
    players = adminList.concat(holderList);
    playersByKey = new Map(players.map(p => [p.key, p]));
    adminById = new Map(adminList.map(p => [p.id, p]));
    adminByName = new Map(adminList.filter(p => p.name).map(p => [p.name.toLowerCase(), p]));
    holderById = new Map(holderList.map(p => [p.id, p]));
    holderByName = new Map(holderList.filter(p => p.name).map(p => [p.name.toLowerCase(), p]));
}

// Text of a Reference cell that arrived as display text (or as an object holding it)
function referenceText(value) {
    if (typeof value === "string") return value;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        for (const key of ["display", "text", "name", "Name", "value"]) {
            if (typeof value[key] === "string") return value[key];
        }
    }
    return "";
}

// The player / holder a procedure points to: AdminPlayer or DataHolder (by row id, or by Name when the
// cell arrives as text). A procedure should have only ONE of them; if both are filled, the admin
// player wins and a warning is written in the console.
function lookupEntity(byId, byName, value) {
    const hit = byId.get(referenceRowId(value));
    if (hit) return hit;
    const text = referenceText(value).trim().toLowerCase();
    return text ? (byName.get(text) || null) : null;
}
const warnedBoth = new Set();
function playerOfRecord(record) {
    const admin = lookupEntity(adminById, adminByName, record[SLOTS.player]);
    const holder = lookupEntity(holderById, holderByName, record[SLOTS.holder]);
    if (admin && holder && !warnedBoth.has(record.id)) {
        warnedBoth.add(record.id);
        console.warn("Procédure " + record.id + " : « " + SLOTS.player + " » et « " + SLOTS.holder +
            " » sont tous deux remplis, « " + SLOTS.player + " » est utilisé.");
    }
    return admin || holder || null;
}

// Date text of a procedure: "start", "→ due", or "start → due"
function procedureDate(record) {
    const start = formatShortDate(record[SLOTS.start]);
    const due = formatShortDate(record[SLOTS.due]);
    if (start && due && start !== due) return start + " → " + due;
    return start || due;
}

// Group the procedures (the records of this widget) by player, in step order.
// One group per player of the AdminPlayers table (even without procedure), in the order of that
// table; procedures pointing to no player (or an unknown one) are gathered in a last group.
function buildGroups(records) {
    const byPlayer = new Map();
    const loose = [];
    for (const record of records) {
        const player = playerOfRecord(record);
        if (player) {
            if (!byPlayer.has(player.key)) byPlayer.set(player.key, []);
            byPlayer.get(player.key).push(record);
        } else {
            loose.push(record);
        }
    }

    // Steps are sorted by Step (a step without number goes last), then by row id
    const sortSteps = list => sortByStep(list, r => r[SLOTS.step]);

    const groups = players.map(p => ({ player: p, procedures: sortSteps(byPlayer.get(p.key) || []) }));

    if (loose.length > 0) {
        // Shows what the widget actually received, to understand why the link was not recognised
        const show = v => { try { return JSON.stringify(v); } catch (e) { return String(v); } };
        const diagnostic = "Valeurs reçues (1re ligne) : « " + SLOTS.player + " » = " + show(loose[0][SLOTS.player]) +
            ", « " + SLOTS.holder + " » = " + show(loose[0][SLOTS.holder]) + " ; rattachements lus : " +
            players.map(p => p.key + "=" + p.name).join(", ");
        console.warn(loose.length + " procédure(s) sans rattachement valide. " + diagnostic, loose.map(r => r.id));
        groups.push({
            player: { id: 0, key: "none", kind: "none", name: "Unlinked", description: "", role: [], country: [] },
            procedures: sortSteps(loose),
            diagnostic: diagnostic
        });
    }
    return groups;
}


// =====================================================
// PDF viewer: shared pdf-viewer.js (window.HubPdf), one or several PDF per procedure
// ("PDF 1", "PDF 2"... buttons in the viewer when the attachments cell holds several files).
// =====================================================
// Attachments cell (decoded by onRecords) -> array of attachment ids
function attachmentIds(record) {
    return HubCommon.attachmentIds(record[SLOTS.attachment]);
}
function hasAttachment(record) {
    return attachmentIds(record).length > 0;
}

function openPdf(record, index) {
    HubPdf.open(record[SLOTS.title], attachmentIds(record), index);
}


// =====================================================
// Description note: a floating card opened with the ⓘ button of a procedure. It stays open
// (read it, select and copy its text) until its cross is clicked, Escape is pressed, or ⓘ is
// clicked again; the header can be dragged. Only one note at a time.
// =====================================================
let note = null;   // { box, title, meta, body, recordId, anchor } once created

function ensureNote() {
    if (note) return note;
    const box = el("div", "note-pop");
    box.hidden = true;
    box.setAttribute("role", "dialog");
    const head = el("div", "note-head");
    const titles = el("div", "note-title");
    const title = el("div", "");
    const meta = el("div", "note-meta");
    titles.append(title, meta);
    const close = el("button", "note-close", "✕");
    close.type = "button";
    close.title = "Close (Esc)";
    close.setAttribute("aria-label", "Close the description");
    head.append(titles, close);
    const body = el("div", "note-body");
    box.append(head, body);
    document.body.appendChild(box);

    close.addEventListener("click", closeNote);
    document.addEventListener("keydown", function (event) { if (event.key === "Escape") closeNote(); });

    // Drag by the header (the cross keeps working)
    let drag = null;
    head.addEventListener("pointerdown", function (event) {
        if (event.target === close) return;
        const r = box.getBoundingClientRect();
        drag = { dx: event.clientX - r.left, dy: event.clientY - r.top };
        head.setPointerCapture(event.pointerId);
    });
    head.addEventListener("pointermove", function (event) {
        if (!drag) return;
        const r = box.getBoundingClientRect();
        box.style.left = Math.max(0, Math.min(event.clientX - drag.dx, window.innerWidth - r.width)) + "px";
        box.style.top = Math.max(0, Math.min(event.clientY - drag.dy, window.innerHeight - 40)) + "px";
    });
    head.addEventListener("pointerup", function () { drag = null; });

    note = { box, title, meta, body, recordId: null, anchor: null };
    return note;
}

function closeNote() {
    if (!note) return;
    note.box.hidden = true;
    note.recordId = null;
    note.anchor = null;
    document.querySelectorAll(".proc-info.active").forEach(b => b.classList.remove("active"));
}

// Puts the procedure into the note (title, dates, description rendered as Markdown)
async function fillNote(record) {
    const n = ensureNote();
    n.title.textContent = record[SLOTS.title] || "(untitled)";
    const bits = [procedureDate(record)];
    const state = statusState(record[SLOTS.status]);
    if (state === "done") bits.push("done");
    if (state === "doing") bits.push("in progress");
    n.meta.textContent = bits.filter(Boolean).join(" · ");
    n.meta.hidden = !n.meta.textContent;
    const text = String(record[SLOTS.description] || "");
    const description = el("div", "player-desc");
    const md = text ? await loadMarkdown() : null;
    if (n.recordId !== record.id) return;   // closed or replaced meanwhile
    fillMarkdown(description, text, md);
    n.body.replaceChildren(description);
}

// Places the note beside the list, over the right pane, at the height of the ⓘ button: the other ⓘ
// buttons of the cards stay reachable. In a narrow (single column) layout it goes under the button.
function placeNote(anchor) {
    const n = ensureNote();
    const r = anchor.getBoundingClientRect();
    const w = n.box.offsetWidth, h = n.box.offsetHeight;
    const pane = document.querySelector(".pane-detail");
    const p = pane ? pane.getBoundingClientRect() : null;
    let left, top;
    if (p && p.left > r.right + 20) {
        left = p.left + 8;
        top = r.top - 10;
    } else {
        left = r.left;
        top = r.bottom + 6;
        if (top + h > window.innerHeight - 8) top = r.top - h - 6;
    }
    left = Math.max(0, Math.min(left, window.innerWidth - w - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
    n.box.style.left = left + "px";
    n.box.style.top = top + "px";
}

async function toggleNote(record, anchor) {
    const n = ensureNote();
    if (!n.box.hidden && n.recordId === record.id) { closeNote(); return; }
    document.querySelectorAll(".proc-info.active").forEach(b => b.classList.remove("active"));
    n.recordId = record.id;
    n.anchor = anchor;
    anchor.classList.add("active");
    // The card colour follows the player of the procedure
    const player = playerOfRecord(record);
    paintCard(n.box, entityColors(player), ["accent", "ink"]);
    n.box.hidden = false;
    await fillNote(record);
    if (n.recordId === record.id) placeNote(anchor);
}

// After the cards are redrawn: keep the note open with fresh content, or close it if the row is gone
function refreshNote(groups) {
    if (!note || note.box.hidden || note.recordId === null) return;
    let found = null;
    for (const g of groups) for (const r of g.procedures) if (r.id === note.recordId) found = r;
    if (!found || !String(found[SLOTS.description] || "").trim()) { closeNote(); return; }
    fillNote(found);
    const again = document.querySelector('.proc-info[data-record-id="' + found.id + '"]');
    if (again) again.classList.add("active");
}


// =====================================================
// Cards (left pane)
// =====================================================
// Badges as separate nodes (head of a card) / inside one container (right pane)
function badgeNodes(values, className) {
    return values.map(v => {
        const b = el("span", "badge " + className, v);
        if (className === "role") paintCard(b, roleColors(v));      // each role badge in its own blue
        return b;
    });
}
function badges(values, className) {
    const box = el("div", "badges");
    badgeNodes(values, className).forEach(b => box.appendChild(b));
    return box;
}

// Header of the right pane, the same in the "Open" view and in the "Status" view: ONE line, the name (same style as the "Open" view) + role badges + country badges,
// then a bar (the bottom border of the line) before the sections
function appendPlayerLine(box, player) {
    const line = el("div", "player-head-line");
    line.appendChild(el("h2", "", player.name || "(unnamed)"));
    badgeNodes(player.kind === "holder" ? [HOLDERS.badge] : player.role, "role").forEach(b => line.appendChild(b));
    badgeNodes(player.country, "country").forEach(b => line.appendChild(b));
    box.appendChild(line);
}

// Normalised text of a procedure's Status ("WIP " -> "wip"); "" when empty or not mapped
function statusText(record) {
    return HubCommon.statusText(record ? record[SLOTS.status] : null);
}
// True as soon as one procedure has a Status: only then is the mark column reserved
let statusInUse = false;

// One row of a card: tick (done) or arrow (anything else) once some Status is filled in, Title, DueDate.
// A procedure with a PDF opens it on a click; one with a description gets the ⓘ button.
function procedureItem(record) {
    const mark = statusInUse ? statusMark(record[SLOTS.status]) : "";
    const withPdf = hasAttachment(record);
    let info = null;
    const description = record[SLOTS.description];
    if (description && String(description).trim()) {
        info = el("button", "proc-info", "ⓘ");
        info.type = "button";
        info.title = "Show the description";
        info.setAttribute("aria-label", "Show the procedure description");
        info.dataset.recordId = String(record.id);
        info.addEventListener("click", function (event) {
            event.stopPropagation();   // does not select the card / move the cursor
            toggleNote(record, info);
        });
        if (note && note.recordId === record.id) info.classList.add("active");
    }
    return {
        state: mark,
        text: record[SLOTS.title] || "(untitled)",
        date: formatShortDate(record[SLOTS.due]),
        dateClass: mark === "todo" && isLate(record[SLOTS.due]) ? "late" : "",
        tip: withPdf ? "Show the attachment" : "",
        className: withPdf ? "has-link" : "",
        action: info,
        onSelect: withPdf ? () => openPdf(record) : null
    };
}

// One card per player: { player, procedures } (see buildGroups), built by HubCommon.buildCard.
// The warning line is kept empty for now; the "Sans rattachement" group shows its diagnostic as subtitle.
function buildPlayerCard(group) {
    const player = group.player;
    // Selects this player: the description pane follows at once, and the real Grist cursor is moved too
    // (first procedure), so a widget linked by "Select By" follows as well. A click on the card does the same.
    const open = function () {
        statusView = false;
        selectPlayer(group);
        // Re-read AdminPlayers so that a recent edit of the description shows up
        loadPlayers().then(renderDetail);
    };
    const built = buildCard({
        title: player.name || "(unnamed)",
        badges: badgeNodes(player.role, "role").concat(player.kind === "holder" ? badgeNodes([HOLDERS.badge], "role") : []),
        subtitle: group.diagnostic || withNote(player.country.join(", "), actuatorsNote(player.actuators.length)),   // "France (Num actuators: 3)"
        warning: "",
        items: group.procedures.map(procedureItem),
        empty: "No procedure",
        buttons: [
            { label: "Open", tip: "Show the description", onClick: open },
            { label: "Status", tip: "Show the last procedure", onClick: () => { statusView = true; selectPlayer(group); renderDetail(); } }
        ]
    });
    paintCard(built.node, entityColors(player));
    built.node.addEventListener("click", open);
    return built.node;
}


// =====================================================
// Layout: the cards stay in #players (left pane); the description card of the selected player is
// built in the right pane. Created here, so admin.html does not need to change.
// =====================================================
let detailBody = null;   // the part of the right pane that is re-rendered

function ensureLayout() {
    if (detailBody) return detailBody;
    document.getElementById("players").classList.add("card-grid");
    const { detailPane } = HubCommon.buildLayout(document.getElementById("players"));
    detailBody = el("div", "player-detail-host");
    detailPane.appendChild(detailBody);
    return detailBody;
}

// =====================================================
// Description card (right pane) for the selected player
// =====================================================
let detailRequest = 0;   // guards against out-of-order async results
let statusView = false;  // right pane: false = the description ("Open" or a click on the card), true = the last procedure ("Status")

async function renderDetail() {
    const host = ensureLayout();
    const myRequest = ++detailRequest;

    if (playersError) {
        host.replaceChildren(el(
            "div", "empty-state",
            "Cannot read the tables (full access required? table ids?): " + playersError
        ));
        return;
    }

    const card = selection.current();
    if (!card) {
        host.replaceChildren(el("div", "empty-state", "Select a player in the list."));
        return;
    }

    // The group's player, with the freshest description (players are re-read on a click)
    const player = playersByKey.get(card.group.player.key) || card.group.player;

    // "Status" view: the last procedure (the highest Step) of the player / holder
    if (statusView) {
        const procedures = card.group.procedures;
        const last = procedures.length ? procedures[procedures.length - 1] : null;
        const lastText = last ? String(last[SLOTS.description] || "") : "";
        const lastMd = lastText ? await loadMarkdown() : null;
        if (myRequest !== detailRequest) return;   // a newer render has started
        const view = el("div", "player-detail");
        paintCard(view, entityColors(player));
        appendPlayerLine(view, player);
        view.appendChild(buildLastItem({
            heading: "Last procedure",
            empty: "This " + (player.kind === "holder" ? "data holder" : "player") + " has no procedure",
            item: last && {
                title: last[SLOTS.title],
                status: last[SLOTS.status],
                due: last[SLOTS.due],
                showDue: true,   // the DueDate line is always shown (even empty), and not the StartDate
                description: lastText,
                md: lastMd,
                onAttachment: hasAttachment(last) ? () => openPdf(last) : null
            }
        }));
        view.appendChild(el("div", "version-stamp", "admin.js " + VERSION));
        host.replaceChildren(view);
        return;
    }

    // Markdown library (loaded once, only when a description has to be shown)
    let md = null;
    if (player.description) {
        md = await loadMarkdown();
        if (myRequest !== detailRequest) return;   // a newer render has started
    }

    const box = el("div", "player-detail");
    paintCard(box, entityColors(player));
    appendPlayerLine(box, player);
    if (player.actuators.length) { box.appendChild(el("div", "label", "Actuators")); box.appendChild(badges(player.actuators, "actuator")); }
    box.appendChild(el("div", "label", "Description"));
    if (player.description) {
        const description = el("div", "player-desc");
        fillMarkdown(description, player.description, md);
        box.appendChild(description);
    } else {
        box.appendChild(el("div", "empty-state", "Pas de description."));
    }
    box.appendChild(el("div", "version-stamp", "admin.js " + VERSION));
    host.replaceChildren(box);
}


// =====================================================
// Selection = the player picked by clicking its card, or else the player holding the Grist cursor
// row (onRecord), e.g. when a procedure is clicked in a linked widget.
// It drives both the highlight of the card and the description card.
// =====================================================
// Cards: [{ node, group, key: player key, ids: Set of the procedure row ids of that card }]
const selection = HubCommon.createSelection(() => renderDetail(), { fallbackFirst: true });

function selectPlayer(group) {
    selection.pick(group.player.key);
    // The real Grist cursor follows (first procedure), so a widget linked by "Select By" follows too
    if (group.procedures.length > 0) grist.setCursorPos({ rowId: group.procedures[0].id });
}

grist.onRecord(function (record) {
    selection.moveCursor(record ? record.id : null);   // the cursor moved elsewhere: it takes over
});


let renderRequest = 0;   // guards against out-of-order async updates

grist.onRecords(async function (records) {

    const myRequest = ++renderRequest;
    const container = document.getElementById("players");
    ensureLayout();

    records = records || [];   // players are shown even when no procedure is visible

    // Apply the column mapping chosen in the creator panel: rows come in with the REAL column ids
    // (e.g. "AdminPlayer") and are renamed to the slot names used below (e.g. "AdminPlayer").
    // null = a required slot is not mapped yet.
    if (records.length > 0) {
        const mapped = grist.mapColumnNames(records);
        if (!mapped) {
            selection.setCards([]);
            container.replaceChildren(el(
                "div", "empty-state",
                "Map the widget columns in the creator panel (Title, Step, and AdminPlayer and/or DataHolder)."
            ));
            selection.update();
            return;
        }
        records = mapped;
    }

    statusInUse = records.some(r => statusText(r) !== "");

    // AdminPlayers is read BEFORE touching the DOM (names, badges, colours), so
    // overlapping updates cannot interleave and duplicate cards
    await loadPlayers();
    if (myRequest !== renderRequest) return;   // a newer update has arrived

    if (playersError) {
        selection.setCards([]);
        container.replaceChildren(el(
            "div", "fatal-error",
            "Cannot read the tables (full access required? table ids?): " + playersError
        ));
        selection.update();
        return;
    }

    const groups = buildGroups(records);

    if (groups.length === 0) {
        selection.setCards([]);
        container.replaceChildren(el("div", "empty-state", "No player to show."));
        selection.update();
        return;
    }

    const fragment = document.createDocumentFragment();
    const cards = [];

    for (const group of groups) {
        const node = buildPlayerCard(group);
        const ids = new Set(group.procedures.map(r => r.id));
        cards.push({ node, group, key: group.player.key, ids });
        fragment.appendChild(node);
    }
    selection.setCards(cards);

    // A table that could not be read (while the other one can) is reported above the cards
    tableWarnings.forEach(w => fragment.insertBefore(el("div", "fatal-error", "Unreadable table: " + w), fragment.firstChild));
    container.replaceChildren(fragment);
    selection.update();
    refreshNote(groups);
}, { expandRefs: false });   // AdminPlayer / DataHolder arrive as row ids, not as display text
