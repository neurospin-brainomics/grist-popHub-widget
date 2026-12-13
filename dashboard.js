// =====================================================
// Dashboard widget, data model "Campaigns + GrantRequests".
// The widget is bound to the GrantRequests table: every row points to its campaign (Campaign) and has a
// step number (Step). The campaigns themselves and the resources are read directly from their
// tables (see CAMPAIGNS and RESOURCES below), not through mapped slots.
// Slot names = real column names of GrantRequests (mapped in the creator panel).
// =====================================================
const { el, text, readTable, attachmentIds, referenceRowId, toMillis, formatShortDate, isLate, statusState, statusMark, buildCard, loadMarkdown, fillMarkdown, paintCard, categoryColors, readUserNames, userNames, withNote, buildLastItem, statusIsFinal, sortByStep, isPending } = window.HubCommon;   // shared helpers (hub-common.js)

const SLOTS = {
    title: "Title",            // Title: text shown for each step
    campaign: "Campaign",      // Campaign: Reference to the Campaigns table
    step: "Step",              // Step: number of the step inside its campaign (1, 2, 3...)
    dueDate: "DueDate",        // DueDate (optional)
    attachment: "Attachments", // Attachments: column holding the PDF (optional)
    description: "Description", // Description of the step (optional): shown by the "Status" button
    status: "Status"           // Status: progress of a task (see STATUS_DONE / STATUS_DOING in hub-common.js).
                               // Optional: no progress bar is shown until some Status is filled in.
};

// The Resources table is read directly by this widget (docApi.fetchTable), NOT through
// a mapped slot: use the real Grist table id and column ids (case does not matter).
const RESOURCES = {
    table: "Resources",
    name: "Name",
    category: "Category",
    description: "Description",
    owner: "Owner",
    provider: "Provider",
    pi: "PI",                  // Reference to Users (the name shown is Users.ShowName)
    attachment: "Attachments"
};

// (The PI reference is turned into a name with HubCommon.readUserNames / userNames: Users.ShowName.)

// The Campaigns table, read the same way (docApi.fetchTable). Column ids, case does not matter.
const CAMPAIGNS = {
    table: "Campaigns",
    name: "Name",              // campaign title, e.g. "2018 Campaign"
    resource: "Resource",      // Reference to Resources
    description: "Description",
    start: "StartDate",
    due: "DueDate"             // optional: otherwise the latest DueDate of its steps is shown
};

grist.ready({
    columns: [
        SLOTS.title,
        SLOTS.campaign,
        SLOTS.step,
        { name: SLOTS.dueDate, optional: true },
        { name: SLOTS.attachment, optional: true },
        { name: SLOTS.description, optional: true },
        { name: SLOTS.status, optional: true }
    ],
    // "full" is required to read OTHER tables (Campaigns, Resources) with docApi.fetchTable.
    // The widget only reads: it never writes to the document.
    requiredAccess: "full",
    allowSelectBy: true    // lets other widgets of the page be linked to this one
});


// Shown in the detail panel and in the console: tells at a glance which dashboard.js is running
// (a browser can keep serving an old copy for a while after a new push to GitHub Pages).
const { VERSION, showFatal } = HubCommon.initWidget("dashboard.js",
    "modèle Campaigns + GrantRequests : cartes par campagne, panneau Ressources, Markdown, avancement");

