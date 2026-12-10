(function (root) {
    const sx = (105 * 72) / 25.4 / 656,
        sy = (148 * 72) / 25.4 / 988;
    const A4W = 595.2756,
        A4H = 841.8898,
        LW = 297.6378,
        LH = 419.5276;
    const cp = {
        "€": 128,
        "‚": 130,
        ƒ: 131,
        "„": 132,
        "…": 133,
        "†": 134,
        "‡": 135,
        ˆ: 136,
        "‰": 137,
        Š: 138,
        "‹": 139,
        Œ: 140,
        Ž: 142,
        "‘": 145,
        "’": 146,
        "“": 147,
        "”": 148,
        "•": 149,
        "–": 150,
        "—": 151,
        "˜": 152,
        "™": 153,
        š: 154,
        "›": 155,
        œ: 156,
        ž: 158,
        Ÿ: 159,
    };

    function codes(s) {
        return Array.from(s, (ch) => {
            const n = ch.codePointAt(0);
            if (n < 128 || (n >= 160 && n <= 255)) return n;
            if (cp[ch]) return cp[ch];
            throw new Error(
                "Use letras, números e pontuação comum nos campos. Há um caractere não suportado no PDF.",
            );
        });
    }

    function width(text, size, cfg) {
        return codes(text).reduce((a, n) => a + cfg.widths[n] * size, 0);
    }

    function fit(text, x, y, maxWidth, cfg) {
        let size = 22;
        while (size > 12 && width(text, size, cfg) > maxWidth) size -= 0.5;
        if (width(text, size, cfg) <= maxWidth) return [{text, x, y, size}];
        const words = text.split(/\s+/);
        let lines = [""];
        for (const word of words) {
            let i = lines.length - 1;
            if (width((lines[i] + " " + word).trim(), size, cfg) > maxWidth && lines[i]) lines.push(word);
            else lines[i] = (lines[i] + " " + word).trim();
        }
        if (lines.length > 2 || lines.some((l) => width(l, size, cfg) > maxWidth))
            throw new Error("Um dos campos está longo demais. Abrevie o texto para caber no formulário.");
        return lines.map((text, i) => ({text, x, y: y - 8 + i * 17, size}));
    }

    function layout(v, cfg) {
        let a = [];
        for (const [key, x, y, w] of [
            ["recebedor", 156, 482, 443],
            ["destinatario", 55, 577, 547],
            ["endereco", 55, 635, 547],
            ["bairro", 55, 710, 547],
            ["cidade", 55, 784, 547],
            ["referencia", 55, 948, 547],
        ]) {
            let text = key === "cidade" ? [v.cidade, v.uf].filter(Boolean).join(" / ") : v[key];
            if (text) a.push(...fit(text, x, y, w, cfg));
        }
        let cep = (v.cep || "").replace(/\D/g, "");
        const xs = [55, 87.5, 120, 152.5, 185, 229, 261.5, 294];
        Array.from(cep).forEach((text, i) => a.push({text, x: xs[i] + 9, y: 871, size: 22}));
        return a;
    }

    function esc(s) {
        return codes(s)
            .map((n) =>
                n < 32 || n > 126
                    ? "\\" + n.toString(8).padStart(3, "0")
                    : n === 40 || n === 41 || n === 92
                        ? "\\" + String.fromCharCode(n)
                        : String.fromCharCode(n),
            )
            .join("");
    }

    // Text block for one label, relative to the label origin (0,0 = bottom-left).
    function textOps(v, cfg) {
        let s = "0 0 0 rg\n";
        for (const t of layout(v, cfg)) {
            s +=
                "BT /FillFont " +
                (t.size * sx).toFixed(4) +
                " Tf " +
                (t.x * sx).toFixed(4) +
                " " +
                ((988 - t.y) * sy).toFixed(4) +
                " Td (" +
                esc(t.text) +
                ") Tj ET\n";
        }
        return s;
    }

    // Content stream of one A4 sheet: each placement {v, x, y} where
    // x/y is the bottom-left corner of the A6 label in page points.
    function pageContent(placements, artStr, cfg) {
        let s = "";
        for (const p of placements) {
            s += "q\n1 0 0 1 " + p.x.toFixed(4) + " " + p.y.toFixed(4) + " cm\n" + artStr;
            s += textOps(p.v, cfg);
            s += "Q\n";
        }
        return s;
    }

    const pad = (n) => String(n).padStart(10, "0") + " 00000 n \n";

    // Same resource dictionary the base template's page 3 declares inline. Object 5
    // is the /Font dictionary (F1, F2+0, F3+0, FillFont), not a /Resources dict, so
    // it has to be nested under /Font here or none of the fonts resolve.
    const RESOURCES =
        "<< /Font 5 0 R /ProcSet [/PDF /Text /ImageB /ImageC /ImageI] >>";

    const pageDict = (num, contentNum) =>
        num +
        " 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " +
        A4W +
        " " +
        A4H +
        "] /CropBox [0 0 " +
        A4W +
        " " +
        A4H +
        "] /Resources " +
        RESOURCES +
        " /Rotate 0 /Contents " +
        contentNum +
        " 0 R >>\nendobj\n";

    // pages: array of sheets, each an array of placements.
    // Returns the full PDF bytes (incremental update over the base template).
    function buildSheetPDF(base, artStr, cfg, pages) {
        const n = pages.length;
        const contents = pages.map((pl) => pageContent(pl, artStr, cfg));
        const cNum = (i) => 19 + i; // content streams: 19..18+n
        const pNum = (i) => 19 + n + i - 1; // extra page objects: 19+n..18+2n-1 (i >= 1)
        const maxNum = 18 + n + Math.max(0, n - 1);
        const objs = [];
        for (let i = 0; i < n; i++)
            objs.push([
                cNum(i),
                cNum(i) +
                " 0 obj\n<< /Length " +
                contents[i].length +
                " >>\nstream\n" +
                contents[i] +
                "endstream\nendobj\n",
            ]);
        for (let i = 1; i < n; i++) objs.push([pNum(i), pageDict(pNum(i), cNum(i))]);
        objs.push([3, pageDict(3, cNum(0))]);
        const kids = ["3 0 R"];
        for (let i = 1; i < n; i++) kids.push(pNum(i) + " 0 R");
        objs.push([
            2,
            "2 0 obj\n<< /Type /Pages /Count " + n + " /Kids [" + kids.join(" ") + "] >>\nendobj\n",
        ]);

        let tail = "\n";
        const offsets = new Map();
        for (const [num, body] of objs) {
            offsets.set(num, base.length + tail.length);
            tail += body;
        }
        const xrefAt = base.length + tail.length;
        let xref = "xref\n2 2\n" + pad(offsets.get(2)) + pad(offsets.get(3));
        xref += "19 " + (maxNum - 18) + "\n";
        for (let num = 19; num <= maxNum; num++) xref += pad(offsets.get(num));
        xref +=
            "trailer\n<< /Size " +
            (maxNum + 1) +
            " /Root 1 0 R /Prev " +
            cfg.prev +
            " >>\nstartxref\n" +
            xrefAt +
            "\n%%EOF\n";
        tail += xref;
        const bytes = new Uint8Array(base.length + tail.length);
        bytes.set(base);
        for (let i = 0; i < tail.length; i++) bytes[base.length + i] = tail.charCodeAt(i) & 0xff;
        return bytes;
    }

    root.FormPDF = {layout, buildSheetPDF, A4W, A4H, LW, LH};
    if (typeof module !== "undefined") module.exports = root.FormPDF;
})(typeof globalThis !== "undefined" ? globalThis : this);

