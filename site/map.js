/* The map: Mercator canvas for land, SVG for everything you can click, and a shortest-path router over the sea network in geo.json. */
const RAD = Math.PI / 180;
export const Y = lat => -Math.log(Math.tan(Math.PI / 4 + Math.max(-84, Math.min(84, lat)) * RAD / 2)) / RAD;
const latOf = y => (2 * Math.atan(Math.exp(-y * RAD)) - Math.PI / 2) / RAD;
export function nm([a, b], [c, d]) {
  const h = Math.sin((d - b) * RAD / 2) ** 2 + Math.cos(b * RAD) * Math.cos(d * RAD) * Math.sin((c - a) * RAD / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/* points along the great circle from a to b, longitudes kept continuous past 180 */
export function arc(a, b) {
  const n = Math.max(1, Math.ceil(nm(a, b) / 120)), v = ([x, y]) => [Math.cos(y * RAD) * Math.cos(x * RAD), Math.cos(y * RAD) * Math.sin(x * RAD), Math.sin(y * RAD)], p = v(a), q = v(b);
  const w = Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])), out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = w < 1e-9 ? [1 - t, t] : [Math.sin((1 - t) * w) / Math.sin(w), Math.sin(t * w) / Math.sin(w)], r = p.map((c, k) => c * s[0] + q[k] * s[1]);
    let x = Math.atan2(r[1], r[0]) / RAD; const last = out.length ? out.at(-1)[0] : a[0];
    while (x - last > 180) x -= 360; while (x - last < -180) x += 360;
    out.push([x, Math.atan2(r[2], Math.hypot(r[0], r[1])) / RAD]);
  }
  return out;
}

export function router(geo) {
  const pos = {...geo.nodes}, adj = {}, link = (a, b, gate) => { const d = nm(pos[a], pos[b]); (adj[a] ||= []).push([b, d, gate]); (adj[b] ||= []).push([a, d, gate]); };
  geo.edges.forEach(([a, b, g]) => link(a, b, g));
  geo.ports.forEach(p => { pos["@" + p.id] = p.xy; link("@" + p.id, p.node); });
  function reach(from, avoid = new Set()) {
    const dist = {["@" + from]: 0}, prev = {}, done = new Set();
    for (;;) {
      let u, best = Infinity; for (const k in dist) if (!done.has(k) && dist[k] < best) { best = dist[k]; u = k; }
      if (!u) return {dist, prev}; done.add(u);
      if (u[0] === "@" && u !== "@" + from) continue;
      for (const [v, d, g] of adj[u]) { if (g && avoid.has(g)) continue; if (!(best + d >= dist[v])) { dist[v] = best + d; prev[v] = [u, g]; } }
    }
  }
  function route(from, to, avoid = new Set(), known) {
    const {dist, prev} = known || reach(from, avoid), end = "@" + to; if (from === to || dist[end] === undefined) return null;
    const ids = [end], gates = new Set(); let k = end; while (prev[k]) { if (prev[k][1]) gates.add(prev[k][1]); k = prev[k][0]; ids.unshift(k); }
    const line = [pos[ids[0]]]; for (let i = 1; i < ids.length; i++) { const a = line.at(-1); arc(a, pos[ids[i]]).slice(1).forEach(p => line.push(p)); }
    return {nm: dist[end], line, gates, ids};
  }
  return {reach, route};
}