// Layout styles travel with the script, so the panel works even if style.css is old,
// cached or not updated. Rules in style.css with the same selectors are harmless.
HubCommon.injectBaseStyles({ listBg: "#e6ecf3", detailBg: "#e4e0ee", detailMin: "280px" });   // overridden by the theme (themes.js)
(function injectStyles() {
    const style = document.createElement("style");
    style.textContent = `
:root { --md-link: #2f6fdb; --md-code-bg: #f0f2f5; --md-border: #ddd; }   /* Markdown colours of this widget (see markdown.js) */
.resource-detail { position: sticky; top: 12px; background: #fff; border-radius: 10px;
                   padding: 18px; box-shadow: 0 2px 8px rgba(0,0,0,.08);
                   max-height: calc(100vh - 24px); overflow: auto; }
.resource-detail .resource-description { white-space: pre-line; }
.resource-detail .resource-description.md { white-space: normal; }   /* more specific than the rule above */
.resource-detail { background: var(--card-bg, var(--theme-card)); border-left: 6px solid var(--card-accent, var(--theme-accent)); }
.resource-titles { min-width: 0; }
.resource-subtitle { margin-top: 2px; font-size: 14px; color: #5b5750; }
.badge.category, .resource-detail .resource-category {
    background: #fff; color: var(--card-ink, var(--theme-ink));
    border: 1px solid var(--card-accent, var(--theme-accent)); font-weight: 600; }
.overdue { color: var(--state-late); font-weight: 600; }
/* Finished campaign (a step is finaldone): greyed card, the category colour stays as a pale left band, the tick stays green.
   The normal colours come back on hover and when the card is selected, so it stays easy to read and to open. */
.card.finished { background: #e6e3de; border-left-color: color-mix(in srgb, var(--card-accent, var(--theme-accent)) 45%, #c4c0b8); box-shadow: none; }
.card.finished .card-title, .card.finished .card-sub, .card.finished .card-badges, .card.finished .c-text, .card.finished .c-date,
.card.finished .card-foot { opacity: .62; }
.card.finished:hover, .card.finished.selected { background: var(--card-bg, var(--theme-card)); border-left-color: var(--card-accent, var(--theme-accent)); box-shadow: 0 2px 8px rgba(0,0,0,.08); }
.card.finished:hover .card-title, .card.finished:hover .card-sub, .card.finished:hover .card-badges, .card.finished:hover .c-text,
.card.finished:hover .c-date, .card.finished:hover .card-foot, .card.finished.selected .card-title, .card.finished.selected .card-sub,
.card.finished.selected .card-badges, .card.finished.selected .c-text, .card.finished.selected .c-date, .card.finished.selected .card-foot { opacity: 1; }
.campaign-summary { margin-top: 10px; }
.progress { margin-top: 12px; }
.progress-track { height: 6px; border-radius: 3px; background: rgba(0,0,0,.08); overflow: hidden; }
.progress-fill { height: 100%; background: var(--card-accent, var(--theme-accent)); }
.progress.complete .progress-fill { background: var(--state-ok); }
.progress-label { margin-top: 4px; font-size: 12px; color: #666; }
.next-step { margin-top: 8px; font-size: 13px; color: #444; }
@media (max-width: 760px) {
  .resource-detail { position: static; }
}`;
    document.head.appendChild(style);
})();

// =====================================================
// Resources table (read directly, cached in memory)
// =====================================================
let resourcesById = new Map();    // row id -> resource
let resourcesByName = new Map();  // lower-case Name -> resource (fallback only)
let resourcesError = null;        // message shown in the detail panel if the read failed

async function loadResources() {
    try {
        const names = await readUserNames();   // optional: PI stays empty if Users cannot be read
        const { rows } = await readTable(RESOURCES, (get, id) => ({
            id: id,
            name: text(get("name")),
            category: text(get("category")),
            description: text(get("description")),
            owner: text(get("owner")),
            provider: text(get("provider")),
            pi: userNames(get("pi"), names)[0] || "",
            attachments: attachmentIds(get("attachment"))
        }), { required: ["name"] });
        resourcesById = new Map(rows.map(r => [r.id, r]));
        resourcesByName = new Map(rows.filter(r => r.name).map(r => [r.name.toLowerCase(), r]));
        resourcesError = null;
    } catch (err) {
        console.error("Could not read the Resources table:", err);
        resourcesError = String((err && err.message) || err);
    }
}

// The Resources row a campaign points to, through Campaigns.Resource
function resourceOf(group) {
    const campaign = group ? group.campaign : null;
    return campaign ? (resourcesById.get(campaign.resourceId) || null) : null;
}

// =====================================================
// Campaigns table (read directly, same way as Resources)
// =====================================================
let campaigns = [];                // campaigns in the order of the table
let campaignsById = new Map();     // row id -> campaign
let campaignsError = null;         // message shown instead of the cards if the read failed

async function loadCampaigns() {
    try {
        const { rows } = await readTable(CAMPAIGNS, (get, id) => ({
            id: id,
            name: text(get("name")),
            resourceId: referenceRowId(get("resource")),
            description: text(get("description")),
            start: get("start"),
            due: get("due")
        }), { required: ["name"] });
        campaigns = rows;
        campaignsById = new Map(rows.map(c => [c.id, c]));
        campaignsError = null;
    } catch (err) {
        console.error("Could not read the Campaigns table:", err);
        campaignsError = String((err && err.message) || err);
    }
}

// Both reference tables, in parallel (neither throws: errors are kept in resourcesError / campaignsError)
function loadReferences() {
    return Promise.all([loadResources(), loadCampaigns()]);
}