document.addEventListener("DOMContentLoaded", function () {


    /* ------------------------------------------------------------------ */
    /* App state and UI                                                    */
    /* ------------------------------------------------------------------ */

    const form = document.getElementById("form"),
        status = document.getElementById("status"),
        paper = document.getElementById("paper"),
        templateSel = document.getElementById("template"),
        sheetsEl = document.getElementById("sheets"),
        unplacedEl = document.getElementById("unplaced"),
        montageHint = document.getElementById("montageHint"),
        downloadSheet = document.getElementById("downloadSheet"),
        addSheetBtn = document.getElementById("addSheet"),
        blankLink = document.getElementById("blank");

    const states =
        "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
    for (const uf of states) {
        const o = document.createElement("option");
        o.value = o.textContent = uf;
        document.getElementById("uf").append(o);
    }

// Geometry (millimetres)
    const MM = 72 / 25.4;
    const SHEET_W = 210,
        SHEET_H = 297,
        LBL_W = 105,
        LBL_H = 148;
    const TEMPLATES = {
        "1": [
            [0, 0],
        ],
        "2": [
            [0, 0],
            [1, 0],
        ],
        "4": [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
        ],
    };
    const HINTS = {
        "4": "Cada folha A4 recebe 4 etiquetas A6 em grade 2 × 2. Folhas extras são criadas automaticamente.",
        "2": "Duas etiquetas A6 lado a lado na parte superior da folha.",
        "1": "Uma etiqueta A6 no canto superior esquerdo de cada folha.",
        custom:
            "Arraste as etiquetas da lista para a folha e solte onde quiser. Arraste etiquetas já posicionadas para movê-las entre folhas.",
    };

    let template, config, artStr;
    const STORAGE_KEY = "form-etiquetas-a4";
    let state = {labels: [], mode: "4", custom: [], customInit: false};

    function save() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (e) {
        }
    }

    function restore() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) state = {...state, ...JSON.parse(raw)};
        } catch (e) {
        }
        if (!TEMPLATES[state.mode] && state.mode !== "custom") state.mode = "4";
        if (!Array.isArray(state.labels)) state.labels = [];
        if (!Array.isArray(state.custom)) state.custom = [];
        templateSel.value = state.mode;
    }

    function values() {
        return Object.fromEntries(
            Array.from(new FormData(form), ([k, v]) => [k, v.trim().replace(/\s+/g, " ")]),
        );
    }

    /* ------------------------------------------------------------------ */
    /* A6 preview of the form being edited                                 */

    /* ------------------------------------------------------------------ */

    function showPreview() {
        const v = values();
        document.getElementById("count").textContent =
            Object.values(v).filter(Boolean).length + " de 8 preenchidos";
        if (!config) return;
        const overlay = document.getElementById("overlay");
        overlay.replaceChildren();
        try {
            for (const t of FormPDF.layout(v, config)) {
                const el = document.createElement("div");
                el.className = "value";
                el.textContent = t.text;
                el.style.left = (t.x / 656) * 100 + "%";
                el.style.top = ((t.y - t.size * 0.84) / 988) * 100 + "%";
                el.style.fontSize = (t.size / 656) * paper.clientWidth + "px";
                overlay.append(el);
            }
            status.textContent = "";
        } catch (e) {
            status.className = "";
            status.textContent = e.message;
        }
    }

    form.addEventListener("input", (e) => {
        e.target.removeAttribute("aria-invalid");
        if (e.target.name === "cep") {
            const n = e.target.value.replace(/\D/g, "").slice(0, 8);
            e.target.value = n.length > 5 ? n.slice(0, 5) + "-" + n.slice(5) : n;
        }
        showPreview();
    });
    form.addEventListener("change", showPreview);
    new ResizeObserver(showPreview).observe(paper);

    document.getElementById("clear").addEventListener("click", () => {
        if (Object.values(values()).some(Boolean) && !confirm("Limpar todos os campos preenchidos?"))
            return;
        form.reset();
        for (const el of form.querySelectorAll("[aria-invalid]")) el.removeAttribute("aria-invalid");
        showPreview();
        document.getElementById("recebedor").focus();
    });

    /* ------------------------------------------------------------------ */
    /* Labels and montage                                                  */
    /* ------------------------------------------------------------------ */

    let uid = 1;

    function newId() {
        return "l" + Date.now().toString(36) + (uid++).toString(36);
    }

    function formIsValid(v) {
        let invalid = null;
        for (const el of form.querySelectorAll("[required]")) {
            let bad = !v[el.name] || (el.name === "cep" && v.cep.replace(/\D/g, "").length !== 8);
            el.setAttribute("aria-invalid", String(bad));
            if (bad && !invalid) invalid = el;
        }
        if (invalid) {
            status.className = "";
            status.textContent =
                invalid.name === "cep"
                    ? "Informe um CEP com 8 números."
                    : "Preencha os campos obrigatórios antes de adicionar a etiqueta.";
            invalid.focus();
            return false;
        }
        return true;
    }

    form.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = values();
        if (!formIsValid(v)) return;
        if (config) {
            try {
                FormPDF.layout(v, config);
            } catch (err) {
                status.className = "";
                status.textContent = err.message;
                return;
            }
        }
        state.labels.push({id: newId(), v});
        save();
        form.reset();
        for (const el of form.querySelectorAll("[aria-invalid]")) el.removeAttribute("aria-invalid");
        showPreview();
        status.className = "ok";
        status.textContent =
            state.labels.length === 1
                ? "Etiqueta adicionada à folha."
                : state.labels.length + " etiquetas na montagem. Continue preenchendo para adicionar mais.";
        renderMontage();
        document.getElementById("destinatario").focus();
    });

    function labelById(id) {
        return state.labels.find((l) => l.id === id);
    }

