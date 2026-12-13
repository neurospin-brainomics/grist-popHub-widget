// =====================================================
// Summary widget: everything that is pending (Status wip) in one page.
//   - the campaigns (GrantRequests) that have a pending step, one card per campaign, listing its pending steps;
//   - the administrative players / data holders (AdminTransactions) that have a pending procedure, one card
//     per player / holder, listing its pending procedures.
// Theme of GrantRequest ("warm", see themes.js). The widget is not tied to one table: it reads the tables it needs
// directly (HubCommon.readTable), exactly like dashboard.js reads Campaigns / Resources, so it needs the access
// level "full" and never writes. The cards are the common ones (HubCommon.buildCard). A refresh button re-reads
// everything; the page also refreshes when the Grist table it is linked to changes, and when it regains the focus.
// =====================================================
// A browser can keep serving an OLD hub-common.js (same ?v=) that lacks the helpers added for this page: say it on the page
const NEEDED = ["el", "text", "readTable", "referenceRowId", "choices", "formatShortDate", "isLate", "isPending", "sortByStep", "buildCard",
                "paintCard", "categoryColors", "readUserNames", "userNames", "withNote", "actuatorsNote", "initWidget", "injectBaseStyles"];
const missingHelpers = NEEDED.filter(name => !window.HubCommon || window.HubCommon[name] === undefined);
if (missingHelpers.length > 0) {
    document.getElementById("summary").textContent = "hub-common.js is missing or out of date (no " + missingHelpers.join(", ") +
        "). Reload the page with the browser cache disabled, or publish a new version (node tools/set-version.js).";
    throw new Error("summary.js: hub-common.js out of date: " + missingHelpers.join(", "));
}

const { el, text, readTable, referenceRowId, choices, formatShortDate, isLate, isPending, sortByStep, buildCard,
        paintCard, categoryColors, readUserNames, userNames, withNote, actuatorsNote } = window.HubCommon;   // shared helpers (hub-common.js)

// Tables read directly: real Grist table ids and column ids (case does not matter)
const GRANTS = { table: "GrantRequests", title: "Title", campaign: "Campaign", step: "Step", due: "DueDate", status: "Status" };
const CAMPAIGNS = { table: "Campaigns", name: "Name", resource: "Resource" };
const RESOURCES = { table: "Resources", name: "Name", category: "Category", pi: "PI" };
const TRANSACTIONS = { table: "AdminTransactions", title: "Title", player: "AdminPlayer", holder: "DataHolder", step: "Step", due: "DueDate", status: "Status" };
const PLAYERS = { table: "AdminPlayers", name: "Name", role: "Role", country: "Country", actuators: "Actuators" };
const HOLDERS = { table: "DataHolder", name: "Name", country: "Country" };
const HOLDER_BADGE = "Data holder";

grist.ready({ requiredAccess: "full", allowSelectBy: false });   // no column to map: the tables are read directly

const { VERSION } = HubCommon.initWidget("summary.js", "pending steps (GrantRequests) and procedures (AdminTransactions)");
HubCommon.injectBaseStyles({ listBg: "#ecdcc6", detailBg: "#e2cdb0", detailMin: "280px" });   // overridden by the theme (themes.js)

(function injectStyles() {
    const style = document.createElement("style");
    style.textContent = `
.summary-bar { display: flex; align-items: center; gap: 12px; margin: 0 0 14px; }
.summary-bar .stamp { font-size: 12px; color: #777; }
.summary-section { margin: 0 0 26px; }
.summary-section h2 { margin: 0 0 10px; padding: 6px 12px; border-left: 5px solid var(--theme-accent); border-radius: 0 6px 6px 0;
    background: rgba(0,0,0,.06); font-size: 16px; text-transform: uppercase; letter-spacing: .05em; color: var(--theme-ink); }
.badge { background: rgba(255,255,255,.75); color: var(--card-ink, var(--theme-ink)); box-shadow: inset 0 0 0 1px var(--card-accent, var(--theme-accent)); }
.badge.role { background: var(--card-accent, var(--theme-accent)); color: #fff; box-shadow: none; }
.card { cursor: default; }
`;
    document.head.appendChild(style);
})();