// Normalised text of a task's Status ("WIP " -> "wip"); "" when empty or not mapped
function statusText(record) {
    return HubCommon.statusText(record ? record[SLOTS.status] : null);
}

// True as soon as at least one task has a Status: only then are progress bars shown,
// so that a table without statuses is not displayed as "0 done" everywhere.
let statusInUse = false;


// Order of the cards. A campaign is FINISHED when one of its steps has the Status finaldone (its operational
// termination): finished campaigns come last. The others come by the DueDate of their last step, the latest
// first; a campaign whose last step has no DueDate follows the dated ones. Inside each of these groups, and
// for equal dates, the order of the Campaigns table is kept.
function lastStepOf(group) { return group.tasks.length ? group.tasks[group.tasks.length - 1] : null; }
function isFinished(group) {
    return group.tasks.some(task => statusIsFinal(task[SLOTS.status]));
}
function orderGroups(groups) {
    const key = (g, index) => {
        const last = lastStepOf(g);
        const ms = last ? toMillis(last[SLOTS.dueDate]) : NaN;
        return { g, index, finished: isFinished(g) ? 1 : 0, dated: isNaN(ms) ? 1 : 0, ms: isNaN(ms) ? 0 : ms };
    };
    return groups.map(key)
        .sort((a, b) => (a.finished - b.finished) || (a.dated - b.dated) || (b.ms - a.ms) || (a.index - b.index))
        .map(k => k.g);
}

// Group the tasks (the records of this widget) by campaign, in step order.
// One group per campaign of the Campaigns table (even without visible tasks), ordered by orderGroups();
// tasks pointing to no campaign (or an unknown one) are gathered in a last group.
function buildGroups(records) {
    const byCampaign = new Map();
    const loose = [];
    for (const record of records) {
        const id = referenceRowId(record[SLOTS.campaign]);
        if (id && campaignsById.has(id)) {
            if (!byCampaign.has(id)) byCampaign.set(id, []);
            byCampaign.get(id).push(record);
        } else {
            loose.push(record);
        }
    }

    // Steps are sorted by Step (a step without number goes last), then by row id
    const sortSteps = list => sortByStep(list, r => r[SLOTS.step]);

    const groups = orderGroups(campaigns.map(c => ({ campaign: c, tasks: sortSteps(byCampaign.get(c.id) || []) })));

    if (loose.length > 0) {
        console.warn(loose.length + " tâche(s) sans campagne valide:", loose.map(r => r.id));
        groups.push({
            campaign: { id: 0, name: "No campaign", resourceId: 0, description: "", start: null, due: null },
            tasks: sortSteps(loose)
        });
    }
    return groups;
}


// =====================================================
// PDF viewer: shared pdf-viewer.js (window.HubPdf), one or several PDF per task
// ("PDF 1", "PDF 2"... buttons in the viewer when the attachments cell holds several files).
// =====================================================
function hasAttachment(record) {
    return attachmentIds(record[SLOTS.attachment]).length > 0;
}

function openPdf(record, index) {
    HubPdf.open(record[SLOTS.title], attachmentIds(record[SLOTS.attachment]), index);
}

// Progress of a campaign: state of each step (null = no Status filled in anywhere: no progress tracking),
// the first step not done yet, and the due date (its own, else the latest of its steps, which is then named)
function campaignSummary(group) {
    const tasks = group.tasks;
    const states = statusInUse ? tasks.map(t => statusState(t[SLOTS.status])) : null;
    const nextIndex = states ? states.findIndex(s => s !== "done") : -1;
    const complete = !!states && tasks.length > 0 && nextIndex === -1;

    let dueValue = group.campaign.due;
    let dueFrom = "";
    if (isNaN(toMillis(dueValue))) {
        dueValue = null;
        let best = NaN;
        for (const task of tasks) {
            const ms = toMillis(task[SLOTS.dueDate]);
            if (!isNaN(ms) && (isNaN(best) || ms >= best)) {
                best = ms;
                dueValue = task[SLOTS.dueDate];
                dueFrom = task[SLOTS.title] || "";
            }
        }
    }
    const late = !!states && !complete && isLate(dueValue);
    return { states, nextIndex, complete, dueValue, dueFrom, late };
}

