/* Roster import for the facilitator view: reads a group-assignment list from a CSV/text file, an Excel (.xlsx) sheet,
   a PowerPoint (.pptx) slide table or a PDF of that slide, and returns [group number, name] pairs.
   Everything runs in the browser. The Excel/PowerPoint reader (JSZip) and PDF reader (pdf.js) load from /vendor only when needed. */
(function (root) {
  const LABEL = /^\s*(?:group|team|table)\s*(?:#|no\.?|number)?\s*(\d{1,2})\s*(?:[:.\-–—]\s*)?([\s\S]*)$/i;
  const NUM = /^\s*#?\s*(\d{1,2})\s*$/;
  const HEAD = /^(names?|participants?|members?|team members?|people|group|groups|team|#|no\.?|number|group #|group number)$/i;
  const clean = (n) => String(n || "").replace(/^[\s•·*\-–—]+/, "").replace(/^\d+[.)]\s+/, "").replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim();
  const splitNames = (t) => String(t || "").split(/\r?\n|;|•|·|\t|,/).map(clean).filter((n) => n && !HEAD.test(n) && !/^\d{1,2}$/.test(n));
  const labelOf = (t) => { const m = String(t || "").match(LABEL); return m ? { no: parseInt(m[1], 10), rest: m[2] } : null; };
  const numOf = (t) => { const m = String(t || "").match(NUM); return m ? parseInt(m[1], 10) : null; };
  const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

  /* rows: array of rows; a row is an array of cell strings or {t, c} (text, column position) */
  function parseRows(rows) {
    rows = rows.map((r) => r.map((c, i) => (typeof c === "string" ? { t: c, c: i } : { t: c.t, c: c.c == null ? i : c.c })).filter((c) => String(c.t || "").trim()));
    const out = []; let cur = null, headers = null;
    const push = (no, text) => splitNames(text).forEach((n) => out.push([no, n]));
    for (const row of rows) {
      if (!row.length) continue;
      const heads = row.filter((c) => { const l = labelOf(c.t); return l && !clean(l.rest); });
      if (heads.length === row.length && (heads.length >= 2 || headers)) { headers = heads.map((c) => ({ no: labelOf(c.t).no, c: c.c })); cur = null; continue; }   /* a header row of "Group 1 | Group 2 | …": names sit below, one column per group */
      if (headers) {
        row.forEach((c) => { let best = headers[0]; headers.forEach((h) => { if (Math.abs(h.c - c.c) < Math.abs(best.c - c.c)) best = h; }); push(best.no, c.t); });
        continue;
      }
      const first = row[0], last = row[row.length - 1], fl = labelOf(first.t);
      if (!fl && row.length >= 2 && numOf(last.t) != null && numOf(first.t) == null) {   /* "Name, 3" */
        const name = clean(row.slice(0, -1).map((c) => c.t).join(" ")); if (name) out.push([numOf(last.t), name]); continue;
      }
      if (fl) { cur = fl.no; push(cur, fl.rest); row.slice(1).forEach((c) => push(cur, c.t)); continue; }
      if (numOf(first.t) != null && (row.length === 1 || row.slice(1).some((c) => numOf(c.t) == null))) { cur = numOf(first.t); row.slice(1).forEach((c) => push(cur, c.t)); continue; }   /* "1 | Alice | Bob" */
      if (cur != null) row.forEach((c) => push(cur, c.t));   /* more names in the same group's cell */
    }
    const seen = new Set(), pairs = []; let dupes = 0;
    for (const [no, name] of out) { const k = norm(name); if (!k) continue; if (seen.has(k)) { dupes++; continue; } seen.add(k); pairs.push([no, name]); }
    return { pairs, dupes };
  }

  function parseCsv(text) {
    const rows = []; let row = [], cell = "", q = false;
    const delim = (text.split("\n", 1)[0].match(/\t/g) || []).length ? "\t" : (text.split("\n", 1)[0].match(/;/g) || []).length > (text.split("\n", 1)[0].match(/,/g) || []).length ? ";" : ",";
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows;
  }
  const fromText = (text) => parseRows(parseCsv(text.replace(/\|/g, ",")));   /* also reads pasted "Group 3: A, B, C" lines and "Name, 3" lines */

  const loaded = {};
  function loadScript(src) {
    return loaded[src] || (loaded[src] = new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Couldn’t load the file reader. Check your connection and try again.")); document.head.append(s); }));
  }
  const zipOf = async (buf) => { await loadScript("vendor/jszip.min.js"); return root.JSZip.loadAsync(buf); };
  const xml = (s) => new DOMParser().parseFromString(s, "application/xml");
  const byNum = (a, b) => parseInt(a.match(/(\d+)\.xml$/)[1], 10) - parseInt(b.match(/(\d+)\.xml$/)[1], 10);

  async function fromXlsx(buf) {
    const z = await zipOf(buf);
    const shared = [];
    if (z.file("xl/sharedStrings.xml")) xml(await z.file("xl/sharedStrings.xml").async("string")).querySelectorAll("si").forEach((si) => shared.push([...si.getElementsByTagName("t")].map((t) => t.textContent).join("")));
    const rows = [];
    for (const name of Object.keys(z.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(byNum)) {
      xml(await z.file(name).async("string")).querySelectorAll("row").forEach((r) => {
        const cells = [];
        r.querySelectorAll("c").forEach((c) => {
          const ref = (c.getAttribute("r") || "").match(/^([A-Z]+)/); let col = cells.length;
          if (ref) { col = 0; for (const ch of ref[1]) col = col * 26 + ch.charCodeAt(0) - 64; col--; }
          const t = c.getAttribute("t"), v = c.querySelector("v");
          let txt = t === "s" && v ? shared[parseInt(v.textContent, 10)] : t === "inlineStr" ? [...c.getElementsByTagName("t")].map((x) => x.textContent).join("") : v ? v.textContent : "";
          cells.push({ t: txt || "", c: col });
        });
        rows.push(cells);
      });
    }
    return parseRows(rows);
  }

  async function fromPptx(buf) {
    const z = await zipOf(buf);
    const slides = Object.keys(z.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNum);
    const paraText = (p) => { let s = ""; p.querySelectorAll("*").forEach((n) => { if (n.localName === "t") s += n.textContent; else if (n.localName === "br") s += "\n"; }); return s; };
    const rows = [], lines = [];
    for (const name of slides) {
      const doc = xml(await z.file(name).async("string"));
      doc.querySelectorAll("tbl").forEach((tbl) => tbl.querySelectorAll("tr").forEach((tr) => {
        const cells = []; let i = 0;
        [...tr.children].filter((n) => n.localName === "tc").forEach((tc) => { cells.push({ t: [...tc.querySelectorAll("p")].map(paraText).join("\n"), c: i++ }); });
        rows.push(cells);
      }));
      doc.querySelectorAll("p").forEach((p) => { if (!p.closest("tbl")) lines.push(paraText(p)); });
    }
    const r = parseRows(rows);
    return r.pairs.length ? r : parseRows(lines.map((l) => [l]));   /* no table found: read "Group 3: A, B" text boxes */
  }

  async function fromPdf(buf) {
    await loadScript("vendor/pdf.min.js");
    const lib = root.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
    const pdf = await lib.getDocument({ data: new Uint8Array(buf) }).promise, rows = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const items = (await (await pdf.getPage(p)).getTextContent()).items.filter((i) => String(i.str).trim())
        .map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.height) || Math.abs(i.transform[3]) || 10 }));
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines = [];
      items.forEach((it) => { const l = lines.find((L) => Math.abs(L.y - it.y) <= Math.max(3, it.h * 0.4)); if (l) l.items.push(it); else lines.push({ y: it.y, items: [it] }); });
      lines.sort((a, b) => b.y - a.y).forEach((L) => {
        L.items.sort((a, b) => a.x - b.x);
        const cells = []; let prevEnd = null;
        L.items.forEach((it) => {
          const last = cells[cells.length - 1];
          if (last && prevEnd != null && it.x - prevEnd < Math.max(it.h * 1.6, 9)) last.t += (it.x - prevEnd > it.h * 0.15 && !/^\s|\s$/.test(last.t.slice(-1) + it.s[0]) ? " " : "") + it.s; else cells.push({ t: it.s, c: it.x });
          prevEnd = it.x + it.w;
        });
        rows.push(cells.map((c) => ({ t: c.t.replace(/\s+/g, " ").trim(), c: c.c })));
      });
    }
    return parseRows(rows);
  }

  async function fromFile(file) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (["csv", "tsv", "txt", "text"].includes(ext)) return fromText(await file.text());
    const buf = await file.arrayBuffer();
    if (ext === "xlsx") return fromXlsx(buf);
    if (ext === "pptx") return fromPptx(buf);
    if (ext === "pdf") return fromPdf(buf);
    if (ext === "xls" || ext === "ppt") throw new Error("That is an older file format. Save it as .xlsx / .pptx, or as a PDF, and upload that.");
    throw new Error("Upload a CSV, Excel (.xlsx), PowerPoint (.pptx) or PDF file.");
  }
  root.RosterImport = { parseRows, fromText, fromFile };
  if (typeof module !== "undefined") module.exports = root.RosterImport;
})(typeof window !== "undefined" ? window : globalThis);