// Drops trailing empty sheets only, so a blank sheet between filled ones is kept.
    function trimPages() {
        while (state.custom.length > 1 && !state.custom[state.custom.length - 1].length)
            state.custom.pop();
        if (!state.custom.length) state.custom = [[]];
    }

    function removeLabel(id) {
        state.labels = state.labels.filter((l) => l.id !== id);
        state.custom = state.custom.map((pg) => pg.filter((p) => p.id !== id));
        trimPages();
        save();
        renderMontage();
    }

// Auto placement (templates): returns entries {id, page, mm:[x,y]}
    function autoPlacement(mode) {
        const slots = TEMPLATES[mode || state.mode] || TEMPLATES["4"];
        return state.labels.map((l, i) => ({
            id: l.id,
            page: Math.floor(i / slots.length),
            mm: [slots[i % slots.length][0] * LBL_W, slots[i % slots.length][1] * LBL_H],
        }));
    }

    function placements() {
        if (state.mode === "custom") {
            let entries = [];
            state.custom.forEach((pg, page) => {
                for (const p of pg) entries.push({id: p.id, page, mm: p.mm});
            });
            return entries;
        }
        return autoPlacement();
    }

    function unplacedIds() {
        const placed = new Set(placements().map((p) => p.id));
        return state.labels.filter((l) => !placed.has(l.id)).map((l) => l.id);
    }