// Due date, progress bar and next step of a campaign: shown at the top of the detail panel
function buildCampaignSummary(group) {
    const s = campaignSummary(group);
    const tasks = group.tasks;
    const box = el("div", "campaign-summary");

    const meta = el("div", "resource-meta");
    const due = formatShortDate(s.dueValue);
    if (due) {
        meta.appendChild(el("div", s.late ? "overdue" : null,
            "Due: " + due + (s.dueFrom ? " (" + s.dueFrom + ")" : "") + (s.late ? " · late" : "")));
    }
    if (!s.states) meta.appendChild(el("div", null, tasks.length + " action" + (tasks.length > 1 ? "s" : "")));
    if (meta.children.length) box.appendChild(meta);

    if (s.states && tasks.length > 0) {
        const doneCount = s.states.filter(x => x === "done").length;
        const progress = el("div", s.complete ? "progress complete" : "progress");
        const track = el("div", "progress-track");
        const fill = el("div", "progress-fill");
        fill.style.width = Math.round(100 * doneCount / tasks.length) + "%";
        track.appendChild(fill);
        progress.appendChild(track);
        progress.appendChild(el("div", "progress-label",
            s.complete ? "Done ✓ (" + doneCount + "/" + tasks.length + ")" : doneCount + "/" + tasks.length + " done"));
        box.appendChild(progress);

        if (!s.complete) {
            const next = tasks[s.nextIndex];
            const nextDue = formatShortDate(next[SLOTS.dueDate]);
            const nextLate = isLate(next[SLOTS.dueDate]);
            box.appendChild(el("div", nextLate ? "next-step overdue" : "next-step",
                "Next step: " + (next[SLOTS.title] || "(untitled)") +
                (nextDue ? " — " + nextDue : "") + (nextLate ? " · late" : "")));
        }
    }
    return box;
}


// One card per campaign: { campaign, tasks } (see buildGroups), built by HubCommon.buildCard.
// Head: the Resource name is the title, the campaign the subtitle, the Resource category a badge; the warning
// line says when the campaign is late. List: one row per step "tick or arrow | Title | DueDate" (a step with a
// PDF opens it on a click). Foot: "Open" shows the linked Resource in the right pane. The card is coloured by category.
function buildGroupCard(group) {
    const campaignRow = group.campaign;
    const resource = resourceOf(group);
    const resourceName = resource ? resource.name : "";
    const campaign = campaignRow.name || "(untitled)";
    const category = resource ? resource.category : "";
    const summary = campaignSummary(group);

    const built = buildCard({
        title: resourceName || campaign,
        badges: category ? [el("span", "badge category", category)] : [],
        subtitle: resourceName ? withNote(campaign, resource.pi) : "",   // "Campaign (PI name)"
        warning: summary.late ? "Late · due " + formatShortDate(summary.dueValue) : "",
        items: group.tasks.map(task => {
            const mark = summary.states ? statusMark(task[SLOTS.status]) : "";   // no mark until some Status is filled in
            const withPdf = hasAttachment(task);
            return {
                state: mark,
                text: task[SLOTS.title] || "(untitled)",
                date: formatShortDate(task[SLOTS.dueDate]),
                dateClass: mark === "todo" && isLate(task[SLOTS.dueDate]) ? "late" : "",
                tip: withPdf ? "Show the attachment" : "",
                className: withPdf ? "has-link" : "",
                onSelect: withPdf ? () => openPdf(task) : null
            };
        }),
        empty: "No action",
        buttons: [{
            label: "Open",
            tip: "Show the linked resource",
            // Selects this campaign: the detail panel (Resources) follows at once, and the real Grist
            // cursor is moved too, so any widget linked to this one by "Select By" follows as well.
            onClick: () => {
                statusView = false;
                selectCampaign(group);
                // Re-read Campaigns and Resources so that a recent edit shows up
                loadReferences().then(renderDetail);
            }
        }, {
            label: "Status",
            tip: "Show the last step of the campaign",
            onClick: () => { statusView = true; selectCampaign(group); renderDetail(); }
        }]
    });
    paintCard(built.node, categoryColors(category));
    if (isFinished(group)) built.node.classList.add("finished");   // greyed (see .card.finished)
    return built.node;
}


// =====================================================
// Layout: the cards stay in #resources; a detail panel for the linked
// Resources row is added next to them. It is created here, so dashboard.html
// does not need to change.
// =====================================================
let detailBody = null;   // the part of the panel that is re-rendered

function ensureLayout() {
    if (detailBody) return detailBody;
    // Left pane: all the cards (#resources); right pane: the detail of the selected one
    document.getElementById("resources").classList.add("card-grid");
    const { detailPane } = HubCommon.buildLayout(document.getElementById("resources"));
    const panel = el("aside", "resource-detail");
    detailBody = el("div", "resource-detail-body");
    panel.appendChild(detailBody);
    panel.appendChild(el("div", "version-stamp", "dashboard.js " + VERSION));
    detailPane.appendChild(panel);
    return detailBody;
}