// =====================================================
// Reading the tables
// =====================================================
const message = err => String((err && err.message) || err);

// One table -> its rows ([] and an entry in `errors` when it cannot be read)
async function readRows(config, mapRow, options, errors) {
    try {
        return (await readTable(config, mapRow, options)).rows;
    } catch (err) {
        console.error("Could not read the " + config.table + " table:", err);
        errors.push("« " + config.table + " » : " + message(err));
        return [];
    }
}

async function loadModel() {
    const errors = [];
    const names = await readUserNames();   // Users.ShowName by row id (PI, actuators)
    const [steps, campaigns, resources, procedures, players, holders] = await Promise.all([
        readRows(GRANTS, (get, id) => ({
            id, title: text(get("title")), campaignId: referenceRowId(get("campaign")),
            step: get("step"), due: get("due"), status: get("status")
        }), { required: ["title"] }, errors),
        readRows(CAMPAIGNS, (get, id) => ({ id, name: text(get("name")), resourceId: referenceRowId(get("resource")) }),
            { required: ["name"] }, errors),
        readRows(RESOURCES, (get, id) => ({
            id, name: text(get("name")), category: text(get("category")), pi: userNames(get("pi"), names)[0] || ""
        }), { required: ["name"] }, errors),
        readRows(TRANSACTIONS, (get, id) => ({
            id, title: text(get("title")), playerId: referenceRowId(get("player")), holderId: referenceRowId(get("holder")),
            step: get("step"), due: get("due"), status: get("status")
        }), { required: ["title"] }, errors),
        readRows(PLAYERS, (get, id) => ({
            id, name: text(get("name")), role: choices(get("role")), country: choices(get("country")),
            actuators: userNames(get("actuators"), names)
        }), { required: ["name"] }, errors),
        readRows(HOLDERS, (get, id) => ({ id, name: text(get("name")), country: choices(get("country")) }),
            { required: ["name"] }, errors)
    ]);
    return { errors, steps, campaigns, resources, procedures, players, holders };
}

// =====================================================
// What is pending
// =====================================================
// Campaigns (table order) with at least one pending step: [{ campaign, resource, pending: [step] }]
function pendingCampaigns(model) {
    const resourceById = new Map(model.resources.map(r => [r.id, r]));
    const pendingByCampaign = new Map();
    for (const step of model.steps) {
        if (!isPending(step.status)) continue;
        if (!pendingByCampaign.has(step.campaignId)) pendingByCampaign.set(step.campaignId, []);
        pendingByCampaign.get(step.campaignId).push(step);
    }
    return model.campaigns
        .filter(c => pendingByCampaign.has(c.id))
        .map(c => ({ campaign: c, resource: resourceById.get(c.resourceId) || null,
                     pending: sortByStep(pendingByCampaign.get(c.id), s => s.step) }));
}

// Players, then holders (table order), with at least one pending procedure: [{ entity, kind, pending: [procedure] }].
// A procedure points to a player OR a holder; if both are filled, the player wins (as in admin.js).
function pendingEntities(model) {
    const playerById = new Map(model.players.map(p => [p.id, p]));
    const holderById = new Map(model.holders.map(h => [h.id, h]));
    const byKey = new Map();
    for (const procedure of model.procedures) {
        if (!isPending(procedure.status)) continue;
        const entity = playerById.get(procedure.playerId) ? { kind: "admin", row: playerById.get(procedure.playerId) }
            : holderById.get(procedure.holderId) ? { kind: "holder", row: holderById.get(procedure.holderId) } : null;
        if (!entity) continue;
        const key = entity.kind + ":" + entity.row.id;
        if (!byKey.has(key)) byKey.set(key, { entity: entity.row, kind: entity.kind, pending: [] });
        byKey.get(key).pending.push(procedure);
    }
    const order = [...model.players.map(p => "admin:" + p.id), ...model.holders.map(h => "holder:" + h.id)];
    return order.filter(k => byKey.has(k)).map(k => {
        const g = byKey.get(k);
        sortByStep(g.pending, p => p.step);
        return g;
    });
}