// mm -> PDF points (bottom-left corner of the label)
    function mmToPt(mm) {
        return {x: mm[0] * MM, y: FormPDF.A4H - (mm[1] + LBL_H) * MM};
    }

    function overlap(a, b) {
        return (
            a[0] < b[0] + LBL_W && b[0] < a[0] + LBL_W && a[1] < b[1] + LBL_H && b[1] < a[1] + LBL_H
        );
    }

    function collides(pageIdx, id, mm) {
        return (state.custom[pageIdx] || []).some(
            (p) => p.id !== id && overlap(p.mm, mm),
        );
    }

    /* ------------------------------------------------------------------ */
    /* Montage rendering                                                   */

    /* ------------------------------------------------------------------ */

    function chipEl(label, placed) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip" + (placed ? " chip-ok" : "");
        chip.draggable = !placed;
        chip.dataset.id = label.id;
        const short =
            (label.v.destinatario || "?") +
            (label.v.cidade ? " · " + label.v.cidade + (label.v.uf ? "/" + label.v.uf : "") : "");
        chip.textContent = short;
        const x = document.createElement("span");
        x.className = "chip-x";
        x.textContent = "×";
        x.title = "Remover etiqueta";
        chip.append(x);
        x.addEventListener("click", (e) => {
            e.stopPropagation();
            removeLabel(label.id);
        });
        if (!placed) {
            chip.addEventListener("dragstart", (e) => {
                e.dataTransfer.setData("text/plain", label.id);
                e.dataTransfer.effectAllowed = "move";
            });
            chip.addEventListener("click", () => {
                status.className = "";
                status.textContent = "Arraste a etiqueta para uma folha na posição desejada.";
            });
        }
        return chip;
    }

    function labelBody(el, label) {
        const img = document.createElement("img");
        img.src = "assets/formulario-base.png";
        img.alt = "";
        const ov = document.createElement("div");
        ov.className = "mini-overlay";
        if (config) {
            for (const t of FormPDF.layout(label.v, config)) {
                const d = document.createElement("div");
                d.className = "mini-value";
                d.textContent = t.text;
                d.style.left = (t.x / 656) * 100 + "%";
                d.style.top = ((t.y - t.size * 0.84) / 988) * 100 + "%";
                // cqw = 1% of the label's own width, so the text scales with the sheet
                d.style.fontSize = ((t.size / 656) * 100).toFixed(3) + "cqw";
                ov.append(d);
            }
        }
        const x = document.createElement("button");
        x.type = "button";
        x.className = "sl-remove";
        x.textContent = "×";
        x.title = "Remover da folha";
        el.append(img, ov, x);
    }

    function makeSheet(pageIdx) {
        const wrap = document.createElement("div");
        wrap.className = "sheet-wrap";
        const head = document.createElement("div");
        head.className = "sheet-head";
        head.textContent = "FOLHA " + (pageIdx + 1);
        wrap.append(head);
        const sheet = document.createElement("div");
        sheet.className = "sheet";
        sheet.dataset.page = pageIdx;
        wrap.append(sheet);
        return {wrap, sheet};
    }

    function placeLabelEl(sheet, entry) {
        const el = document.createElement("div");
        el.className = "sheet-label";
        el.dataset.id = entry.id;
        el.style.left = (entry.mm[0] / SHEET_W) * 100 + "%";
        el.style.top = (entry.mm[1] / SHEET_H) * 100 + "%";
        const label = labelById(entry.id);
        labelBody(el, label);
        el.querySelector(".sl-remove").addEventListener("click", () => {
            if (state.mode === "custom") {
                const pg = state.custom[+el.closest(".sheet").dataset.page];
                const i = pg.findIndex((p) => p.id === entry.id);
                if (i >= 0) pg.splice(i, 1);
                trimPages();
                save();
                renderMontage();
            } else {
                removeLabel(entry.id);
            }
        });
        if (state.mode === "custom") enableDrag(el, entry);
        sheet.append(el);
        return el;
    }

    function renderMontage() {
        document.body.dataset.mode = state.mode;
        montageHint.textContent = HINTS[state.mode] || "";
        unplacedEl.hidden = state.mode !== "custom";
        addSheetBtn.hidden = state.mode !== "custom";
        unplacedEl.replaceChildren();
        sheetsEl.replaceChildren();
        if (!state.labels.length) {
            const empty = document.createElement("p");
            empty.className = "montage-empty";
            empty.textContent =
                "Nenhuma etiqueta adicionada ainda. Preencha o formulário ao lado e clique em 'Adicionar etiqueta à folha'.";
            sheetsEl.append(empty);
            downloadSheet.disabled = true;
            return;
        }
        downloadSheet.disabled = false;

        if (state.mode === "custom") {
            if (!state.custom.length) state.custom = [[]];
            const placedIds = new Set(state.custom.flat().map((p) => p.id));
            for (const label of state.labels)
                if (!placedIds.has(label.id)) unplacedEl.append(chipEl(label, false));
        }

        const entries = placements();
        const pageCount =
            state.mode === "custom"
                ? state.custom.length
                : Math.max(1, Math.ceil(state.labels.length / (TEMPLATES[state.mode] || TEMPLATES["4"]).length));

        for (let p = 0; p < pageCount; p++) {
            const {wrap, sheet} = makeSheet(p);
            for (const entry of entries.filter((e) => e.page === p)) placeLabelEl(sheet, entry);
            if (state.mode === "custom") {
                sheet.addEventListener("dragover", (e) => {
                    e.preventDefault();
                    sheet.classList.add("drag-over");
                });
                sheet.addEventListener("dragleave", () => sheet.classList.remove("drag-over"));
                sheet.addEventListener("drop", (e) => {
                    e.preventDefault();
                    sheet.classList.remove("drag-over");
                    const id = e.dataTransfer.getData("text/plain");
                    if (!labelById(id)) return;
                    const mm = mmFromEvent(sheet, e);
                    if (collides(+sheet.dataset.page, id, mm)) {
                        status.className = "";
                        status.textContent = "Já existe uma etiqueta nessa área da folha.";
                        return;
                    }
                    state.custom[+sheet.dataset.page].push({id, mm});
                    save();
                    renderMontage();
                });
            }
            sheetsEl.append(wrap);
        }

        const total = document.createElement("p");
        total.className = "montage-total";
        const pend = state.mode === "custom" ? unplacedIds().length : 0;
        total.textContent =
            state.labels.length +
            (state.labels.length === 1 ? " etiqueta" : " etiquetas") +
            " · " +
            pageCount +
            (pageCount === 1 ? " folha" : " folhas") +
            (pend ? " · " + pend + " aguardando posição" : "");
        sheetsEl.append(total);
    }

    function mmFromEvent(sheet, e) {
        const r = sheet.getBoundingClientRect();
        let x = Math.round(((e.clientX - r.left) / r.width) * SHEET_W - LBL_W / 2);
        let y = Math.round(((e.clientY - r.top) / r.height) * SHEET_H - LBL_H / 2);
        x = Math.max(0, Math.min(SHEET_W - LBL_W, x));
        y = Math.max(0, Math.min(SHEET_H - LBL_H, y));
        return [x, y];
    }

    function enableDrag(el, entry) {
        el.addEventListener("pointerdown", (e) => {
            if (e.target.closest(".sl-remove") || e.button !== 0) return;
            e.preventDefault();
            const startPage = +el.closest(".sheet").dataset.page;
            const startMM = entry.mm.slice();
            // entry.mm is the very array stored in state.custom, so it is mutated in
            // place below; reassigning it would only update the throwaway entry object.
            const rec = () => {
                const pg = state.custom.find((p) => p.some((q) => q.id === entry.id));
                return pg && pg.find((q) => q.id === entry.id);
            };
            let curSheet = el.closest(".sheet");
            let curPage = startPage;
            el.setPointerCapture(e.pointerId);
            el.classList.add("dragging");
            el.style.pointerEvents = "none";

            const move = (ev) => {
                const over = document.elementFromPoint(ev.clientX, ev.clientY);
                const target = over && over.closest(".sheet");
                if (target && target !== curSheet) {
                    curSheet = target;
                    curPage = +target.dataset.page;
                    target.append(el);
                }
                const r = curSheet.getBoundingClientRect();
                let x = Math.round(((ev.clientX - r.left) / r.width) * SHEET_W - LBL_W / 2);
                let y = Math.round(((ev.clientY - r.top) / r.height) * SHEET_H - LBL_H / 2);
                x = Math.max(0, Math.min(SHEET_W - LBL_W, x));
                y = Math.max(0, Math.min(SHEET_H - LBL_H, y));
                el.style.left = (x / SHEET_W) * 100 + "%";
                el.style.top = (y / SHEET_H) * 100 + "%";
                entry.mm[0] = x;
                entry.mm[1] = y;
            };
            const up = (ev) => {
                el.removeEventListener("pointermove", move);
                el.removeEventListener("pointerup", up);
                el.removeEventListener("pointercancel", up);
                el.classList.remove("dragging");
                el.style.pointerEvents = "";
                if (collides(curPage, entry.id, entry.mm)) {
                    // revert
                    const r = rec();
                    if (r) r.mm = startMM;
                    status.className = "";
                    status.textContent = "Não é possível sobrepor etiquetas. A etiqueta voltou à posição anterior.";
                    save();
                    renderMontage();
                    return;
                }
                // move record to the current page if it changed
                const from = state.custom.findIndex((pg) => pg.some((p) => p.id === entry.id));
                if (from >= 0 && from !== curPage) {
                    const moved = state.custom[from].find((p) => p.id === entry.id);
                    state.custom[from] = state.custom[from].filter((p) => p.id !== entry.id);
                    state.custom[curPage] = state.custom[curPage] || [];
                    state.custom[curPage].push(moved);
                }
                save();
                renderMontage();
            };
            el.addEventListener("pointermove", move);
            el.addEventListener("pointerup", up);
            el.addEventListener("pointercancel", up);
        });
    }

    templateSel.addEventListener("change", () => {
        const prevMode = state.mode;
        state.mode = templateSel.value;
        if (state.mode === "custom" && !state.customInit && state.labels.length) {
            // start the custom arrangement from the template that was selected before
            const entries = autoPlacement(prevMode);
            const pages = [];
            for (const e of entries) {
                pages[e.page] = pages[e.page] || [];
                pages[e.page].push({id: e.id, mm: e.mm});
            }
            state.custom = pages.length ? pages : [[]];
            state.customInit = true;
        }
        if (state.mode === "custom" && !state.custom.length) state.custom = [[]];
        save();
        renderMontage();
    });

    addSheetBtn.addEventListener("click", () => {
        state.custom.push([]);
        save();
        renderMontage();
    });

    /* ------------------------------------------------------------------ */
    /* Final PDF                                                           */
    /* ------------------------------------------------------------------ */

    function downloadPDF(bytes, filename) {
        const url = URL.createObjectURL(new Blob([bytes], {type: "application/pdf"}));
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // One A4 sheet with the 2 x 2 grid of A6 labels and no text in any field.
    const BLANK_SLOTS = TEMPLATES["4"];

    blankLink.addEventListener("click", (e) => {
        // Template still loading: let the browser follow the href as a fallback.
        if (!template || !config || !artStr) return;
        e.preventDefault();
        try {
            const page = BLANK_SLOTS.map(([cx, cy]) => {
                const pt = mmToPt([cx * LBL_W, cy * LBL_H]);
                return {v: {}, x: pt.x, y: pt.y};
            });
            downloadPDF(
                FormPDF.buildSheetPDF(template, artStr, config, [page]),
                "Formularios_A4_" + BLANK_SLOTS.length + "x_A6_em_branco.pdf",
            );
            status.className = "ok";
            status.textContent =
                "Folha em branco gerada com " +
                BLANK_SLOTS.length +
                " formulários A6. Imprima em A4, escala 100% ou tamanho real.";
        } catch (err) {
            status.className = "";
            status.textContent =
                err.message || "Não foi possível gerar a folha em branco. Tente novamente.";
        }
    });

    downloadSheet.addEventListener("click", () => {
        if (!state.labels.length) {
            status.className = "";
            status.textContent =
                'Adicione ao menos uma etiqueta antes de gerar o PDF. Preencha o formulário e clique em "Adicionar etiqueta à folha".';
            document.getElementById("destinatario").focus();
            return;
        }
        if (state.mode === "custom") {
            const pend = unplacedIds().length;
            if (pend) {
                status.className = "";
                status.textContent =
                    "Há " + pend + " etiqueta(s) sem posição. Arraste-as para a folha antes de gerar o PDF.";
                return;
            }
        }
        if (!template || !config || !artStr) {
            status.className = "";
            status.textContent = "Modelo ainda carregando. Tente novamente em instantes.";
            return;
        }
        downloadSheet.disabled = true;
        try {
            const labels = state.labels;
            const entries = placements();
            const byLabel = new Map(labels.map((l) => [l.id, l]));
            const pageCount =
                state.mode === "custom"
                    ? state.custom.length
                    : Math.max(
                        1,
                        Math.ceil(
                            labels.length / (TEMPLATES[state.mode] || TEMPLATES["4"]).length,
                        ),
                    );
            const all = [];
            for (let p = 0; p < pageCount; p++) all.push([]);
            for (const e of entries) {
                const label = byLabel.get(e.id);
                if (!label) continue;
                const pt = mmToPt(e.mm);
                (all[e.page] || all[0]).push({v: label.v, x: pt.x, y: pt.y});
            }
            // An empty sheet would come out as a blank A4 page in the PDF.
            const pages = all.filter((pl) => pl.length);
            if (!pages.length) throw new Error("Nenhuma etiqueta posicionada para gerar o PDF.");
            downloadPDF(
                FormPDF.buildSheetPDF(template, artStr, config, pages),
                "Etiquetas_A4_" +
                labels.length +
                "x_A6" +
                (pages.length > 1 ? "_" + pages.length + "folhas" : "") +
                ".pdf",
            );
            status.className = "ok";
            status.textContent =
                "PDF montado com " +
                labels.length +
                (labels.length === 1 ? " etiqueta" : " etiquetas") +
                " em " +
                pages.length +
                (pages.length === 1 ? " folha." : " folhas.") +
                " Confira o arquivo antes de imprimir.";
        } catch (err) {
            status.className = "";
            status.textContent = err.message || "Não foi possível gerar o PDF. Tente novamente.";
        } finally {
            downloadSheet.disabled = false;
        }
    });

    let resizeTimer;
    window.addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(renderMontage, 150);
    });

    /* ------------------------------------------------------------------ */
    /* Asset loading                                                       */

    /* ------------------------------------------------------------------ */

    function base64ToBytes(b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
    }

    function base64ToBinaryString(b64) {
        return atob(b64);
    }

    function u8ToBin(u8) {
        let s = "";
        for (let i = 0; i < u8.length; i += 8192)
            s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
        return s;
    }

