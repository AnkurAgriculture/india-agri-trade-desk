/* Public website only. Alerts and saved places stay in this browser, files download directly, prices.json supplies the rupee rate, and headlines come from the file a GitHub job rewrites about every 15 minutes.
   app.js asks for the same storage and downloads it would use inside Claude, so it needs no second version. */
(() => {
  const KEY = "agri-desk:", heard = {}, fixed = {}; let days = [];
  const read = path => { if (fixed[path]) return fixed[path]; try { return JSON.parse(localStorage.getItem(KEY + path)); } catch { return null; } };
  const snap = v => ({exists: !!v, data: () => v});
  const db = {
    doc: path => ({
      get: async () => snap(read(path)),
      set: async v => { localStorage.setItem(KEY + path, JSON.stringify(v)); (heard[path] || []).forEach(f => f(snap(v))); },
      onSnapshot: f => { (heard[path] ||= []).push(f); f(snap(read(path))); }}),
    collection: () => ({onSnapshot: f => f({docs: days.map(([id, v]) => ({id, data: () => ({quotes: {inr: v}})}))})})};
  const downloads = {save: async ({filename, data}) => {
    const a = document.createElement("a"), u = URL.createObjectURL(new Blob([data], {type: filename.endsWith(".csv") ? "text/csv" : "application/json"}));
    a.href = u; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); }};
  const REPO = "AnkurAgriculture/india-agri-trade-desk";
  self.deskSite = {headlines: [`https://raw.githubusercontent.com/${REPO}/live/headlines.json`, `https://api.github.com/repos/${REPO}/contents/headlines.json?ref=live`], rates: r => { days = r.days; fixed["live/markets"] = {updatedAt: r.d, quotes: {inr: {value: r.v, date: r.d, prev: r.prev, prevDate: r.prevDate, source: "European Central Bank rates, Frankfurter", url: "https://frankfurter.dev"}}}; }};
  self.claude = {use: async name => ({db, downloads})[name] || null};
})();