// =====================================================
// Cards (HubCommon.buildCard)
// =====================================================
// One row of a card: the pending item "arrow | title | due date" (the date is red when late)
function pendingItem(record) {
    return { state: "todo", text: record.title || "(untitled)", date: formatShortDate(record.due),
             dateClass: isLate(record.due) ? "late" : "" };
}

function campaignCard(group) {
    const { campaign, resource } = group;
    const built = buildCard({
        title: resource ? resource.name || campaign.name : campaign.name,
        badges: resource && resource.category ? [el("span", "badge category", resource.category)] : [],
        subtitle: resource ? withNote(campaign.name, resource.pi) : "",   // "Campaign (PI name)", as on the dashboard
        warning: "",
        items: group.pending.map(pendingItem),
        empty: "Nothing pending"
    });
    paintCard(built.node, categoryColors(resource ? resource.category : ""));
    return built.node;
}

function entityCard(group) {
    const { entity, kind } = group;
    const roles = kind === "holder" ? [HOLDER_BADGE] : entity.role;
    const built = buildCard({
        title: entity.name || "(unnamed)",
        badges: roles.map(r => el("span", "badge role", r)),
        subtitle: withNote(entity.country.join(", "), kind === "admin" ? actuatorsNote(entity.actuators.length) : ""),
        warning: "",
        items: group.pending.map(pendingItem),
        empty: "Nothing pending"
    });
    return built.node;
}

// A titled section: the cards, or a message when there is none
function section(title, nodes, empty) {
    const box = el("div", "summary-section");
    box.appendChild(el("h2", "", title + " (" + nodes.length + ")"));
    if (nodes.length === 0) {
        box.appendChild(el("div", "empty-state", empty));
    } else {
        const grid = el("div", "card-grid");
        nodes.forEach(n => grid.appendChild(n));
        box.appendChild(grid);
    }
    return box;
}

// =====================================================
// Page
// =====================================================
const host = document.getElementById("summary");
let renderRequest = 0;   // guards against out-of-order async refreshes

const TABLE_COUNT = 6;   // tables read by loadModel

async function refresh(attempt) {
    const myRequest = ++renderRequest;
    let model;
    try {
        model = await loadModel();
    } catch (err) {
        console.error("summary.js:", err);
        if (myRequest === renderRequest) host.replaceChildren(el("div", "fatal-error", "Cannot build the summary: " + message(err)));
        return;
    }
    if (myRequest !== renderRequest) return;   // a newer refresh has started

    // Right after grist.ready() the Grist API may not answer yet: when NO table could be read, try again a few times
    if (model.errors.length >= TABLE_COUNT && (attempt || 0) < 4) {
        host.replaceChildren(el("div", "empty-state", "Waiting for Grist…"));
        setTimeout(() => { if (myRequest === renderRequest) refresh((attempt || 0) + 1); }, 1000 * ((attempt || 0) + 1));
        return;
    }

    const bar = el("div", "summary-bar");
    const button = el("button", "card-btn", "Refresh");
    button.type = "button";
    button.addEventListener("click", () => refresh());
    bar.appendChild(button);
    bar.appendChild(el("span", "stamp", "summary.js " + VERSION + " · " + new Date().toLocaleTimeString("fr-FR")));

    const nodes = [bar];
    if (model.errors.length > 0) {
        nodes.push(el("div", "fatal-error", "Cannot read some tables (full access required? table ids?): " + model.errors.join(" ; ")));
    }
    nodes.push(section("Campaigns with a pending step", pendingCampaigns(model).map(campaignCard), "No campaign has a pending (wip) step."));
    nodes.push(section("Administrative transactions pending", pendingEntities(model).map(entityCard), "No administrative transaction is pending (wip)."));
    try {
        host.replaceChildren(...nodes);
    } catch (err) {
        console.error("summary.js:", err);
        host.replaceChildren(el("div", "fatal-error", "Cannot display the summary: " + message(err)));
    }
}

let timer = null;
function refreshSoon() {   // several events can come together: one refresh
    clearTimeout(timer);
    timer = setTimeout(() => refresh(), 300);
}
grist.onRecords(refreshSoon);                  // the table this widget is linked to changed
window.addEventListener("focus", refreshSoon);  // back on the page
refresh();