// Extracts the label artwork from object 18 of the base PDF and moves it to the origin.
    async function extractArt(raw) {
        const bin = u8ToBin(raw);
        const m = bin.indexOf("18 0 obj");
        if (m < 0) throw new Error("Arte da etiqueta não encontrada no modelo.");
        const li = bin.indexOf("/Length ", m);
        const nEnd = bin.indexOf("/Filter", li);
        const len = parseInt(bin.slice(li + 8, nEnd), 10);
        const st = bin.indexOf("stream\n", nEnd) + 7;
        const comp = Uint8Array.from(bin.slice(st, st + len), (c) => c.charCodeAt(0));
        const ds = new DecompressionStream("deflate");
        const writer = ds.writable.getWriter();
        writer.write(comp);
        writer.close();
        const out = new Uint8Array(await new Response(ds.readable).arrayBuffer());
        let art = u8ToBin(out);
        art = art.replace(
            "1 0 0 1 0.00000000 422.36220472 cm",
            "1 0 0 1 0.00000000 0.00000000 cm",
            1,
        );
        if (art.indexOf("1 0 0 1 0.00000000 0.00000000 cm") < 0)
            throw new Error("Arte da etiqueta em formato inesperado.");
        return art;
    }

    async function load() {
        if (typeof FormAssets !== "undefined") {
            template = base64ToBytes(FormAssets.pdf);
            config = FormAssets.config;
            artStr = base64ToBinaryString(FormAssets.art);
        } else {
            const [pdfResponse, configResponse] = await Promise.all([
                fetch("assets/formulario-base.pdf"),
                fetch("assets/formulario-config.json"),
            ]);
            if (!pdfResponse.ok || !configResponse.ok) {
                throw new Error("Não foi possível carregar o modelo do formulário.");
            }
            template = new Uint8Array(await pdfResponse.arrayBuffer());
            config = await configResponse.json();
            artStr = await extractArt(template);
        }
        showPreview();
        renderMontage();
    }

    restore();
    load().catch((e) => {
        status.textContent = e.message || "Não foi possível carregar o modelo do formulário.";
    });
});
