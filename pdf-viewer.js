// =====================================================
// pdf-viewer.js: shared PDF viewer for the Grist widgets (dashboard.js, admin.js).
// Exposes window.HubPdf = { open(title, ids, index), close() }.
//   title : text shown in the bar of the viewer
//   ids   : array of Grist attachment ids (one or several PDF: with several, buttons "PDF 1", "PDF 2"... are shown)
//   index : which one to open first (default 0)
// Load it BEFORE the widget script:  <script src="pdf-viewer.js?v=0.1.0"></script>
// Needs hub-common.js (loaded before) and the Grist plugin API (window.grist) and widgets with requiredAccess "full" (attachments token).
// One overlay, created on first use and kept in <body>, so re-rendering the cards never destroys it.
// =====================================================
(function () {
    "use strict";

    const style = document.createElement("style");
    style.textContent = `
.pdf-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.55); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: 16px; }
.pdf-overlay[hidden] { display: none; }
.pdf-panel { background: #fff; border-radius: 10px; width: min(900px, 100%); height: min(90vh, 100%); display: flex; flex-direction: column; overflow: hidden; }
.pdf-bar { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-bottom: 1px solid #ddd; }
.pdf-title { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pdf-actions { display: flex; gap: 10px; align-items: center; font-size: 13px; }
.pdf-actions button.current { font-weight: 700; }
.pdf-status { padding: 10px 14px; color: #555; font-size: 14px; }
.pdf-status[hidden] { display: none; }
.pdf-frame { flex: 1; border: 0; width: 100%; }`;
    document.head.appendChild(style);

    const el = window.HubCommon.el;   // hub-common.js must be loaded before this file

    let viewer = null;
    let currentBlobUrl = null;
    let viewRequest = 0;   // guards against out-of-order async results

    function releaseBlob() {
        if (currentBlobUrl) {
            URL.revokeObjectURL(currentBlobUrl);
            currentBlobUrl = null;
        }
    }

    function close() {
        viewRequest++;                       // cancel any pending load
        if (!viewer) return;
        viewer.overlay.hidden = true;
        viewer.frame.src = "about:blank";
        releaseBlob();
    }

    function ensureViewer() {
        if (viewer) return viewer;

        const overlay = el("div", "pdf-overlay");
        overlay.hidden = true;

        const panel = el("div", "pdf-panel");
        const bar = el("div", "pdf-bar");
        const title = el("div", "pdf-title");
        const actions = el("div", "pdf-actions");
        const closeButton = el("button", "pdf-close", "Close");
        closeButton.type = "button";
        const status = el("div", "pdf-status");
        const frame = document.createElement("iframe");
        frame.className = "pdf-frame";
        frame.title = "PDF attachment";

        bar.appendChild(title);
        bar.appendChild(actions);
        bar.appendChild(closeButton);
        panel.appendChild(bar);
        panel.appendChild(status);
        panel.appendChild(frame);
        overlay.appendChild(panel);
        document.body.appendChild(overlay);

        closeButton.addEventListener("click", close);
        overlay.addEventListener("click", function (event) {
            if (event.target === overlay) close();   // click on the backdrop
        });
        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape") close();
        });

        viewer = { overlay, title, actions, status, frame };
        return viewer;
    }

    function addLink(v, label, href) {
        const link = el("a", "pdf-link", label);
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener";
        v.actions.appendChild(link);
    }

    // Opens attachment number `index` (default: the first one) of the list `ids`
    async function open(title, ids, index) {
        ids = Array.isArray(ids) ? ids.filter(x => typeof x === "number") : [];
        if (ids.length === 0) return;
        const i = (index == null || index < 0 || index >= ids.length) ? 0 : index;

        const myRequest = ++viewRequest;
        const v = ensureViewer();

        releaseBlob();
        v.title.textContent = (title || "Attachment") +
            (ids.length > 1 ? " (" + (i + 1) + "/" + ids.length + ")" : "");
        v.actions.replaceChildren();
        if (ids.length > 1) {
            ids.forEach(function (_, n) {
                const b = el("button", n === i ? "current" : "", "PDF " + (n + 1));
                b.type = "button";
                b.addEventListener("click", function () { open(title, ids, n); });
                v.actions.appendChild(b);
            });
        }
        v.status.textContent = "Loading the PDF…";
        v.status.hidden = false;
        v.frame.src = "about:blank";
        v.overlay.hidden = false;

        let directUrl = null;

        try {
            // A fresh token on every click: tokens expire, so never reuse an old one
            const tokenInfo = await grist.docApi.getAccessToken({ readOnly: true });
            directUrl = `${tokenInfo.baseUrl}/attachments/${ids[i]}/download?auth=${tokenInfo.token}`;

            const response = await fetch(directUrl);
            if (!response.ok) throw new Error("HTTP " + response.status);
            const data = await response.arrayBuffer();

            if (myRequest !== viewRequest) return;   // closed or replaced meanwhile

            // Grist serves attachments with a restrictive "sandbox" security header,
            // which can stop the browser's PDF viewer. A local blob URL has no such header.
            currentBlobUrl = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
            v.frame.src = currentBlobUrl;
            v.status.hidden = true;
            addLink(v, "Open in a tab", currentBlobUrl);

        } catch (err) {
            if (myRequest !== viewRequest) return;
            console.error("Could not load the PDF:", err);
            v.status.textContent = "Cannot show the PDF here.";
        }

        // Always offer a plain download link (needs no fetch, so no CORS involved)
        if (directUrl && myRequest === viewRequest) {
            addLink(v, "Download", directUrl);
        }
    }

    window.HubPdf = { open: open, close: close };
})();