function buildResourceAttachments(resource, tokenInfo) {
    const block = el("div", "attachment");

    resource.attachments.forEach(function (attachmentId, index) {
        const url =
            `${tokenInfo.baseUrl}/attachments/${attachmentId}/download?auth=${tokenInfo.token}`;

        const image = document.createElement("img");
        image.src = url;
        image.alt = resource.name || "Attachment";
        image.style.width = "100%";
        image.style.maxHeight = "180px";
        image.style.objectFit = "contain";
        image.style.display = "block";
        image.style.marginTop = "10px";

        // Not an image (PDF, docx...): replace the broken <img> by a download link
        image.addEventListener("error", function () {
            const suffix = resource.attachments.length > 1 ? " " + (index + 1) : "";
            const link = el("a", "pdf-link", "Download the attachment" + suffix);
            link.href = url;
            link.target = "_blank";
            link.rel = "noopener";
            link.style.display = "block";
            link.style.marginTop = "10px";
            image.replaceWith(link);
        });

        block.appendChild(image);
    });
    return block;
}

let detailRequest = 0;   // guards against out-of-order async results
let statusView = false;  // right pane: false = the linked resource ("Open"), true = the last step ("Status")

// Header of the right pane, the same in the "Open" view and in the "Status" view: the resource name and its
// category (the campaign name when no resource is linked)
function buildResourceHeader(resource, group) {
    const header = el("div", "resource-header");
    header.appendChild(el("div", "resource-name", resource ? resource.name || "(unnamed)" : group.campaign.name || "(untitled)"));
    if (resource) header.appendChild(el("div", "resource-category", resource.category));
    return header;
}

// "Status" view: header, then "Pending for this campaign" (the last step, with its description, when its
// Status is wip) and "Termination for this campaign" (the last step whose Status is finaldone)
async function renderLastStep(group, panel, myRequest) {
    const resource = resourceOf(group);
    paintPanel(resource);

    const last = lastStepOf(group);
    const pending = last && isPending(last[SLOTS.status]) ? last : null;
    let termination = null;
    for (let i = group.tasks.length - 1; i >= 0 && !termination; i--) {
        if (statusIsFinal(group.tasks[i][SLOTS.status])) termination = group.tasks[i];
    }

    const needsMarkdown = [pending, termination].some(t => t && String(t[SLOTS.description] || "").trim());
    const md = needsMarkdown ? await loadMarkdown() : null;
    if (myRequest !== detailRequest) return;   // a newer render has started

    const itemOf = task => task && {
        title: task[SLOTS.title],
        status: task[SLOTS.status],
        due: task[SLOTS.dueDate],
        description: String(task[SLOTS.description] || ""),
        md: md,
        onAttachment: hasAttachment(task) ? () => openPdf(task) : null
    };
    panel.replaceChildren(
        buildResourceHeader(resource, group),
        buildLastItem({ heading: "Pending for this campaign", empty: "No pending step (the last step is not wip)", item: itemOf(pending) }),
        buildLastItem({ heading: "Termination for this campaign", empty: "Not terminated yet (no step is finaldone)", item: itemOf(termination) })
    );
}

// Colours the detail panel like the cards: the tint, edge and badge of the resource's category.
// With no resource (placeholder, error, nothing linked) the neutral style is restored.
function paintPanel(resource) {
    const aside = detailBody ? detailBody.parentNode : null;
    if (!aside) return;
    paintCard(aside, resource ? categoryColors(resource.category) : null);
}

