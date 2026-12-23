/* Document checker. Reads a PDF or .docx inside the browser, then tests its figures three ways: does its own arithmetic add up,
   does it agree with itself, and does it agree with the desk's sourced data. Nothing leaves the page.
   readDoc(file) gives lines [{p, t, cells}], checkDoc(lines, ctx) gives {found, open}: found = [{st, p, t, x, s}], open = sentences with figures nobody checked. */

/* ---------- reading ---------- */
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/";
let pdfjs = null;
async function loadPdf() {
  if (!pdfjs) { const [lib, worker] = await Promise.all([import(PDFJS + "pdf.min.mjs"), import(PDFJS + "pdf.worker.min.mjs")]); globalThis.pdfjsWorker = worker; pdfjs = lib; } /* the worker runs on the page itself: cross-site workers are not allowed */
  return pdfjs;
}
const MAXPAGES = 80;
export async function readDoc(file, say = () => {}) {
  const buf = await file.arrayBuffer(), head = new Uint8Array(buf.slice(0, 5)), sig = String.fromCharCode(...head);
  if (sig.startsWith("%PDF")) return readPdf(buf, say);
  if (sig.startsWith("PK")) return readDocx(buf);
  if (head[0] === 0xD0 && head[1] === 0xCF) throw new Error("old-doc");
  throw new Error("type");
}
async function readPdf(buf, say) {
  const lib = await loadPdf().catch(() => { throw new Error("no-reader"); });
  let doc; try { doc = await lib.getDocument({data: buf, isEvalSupported: false, useSystemFonts: true, verbosity: 0}).promise; } catch (e) { throw new Error(e?.name === "PasswordException" ? "locked" : "broken"); }
  const lines = [], n = Math.min(doc.numPages, MAXPAGES);
  for (let p = 1; p <= n; p++) { say(p, n); const page = await doc.getPage(p), c = await page.getTextContent(); lines.push(...layout(c.items, p)); page.cleanup(); }
  const pages = doc.numPages; doc.destroy(); return {lines, pages, read: n};
}
/* words on one height make a line; a wide gap starts a new cell */
export function layout(items, p) {
  const W = items.filter(i => i.str?.trim()).map(i => ({s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || Math.abs(i.transform[0]) || 10})), rows = [];
  for (const w of W.sort((a, b) => b.y - a.y || a.x - b.x)) { const r = rows.find(r => Math.abs(r.y - w.y) < Math.min(r.h, w.h) * .45); if (r) r.w.push(w); else rows.push({y: w.y, h: w.h, w: [w]}); }
  return rows.map(r => {
    const cells = []; let end = null;
    for (const w of r.w.sort((a, b) => a.x - b.x)) { const gap = end === null ? Infinity : w.x - end, c = cells.at(-1); if (!c || gap > r.h * 1.1) cells.push({t: w.s, a: w.x, b: w.x + w.w}); else { c.t += (gap > r.h * .15 && !/\s$/.test(c.t) && !/^\s/.test(w.s) ? " " : "") + w.s; c.b = w.x + w.w; } end = w.x + w.w; }
    cells.forEach(c => { c.t = c.t.replace(/\s+/g, " ").trim(); }); return {p, y: r.y, h: r.h, t: cells.map(c => c.t).join(" "), cells: cells.filter(c => c.t)};
  });
}
async function unzip(buf, wanted) {
  const v = new DataView(buf), out = {}; let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error("broken");
  for (let i = 0, o = v.getUint32(e + 16, true), n = v.getUint16(e + 10, true); i < n && v.getUint32(o, true) === 0x02014b50; i++) {
    const how = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true), full = v.getUint32(o + 24, true), ln = v.getUint16(o + 28, true), at = v.getUint32(o + 42, true), name = new TextDecoder().decode(new Uint8Array(buf, o + 46, ln));
    if (wanted.test(name)) { if (full > 6e7) throw new Error("big"); const s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = new Uint8Array(buf, s, size); out[name] = how ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() : new TextDecoder().decode(raw); }
    o += 46 + ln + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return out;
}
async function readDocx(buf) {
  const files = await unzip(buf, /^word\/(document|footnotes|header\d*|footer\d*)\.xml$/), main = files["word/document.xml"]; if (!main) throw new Error("not-word");
  const lines = [], kids = (n, t) => [...n.children].filter(c => c.localName === t), text = n => [...n.getElementsByTagName("*")].map(x => x.localName === "t" ? x.textContent : x.localName === "tab" && x.parentNode.localName === "r" ? "\t" : x.localName === "br" || x.localName === "cr" ? "\n" : "").join("");
  const walk = n => { for (const c of n.children) {
    if (c.localName === "p") text(c).split("\n").forEach(t => { const cells = t.split(/\t+/).map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean); if (cells.length) lines.push({p: 0, end: true, t: cells.join(" "), cells: cells.map((s, i) => ({t: s, a: i, b: i}))}); });
    else if (c.localName === "tbl") { for (const r of kids(c, "tr")) { let i = 0; const cells = kids(r, "tc").map(tc => { const span = +(tc.getElementsByTagNameNS("*", "gridSpan")[0]?.getAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "val") || 1), a = i; i += span; return {t: kids(tc, "p").map(text).join(" ").replace(/\s+/g, " ").trim(), a, b: i - 1}; }).filter(x => x.t); if (cells.length) lines.push({p: 0, end: true, row: true, t: cells.map(x => x.t).join(" "), cells}); } }
    else if (["sdt", "sdtContent", "ins", "customXml", "smartTag"].includes(c.localName)) walk(c); } };
  for (const [name, xml] of Object.entries(files).sort(([a]) => a === "word/document.xml" ? -1 : 1)) { const d = new DOMParser().parseFromString(xml, "application/xml"), root = d.documentElement; if (name.includes("document")) walk(kids(root, "body")[0] || root); else walk(name.includes("footnotes") ? {children: [...root.children].flatMap(f => [...f.children])} : root); }
  return {lines, pages: 0, read: 0};
}

