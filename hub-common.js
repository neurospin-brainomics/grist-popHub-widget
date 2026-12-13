// =====================================================
// hub-common.js: small helpers shared by the Grist widgets (dashboard.js, admin.js, compute.js).
// Exposes window.HubCommon. The widgets pick what they need at the top of their file:
//     const { el, columnKey, toMillis, formatDate } = window.HubCommon;
// Load it BEFORE the widget script:  <script src="hub-common.js?v=0.1.0"></script>
//
//   DOM        el(tag, className, text), text(value) -> string ('' for null / undefined)
//   Grist data readTable(config, mapRow, options)  reads a whole table (docApi.fetchTable) into sorted rows
//              columnKey(data, wanted)   actual key of a column of a fetched table, ignoring case
//              referenceRowId(value)     row id of a Reference cell (number, {rowId}, ["R", table, id]...)
//              attachmentIds(value)      ids of an Attachments cell (["L", 12, 13] or [12, 13] -> [12, 13])
//              choices(value)            Text / Choice / ChoiceList cell -> array of strings
//              readUserNames()           Promise of a Map row id -> Users.ShowName (empty Map, with a console warning, on failure)
//              userNames(value, names)   Reference or ReferenceList cell to Users -> array of names (unknown ids skipped)
//              stepNumber(raw), sortByStep(list, getStep): steps in order (no number = last, then row id)
//              actuatorsNote(count)      "Num actuators: 3", "" when there is none
//              readAttachmentNames()     Promise of a Map attachment id -> file name (_grist_Attachments)
//              pdfLinkIndex(href, files) which file a "pdf:name" / "pdf:2" link designates (index, or -1)
//              bindPdfLinks(node, files, title)  makes the pdf: links of a Markdown block open the PDF viewer; returns the Set
//                                        of the indexes of the files cited by a link
//              withNote(text, note)      "text (note)"; just text when note is empty; "(note)" when text is empty
//   Dates      toMillis(value), formatDate(value) (fr-FR, UTC), formatShortDate(value) ("26-oct-31": YY-mmm-DD,
//              English month, UTC), isLate(value)
//   Widget     initWidget(file, description) -> { VERSION, showFatal }: version, console log, errors shown on the page
//              injectBaseStyles({ listBg, detailBg, detailMin }): page, two-pane layout, empty / error messages
//              buildLayout(host) -> { wrapper, listPane, detailPane }: puts `host` (the cards) in the left pane
//              createSelection(onChange, options) -> selection of a card (clicked, or holding the Grist cursor)
//   Cards      buildCard(spec) -> { node, rows, buttons }: the card shared by the three widgets, in three zones
//              (head: title + badges + subtitle + warning line; body: fixed-height scrollable list of rows
//              "state | text | date"; foot: buttons). Spec: { title, badges: [Node], subtitle, warning, items:
//              [{ state: "done" | "todo" | "", text, date, dateClass: "late" | "", tip, className, action (a node
//              shown between the text and the date, e.g. an info button; one column for all rows of the card),
//              onSelect (none: the row is not clickable) }], empty, buttons: [{ label, tip, disabled, onClick }] }.
//              Styles: .card* and .badge classes of injectBaseStyles; the tick (green) and the arrow (red) have the
//              same colours in every widget (--state-ok / --state-todo); the other colours come from the theme.
//   Last item  buildLastItem(spec) -> node: the "Status" view of the right pane, the last step of a campaign / the last
//              procedure of a player. Spec: { heading ("Last step"), owner (campaign / player name), empty (text when
//              there is no item), item: null | { title, status (a Status cell), start, due (Date cells), description,
//              md (markdown-it or null), showDue (true: the "Due:" line is shown even when empty, as "—"),
//              onAttachment (function or null: adds a button) } }.
//   Colours    paintCard(node, colors, parts), pickColors(palette, key), categoryColors(category),
//              findCategoryColors(category), CATEGORY_COLORS, CATEGORY_DEFAULT
//   Markdown   loadMarkdown() -> Promise of a markdown-it instance (or null), fillMarkdown(node, text, md)
//              (loads markdown.js, which must sit next to this file together with markdown-it.min.js)
//   Statuses   normalise(text), statusText(value), statusState(value) -> "done" | "doing" | "todo",
//              statusMark(value) -> "done" | "todo" (tick / arrow of a dashboard / admin card row),
//              isPending(value) -> true for the Status "wip" (a pending item),
//              statusIsFinal(value) -> true for "finaldone" (operational termination of a campaign; done = one step),
//              implementationMark(status) -> "done" | "todo" (same, for a compute card row: operational = tick),
//              statusClass(status) -> css class of an implementation status, STATUS_CLASS, STATUS_DONE, STATUS_DOING
// =====================================================
(function () {
    "use strict";

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    // Cell -> string ("" for null / undefined)
    function text(value) {
        return value == null ? "" : String(value);
    }

    // Actual key of a column in a fetched table, ignoring case ("name" finds "Name")
    function columnKey(data, wanted) {
        const target = String(wanted).toLowerCase();
        return Object.keys(data).find(k => k.toLowerCase() === target) || null;
    }

    // Reads a whole table of the document (docApi.fetchTable, "full" access needed) into an array of rows,
    // sorted like in Grist (manualSort, then row id). Throws if the table cannot be read or if a required
    // column is missing: each widget catches the error and shows its own message.
    //   config  : { table: "TableId", field: "ColumnId", ... }  column ids, case does not matter; the
    //             "table" entry is the table id, other entries that match no column are just ignored
    //   mapRow  : (get, id) => row object, or null to skip the row. get("field") is the RAW cell value of the
    //             column configured under that name (undefined if the column does not exist).
    //             `order` (and `id`, if the object has none) are added to the returned object.
    //   options : { required: ["field", ...] } fields whose column must exist
    // Returns { rows, keys, columns }: keys = actual column id found for each field (null if absent),
    // columns = all the column ids of the table.
    // NB: fetchTable returns RAW values: a ChoiceList looks like ["L", "A"], an Attachments cell ["L", 12].
    async function readTable(config, mapRow, options) {
        const required = (options && options.required) || [];
        const data = await grist.docApi.fetchTable(config.table);
        const keys = {};
        for (const field of Object.keys(config)) {
            if (field !== "table") keys[field] = columnKey(data, config[field]);
        }
        if (!data.id) throw new Error("table '" + config.table + "' unreadable (id column missing)");
        for (const field of required) {
            if (!keys[field]) throw new Error("column '" + config[field] + "' not found in '" + config.table + "'");
        }
        const orderKey = columnKey(data, "manualSort");
        const rows = [];
        for (let i = 0; i < data.id.length; i++) {
            const get = field => (keys[field] ? data[keys[field]][i] : undefined);
            const row = mapRow(get, data.id[i]);
            if (!row) continue;
            if (row.id === undefined) row.id = data.id[i];
            const n = orderKey ? Number(data[orderKey][i]) : NaN;
            row.order = Number.isFinite(n) ? n : i;
            rows.push(row);
        }
        rows.sort((a, b) => (a.order - b.order) || (a.id - b.id));
        return { rows: rows, keys: keys, columns: Object.keys(data) };
    }

    // Row id of a referenced row. Depending on the options, a Reference cell arrives
    // as a number, as a Reference object ({ tableId, rowId }) or as its display text.
    // Also accepted: the raw form ["R", "AdminPlayers", 3] and objects holding rowId / id / row_id.
    function referenceRowId(value) {
        let raw = value;
        if (Array.isArray(value)) {
            const numbers = value.filter(x => typeof x === "number");
            raw = numbers.length ? numbers[numbers.length - 1] : 0;
        } else if (value !== null && typeof value === "object") {
            raw = value.rowId !== undefined ? value.rowId : (value.id !== undefined ? value.id : value.row_id);
        }
        const n = Number(raw);
        return Number.isInteger(n) && n > 0 ? n : 0;
    }

    // An Attachments cell: ["L", 12, 13] in raw form (docApi.fetchTable), [12, 13] once decoded (onRecords),
    // null when empty. Returns the attachment ids.
    function attachmentIds(value) {
        return Array.isArray(value) ? value.filter(x => typeof x === "number") : [];
    }

    // Text / Choice / ChoiceList cell -> array of strings. A ChoiceList is an array (or ["L", ...] in raw form).
    function choices(value) {
        if (value == null || value === "") return [];
        if (Array.isArray(value)) return value.filter((v, i) => !(i === 0 && v === "L")).map(String);
        return [String(value)];
    }

    // Step cell -> number; a step without number (empty, not a number) goes last (Infinity)
    function stepNumber(raw) {
        const n = (raw === null || raw === undefined || raw === "") ? NaN : Number(raw);
        return Number.isFinite(n) ? n : Infinity;
    }

    // Sorts records in place by Step (getStep(record) -> the Step cell), then by row id; returns the list
    function sortByStep(list, getStep) {
        return list.sort((a, b) => {
            const sa = stepNumber(getStep(a)), sb = stepNumber(getStep(b));
            return (sa === sb ? 0 : sa - sb) || (a.id - b.id);
        });
    }

    // "Num actuators: 3" for the sub-title of a card; "" when there is none
    function actuatorsNote(count) {
        return count > 0 ? "Num actuators: " + count : "";
    }

    // Users.ShowName by row id. A Reference cell only carries the row id, so the widgets that show a person
    // (PI, Actuators) read the Users table once and look the names up. Never throws: the names are a bonus.
    const USERS = { table: "Users", showName: "ShowName" };
    async function readUserNames() {
        try {
            const { rows } = await readTable(USERS, (get, id) => ({ id: id, showName: text(get("showName")) }));
            return new Map(rows.map(u => [u.id, u.showName]));
        } catch (err) {
            console.warn("Could not read the Users table (PI / Actuators not shown):", err);
            return new Map();
        }
    }

    // A Reference (7) or ReferenceList (["L", 7, 9]) cell to Users -> names, in the order of the cell
    function userNames(value, names) {
        const ids = Array.isArray(value) ? value.filter(v => v !== "L") : [value];
        return ids.map(v => names.get(referenceRowId(v))).filter(Boolean);
    }

    // "France" + "3" -> "France (3)"
    function withNote(label, note) {
        const n = text(note).trim();
        if (!n) return label;
        return label ? label + " (" + n + ")" : "(" + n + ")";
    }

    // Right pane "Status" view: the last item (step / procedure) of the selected card. See the spec in the header.
    function buildLastItem(spec) {
        const box = el("div", "last-item");
        box.appendChild(el("div", "last-kicker", spec.heading));
        if (spec.owner) box.appendChild(el("div", "last-owner", spec.owner));
        const item = spec.item;
        if (!item) {
            box.appendChild(el("div", "empty-state", spec.empty || "Nothing to show"));
            return box;
        }
        // One line: tick (or arrow), title, status
        const label = choices(item.status).join(", ");
        const done = statusState(item.status) === "done";   // done or finaldone
        const line = el("div", "last-line");
        if (label) line.appendChild(el("span", done ? "last-mark done" : "last-mark", done ? "✓" : "→"));
        line.appendChild(el("span", "last-title", item.title || "(untitled)"));
        line.appendChild(el("span", "last-label", label || "No status"));
        box.appendChild(line);

        // The next line: the dates as they are (short format), the due date in red when late and not done
        const dates = el("div", "last-dates");
        const start = formatShortDate(item.start);
        const due = formatShortDate(item.due);
        if (start) dates.appendChild(el("span", "", "Start: " + start));
        if (due || item.showDue) dates.appendChild(el("span", !done && isLate(item.due) ? "late" : "", "Due: " + (due || "—")));
        if (dates.children.length) box.appendChild(dates);

        if (item.description) {
            const description = el("div", "last-desc");
            fillMarkdown(description, item.description, item.md || null);
            box.appendChild(description);
        }
        if (item.onAttachment) {
            const button = el("button", "card-btn", "Show the attachment");
            button.type = "button";
            button.addEventListener("click", item.onAttachment);
            box.appendChild(button);
        }
        return box;
    }

    // ---- PDF links in Markdown texts: [text](pdf:file name.pdf) or [text](pdf:2) --------------------------
    // The PDFs are the attachments of the SAME row (an Attachments cell), so a name is never ambiguous.

    // Names of the Grist attachments by id (table _grist_Attachments); an empty Map when it cannot be read
    async function readAttachmentNames() {
        try {
            const data = await grist.docApi.fetchTable("_grist_Attachments");
            const key = columnKey(data, "fileName");
            return new Map((data.id || []).map((id, i) => [id, key ? String(data[key][i]) : ""]));
        } catch (err) {
            console.warn("Could not read the attachment names (pdf: links use numbers only):", err);
            return new Map();
        }
    }

    // Which file a pdf: link designates. files = [{ id, name }] in the order of the Attachments cell.
    // "pdf:AccessQuery.pdf" or "pdf:AccessQuery" (name, with or without .pdf, case ignored, %20 decoded) or "pdf:2" (2nd file, from 1).
    // Returns the index in `files`, or -1.
    function pdfLinkIndex(href, files) {
        let ref = String(href || "").replace(/^pdf:/i, "");
        try { ref = decodeURIComponent(ref); } catch (e) { /* keep the raw text */ }
        ref = ref.trim();
        if (!ref) return -1;
        const wanted = ref.toLowerCase();
        const stem = name => String(name).toLowerCase().replace(/\.pdf$/, "");   // "AMS_form" also designates "AMS_form.pdf"
        const byName = files.findIndex(f => String(f.name).toLowerCase() === wanted);
        if (byName >= 0) return byName;
        const byStem = files.findIndex(f => f.name && stem(f.name) === wanted);
        if (byStem >= 0) return byStem;
        if (/^\d+$/.test(ref)) {
            const n = Number(ref);
            return n >= 1 && n <= files.length ? n - 1 : -1;
        }
        return -1;
    }

    // Makes the pdf: links of a rendered Markdown block work: a click opens the viewer (pdf-viewer.js) on the files,
    // starting at the one designated; a link that matches no file is shown struck through with a tooltip.
    // Returns the Set of the indexes of the files that a link designates (the others are not cited in the text).
    function bindPdfLinks(container, files, title) {
        const cited = new Set();
        container.querySelectorAll("a.pdf-link").forEach(function (a) {
            const index = pdfLinkIndex(a.getAttribute("href"), files);
            if (index < 0) {
                a.removeAttribute("href");
                a.classList.add("pdf-missing");
                a.title = "Attachment not found in this row";
                return;
            }
            cited.add(index);
            a.title = files[index].name || "PDF " + (index + 1);
            a.addEventListener("click", function (event) {
                event.preventDefault();
                if (window.HubPdf) window.HubPdf.open(title, files.map(f => f.id), index);
            });
        });
        return cited;
    }

    // Grist Date cells arrive as seconds since epoch (or as a Date object).
    // Returns milliseconds, or NaN when the cell is empty / unreadable.
    function toMillis(value) {
        if (!value) return NaN;
        if (value instanceof Date) return value.getTime();
        const n = Number(value);
        if (!Number.isFinite(n)) return NaN;
        return n < 1e11 ? n * 1000 : n;   // seconds (normal case) or already milliseconds
    }

    function formatDate(value) {
        const ms = toMillis(value);
        if (isNaN(ms)) return "";
        return new Date(ms).toLocaleDateString("fr-FR", { timeZone: "UTC" });
    }

    // "YY-mmm-DD" with the first three letters of the English month, e.g. 2026-10-31 -> "26-oct-31"; "" when empty
    const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    function formatShortDate(value) {
        const ms = toMillis(value);
        if (isNaN(ms)) return "";
        const d = new Date(ms);
        const two = n => String(n).padStart(2, "0");
        return two(d.getUTCFullYear() % 100) + "-" + MONTHS[d.getUTCMonth()] + "-" + two(d.getUTCDate());
    }

    // A date is "late" once its day (UTC, like the Grist Date cells) is over
    function isLate(value) {
        const ms = toMillis(value);
        if (isNaN(ms)) return false;
        const now = new Date();
        return ms < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    }

    // Text without case, accents or surrounding spaces ("Terminé " -> "termine")
    function normalise(text) {
        return String(text == null ? "" : text).normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
    }

    // Values of the Status column of GrantRequests / AdminTransactions: a closed Choice list [wip, done, finaldone]
    // (or empty). Compared after normalise(). "not started" has no term: it is an empty Status, and anything
    // that is neither done nor wip (finaldone included, until it gets its own meaning) counts as not started.
    // done = a STEP of the campaign is finished; finaldone = the CAMPAIGN is operationally terminated.
    const STATUS_DONE = ["done"];
    const STATUS_DOING = ["wip"];
    const STATUS_FINAL = ["finaldone"];

    // Normalised text of a Status cell (a Choice, or a ChoiceList as an array); "" when empty
    function statusText(value) {
        if (Array.isArray(value)) value = value.filter(x => x !== "L").join(" ");
        return normalise(value);
    }

    // Progress of a task / procedure from its Status cell: "done" | "doing" | "todo" (empty, unknown...).
    // finaldone (the campaign is terminated) counts as done too: tick, progress bar, "next step".
    function statusState(value) {
        const text = statusText(value);
        if (STATUS_DONE.includes(text) || STATUS_FINAL.includes(text)) return "done";
        if (STATUS_DOING.includes(text)) return "doing";
        return "todo";
    }

    // Status of an implementation (StoreNCompute), compared without case or accents -> css class
    // ("ok" | "doing" | "planned" | "retired", "other" if unknown, "" if empty)
    const STATUS_CLASS = {
        ok: ["operational", "operationnel", "operationnelle", "live", "production", "in production", "en production", "done", "ok"],
        doing: ["in progress", "en cours", "deploying", "wip", "setup", "migrating"],
        planned: ["planned", "prevu", "prevue", "todo", "a faire", "requested"],
        retired: ["retired", "decommissioned", "arrete", "archive", "archived", "closed"]
    };
    function statusClass(status) {
        const t = normalise(status);
        if (!t) return "";
        for (const cls of Object.keys(STATUS_CLASS)) if (STATUS_CLASS[cls].includes(t)) return cls;
        return "other";
    }

    // True while an item is being worked on: the Status wip ("Pending")
    function isPending(value) {
        return statusState(value) === "doing";
    }

    // True for the Status "finaldone": the operational termination of the campaign
    function statusIsFinal(value) {
        return STATUS_FINAL.includes(statusText(value));
    }

    // Mark of a card row of dashboard.js / admin.js: "done" (tick) for the Status done or finaldone, "todo" (arrow) otherwise
    function statusMark(value) {
        return statusState(value) === "done" ? "done" : "todo";
    }

    // Mark of a card row of compute.js: "done" (tick) for an operational implementation (see STATUS_CLASS), else "todo"
    function implementationMark(status) {
        return statusClass(status) === "ok" ? "done" : "todo";
    }

    // =====================================================
    // Widget page: boilerplate common to dashboard.js, admin.js and compute.js
    // =====================================================

    // Version (window.APP_VERSION, see version.js), console log, and any uncaught error shown on the page
    // (not only in the console). `file` is e.g. "admin.js"; `description` is only for the console.
    function initWidget(file, description) {
        const VERSION = window.APP_VERSION || "dev";
        console.log(file + " " + VERSION + (description ? " (" + description + ")" : ""));
        function showFatal(message) {
            console.error(file + " " + VERSION + ":", message);
            document.body.appendChild(el("div", "fatal-error", "Widget error (" + VERSION + "): " + message));
        }
        window.addEventListener("error", function (event) { showFatal(event.message); });
        window.addEventListener("unhandledrejection", function (event) {
            showFatal(String((event.reason && event.reason.message) || event.reason));
        });
        return { VERSION: VERSION, showFatal: showFatal };
    }

    // Styles of the page shared by the three widgets (inserted once). The colours of the two panes come from
    // the theme (--pane-list-bg / --pane-detail-bg, set by themes.js); `listBg` / `detailBg` are the colours
    // used when no theme sets them, `detailMin` the minimal width of the right pane.
    function injectBaseStyles(options) {
        const o = options || {};
        const style = document.createElement("style");
        style.textContent = `
body { background: var(--page-bg, #f5f6f8); }
h1 { color: var(--theme-title, inherit); }
.master-detail { display: grid; grid-template-columns: minmax(0, 3fr) minmax(${o.detailMin || "280px"}, 2fr); gap: 16px; align-items: stretch; }
.pane { border-radius: 14px; padding: 16px; box-shadow: inset 0 0 0 1px rgba(0,0,0,.05); }
.pane-list { background: var(--pane-list-bg, ${o.listBg || "#e6ecf3"}); }
.pane-detail { background: var(--pane-detail-bg, ${o.detailBg || "#e4e0ee"}); }
:root { --state-ok: #2f9e6b; --state-todo: #d32f2f; --state-late: #b3261e; --card-rows: 6; --card-row-h: 28px; }   /* tick, arrow, late: the same in every widget */
.card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--card-min, 260px), 1fr)); gap: 14px; }
.card { display: flex; flex-direction: column; min-width: 0; overflow: hidden; cursor: pointer;
    background: var(--card-bg, var(--theme-card)); border-left: 6px solid var(--card-accent, var(--theme-accent));
    border-radius: 10px; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
.card.selected { outline: 2px solid var(--card-accent, var(--theme-accent)); }
.card-head { padding: 12px 16px 8px; border-bottom: 1px solid rgba(0,0,0,.1); }
.card-title-row { display: flex; align-items: center; gap: 8px; }
.card-title { flex: 1; min-width: 0; font-size: 17px; font-weight: 600; color: var(--card-ink, var(--theme-ink));
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card-badges { display: flex; gap: 6px; flex: 0 0 auto; }
.card-sub { margin-top: 2px; min-height: 1.3em; font-size: 13px; line-height: 1.3; color: #555;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card-warning { margin-top: 2px; min-height: 1.3em; font-size: 12px; line-height: 1.3; font-weight: 600; color: var(--state-late);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card-body { height: calc(var(--card-rows) * var(--card-row-h)); overflow-y: auto; padding: 0 16px; }
.card-list { list-style: none; margin: 0; padding: 0; }
.card-row { display: grid; grid-template-columns: 22px minmax(0, 1fr) 76px; column-gap: 6px; align-items: center;
    height: var(--card-row-h); font-size: 13px; cursor: pointer; }
.card-row:hover { background: rgba(0,0,0,.04); }
.card-row.selected { background: rgba(0,0,0,.09); font-weight: 600; }
.card-row .c-state { text-align: center; font-weight: 700; color: var(--state-todo); }
.card-row .c-state.done { color: var(--state-ok); }
.card-row .c-text { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card-row .c-date { font-size: 12px; color: #666; white-space: nowrap; text-align: right; }
.card-row .c-date.late { color: var(--state-late); font-weight: 600; }
.card-list.with-action .card-row { grid-template-columns: 22px minmax(0, 1fr) 26px 76px; }
.card-row .c-action { text-align: center; }
.card-row.static { cursor: default; }
.card-row.static:hover { background: none; }
.card-row.has-link .c-text { text-decoration: underline; color: var(--card-ink, var(--theme-ink)); }
.badge { font-size: 12px; padding: 3px 9px; border-radius: 12px; white-space: nowrap; }
.card-empty { padding: 8px 0; font-size: 13px; color: #777; font-style: italic; }
.card-foot { display: flex; gap: 8px; padding: 8px 16px 12px; border-top: 1px solid rgba(0,0,0,.1); }
.card-btn { font: inherit; font-size: 13px; cursor: pointer; padding: 4px 14px; border-radius: 6px; background: #fff;
    border: 1px solid var(--card-accent, var(--theme-accent)); color: var(--card-ink, var(--theme-ink)); }
.card-btn:hover:not(:disabled) { background: var(--card-accent, var(--theme-accent)); color: #fff; }
.card-btn:disabled { opacity: .45; cursor: default; }
.last-kicker { margin-bottom: 4px; padding: 5px 10px; border-left: 4px solid var(--card-accent, var(--theme-accent)); border-radius: 0 4px 4px 0;
    background: rgba(0,0,0,.07); font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em;
    color: var(--card-ink, var(--theme-ink)); }   /* sub-heading of a section: bold, in the card colour, on a tinted band */
.last-owner { margin-top: 2px; font-size: 13px; color: #555; }
.last-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin-top: 10px; }
.last-mark { font-size: 17px; font-weight: 700; color: var(--state-todo); }
.last-mark.done { color: var(--state-ok); }
.last-title { min-width: 0; font-size: 17px; font-weight: 600; color: var(--card-ink, var(--theme-ink)); }
.last-label { padding: 1px 9px; border-radius: 10px; background: rgba(0,0,0,.07); font-size: 12px; color: #444; white-space: nowrap; }
.last-dates { margin-top: 4px; font-size: 13px; color: #555; }
.last-dates span + span::before { content: "·"; margin: 0 8px; color: #999; }
.last-dates .late { color: var(--state-late); font-weight: 600; }
.last-desc { margin-top: 10px; line-height: 1.45; color: #444; }
.last-item .card-btn { margin-top: 12px; }
.last-item + .last-item { margin-top: 24px; padding-top: 20px; border-top: 2px solid var(--card-accent, var(--theme-accent)); }   /* separator between two sections */
.md a.pdf-link { cursor: pointer; }
.md a.pdf-link::before { content: "📄 "; text-decoration: none; }
.md a.pdf-missing { color: #b3261e; text-decoration: line-through; cursor: help; }
.version-stamp { margin-top: 14px; font-size: 11px; color: #999; }
.empty-state { color: #666; font-style: italic; }
.fatal-error { margin: 12px 0; padding: 10px 14px; border-radius: 8px; background: #fdecea; color: #8a1c13; font-size: 13px; }
@media (max-width: 760px) { .master-detail { grid-template-columns: 1fr; } }`;
        document.head.appendChild(style);
    }

    // Two panes side by side: `host` (the element holding the cards, already in the page) is moved into the
    // left one; the widget fills the right one. Created by the script, so the .html page does not change.
    function buildLayout(host) {
        const wrapper = el("div", "master-detail");
        const listPane = el("div", "pane pane-list");
        const detailPane = el("div", "pane pane-detail");
        host.parentNode.insertBefore(wrapper, host);
        listPane.appendChild(host);
        wrapper.appendChild(listPane);
        wrapper.appendChild(detailPane);
        return { wrapper: wrapper, listPane: listPane, detailPane: detailPane };
    }

    // The selected card = the card picked by a click (works for a card without rows too), else the card holding
    // the Grist cursor row (e.g. when a row is clicked in a linked widget). It drives the highlight of the card
    // (class "selected") and, through onChange, the detail pane.
    //   cards: [{ node, key, ids: Set of the row ids of that card, ...anything else }] (setCards after each render)
    //   options.fallbackFirst: with no pick and no cursor, select the first card (default: select none)
    function createSelection(onChange, options) {
        const fallbackFirst = !!(options && options.fallbackFirst);
        let cards = [];
        let cursorId = null;
        let picked = null;
        function current() {
            if (picked !== null) {
                const hit = cards.find(c => c.key === picked);
                if (hit) return hit;
            }
            return cards.find(c => c.ids.has(cursorId)) || (fallbackFirst ? cards[0] : null) || null;
        }
        function update() {
            const now = current();
            for (const card of cards) card.node.classList.toggle("selected", card === now);
            onChange(now);
        }
        return {
            setCards: function (list) { cards = list; },
            current: current,
            update: update,
            pick: function (key) { picked = key; update(); },                                     // a click on a card
            moveCursor: function (rowId) { cursorId = rowId; picked = null; update(); }          // grist.onRecord: the cursor takes over
        };
    }

    // =====================================================
    // Markdown: the rendering itself is in markdown.js (safe, with foldable blocks), loaded on first use
    // from the folder of this file.
    // =====================================================
    const SCRIPT_URL = document.currentScript ? document.currentScript.src : location.href;
    let markdownPromise = null;

    // Resolves to a markdown-it instance, or to null if markdown.js cannot be loaded (then fillMarkdown
    // shows plain text)
    function loadMarkdown() {
        if (markdownPromise) return markdownPromise;
        markdownPromise = new Promise(function (resolve) {
            const script = document.createElement("script");
            // "?v=" = the release version (APP_VERSION, see version.js), so that a new release is fetched
            // again instead of being served from the browser cache
            const src = new URL("markdown.js", SCRIPT_URL);
            const version = window.APP_VERSION || new URL(SCRIPT_URL, location.href).searchParams.get("v");
            if (version) src.searchParams.set("v", version);
            script.src = src.href;
            script.onload = function () { window.HubMarkdown.load().then(resolve); };
            script.onerror = function () {
                console.warn("markdown.js not found next to hub-common.js: texts shown as plain text.");
                resolve(null);
            };
            document.head.appendChild(script);
        });
        return markdownPromise;
    }

    // Puts the text into `node`: rendered Markdown, or plain text as a fallback (md null / not loaded)
    function fillMarkdown(node, text, md) {
        if (window.HubMarkdown) window.HubMarkdown.fill(node, text, md); else node.textContent = text;
    }

    // =====================================================
    // Colours of the cards. A "colors" object is { bg: card tint, accent: left edge / selection / bar,
    // ink: dark text of the badges }. Each widget keeps its own palettes (roles, countries...) except the
    // categories of the Resources, shared by dashboard.js and compute.js.
    // =====================================================

    // Applies the colours to a card, a pane or a badge through the CSS variables --card-bg, --card-accent and
    // --card-ink (null colours: the variables are removed, the theme's default applies). `parts` limits the
    // work to some of "bg", "accent", "ink" (default: all three).
    function paintCard(node, colors, parts) {
        for (const part of (parts || ["bg", "accent", "ink"])) {
            if (colors) node.style.setProperty("--card-" + part, colors[part]);
            else node.style.removeProperty("--card-" + part);
        }
    }

    // Entry of a palette for a key (case and surrounding spaces do not matter), or null
    function pickColors(palette, key) {
        return palette[String(key || "").trim().toLowerCase()] || null;
    }

    // Colours by Resources.Category (compared without case: "Imaging-Genetics" = "imaging-genetics")
    const CATEGORY_COLORS = {
        "genetics":         { bg: "#FFECDF", accent: "#E0541B", ink: "#85290A" },   // orange
        "imaging":          { bg: "#FFF4C9", accent: "#DFA100", ink: "#6B4A00" },   // gold
        "imaging-genetics": { bg: "#FCE3E8", accent: "#B8173F", ink: "#7E0F2B" },   // raspberry red
        "dataset":          { bg: "#F3E9DB", accent: "#94673A", ink: "#573A1B" },   // brown
        "software":         { bg: "#F6E2EE", accent: "#A3407E", ink: "#69204F" }    // plum
    };
    // A category not listed above, or a resource without category, gets CATEGORY_DEFAULT (neutral)
    const CATEGORY_DEFAULT = { bg: "#FFFFFF", accent: "#C9C3BA", ink: "#555555" };

    // Colours of a category, or null if it is unknown / empty
    function findCategoryColors(category) {
        return pickColors(CATEGORY_COLORS, String(category || "").trim().replace(/[\s_]+/g, "-"));
    }
    // Colours of a category, CATEGORY_DEFAULT if it is unknown / empty
    function categoryColors(category) {
        return findCategoryColors(category) || CATEGORY_DEFAULT;
    }

    // The card of the three widgets: head / scrollable list / buttons (see the header of this file).
    // A click on a row or on a button does not reach the card itself (the caller listens to `node`).
    function buildCard(spec) {
        const node = el("div", "card");

        const head = el("div", "card-head");
        const titleRow = el("div", "card-title-row");
        const title = el("div", "card-title", spec.title || "");
        title.title = spec.title || "";
        titleRow.appendChild(title);
        if (spec.badges && spec.badges.length) {
            const badges = el("div", "card-badges");
            spec.badges.forEach(b => badges.appendChild(b));
            titleRow.appendChild(badges);
        }
        head.appendChild(titleRow);
        const sub = el("div", "card-sub", spec.subtitle || "");
        sub.title = spec.subtitle || "";
        head.appendChild(sub);
        head.appendChild(el("div", "card-warning", spec.warning || ""));   // one line kept for the date warning
        node.appendChild(head);

        const body = el("div", "card-body");
        const rows = [];
        const items = spec.items || [];
        if (!items.length) {
            body.appendChild(el("div", "card-empty", spec.empty || ""));
        } else {
            const withAction = items.some(i => i.action);
            const list = el("ul", "card-list" + (withAction ? " with-action" : ""));
            items.forEach(item => {
                const li = el("li", "card-row" + (item.onSelect ? "" : " static") + (item.className ? " " + item.className : ""));
                li.title = item.tip || item.text || "";
                li.appendChild(el("span", "c-state " + (item.state || ""), item.state === "done" ? "✓" : item.state ? "→" : ""));
                li.appendChild(el("span", "c-text", item.text || ""));
                if (withAction) {   // optional 4th column: a node (e.g. an info button) per row
                    const action = el("span", "c-action");
                    if (item.action) action.appendChild(item.action);
                    li.appendChild(action);
                }
                li.appendChild(el("span", "c-date" + (item.dateClass ? " " + item.dateClass : ""), item.date || ""));
                if (item.onSelect) li.addEventListener("click", function (event) { event.stopPropagation(); item.onSelect(item); });
                list.appendChild(li);
                rows.push(li);
            });
            body.appendChild(list);
        }
        node.appendChild(body);

        const foot = el("div", "card-foot");
        const buttons = [];
        (spec.buttons || []).forEach(b => {
            const button = el("button", "card-btn", b.label);
            button.type = "button";
            if (b.tip) button.title = b.tip;
            button.disabled = !!b.disabled;
            button.addEventListener("click", function (event) { event.stopPropagation(); if (b.onClick) b.onClick(); });
            foot.appendChild(button);
            buttons.push(button);
        });
        node.appendChild(foot);
        return { node: node, rows: rows, buttons: buttons };
    }

    window.HubCommon = {
        initWidget, injectBaseStyles, buildLayout, createSelection, buildCard, loadMarkdown, fillMarkdown,
        paintCard, pickColors, categoryColors, findCategoryColors, CATEGORY_COLORS, CATEGORY_DEFAULT,
        el, text, readTable, columnKey, referenceRowId, attachmentIds, choices, readUserNames, userNames, withNote, readAttachmentNames, pdfLinkIndex, bindPdfLinks, stepNumber, sortByStep, actuatorsNote, isPending, buildLastItem,
        toMillis, formatDate, formatShortDate, isLate,
        normalise, statusText, statusState, statusIsFinal, statusMark, implementationMark, statusClass, STATUS_CLASS, STATUS_DONE, STATUS_DOING, STATUS_FINAL
    };
})();