export function createMap(box, {onPick, onCursor, onView, onMeasure}) {
  const canvas = box.querySelector("canvas"), svg = box.querySelector("svg"), ctx = canvas.getContext("2d"), css = getComputedStyle(document.documentElement), C = n => css.getPropertyValue(n).trim();
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let W = 0, H = 0, view = {x: 62, y: -14, k: 6}, land = [], fills = new Map(), picked = null, marks = [], pad = {l: 0, r: 0, t: 0, b: 0}, mode = "", ruler = [], anim = 0, queued = false;
  svg.innerHTML = `<g class="geo"></g><g class="rule"></g><g class="mk"></g>`;
  const [gGeo, gRule, gMk] = svg.children;
  const sx = x => (x - view.x) * view.k + W / 2, sy = y => (y - view.y) * view.k + H / 2;
  const toGeo = (px, py) => { let x = (px - W / 2) / view.k + view.x; const lat = latOf((py - H / 2) / view.k + view.y); return [((x + 180) % 360 + 360) % 360 - 180, lat]; };
  /* keep the world inside the part of the map that no panel covers */
  function clamp() {
    const w = Math.max(80, W - pad.l - pad.r), h = Math.max(80, H - pad.t - pad.b); view.k = Math.max(w / 365, h / 250, Math.min(90, view.k));
    const k = view.k, dx = (pad.l - pad.r) / 2 / k, dy = (pad.t - pad.b) / 2 / k, hw = w / 2 / k, hh = h / 2 / k;
    view.x = (hw * 2 > 364 ? Math.max(-50, Math.min(110, view.x + dx)) : Math.max(-134 + hw, Math.min(236 - hw, view.x + dx))) - dx; view.y = Math.max(Y(80) + hh, Math.min(Y(-72) - hh, view.y + dy)) - dy;
  }

  function draw() {
    queued = false; if (!W) return;
    const r = devicePixelRatio || 1, k = view.k;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = C("--sea"); ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const off of [0, 360, -360]) {
      if (sx(off + 180) < 0 || sx(off - 180) > W) continue;
      ctx.setTransform(r * k, 0, 0, r * k, r * (W / 2 + (off - view.x) * k), r * (H / 2 - view.y * k));
      ctx.lineWidth = .7 / k; ctx.strokeStyle = C("--border"); ctx.lineJoin = "round";
      for (const c of land) { ctx.fillStyle = c.id === picked ? C("--picked") : fills.get(c.id) || (c.id === "IN" ? C("--india") : C("--land")); ctx.fill(c.path); ctx.stroke(c.path); }
    }
    ctx.setTransform(r, 0, 0, r, 0, 0); ctx.strokeStyle = C("--grid"); ctx.lineWidth = 1; ctx.beginPath();
    const st = k > 40 ? 2 : k > 16 ? 5 : k > 7 ? 10 : 20;
    for (let x = -180; x <= 260; x += st) { const p = Math.round(sx(x)) + .5; if (p > 0 && p < W) { ctx.moveTo(p, 0); ctx.lineTo(p, H); } }
    for (let l = -80; l <= 80; l += st) { const p = Math.round(sy(Y(l))) + .5; if (p > 0 && p < H) { ctx.moveTo(0, p); ctx.lineTo(W, p); } }
    ctx.stroke();
    const tr = `translate(${W / 2 - view.x * k} ${H / 2 - view.y * k}) scale(${k})`; gGeo.setAttribute("transform", tr);
    place(); drawRule(); onView?.({k, nmPerPx: nm([0, latOf(view.y)], [1, latOf(view.y)]) / k});
  }
  const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  /* markers keep their size; labels are dropped when they would touch a more important one */
  function place() {
    const taken = [];
    for (const m of marks) {
      const x = sx(m.lon), y = sy(m.y), out = x < -60 || x > W + 60 || y < -40 || y > H + 40; m.el.style.display = out ? "none" : ""; if (out) continue;
      m.el.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`); if (m.r) taken.push([x - m.r, y - m.r, x + m.r, y + m.r, m]);
    }
    for (const m of marks) {
      if (!m.txt || m.el.style.display) continue; const x = sx(m.lon), y = sy(m.y), w = m.label.length * 7.1 + 6, gap = (m.r || 5) + 6;
      let ok = null;
      for (const [a, dx] of m.mid ? [["middle", 0]] : [["start", gap], ["end", -gap]]) {
        const l = a === "start" ? x + dx : a === "end" ? x + dx - w : x - w / 2, b = [l, y - 7.5, l + w, y + 7.5];
        if (l > pad.l - 4 && l + w < W - pad.r + 4 && !taken.some(t => t[4] !== m && b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) { ok = [a, dx, b]; break; }
      }
      m.txt.style.display = ok ? "" : "none"; if (ok) { m.txt.setAttribute("text-anchor", ok[0]); m.txt.setAttribute("x", ok[1]); taken.push([...ok[2], m]); }
    }
  }
  function drawRule() {
    let d = "", dots = "", tot = 0;
    ruler.forEach((p, i) => { const u = p[0]; dots += `<circle cx="${sx(u)}" cy="${sy(Y(p[1]))}" r="4.5"/>`; if (i) { tot += nm(ruler[i - 1], p); d += "M" + arc(ruler[i - 1], p).map(q => sx(q[0]).toFixed(1) + " " + sy(Y(q[1])).toFixed(1)).join("L"); } });
    gRule.innerHTML = `<path d="${d}"/>${dots}`;
  }
  const pathOf = pts => "M" + pts.map(p => p[0].toFixed(3) + " " + Y(p[1]).toFixed(3)).join("L");

  function fly(to, now) {
    cancelAnimationFrame(anim); const a = {...view}, t0 = performance.now(), ms = now || still.matches ? 0 : 650;
    const step = t => { const p = ms ? Math.min(1, (t - t0) / ms) : 1, e = 1 - (1 - p) ** 3; view = {x: a.x + (to.x - a.x) * e, y: a.y + (to.y - a.y) * e, k: a.k * (to.k / a.k) ** e}; clamp(); draw(); if (p < 1) anim = requestAnimationFrame(step); };
    ms ? anim = requestAnimationFrame(step) : step(t0);
  }
  /* fit points into the part of the map that no panel covers */
  function fit(pts, {max = 26, now} = {}) {
    if (!W || !pts.length) return; const xs = pts.map(p => p[0]), ys = pts.map(p => Y(p[1])), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), m = Math.min(70, W * .09);
    const w = Math.max(80, W - pad.l - pad.r - 2 * m), h = Math.max(80, H - pad.t - pad.b - 2 * m), k = Math.min(max, w / Math.max(.5, x1 - x0), h / Math.max(.5, y1 - y0));
    fly({x: (x0 + x1) / 2 - (pad.l - pad.r) / 2 / k, y: (y0 + y1) / 2 - (pad.t - pad.b) / 2 / k, k}, now);
  }
  function zoom(f, px = W / 2 + (pad.l - pad.r) / 2, py = H / 2, now) { const k = view.k * f, gx = (px - W / 2) / view.k + view.x, gy = (py - H / 2) / view.k + view.y, to = {k, x: gx - (px - W / 2) / k, y: gy - (py - H / 2) / k}; if (now) { view = to; clamp(); redraw(); } else fly(to); }
  function countryAt(px, py) {
    ctx.setTransform(1, 0, 0, 1, 0, 0); const x = (px - W / 2) / view.k + view.x, y = (py - H / 2) / view.k + view.y;
    for (const off of [0, 360, -360]) for (const c of land) if (x - off >= c.b[0] && x - off <= c.b[2] && y >= c.b[1] && y <= c.b[3] && ctx.isPointInPath(c.path, x - off, y)) return c;
    return null;
  }

  /* pointer, wheel and keyboard */
  const fingers = new Map(); let start = null, moved = false, gap0 = 0;
  const at = e => { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  box.addEventListener("pointerdown", e => { if (e.button) return; cancelAnimationFrame(anim); fingers.set(e.pointerId, at(e)); start = at(e); moved = false; if (fingers.size === 2) { const [a, b] = [...fingers.values()]; gap0 = Math.hypot(a[0] - b[0], a[1] - b[1]); moved = true; } });
  box.addEventListener("pointermove", e => {
    const p = at(e);
    if (!fingers.has(e.pointerId)) { if (e.pointerType !== "touch") { const c = countryAt(...p); onCursor?.(toGeo(...p), c); } return; }
    const was = fingers.get(e.pointerId);
    if (fingers.size === 1) { if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) < 5) return; if (!moved) { moved = true; box.setPointerCapture(e.pointerId); box.classList.add("drag"); } view.x -= (p[0] - was[0]) / view.k; view.y -= (p[1] - was[1]) / view.k; clamp(); redraw(); fingers.set(e.pointerId, p); }
    else { fingers.set(e.pointerId, p); const [a, b] = [...fingers.values()], g = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap0) zoom(g / gap0, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, true); gap0 = g; }
  });
  const lift = e => {
    if (!fingers.delete(e.pointerId)) return; gap0 = 0; box.classList.remove("drag"); if (moved || e.type === "pointercancel") return; const p = at(e), g = toGeo(...p);
    if (mode === "measure") { ruler.push(g); drawRule(); onMeasure?.(ruler); return; }
    if (mode === "pin") { onPick({type: "newpin", xy: g}); return; }
    const m = e.target.closest?.("[data-t]"); if (m) { onPick({type: m.dataset.t, id: m.dataset.id}); return; }
    const c = countryAt(...p); onPick(c ? {type: "country", id: c.id, name: c.name} : null);
  };
  box.addEventListener("pointerup", lift); box.addEventListener("pointercancel", lift);
  box.addEventListener("wheel", e => { e.preventDefault(); const p = at(e); zoom(Math.exp(-Math.max(-80, Math.min(80, e.deltaY * (e.deltaMode ? 16 : 1))) * (e.ctrlKey ? .012 : .0032)), p[0], p[1], true); }, {passive: false});
  box.addEventListener("dblclick", e => { if (!mode) zoom(2, ...at(e)); });
  box.addEventListener("keydown", e => {
    const s = 80 / view.k, go = {ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s]}[e.key];
    if (go) { view.x += go[0]; view.y += go[1]; clamp(); redraw(); e.preventDefault(); } else if (e.key === "+" || e.key === "=") zoom(1.6); else if (e.key === "-") zoom(1 / 1.6);
    else if ((e.key === "Enter" || e.key === " ") && e.target.dataset?.t) { onPick({type: e.target.dataset.t, id: e.target.dataset.id}); e.preventDefault(); }
  });
  const ro = new ResizeObserver(() => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; const first = !W, r = devicePixelRatio || 1; W = w; H = h; canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); svg.setAttribute("viewBox", `0 0 ${w} ${h}`); clamp(); draw(); if (first) api.ready?.(); }); ro.observe(box);

  const api = {
    fit, zoom, redraw, pathOf, countryAt, ready: null,
    get size() { return [W, H]; }, get ruler() { return ruler; }, get land() { return land; },
    pad(p) { pad = {...pad, ...p}; },
    mode(m) { mode = m; box.dataset.mode = m; if (m !== "measure") { ruler = []; drawRule(); } },
    pick(id) { picked = id; redraw(); },
    fills(f) { fills = f; redraw(); },
    /* shapes: [{d, cls, t, id, hit}] in map units. marks: [{lon, lat, r, html, label, t, id, mid, aria}], most important first */
    shapes(list) { gGeo.innerHTML = list.map(s => `<path class="${s.cls}" d="${s.d}"${s.w ? ` style="stroke-width:${s.w}"` : ""}/>` + (s.t ? `<path class="hit" data-t="${s.t}" data-id="${s.id}" d="${s.d}"/>` : "")).join(""); },
    marks(list, esc) {
      gMk.innerHTML = list.map(m => `<g ${m.t ? `data-t="${m.t}" data-id="${esc(m.id)}" tabindex="0" role="button" aria-label="${esc(m.aria || m.label)}"` : ""} class="${m.cls || ""}"><circle class="tap" r="${Math.max(13, m.r || 0)}"/>${m.html}${m.label ? `<text dy="4.5">${esc(m.label)}</text>` : ""}</g>`).join("");
      marks = list.map((m, i) => ({...m, lon: m.lon < -132 ? m.lon + 360 : m.lon, y: Y(m.lat), el: gMk.children[i], txt: gMk.children[i].querySelector("text")})); place();
    },
    async loadLand() {
      const mod = await import("https://cdn.jsdelivr.net/npm/@amcharts/amcharts5-geodata@5.1.4/worldIndiaHigh.js");
      land = mod.default.features.filter(f => f.geometry && f.id !== "AQ").map(f => {
        const path = new Path2D(), b = [Infinity, Infinity, -Infinity, -Infinity]; let big = 0, mid = null;
        for (const poly of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) for (const ring of poly) ring.forEach(([x, l], i) => { const y = Y(l); i ? path.lineTo(x, y) : path.moveTo(x, y); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); if (i === ring.length - 1) path.closePath(); });
        for (const [ring] of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) { let a = 0, x = 0, y = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], c = p[0] * q[1] - q[0] * p[1]; a += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; }); if (Math.abs(a) > big) { big = Math.abs(a); mid = [x / a / 3, y / a / 3]; } }
        return {id: f.id, name: f.properties.name, path, b, mid};
      });
      redraw();
    }
  };
  return api;
}