/* ---------- numbers ---------- */
const SCALE = {thousand: 1e3, k: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, crore: 1e7, crores: 1e7, cr: 1e7, million: 1e6, mn: 1e6, m: 1e6, billion: 1e9, bn: 1e9, b: 1e9, trillion: 1e12, trn: 1e12};
const CUR = {"$": "USD", "us$": "USD", usd: "USD", "₹": "INR", rs: "INR", "rs.": "INR", inr: "INR", "€": "EUR", eur: "EUR", "£": "GBP", gbp: "GBP"};
const NUM = /(US\$|USD|\$|₹|INR|Rs\.?|€|EUR|£|GBP)?\s?((?<![\d.,A-Za-z/-])\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|(?<![\d.,A-Za-z/-])\d+(?:\.\d+)?)(?![\d]|[.,/-]\d)\s?(thousand|k\b|lakhs?|lacs?|crores?|cr\b|million|mn\b|m\b|billion|bn\b|trillion|trn\b)?\s?(%|per ?cent\b|percent\b|percentage points\b|tonnes?\b|metric tons?\b|metric tonnes?\b|tons?\b|MTS?\b|mt\b|kgs?\b|kilograms?\b|quintals?\b|qtls?\b|hectares?\b|ha\b|bags?\b|cartons?\b|cents?\b|¢|US¢|(?:US ?)?dollars?\b|USD\b|INR\b|rupees?\b)?/gi;
const PER = /^\s*(?:(?:FOB|CIF|CFR|C&F|FAS|CNF)\s*)?(?:\/|per|a|an)\s*(metric tonnes?|metric tons?|tonnes?|tons?|mts?|t|kgs?|kilograms?|quintals?|qtls?|(?:20|40)?\s?-?(?:ft|foot|')?\s?(?:containers?|box(?:es)?|feu|teu|ft|foot)|containers?|box|day|dollar|usd|us\$|\$|lb|pound)(?![a-z])/i;
const TONS = {t: 1, q: .1, kg: .001};
const unitOf = u => !u ? "" : /^(kgs?|kilogram)/i.test(u) ? "kg" : /^(q)/i.test(u) ? "q" : /^(metric|tonne|tons?$|mts?$|t$)/i.test(u) ? "t" : /day/i.test(u) ? "day" : /dollar|usd|\$/i.test(u) ? "usd" : /lb|pound/i.test(u) ? "lb" : "box";
/* every figure in a text, with what it measures: price (per tonne), box, money, t, pct, cents, fx, day, area, plain */
export function figures(text, hint = "") {
  const out = [];
  for (const m of text.matchAll(NUM)) {
    if (!m[2]) continue; const at = m.index + m[0].indexOf(m[2]), raw = +m[2].replace(/,/g, ""); if (!isFinite(raw)) continue;
    let u = (m[4] || "").toLowerCase(), scale = SCALE[(m[3] || "").toLowerCase()] || 1, cur = CUR[(m[1] || "").toLowerCase()] || (/dollar|usd/.test(u) ? "USD" : /rupee|inr/.test(u) ? "INR" : ""), kind = "plain", v = raw * scale;
    const after = text.slice(m.index + m[0].length), before = text.slice(Math.max(0, m.index - 24), m.index), per = PER.exec(after), pu = per ? unitOf(per[1]) : "";
    if (!cur && hint) cur = /\$|usd|dollar/i.test(hint) ? "USD" : /₹|inr|rs\b|rupee/i.test(hint) ? "INR" : "";
    const hp = hint && /(?:\/|per)\s*(tonne|ton|mt|t|kg|quintal|qtl)\b/i.exec(hint), dec = (m[2].split(".")[1] || "").length, half = .5 * 10 ** -dec * scale;
    if (u === "mt" && m[4] === "mt" && raw < 1000 && scale === 1 && !m[2].includes(",") && dec) v *= 1e6; /* "1.54 mt" in the Indian press is million tonnes */
    if (/%|cent$|percent|points/.test(u) && !/cents|^cent$/.test(u)) kind = "pct"; else if (!u && !cur && /%|per cent|growth|change/i.test(hint)) kind = "pct";
    else if (/cents?$|¢/.test(u)) kind = pu === "lb" ? "cents" : "plain";
    else if (pu === "day") kind = "day"; else if (pu === "usd" && cur !== "USD") kind = "fx";
    else if (cur && (TONS[pu] || (!per && hp))) { v /= TONS[pu || unitOf(hp[1])]; kind = "price"; } else if (cur && pu === "box") kind = "box"; else if (cur) kind = "money";
    else if (/^(tonne|ton|metric|mt)/.test(u)) kind = "t"; else if (/^kg|^kilo/.test(u)) { v /= 1000; kind = "t"; } else if (/^q/.test(u)) { v /= 10; kind = "t"; } else if (/^h/.test(u)) kind = "area";
    if (kind === "plain" && !u && /(?:usd\s*\/\s*inr|dollar[- ]rupee|exchange rate|rupee)\D{0,24}$/i.test(before) && raw > 40 && raw < 200) kind = "fx";
    if (kind === "money" && cur === "INR" && /(?:usd|us\$|\$)\s?1?\s*=\s*$|1 (?:usd|us dollar) ?(?:=|is|equals)\s*$/i.test(before)) kind = "fx";
    out.push({v, raw, half: kind === "price" ? half / TONS[pu || unitOf(hp?.[1]) || "t"] : half, cur, kind, scale, at, s: m[0].trim(), dec, u});
  }
  return out;
}
const fmt = v => Math.abs(v) >= 1e9 ? (v / 1e9).toLocaleString("en-US", {maximumFractionDigits: 2}) + " billion" : v.toLocaleString("en-US", {maximumFractionDigits: 2});
const plainNum = s => { const t = String(s).trim().replace(/^(US\$|USD|\$|₹|INR|Rs\.?|€|EUR|£|GBP)\s*/i, "").replace(/\s*(US\$|USD|INR|\/-|MTS?|tonnes?|kgs?|bags?|%)$/i, "").trim(), neg = /^\(.*\)$|^-/.test(t), n = t.replace(/[(),\s-]/g, ""); return /^\d+(\.\d+)?$/.test(n) ? {v: (neg ? -1 : 1) * n, dec: (n.split(".")[1] || "").length, pct: /%$/.test(String(s).trim())} : null; };

/* ---------- dates ---------- */
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], MWORD = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)", DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export function dates(t) {
  const out = [], add = (m, y, mo, d) => { y = +y < 100 ? 2000 + +y : +y; const x = new Date(Date.UTC(y, mo - 1, +d)), ok = mo >= 1 && mo <= 12 && x.getUTCDate() === +d && x.getUTCMonth() === mo - 1; if (y > 1990 && y < 2100) out.push({s: m[0], at: m.index, ok, iso: ok ? x.toISOString().slice(0, 10) : "", day: ok ? x.getUTCDay() : -1}); };
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(?:of\\s+)?${MWORD}\\.?,?[\\s-]+(\\d{4}|\\d{2})\\b`, "gi"))) add(m, m[3], MON.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, m[1]);
  for (const m of t.matchAll(new RegExp(`\\b${MWORD}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"))) add(m, m[3], MON.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, m[2]);
  for (const m of t.matchAll(/\b(\d{4})-(\d\d)-(\d\d)\b/g)) add(m, m[1], +m[2], m[3]);
  for (const m of t.matchAll(/\b(\d{1,2})([/.-])(\d{1,2})\2(\d{4})\b/g)) if (+m[3] <= 12) add(m, m[4], +m[3], m[1]);
  return out.sort((a, b) => a.at - b.at);
}
const showDay = iso => new Date(iso + "T00:00Z").toLocaleDateString("en-GB", {day: "numeric", month: "long", year: "numeric", timeZone: "UTC"});
const period = t => ({fy: [...t.matchAll(/\bFY\s?-?(?:20)?(\d\d)(?:\s?[-–/]\s?(\d\d))?\b/gi)].map(m => +(m[2] || m[1])).concat([...t.matchAll(/\b20(\d\d)\s?[-–/]\s?(?:20)?(\d\d)\b/g)].filter(m => +m[2] === +m[1] + 1).map(m => +m[2])), y: [...t.matchAll(/\b(20[0-4]\d)\b(?!\s?[-–/]\s?\d\d\b)/g)].map(m => +m[1]), m: [...t.matchAll(new RegExp(`\\b${MWORD}\\b`, "gi"))].filter(m => m[0] !== "may" && m[0] !== "mar").map(m => MON.indexOf(m[0].slice(0, 3).toLowerCase()) + 1)});