// Fills the detail panel for the group holding the cursor
async function renderDetail() {
    const panel = ensureLayout();
    const myRequest = ++detailRequest;

    const card = selection.current();
    if (!card) {
        paintPanel(null);
        panel.replaceChildren(
            el("div", "empty-state", "Click “Open” to show the linked resource")
        );
        return;
    }

    if (statusView) { await renderLastStep(card.group, panel, myRequest); return; }

    if (resourcesError) {
        paintPanel(null);
        panel.replaceChildren(el(
            "div", "empty-state",
            "Cannot read the table “" + RESOURCES.table + "” " +
            "(full access required? table id?): " + resourcesError
        ));
        return;
    }

    const resource = resourceOf(card.group);
    if (!resource) {
        paintPanel(null);
        panel.replaceChildren(
            buildCampaignSummary(card.group),
            el("div", "empty-state", "No resource linked to this campaign")
        );
        return;
    }

    // Token only when the resource has attachments
    let tokenInfo = null;
    if (resource.attachments.length > 0) {
        try {
            tokenInfo = await grist.docApi.getAccessToken({ readOnly: true });
        } catch (err) {
            console.error("Could not get attachment token:", err);
        }
        if (myRequest !== detailRequest) return;   // a newer render has started
    }

    // Markdown library (loaded once, only when a description has to be shown)
    let md = null;
    if (resource.description) {
        md = await loadMarkdown();
        if (myRequest !== detailRequest) return;   // a newer render has started
    }

    const content = el("div", "resource-detail-content");

    content.appendChild(buildResourceHeader(resource, card.group));
    content.appendChild(buildCampaignSummary(card.group));

    if (resource.description) {
        const description = el("div", "resource-description");
        fillMarkdown(description, resource.description, md);
        content.appendChild(description);
    }

    const meta = el("div", "resource-meta");
    if (resource.provider) meta.appendChild(el("div", null, "Provider: " + resource.provider));
    if (resource.owner) meta.appendChild(el("div", null, "Owner: " + resource.owner));
    if (resource.pi) meta.appendChild(el("div", null, "PI: " + resource.pi));
    if (meta.children.length > 0) content.appendChild(meta);

    if (tokenInfo && resource.attachments.length > 0) {
        content.appendChild(buildResourceAttachments(resource, tokenInfo));
    }

    paintPanel(resource);
    panel.replaceChildren(content);
}


// =====================================================
// Selection = the campaign picked with its "Open" button, or else the campaign holding
// the Grist cursor row (onRecord), e.g. when a task is clicked in a linked widget.
// It drives both the highlight of the card and the detail panel.
// =====================================================
// Cards: [{ node, group, key: campaign id, ids: Set of the task row ids of that card }]
// When nothing is picked and the Grist cursor is on no card, the FIRST card (the first of the order of orderGroups(): the
// most recent campaign) is selected, so the right pane is never empty when the view is opened.
const selection = HubCommon.createSelection(() => renderDetail(), { fallbackFirst: true });

function selectCampaign(group) {
    selection.pick(group.campaign.id);
    // The real Grist cursor follows (first step), so a widget linked by "Select By" follows too
    if (group.tasks.length > 0) grist.setCursorPos({ rowId: group.tasks[0].id });
}

grist.onRecord(function (record) {
    selection.moveCursor(record ? record.id : null);   // the cursor moved elsewhere: it takes over
});


let renderRequest = 0;   // guards against out-of-order async updates

grist.onRecords(async function (records) {

    const myRequest = ++renderRequest;
    const container = document.getElementById("resources");
    ensureLayout();

    records = records || [];   // campaigns are shown even when no task is visible

    // Apply the column mapping chosen in the creator panel: rows come in with the REAL column ids and
    // are renamed to the slot names used below. Until now this only worked because the slot names
    // were identical to the column ids. If a required slot is not mapped (null), the raw rows are
    // kept, as before.
    if (records.length > 0) {
        const mapped = grist.mapColumnNames(records);
        if (mapped) records = mapped;
        else console.warn("dashboard.js: colonnes du widget non associées, lecture directe des noms de colonnes.");
    }

    statusInUse = records.some(r => statusText(r) !== "");

    // Campaigns and Resources are read BEFORE touching the DOM (titles, badges, colours), so
    // overlapping updates cannot interleave and duplicate cards
    await loadReferences();
    if (myRequest !== renderRequest) return;   // a newer update has arrived

    if (campaignsError) {
        selection.setCards([]);
        container.replaceChildren(el(
            "div", "fatal-error",
            "Cannot read the table “" + CAMPAIGNS.table + "” " +
            "(full access required? table id?): " + campaignsError
        ));
        selection.update();
        return;
    }

    const groups = buildGroups(records);

    if (groups.length === 0) {
        selection.setCards([]);
        container.replaceChildren(
            el("div", "empty-state", "No campaign to show")
        );
        selection.update();
        return;
    }

    const fragment = document.createDocumentFragment();
    const cards = [];

    for (const group of groups) {
        const node = buildGroupCard(group);
        const ids = new Set(group.tasks.map(t => t.id));
        cards.push({ node, group, key: group.campaign.id, ids });
        fragment.appendChild(node);
    }
    selection.setCards(cards);

    container.replaceChildren(fragment);
    selection.update();
}, { expandRefs: false });   // Campaign arrives as a row id, not as display text