/* ---------- 1 and 2: the document against itself ---------- */
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" "), TENS = "- - twenty thirty forty fifty sixty seventy eighty ninety".split(" "), BIG = {hundred: 100, thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, million: 1e6, crore: 1e7, crores: 1e7, billion: 1e9};
export function wordsToNumber(s) {
  let total = 0, cur = 0, n = 0; for (const w of s.toLowerCase().replace(/[^a-z ]+/g, " ").split(/\s+/).filter(Boolean)) { if (w === "and" || w === "only") continue; const o = ONES.indexOf(w), t = TENS.indexOf(w); if (o >= 0) { cur += o; n++; } else if (t > 1) { cur += t * 10; n++; } else if (BIG[w]) { n++; if (w === "hundred") cur = (cur || 1) * 100; else { total += (cur || 1) * BIG[w]; cur = 0; } } else return null; }
  return n ? total + cur : null;
}
const gstOk = s => { const A = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"; let sum = 0; for (let i = 0; i < 14; i++) { const p = A.indexOf(s[i]) * (i % 2 + 1); sum += Math.floor(p / 36) + p % 36; } return A[(36 - sum % 36) % 36] === s[14]; };
const boxOk = s => { let sum = 0; for (let i = 0; i < 10; i++) { let v = i < 4 ? 10 + s.charCodeAt(i) - 65 : +s[i]; if (i < 4) v += Math.floor((v - 1) / 10); sum += v * 2 ** i; } return sum % 11 % 10 === +s[10]; };
const near = (a, b, tol) => Math.abs(a - b) <= tol + 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const QTY = /\b(qty|quantity|tonnes?|tons?|mts?|kgs?|weight|bags|cartons|units|nos|pcs|volume)\b/i, RATE = /\b(rate|price|per (?:mt|tonne|ton|kg|unit|bag|quintal|container|box))\b|\/\s?(?:mt|tonne|ton|kg|t|bag|unit)\b/i, AMT = /\b(amount|value|total|cost)\b/i, TOTAL = /^\W*(sub-?\s?total|grand total|net total|total)\b(?!\s*(?:weight per|no\.? of pages))/i, SHARE = /%|per ?cent|share|growth|change/i;

function tables(lines) {
  const out = []; let cur = null, gap = 0;
  for (const l of lines) {
    if (l.cells.length >= 2) { if (!cur || cur.p !== l.p && l.p) { cur = {p: l.p, rows: []}; out.push(cur); } cur.rows.push(l); gap = 0; }
    else if (cur) { if (l.row || ++gap <= 1) cur.rows.push(l); else cur = null; }
  }
  return out.map(t => {
    const hi = t.rows.findIndex(r => r.cells.length >= 2 && r.cells.filter(c => !plainNum(c.t) && !/\d{3}/.test(c.t)).length === r.cells.length && t.rows.slice(t.rows.indexOf(r) + 1).some(x => x.cells.some(c => plainNum(c.t)))); if (hi < 0) return {...t, head: null, body: t.rows};
    const head = t.rows[hi].cells, near2 = c => head.map((h, i) => { const over = Math.min(h.b, c.b) - Math.max(h.a, c.a); return {i, d: over >= 0 ? -over * .001 : -over, m: Math.abs(h.a + h.b - c.a - c.b)}; }).sort((a, b) => a.d - b.d || a.m - b.m)[0].i;
    return {...t, head: head.map(h => h.t), body: t.rows.slice(hi + 1).map(r => ({...r, col: r.cells.reduce((o, c) => { const i = near2(c); if (o[i] === undefined) o[i] = c.t; else o[i] += " " + c.t; return o; }, {})}))};
  }).filter(t => t.rows.filter(r => r.cells.some(c => plainNum(c.t))).length);
}

function inside(lines, tabs, add, used) {
  /* rows: quantity times rate gives the amount; totals add up */
  for (const t of tabs) {
    if (!t.head) continue;
    const H = t.head, amt = H.map((h, i) => AMT.test(h) && !RATE.test(h) && !SHARE.test(h) ? i : -1).filter(i => i >= 0), rate = H.map((h, i) => RATE.test(h) ? i : -1).filter(i => i >= 0), qty = H.map((h, i) => QTY.test(h) && !RATE.test(h) && !amt.includes(i) ? i : -1).filter(i => i >= 0);
    const sums = {}; let rows = 0;
    for (const r of t.body) {
      if (!r.col) continue; const label = Object.values(r.col).find(c => !plainNum(c)) || "", N = Object.fromEntries(Object.entries(r.col).map(([i, c]) => [i, plainNum(c)]).filter(([, n]) => n)), isTotal = TOTAL.test(r.t);
      if (!isTotal && amt.length && rate.length && qty.length) {
        const a = N[amt.at(-1)], p = N[rate[0]], qs = qty.map(i => N[i]).filter(Boolean);
        if (a && p && qs.length) { let best = null; for (const q of qs) for (const f of [1, 1000, .001, 10, .1, .01, 100]) { const v = q.v * p.v * f, d = Math.abs(v - a.v), tol = .5 * 10 ** -a.dec + .5 * 10 ** -p.dec * q.v * f + .5 * 10 ** -q.dec * p.v * f, hit = d <= Math.min(tol, Math.max(1, Math.abs(a.v) * .002)); if (!best || hit && !best.hit || hit === best.hit && d < best.d) best = {hit, d, v, q, f}; }
          if (best.hit) { add("ok", r.p, r.t, `${fmt(best.q.v)} times ${fmt(p.v)} is ${fmt(best.v)}, as the row says.`); used.add(r.t); } else if (a.v && Math.abs(Math.log10(best.v / a.v)) < .7) { add("bad", r.p, r.t, `${fmt(best.q.v)} times ${fmt(p.v)} is ${fmt(best.v)}, but the row says ${fmt(a.v)}.`); used.add(r.t); } }
      }
      if (isTotal) {
        for (const [i, n] of Object.entries(N)) { const s = sums[i]; if (!s || !s.n || rate.includes(+i) || SHARE.test(H[i]) || n.pct) continue; const tol = .5 * 10 ** -n.dec + s.tol; if (near(s.v, n.v, tol)) add("ok", r.p, r.t, `${H[i]}: the ${s.n === 1 ? "row above comes" : `${s.n} rows above come`} to ${fmt(s.v)}, as stated.`); else add("bad", r.p, r.t, `${H[i]}: the ${s.n === 1 ? "row above comes" : `${s.n} rows above add up`} to ${fmt(s.v)}, but the total says ${fmt(n.v)}.`); used.add(r.t); }
        for (const [i, n] of Object.entries(N)) sums[i] = {v: n.v, n: 1, tol: .5 * 10 ** -n.dec}; rows = 0;
      } else { const minus = /\b(less|discount|deduct\w*|advance|rebate)\b/i.test(label) ? -1 : 1; for (const [i, n] of Object.entries(N)) { if (n.pct) continue; const s = sums[i] ||= {v: 0, n: 0, tol: 0}; s.v += minus * Math.abs(n.v) * (n.v < 0 ? -1 : 1); s.n++; s.tol += .5 * 10 ** -n.dec * (n.dec ? 1 : 0); } rows++; }
    }
  }
  const say = lines.map(l => l.t).join("\n"), nums = new Set([...say.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(m => +m[0].replace(/,/g, "")));
  const N1 = "(\\d[\\d,]*(?:\\.\\d+)?)", C = "(?:US\\$|USD|\\$|₹|INR|Rs\\.?|€|EUR|£)?\\s*";
  for (const l of sentences(lines)) {
    const t = l.t;
    for (const m of t.matchAll(new RegExp(`${C}${N1}\\s*(thousand|lakh|crore|million|billion)?\\s*(MTS?|t|tonnes?|tons?|kgs?|quintals?|bags|cartons|containers)?\\s*(?:x|×|\\*|@|at)\\s*${C}${N1}\\s*(?:(?:/|per|a)\\s*\\w+)?[^\\d=]{0,28}?(?:=|equals|total(?:s|ling|ing)?|comes to|amounting to|worth|for)\\s*(?:of\\s*)?${C}${N1}\\s*(thousand|lakh|crore|million|billion)?`, "gi"))) {
      const f = s => +s.replace(/,/g, ""), dec = s => (s.split(".")[1] || "").length, a = f(m[1]) * (SCALE[(m[2] || "").toLowerCase()] || 1), b = f(m[4]), k = SCALE[(m[6] || "").toLowerCase()] || 1, c = f(m[5]) * k, tol = .5 * 10 ** -dec(m[5]) * k + .5 * 10 ** -dec(m[4]) * a * (dec(m[4]) ? 1 : 0), hit = [1, 1000, .001, 10, .1].map(x => a * b * x).find(v => near(v, c, Math.max(tol, 1)));
      add(hit !== undefined ? "ok" : "bad", l.p, t, hit !== undefined ? `${m[1]} times ${m[4]} is ${fmt(hit)}, as stated.` : `${m[1]} times ${m[4]} is ${fmt(a * b)}, but the text says ${fmt(c)}.`); used.add(t);
    }
    const pc = t.match(/(\d+(?:\.\d+)?)\s?(?:%|per ?cent)/i), ft = t.match(new RegExp(`from\\s+${C}${N1}[^\\d]{0,30}?\\bto\\s+${C}${N1}`, "i")) || t.match(new RegExp(`(?<rev>\\bto\\s+)${C}${N1}[^.;]{0,60}?\\bfrom\\s+${C}${N1}`, "i"));
    if (pc && ft && (t.match(/%|per ?cent/gi) || []).length === 1 && !/percentage point|basis point/i.test(t)) {
      const g = ft.slice(ft.groups?.rev ? 2 : 1), A = +g[ft.groups?.rev ? 1 : 0].replace(/,/g, ""), B = +g[ft.groups?.rev ? 0 : 1].replace(/,/g, ""), years = x => x >= 1990 && x < 2100 && x % 1 === 0;
      if (A && B && A !== +pc[1] && B !== +pc[1] && !years(A) && !years(B)) { const real = (B - A) / A * 100, dec = (pc[1].split(".")[1] || "").length, slack = .5 * 10 ** -dec + Math.abs(100 / A) * .05 * 10 ** -Math.min(...[A, B].map(x => (String(x).split(".")[1] || "").length)) * 10; if (near(Math.abs(real), +pc[1], slack)) { add("ok", l.p, t, `From ${fmt(A)} to ${fmt(B)} is a change of ${real.toFixed(1)}%, as stated.`); used.add(t); } else if (Math.abs(real) < 400) { add("bad", l.p, t, `From ${fmt(A)} to ${fmt(B)} is a change of ${real.toFixed(1)}%, not ${pc[1]}%.`); used.add(t); } }
    }
    const w = t.match(/\b(?:rupees|dollars|usd|inr|say|in words)\b[:\s]*((?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakhs?|lac|crores?|million|billion|and)\b[\s,-]*){2,})/i);
    if (w) { const v = wordsToNumber(w[1]); if (v >= 20) { const hit = [...nums].some(n => Math.floor(n) === v); add(hit ? "ok" : "bad", l.p, t, hit ? `The amount in words is ${fmt(v)}, and that figure appears in the document.` : `The amount in words is ${fmt(v)}, but no such figure appears in the document.`); used.add(t); } }
    for (const d of dates(t)) { if (!d.ok) { add("bad", l.p, t, `${d.s} is not a real date.`); continue; } const wd = t.slice(Math.max(0, d.at - 12), d.at).toLowerCase().match(/(sun|mon|tues|wednes|thurs|fri|satur)day,?\s*$/); if (wd) { const good = DAYS[d.day].startsWith(wd[1]); add(good ? "ok" : "bad", l.p, t, good ? `${d.s} is a ${cap(DAYS[d.day])}, as stated.` : `${d.s} is a ${cap(DAYS[d.day])}, not a ${cap(wd[1])}day.`); } }
  }
  const once = new Set();
  for (const l of lines) {
    for (const m of l.t.toUpperCase().matchAll(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g)) if (!once.has(m[0])) { once.add(m[0]); add(gstOk(m[0]) ? "ok" : "bad", l.p, l.t, gstOk(m[0]) ? `GSTIN ${m[0]} has a correct check digit. That shows it is well formed, not that it is registered.` : `GSTIN ${m[0]} fails its check digit, so at least one character is wrong.`); }
    for (const m of l.t.toUpperCase().matchAll(/\b([A-Z]{3}[UJZ])[\s-]?(\d{6})[\s/-]?(\d)\b/g)) { const s = m[1] + m[2] + m[3]; if (!once.has(s)) { once.add(s); add(boxOk(s) ? "ok" : "bad", l.p, l.t, boxOk(s) ? `Container ${s} has a correct check digit.` : `Container ${s} fails its check digit, so at least one character is wrong.`); } }
  }
  /* the same label with two values */
  const seen = {}, LAB = /\b(invoice (?:no|number)|(?:total )?net (?:weight|wt)|(?:total )?gross (?:weight|wt)|(?:total )?(?:invoice|contract) (?:value|amount)|(?:l\/?c|letter of credit) (?:no|number)|(?:b\/?l|bill of lading) (?:no|number)|contract (?:no|number)|total quantity)\.?\s*[:#-]?\s*((?:US\$|USD|\$|₹|INR|Rs\.?)?\s*[A-Z0-9][\w,./-]*\d[\w,./-]*|\d)\s*(kgs?|mts?|tonnes?)?/gi;
  for (const l of lines) for (const m of l.t.matchAll(LAB)) {
    const k = m[1].toLowerCase().replace(/^total (?=net|gross|invoice|contract)/, "").replace(/\bwt\b/, "weight").replace(/number/, "no").replace(/l\/?c /, "letter of credit ").replace(/b\/?l /, "bill of lading "), n = plainNum(m[2]), idk = / no$/.test(k); if (!idk && !n) continue; const u = unitOf(m[3] || ""), v = idk ? m[2].toUpperCase().replace(/[.,]$/, "") : n.v * (TONS[u] || 1);
    if (seen[k] === undefined) seen[k] = {v, l, s: m[2] + (m[3] ? " " + m[3] : "")}; else if (idk ? seen[k].v !== v : !near(seen[k].v, v, Math.max(.005 * (TONS[u] || 1), v * 1e-6))) { add("bad", l.p, l.t, `${cap(k)} is ${m[2]}${m[3] ? " " + m[3] : ""} here but ${seen[k].s} ${seen[k].l.p && seen[k].l.p !== l.p ? "on page " + seen[k].l.p : "elsewhere"}.`); used.add(l.t); } else if (!seen[k].said) { seen[k].said = 1; add("ok", l.p, l.t, `${cap(k)} is the same each time it appears.`); }
  }
  const nw = seen["net weight"], gw = seen["gross weight"]; if (nw && gw) add(gw.v >= nw.v ? "ok" : "bad", gw.l.p, gw.l.t, gw.v >= nw.v ? "Gross weight is at least the net weight, as it should be." : "Gross weight is below the net weight, which cannot be right."); if (nw && gw) { used.add(nw.l.t); used.add(gw.l.t); }
}
const cap = s => s[0].toUpperCase() + s.slice(1);

/* joins wrapped lines, then splits into sentences; table rows are left to the table code */
export function sentences(lines) {
  const out = []; let buf = null; const flush = () => { if (buf) buf.t.split(/(?<=[a-z\d%)"”][.!?;])\s+(?=[A-Z0-9"“₹$€£])|\s*[•▪]\s*/).forEach(s => { s = s.trim(); if (s) out.push({p: buf.p, t: s}); }); buf = null; };
  for (const l of lines) { if (l.cells.length > 1 && (l.row || l.cells.length > 2 || l.cells.some(c => plainNum(c.t)))) { flush(); if (!l.row && l.cells.length === 2) out.push({p: l.p, t: l.t}); continue; } if (l.row) { flush(); out.push({p: l.p, t: l.t}); continue; }
    const t = l.t, wrap = buf && !l.end && buf.p === l.p && !/[.:;!?]$/.test(buf.t) && buf.y - l.y < l.h * 2.1 && buf.y > l.y && /[a-z,\d%&(–-]$/.test(buf.t) && !/^(\d+[.)]|[-•*])\s|^[A-Z][\w /.&-]{1,30}:\s/.test(t); if (wrap) { buf.t = buf.t.replace(/(\w)-$/, "$1-") + (/-$/.test(buf.t) ? "" : " ") + t; buf.y = l.y; } else { flush(); buf = {p: l.p, t, y: l.y, h: l.h}; } if (l.end) flush(); }
  flush(); return out;
}

/* ---------- 3: the document against the desk ---------- */
const CROPS = {rice: /\brice\b/i, wheat: /\bwheat\b/i, maize: /\b(maize|corn)\b/i, soy: /\bsoy ?beans?\b(?! (?:oil|meal))/i, meal: /\bsoy(?:a|bean)? ?(?:bean )?meal\b|soymeal/i, palm: /\bpalm oil|palmolein|\bcpo\b/i, soyoil: /\bsoy(?:a|bean)? ?(?:bean )?oil\b/i, sunoil: /\bsunflower(?: seed)? oil\b/i, sugar: /\bsugar\b/i, cotton: /\bcotton\b/i, coffee: /\bcoffee\b/i, tea: /\btea\b/i, pulses: /\bpulses\b/i, shrimp: /\bshrimps?\b/i, beef: /\b(beef|buffalo meat|carabeef)\b/i, nuts: /\bcashews?\b/i, chilli: /\b(chill?ies|chilli|chili|pepper)\b/i, nfert: /\b(urea|nitrogen fertili[sz]er)\b/i};
const HS = {rice: "1006", wheat: "1001", maize: "1005", soy: "1201", meal: "2304", palm: "1511", soyoil: "1507", sunoil: "1512", sugar: "1701", cotton: "5201", coffee: "0901", tea: "0902", pulses: "0713", shrimp: "0306", beef: "0202", nuts: "0801", chilli: "0904", nfert: "3102"};
const PARTY = {us: /\b(US|U\.S\.|USA|United States|America)\b/, eu: /\b(EU|European Union)\b/, ca: /\bCanada\b/i, nz: /\bNew Zealand\b/i, uk: /\b(UK|U\.K\.|United Kingdom|Britain)\b/, om: /\bOman\b/i, efta: /\bEFTA\b/, uae: /\b(UAE|U\.A\.E\.|United Arab Emirates|Emirates)\b/, au: /\bAustralia\b/i, gcc: /\b(GCC|Gulf Cooperation Council)\b/, il: /\bIsrael\b/i, eaeu: /\b(EAEU|Eurasian)\b/, cl: /\bChile\b/i, asean: /\bASEAN\b/, sacu: /\bSACU\b/, mx: /\bMexico\b/i};
const PACT = /\b(free[- ]trade|trade (?:agreement|deal|pact)|FTA|CEPA|CETA|ECTA|TEPA|interim (?:deal|agreement))\b/i;

function facts(D, T, names) {
  const F = [], add = f => F.push(f), q = id => D.quotes.find(x => x.id === id), money = q => `${q.u.startsWith("$") ? "$" + fmt(q.v) + q.u.slice(1).replace("/t", " a tonne") : q.u.startsWith("₹") ? "₹" + fmt(q.v) + q.u.slice(1).replace("/quintal", " a quintal").replace(" per $", " to the dollar") : fmt(q.v) + " " + q.u.replace("US¢/lb", "cents a pound")}`;
  const price = (id, need, not, kind = "price", mul = 1, cur = "USD") => { const x = q(id); if (x) add({kind, cur, need, not, v: x.v * mul, say: `${x.n} was ${money(x)}`, d: x.d, s: x.s, u: x.live && x.url, un: x.st, price: 1, now: 1}); };
  const no = /thai|viet|pakistan|basmati/i;
  price("rice_in", [/\brice\b/i, /parboiled/i], no); price("rice_inw", [/\brice\b/i, /\bwhite\b|raw rice/i], no); price("rice_vn", [/\brice\b/i, /viet/i], /india|thai|pakistan/i); price("rice_th", [/\brice\b/i, /thai/i], /india|viet|pakistan/i); price("rice_pk", [/\brice\b/i, /pakistan/i], /basmati|india|viet|thai/i);
  price("cpo", [/palm oil|\bcpo\b/i, /mumbai|c&f|cif|cfr|crude|india/i], /fob|palmolein|olein|futures|bmd/i); price("olein", [/palmolein|\bolein\b/i], /fob|futures/i); price("soyoil", [/soy(?:a|bean)? ?(?:bean )?oil/i, /crude|degummed|mumbai|cif/i], /fob|futures|cbot/i); price("sunoil", [/sunflower/i, /\boil\b/i], /fob|refined/i); price("castor", [/castor/i, /\boil\b/i]); price("soymeal", [/soy(?:a|bean)? ?(?:bean )?(?:meal|extraction)|soymeal|\bdoc\b/i, /kandla|fas|fob|india/i], /futures|cbot|argentin|brazil/i);
  price("onion_in", [/\bonions?\b/i, /wholesale|mandi|average|all[- ]india/i], /export|retail/i, "price", 10, "INR"); price("mustard", [/mustard|rapeseed/i, /seed/i], /oil\b|meal/i, "price", 10, "INR"); price("soyseed", [/soy ?bean/i, /indore|seed|mandi/i], /oil\b|meal/i, "price", 10, "INR"); price("wsugar", [/\bsugar\b/i, /white|refined/i], /export|domestic|ex-?mill/i); price("isa", [/\bsugar\b/i], /white|refined/i, "cents", 1, ""); const fx = q("inr"); if (fx) add({kind: "fx", need: [/dollar|usd|us\$|\$|rupee|exchange/i], v: fx.v, close: .03, tolr: .01, say: `The dollar was ₹${fx.v.toFixed(2)}`, d: fx.d, s: fx.s, u: fx.live && fx.url, un: fx.st, price: 1, now: 1});
  /* monthly world prices */
  const W = {p_rth: [/\brice\b/i, /thai/i], p_rvn: [/\brice\b/i, /viet/i], p_whe: [CROPS.wheat], p_mai: [CROPS.maize], p_pal: [CROPS.palm], p_soo: [CROPS.soyoil], p_som: [CROPS.meal], p_gnu: [/groundnuts?\b(?! oil)/i], p_cno: [/coconut oil/i], p_sug: [CROPS.sugar], p_cot: [CROPS.cotton], p_ara: [/arabica/i], p_rob: [/robusta/i], p_rub: [/\brubber\b/i], p_ure: [/\burea\b/i], p_dap: [/\bDAP\b/], p_fis: [/fish ?meal/i]};
  for (const it of D.series.items) if (W[it.id]) D.series.labels.forEach((lab, i) => { const m = lab.match(/^([A-Z][a-z]{2}) (\d{4})$/); if (m) add({kind: "price", cur: "USD", need: [...W[it.id], /world bank|world price|world average|global|international|pink sheet|average/i], v: it.v[i], m: MON.indexOf(m[1].toLowerCase()) + 1, y: +m[2], strict: 1, say: `${it.n} averaged $${fmt(it.v[i])} a tonne in ${lab}`, s: "pink", price: 1}); });
  /* official trade figures */
  const dn = it => it.toLowerCase(), nov = s => ({m: 11, y: 2026, s: "pib_nov", strict: 1});
  const PR = {"Rice": /\brice\b/i, "Meat, dairy and poultry": /\bmeat\b.*\b(dairy|poultry)\b/i, "Marine products": /\b(marine|seafood)\b/i, "Cereal preparations": /cereal preparations/i, "Other cereals": /other cereals/i, "Fertilisers": /fertili[sz]ers?/i, "Raw cotton": /\bcotton\b/i, "Pulses": /\bpulses\b/i};
  D.exportsNov.forEach(r => add({kind: "pct", need: [PR[r.n], /export/i], not: /basmati|volume/i, v: Math.abs(r.g), ...nov(), say: `${r.n} exports ${r.g > 0 ? "rose" : "fell"} ${Math.abs(r.g)}% on the year in November 2026`})); D.importsNov.forEach(r => add({kind: "pct", need: [PR[r.n], /import/i], not: /duty|tariff|volume/i, v: Math.abs(r.g), ...nov(), say: `${r.n} imports ${r.g > 0 ? "rose" : "fell"} ${Math.abs(r.g)}% on the year in November 2026`}));
  D.fy26.forEach(r => add({kind: "money", cur: "USD", need: [{Rice: /\brice\b/i, "Marine products": /\b(marine|seafood)\b/i, Spices: /\bspices?\b/i}[r.n], /export|shipment/i], not: /basmati|farm exports|agricultur/i, v: r.v * 1e9, fy: 26, strict: 1, say: `${r.n} exports were $${r.v} billion in FY26`, s: "pib_fy26"})); add({kind: "money", cur: "USD", need: [/agri\w*|farm/i, /export/i], not: /\brice\b|marine|spices|\bUS\b|european/i, v: D.fy26total * 1e9, fy: 26, strict: 1, say: `Farm exports were $${D.fy26total} billion in FY26`, s: "pib_fy26"});
  D.oilImports.forEach(r => add({kind: "t", need: [{"Palm oil": /palm/i, "Soybean oil": /soy(?:a|bean)?/i, "Sunflower oil": /sunflower/i}[r.n], /import|landed|arriv/i], v: r.v * 1e3, m: 11, y: 2026, strict: 1, say: `${r.n} imports were ${r.v},000 tonnes in November 2026`, s: "bs_palm"}));
  D.rabi.forEach(r => add({kind: "area", need: [r.n === "Wheat" ? CROPS.wheat : /rapeseed|mustard/i, /sow|area|acreage|plant/i], v: r.a * 1e6, y: 2026, say: `${r.n} had been sown on ${r.a} million hectares by ${r.d} 2026`, s: "bs_wheat"}));
  add({kind: "t", need: [/\brice\b/i, /kharif|monsoon|summer/i], not: /export|procure/i, v: 121.91e6, y: 2026, fy: 27, say: "The 2026-27 monsoon rice crop is put at 121.9 million tonnes", s: "bs_kharif"}); add({kind: "plain", need: [/FAO/, /food price index/i], not: /cereal|oil|sugar|meat|dairy/i, lo: 90, hi: 180, v: 132, m: 11, y: 2026, strict: 1, say: "The FAO food price index was 132.0 in November 2026", s: "fao"});
  /* freight, each line's own published rate */
  const box = (need, any, say, s, not) => add({kind: "box", also: "money", cur: "USD", need, not, any, say, s, now: 1});
  D.worldRates.forEach(r => { const c = r.n.match(/^(\S+) to (.+)$/); add({kind: "box", also: "money", cur: "USD", need: c ? [new RegExp(c[1], "i"), new RegExp(c[2], "i")] : [/world container index|\bWCI\b|drewry/i], not: c ? null : /shanghai|rotterdam|genoa|new york|los angeles/i, v: r.v, d: "2026-12-17", price: 1, say: `Drewry's ${c ? r.n : "World Container Index"} rate was $${fmt(r.v)} a 40ft box`, s: "drewry", now: 1}); });
  box([/hapag/i, /europe|rotterdam|hamburg/i], [3253], "Hapag-Lloyd's published India to North Europe rate is $3,253 a 20ft box since 15 July", "hapag_eu", /mediterranean/i); box([/cma/i, /europe|mediterranean/i], [5000], "CMA CGM's list rate from India to Europe is $5,000 a box since 1 July", "cma_eu"); box([/maersk|peak season|\bPSS\b/i, /east coast|gulf coast/i], [1500, 1700, 1850], "Maersk's surcharge from India to the US East Coast is $1,500, $1,700 or $1,850 a box from 18 January", "maersk_use"); box([/maersk|peak season|\bPSS\b/i, /west coast/i], [2150], "Maersk's surcharge to the US West Coast is $2,150 a box from 18 January", "maersk_usw", /latin|africa/i); box([/emergency/i, /freight|surcharge/i, /gulf|jebel|dammam|kuwait|qatar|bahrain|maersk/i], [1800, 3000, 3800], "Maersk's Gulf emergency freight is $1,800, $3,000 or $3,800 a box", "maersk13");
  if (D.transits) for (const [id, n, re] of [["hormuz", "the Strait of Hormuz", /hormuz/i], ["redsea", "Bab el-Mandeb", /bab[- ]el|red sea/i], ["suez", "the Suez Canal", /suez/i], ["cape", "the Cape of Good Hope", /cape of good hope/i], ["malacca", "the Strait of Malacca", /malacca/i]]) { const v = D.transits.v[id]; add({kind: "day", also: "plain", need: [re, /\b(ships?|vessels?|transits?|crossings?)\b/i, /\b(a|per|each) day|daily\b/i], any: v, loose: .15, say: `${cap(n)} saw ${v[0]} ships a day in the week to ${showDay(D.transits.d)}, against ${v[1]} in 2025`, s: "portwatch"}); }
  /* duties */
  const duty = (need, any, say, s, not) => add({kind: "pct", need, not, any, say, s, now: 1}), DU = /dut(?:y|ies)|tariff/i;
  duty([PARTY.us, DU, /india/i], [10, 17, 25], "The US adds 10% to Indian goods today; the announced deal sets 17%, and up to 25% is proposed without it", "bs_us2", /dumping|countervailing|shrimp|bangladesh|vietnam|china|pakistan|sri lanka|indonesia|line|export|import dut/i); duty([/shrimp/i, /dumping/i], [4.04, 7.01, 5.53, 10.17], "US anti-dumping rates on Indian shrimp are 4.04% (Devi), 7.01% (Sandhya), 5.53% (other reviewed firms) and 10.17% (all others)", "fr_shrimp");
  duty([/crude (?:palm|soy)/i, DU], [5, 11, 5.5], "Crude palm and soybean oil pay 5% basic duty, about 11% with cess and surcharge", "pib_oil", /refined|sunflower|before|earlier/i); duty([/yellow peas/i, DU], [30], "Yellow peas pay 30%", "bs_pulses", /lentil|chana/i); duty([/lentils?|chana|masoor/i, DU], [10], "Lentils and chana pay 10%", "bs_pulses", /yellow peas|canada/i); duty([/basmati/i, /\bEU\b|europe/i, DU], [7.7], "Basmati pays 7.7% in the EU", "bs_euntb");
  /* buyers and sellers, only when the text names the year the figures are for */
  const pair = t => { if (!T || !new RegExp(`\\b${T.year}\\b`).test(t) || !/india/i.test(t)) return []; const out = [], cs = T.crops.filter(c => CROPS[c.id]?.test(t)), who = names.filter(([c, re]) => c !== "IN" && re.test(t)); if (cs.length !== 1 || who.length > 1) return out; const c = cs[0], inn = /\b(imports?|imported|buys?|bought|purchases?)\b/i.test(t) && !/\bexport/i.test(t), mine = c.p.filter(p => inn ? p[0] === "IN" : p[1] === "IN"), rows = who.length ? mine.filter(p => (inn ? p[1] : p[0]) === who[0][0]) : mine; if (!rows.length || /basmati|parboiled|broken/i.test(t)) return out;
    const kt = rows.reduce((s, p) => s + p[2], 0), usd = rows.reduce((s, p) => s + p[2] * p[3], 0) * 1e3, lab = `${inn ? "India bought" : "India sold"} ${fmt(+(kt / 1000).toPrecision(3))} million tonnes of ${dn(c.n)}${who.length ? (inn ? " from " : " to ") + who[0][2] : ""} in ${T.year}, worth $${fmt(+(usd / 1e9).toPrecision(3))} billion`; for (const [kind, v] of [["t", kt * 1e3], ["money", usd], ["price", usd / kt / 1e3]]) out.push({kind, cur: "USD", need: [CROPS[c.id]], v, tolr: .05, close: .15, price: 1, y: T.year, say: lab + (kind === "price" ? `, about $${fmt(Math.round(usd / kt / 1e3))} a tonne` : ""), s: "comtrade"}); return out; };
  return {F, pair};
}
const DATED = [[/deforestation|\bEUDR\b/i, ["2026-12-30", "2027-06-30"], "The EU deforestation rule applies from 30 December 2026, and from 30 June 2027 for small firms", "eudr"], [/RoDTEP/i, ["2026-12-31"], "RoDTEP runs to 31 December 2026", "pib_rodtep"], [/cotton.*(?:duty|import)|(?:duty|import).*cotton/i, ["2026-12-31"], "Duty-free cotton imports end on 31 December 2026", "bs_cotton"], [/raw sugar.*(?:duty|import)|(?:duty|import).*raw sugar/i, ["2027-07-31"], "The duty-free raw sugar window ends on 31 July 2027", "bs_sugar"], [/\b(tur|urad)\b.*(?:import|duty|free)/i, ["2027-03-31"], "Tur and urad can be imported freely until 31 March 2027", "pib_pulse"], [/\bRELIEF\b/, ["2027-03-31"], "RELIEF support runs to 31 March 2027", "pib_relief"], [/gulfood/i, ["2027-03-15", "2027-03-19"], "Gulfood runs from 15 to 19 March 2027", "apeda_fairs"], [/biofach/i, ["2027-02-16", "2027-02-19"], "Biofach runs from 16 to 19 February 2027", "apeda_fairs"], [/\baahar\b/i, ["2027-03-01", "2027-03-05"], "AAHAR runs from 1 to 5 March 2027", "itpo"], [/indusfood(?! manufacturing)/i, ["2027-01-08", "2027-01-10"], "Indusfood runs from 8 to 10 January 2027", "tpci"]];

function against(list, {D, T, names}, add, used, docDate) {
  const {F, pair} = facts(D, T, names);
  /* a sentence that makes two statements is read one clause at a time, so each figure meets its own month or year; the whole sentence is the fallback */
  const parts = list.flatMap(l => { const c = l.hint || l.row1 ? [] : l.t.split(/;\s+|,?\s+(?:while|whereas|but)\s+|,\s+and\s+/).filter(x => x.length > 12); return c.length > 1 ? [...c.map(t => ({...l, t, show: l.t, clause: 1})), l] : [l]; }), done = new Set();
  for (const l of parts) {
    const t = l.t, fs = l.row1 || !l.clause && done.has(t) ? [] : figures(t, l.hint || ""), per = period(t), hits = new Set();
    const fits = (f, x) => (f.kind === x.kind || f.also === x.kind) && (!f.cur || !x.cur || f.cur === x.cur) && !(f.cur === "INR" && x.cur !== "INR") && f.need.every(r => r.test(t)) && !(f.not && f.not.test(t)) && !(f.lo && (x.v < f.lo || x.v > f.hi)) && !(x.kind === "plain" && x.raw >= 1990 && x.raw < 2100 && !x.dec)
      && !(per.fy.length && (f.fy ? !per.fy.includes(f.fy) : !f.now)) && !(per.y.length && f.y && !per.y.includes(f.y)) && !(per.y.length && f.d && !per.y.includes(+f.d.slice(0, 4))) && !(per.m.length && f.m && !per.m.includes(f.m)) && !(per.m.length && f.price && f.d && !per.m.includes(+f.d.slice(5, 7))) && !(f.strict && (f.fy ? !per.fy.includes(f.fy) : !per.m.includes(f.m))) && !(f.price && f.d && docDate && Math.abs(new Date(docDate) - new Date(f.d)) > 60 * 864e5) && !(f.price && f.now && /\b(last year|a year (?:ago|earlier)|previous)\b/i.test(t));
    for (const x of fs) {
      const c = [...F, ...pair(t)].filter(f => fits(f, x)); if (!c.length) continue;
      const gap = f => Math.min(...(f.any || [f.v]).map(v => Math.max(0, Math.abs(x.v - v) - x.half) / (Math.abs(v) || 1))), best = c.map(f => ({f, g: gap(f)})).sort((a, b) => (a.g > .001) - (b.g > .001) || b.f.need.length - a.f.need.length || a.g - b.g)[0], f = best.f, lim = f.tolr || f.loose || (f.price ? .03 : .005), st = best.g <= lim ? "ok" : f.price && best.g <= (f.close || .15) ? "near" : "bad";
      if (!f.any && fs.filter(y => fits(f, y)).length > 1 && st !== "ok" && fs.some(y => fits(f, y) && Math.abs(y.v - f.v) / f.v <= lim)) continue; /* another figure in the sentence is the one that fits */
      const key = f.say; if (hits.has(key + st)) continue; hits.add(key + st); used.add(t); used.add(l.show || t); if (l.clause) done.add(l.show);
      add(st, l.p, l.show || t, `${x.s}: ${st === "ok" ? "agrees with the desk" : st === "near" ? "close to the desk's figure" : "does not agree with the desk"}. ${f.say}${f.d && f.price ? ` on ${showDay(f.d)}` : ""}.`, f.s, f.u, f.un);
    }
    /* what is said about deals, rules, dates and product codes */
    if (l.hint || l.clause) continue;
    if (PACT.test(t)) for (const d of D.deals) if (PARTY[d.id]?.test(t)) {
      const hope = /\b(will|would|expected|once|when|if|after|before|until|not|yet|awaits?|pending|aims?|plans?|could|may)\b/i.test(t), force = /\b(in force|in effect|into force|into effect|took effect|taken effect|operational|effective (?:from|since))\b/i.test(t), sign = /\bsigned\b/i.test(t); if (hope || !(force || sign)) continue;
      const good = force ? d.state === "live" : d.state === "live" || /^Signed|^Terms/.test(d.label); used.add(t); add(good ? "ok" : "bad", l.p, l.show || t, `${d.p}: the desk has this as "${d.label.toLowerCase()}" (${d.when}).`, d.s);
    }
    const ban = /\bexports?\b.{0,40}\b(banned|prohibited|not allowed)\b|\bban on\b.{0,30}\bexports?\b|\bexport ban\b/i.test(t), free = /\bexports?\b.{0,30}\b(is|are|remain) (?:now )?(?:free|freely|allowed|unrestricted)\b|\bfree to export\b|\bno (?:export )?(?:ban|curbs?|restrictions?) on\b.{0,30}\bexports?\b/i.test(t), past = /\b(lift\w*|remov\w*|end(?:ed|s)?|scrap\w*|was|were|until|20[01]\d|202[0-5])\b/i.test(t);
    if ((ban || free) && !past) for (const [id, re] of [["basmati", /basmati/i], ["rice", /(?<!basmati )\brice\b/i], ["wheat", /\bwheat\b/i], ["sugar", /\bsugar\b/i]]) if (re.test(t)) { const r = D.policy.find(p => p.id === id); if (!r) continue; const shut = r.state === "shut"; used.add(t); add(ban === shut ? "ok" : "bad", l.p, l.show || t, `${r.n}: ${r.out}, as of ${showDay(r.d)}.`, r.s); break; }
    const ds = dates(t).filter(d => d.ok); if (ds.length && /\b(appl\w+|from|until|till|ends?|expir\w+|extend\w*|starts?|begins?|held|deadline|valid|takes? effect|in force|to be|runs?|scheduled|on)\b/i.test(t)) for (const [re, good, say, s] of DATED) if (re.test(t)) { const hit = ds.some(d => good.includes(d.iso) || good.length === 2 && /runs from/.test(say) && d.iso > good[0] && d.iso < good[1]), close = ds.some(d => Math.abs(new Date(d.iso) - new Date(good[0])) < 400 * 864e5); if (hit || close) { used.add(t); add(hit ? "ok" : "bad", l.p, l.show || t, `${say}.`, s); } break; }
    const hs = t.match(/\b(?:HSN?|ITC)\b(?:\s*\(HS\))?\s*(?:codes?|no\.?)?\s*[:#.-]?\s*(\d{4})[.\s]?(\d{0,2})[.\s]?(\d{0,2})/i); if (hs) for (const c of Object.keys(HS)) if (CROPS[c].test(t)) { const same = Object.keys(HS).filter(k => CROPS[k].test(t)); const ok = same.some(k => HS[k] === hs[1]); used.add(t); add(ok ? "ok" : "bad", l.p, l.show || t, ok ? `HS heading ${hs[1]} is the right one for ${T?.crops.find(k => HS[k.id] === hs[1])?.n.toLowerCase() || c}.` : `HS heading ${hs[1]} does not fit. ${T?.crops.find(k => k.id === c)?.n || c} is usually ${HS[c]}.`, "comtrade"); break; }
  }
}

export function checkDoc(lines, ctx) {
  const found = [], used = new Set(), seen = new Set(), clip = s => s.length > 220 ? s.slice(0, 217).replace(/\s\S*$/, "") + "…" : s;
  const add = (st, p, t, x, s = "", u = "", un = "") => { const k = st + t + x; if (!seen.has(k)) { seen.add(k); found.push({st, p, t: clip(t), x, s, u, un}); } };
  lines = lines.filter(l => l.t); const tabs = tables(lines), names = ctx.names || [], sent = sentences(lines);
  const all = lines.flatMap(l => dates(l.t).filter(d => d.ok).map(d => ({d: d.iso, w: /\bdated?\b|invoice|issued/i.test(l.t) ? 1 : 0}))), docDate = (all.find(x => x.w) || all[0])?.d || "";
  inside(lines, tabs, add, used);
  const cells = tabs.flatMap(t => t.head ? t.body.filter(r => r.col && !TOTAL.test(r.t)).flatMap(r => { const label = Object.values(r.col).filter(c => !plainNum(c)).join(", "); return Object.entries(r.col).filter(([, c]) => /\d/.test(c) && label !== c).map(([i, c]) => plainNum(c) || figures(c).length ? {p: r.p, t: `${label}, ${t.head[i]}: ${c}`, show: `${label}, ${t.head[i]}: ${c}`, hint: t.head[i], row: r.t} : null).filter(Boolean); }) : []);
  const rows = tabs.flatMap(t => t.body.filter(r => r.cells.length > 1 && !sent.some(s => s.t === r.t)).map(r => ({p: r.p, t: r.t, row1: 1})));
  against([...sent, ...cells, ...rows], ctx, add, used, docDate);
  const loud = t => figures(t).some(f => f.kind !== "plain" || f.scale > 1) && !/^(page|tel|phone|fax|pin)\b/i.test(t), open = [], had = new Set([...used]);
  for (const s of [...sent, ...tabs.flatMap(t => t.body.filter(r => r.cells.length > 2 && !TOTAL.test(r.t)).map(r => ({p: r.p, t: r.t, tab: 1, any: cells.some(c => c.row === r.t && had.has(c.t))})))]) if (!had.has(s.t) && !s.any && (s.tab ? r1(s.t) : loud(s.t)) && open.length < 60 && !open.some(o => o.t === clip(s.t))) open.push({st: "none", p: s.p, t: clip(s.t), x: "No check here covers this. Verify it yourself.", s: ""});
  const rank = {bad: 0, near: 1, ok: 2}; found.sort((a, b) => rank[a.st] - rank[b.st] || a.p - b.p); return {found, open, docDate};
}
const r1 = t => /\d{2,}/.test(t);
