/* Редактор территорий кистью (только для администратора).
 * Карта делится на сетку клеток 8×8 пикселей исходной карты; кисть красит клетки суши в цвет государства,
 * ластик снимает принадлежность. При сохранении клетки каждого государства превращаются в контур (d3-contour).
 * Чтобы заливка ложилась на сушу без дыр: прибрежные клетки (суши меньше половины) тоже красятся,
 * мелкие пропуски у берега и замкнутые дыры внутри государства заполняются сами, а контур выходит
 * на клетку в море — на карте территория обрезается по берегу, так что заливка доходит до самой кромки.
 * Режим «Провинции» делит территорию государства на его регионы (названия берутся из таблицы): всё, что не
 * раскрашено, считается первой провинцией (столицей). Между провинциями на карте рисуется пунктир.
 * Режим «Города»: щелчок внутри провинции ставит туда её город. При сохранении assets/settlements.js
 * раскладывает вокруг городов деревни и места построек и прокладывает дороги.
 */
(function () {
  "use strict";

  const CELL = 8;
  const MAP_W = 13631, MAP_H = 6760;

  let d3Loading = null;
  function loadD3() {
    if (window.d3 && window.d3.contours) return Promise.resolve();
    if (d3Loading) return d3Loading;
    const add = (src) => new Promise((ok, fail) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => fail(new Error("Не удалось загрузить " + src)); document.head.appendChild(s); });
    d3Loading = add("https://cdn.jsdelivr.net/npm/d3-array@3/dist/d3-array.min.js").then(() => add("https://cdn.jsdelivr.net/npm/d3-contour@4/dist/d3-contour.min.js"));
    return d3Loading;
  }

  function loadImageData(url) {
    return new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
        const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0);
        ok(ctx.getImageData(0, 0, img.width, img.height));
      };
      img.onerror = () => fail(new Error("Не удалось загрузить сетку суши"));
      img.src = url;
    });
  }

  const hexToRgb = (h) => { const n = parseInt(String(h).replace("#", ""), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

  // Кодирование сетки сериями: [значение, длина, значение, длина, …]
  function rle(arr) { const out = []; let v = arr[0], n = 0; for (let i = 0; i < arr.length; i++) { if (arr[i] === v) n++; else { out.push(v, n); v = arr[i]; n = 1; } } out.push(v, n); return out; }
  function unrle(runs, size) { const a = new Uint8Array(size); let i = 0; for (let k = 0; k < runs.length; k += 2) { a.fill(runs[k], i, i + runs[k + 1]); i += runs[k + 1]; } return a; }

  // Упрощение линии (Дуглас — Пекер)
  function simplify(pts, tol) {
    if (pts.length < 4) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]], t2 = tol * tol;
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a], [bx, by] = pts[b];
      const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy || 1;
      let best = -1, bi = -1;
      for (let i = a + 1; i < b; i++) {
        const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len));
        const ex = ax + t * dx - pts[i][0], ey = ay + t * dy - pts[i][1], d = ex * ex + ey * ey;
        if (d > best) { best = d; bi = i; }
      }
      if (best > t2) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  }

  // Соседи клетки (8 направлений) в пределах сетки
  function eachNeighbor(i, W, H, fn) {
    const x = i % W, y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H) fn(ny * W + nx);
    }
  }

  /* Заполняет пропуски, которые кисть оставляет у берега и внутри территории. Возвращает число заполненных клеток.
   * 1) Береговая клетка без хозяина, у которой не меньше трёх соседей одного государства и не больше одной
   *    ничьей клетки суши, отходит этому государству (зубцы и полоски вдоль берега, заливов, проливов).
   * 2) Ничья суша, со всех сторон окружённая одним государством (без выхода к морю и к другим), — тоже его.
   * Повторный запуск ничего не меняет, так что территория не расползается от сохранения к сохранению. */
  function fillGaps(owner, land, W, H) {
    const N = W * H;
    let filled = 0;
    const shore = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!land[i]) continue;
      if (land[i] === 2) { shore[i] = 1; continue; }
      eachNeighbor(i, W, H, (j) => { if (!land[j]) shore[i] = 1; });
    }
    const counts = new Uint16Array(256);
    for (let changed = true, pass = 0; changed && pass < 50; pass++) {
      changed = false;
      for (let i = 0; i < N; i++) {
        if (!shore[i] || owner[i]) continue;
        let free = 0, best = 0, bestN = 0;
        const seen = [];
        eachNeighbor(i, W, H, (j) => {
          if (!land[j]) return;
          const o = owner[j];
          if (!o) { free++; return; }
          if (!counts[o]) seen.push(o);
          if (++counts[o] > bestN) { bestN = counts[o]; best = o; }
        });
        for (const o of seen) counts[o] = 0;
        if (best && bestN >= 3 && free <= 1) { owner[i] = best; filled++; changed = true; }
      }
    }
    // замкнутые дыры
    const seenHole = new Uint8Array(N), queue = new Int32Array(N);
    for (let s = 0; s < N; s++) {
      if (!land[s] || owner[s] || seenHole[s]) continue;
      let head = 0, tail = 0, by = 0, open = false;
      queue[tail++] = s; seenHole[s] = 1;
      while (head < tail) {
        const i = queue[head++], x = i % W;
        if (x === 0 || x === W - 1 || i < W || i >= N - W) open = true;
        for (const j of [i - W, i + W, x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1]) {
          if (j < 0 || j >= N) continue;
          if (!land[j]) { open = true; continue; }
          const o = owner[j];
          if (o) { if (!by) by = o; else if (by !== o) open = true; continue; }
          if (!seenHole[j]) { seenHole[j] = 1; queue[tail++] = j; }
        }
      }
      if (!open && by) { for (let k = 0; k < tail; k++) owner[queue[k]] = by; filled += tail; }
    }
    return filled;
  }

  /* Рамки клеток каждого государства (индекс 1..n) с запасом margin клеток: контуры строятся только внутри
   * своей рамки, а не по всей сетке 1703×845 — при 10+ государствах и провинциях сохранение в разы быстрее. */
  function cellBoxes(owner, count, W, H, margin) {
    const boxes = Array.from({ length: count + 1 }, () => null);
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++) {
        const o = owner[i];
        if (!o || o > count) continue;
        const b = boxes[o];
        if (!b) boxes[o] = [x, y, x, y];
        else { if (x < b[0]) b[0] = x; if (x > b[2]) b[2] = x; if (y < b[1]) b[1] = y; if (y > b[3]) b[3] = y; }
      }
    }
    return boxes.map((b) => b && [Math.max(0, b[0] - margin), Math.max(0, b[1] - margin), Math.min(W - 1, b[2] + margin), Math.min(H - 1, b[3] + margin)]);
  }

  // Контур значений, заданных в рамке box, — в координатах всей сетки (клетки).
  function boxContours(values, box) {
    const [x0, y0, x1, y1] = box;
    const mp = window.d3.contours().size([x1 - x0 + 1, y1 - y0 + 1]).thresholds([0.5])(values)[0];
    return mp.coordinates.map((poly) => poly.map((ring) => ring.map(([x, y]) => [x + x0, y + y0])));
  }

  function gridToGeometry(owner, land, idx, W, H, box) {
    if (!box) return null;
    const [x0, y0, x1, y1] = box, w = x1 - x0 + 1;
    const values = new Float64Array(w * (y1 - y0 + 1));
    let any = false;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (owner[y * W + x] === idx) { values[(y - y0) * w + x - x0] = 1; any = true; }
    if (!any) return null;
    // клетка моря вокруг суши государства: на карте заливка обрезается по берегу и доходит до кромки
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x, v = (y - y0) * w + x - x0;
      if (land[i] || values[v]) continue;
      eachNeighbor(i, W, H, (j) => { if (owner[j] === idx) values[v] = 0.75; });
    }
    const polys = [];
    for (const poly of boxContours(values, box)) {
      const rings = [];
      for (const ring of poly) {
        const pts = simplify(ring, 0.5).map(([x, y]) => [Math.round(x * CELL), Math.round(y * CELL)]);
        if (pts.length >= 4) rings.push(pts);
      }
      if (rings.length && rings[0].length >= 4) polys.push(rings);
    }
    return polys.length ? { type: "MultiPolygon", coordinates: polys } : null;
  }

  // Палитра предпросмотра провинций: заметно разные цвета, чтобы соседние провинции не сливались
  const PROV_COLORS = ["#FFD700", "#E4572E", "#4CB5F5", "#7BC950", "#B07CC6", "#F29E4C", "#EF476F", "#2EC4B6", "#C9ADA7", "#8D99AE", "#F15BB5", "#9BC53D"];

  // Провинция клетки: 0 (не раскрашено) — первая провинция государства
  const provOf = (prov, i) => prov[i] || 1;

  /* Линии между провинциями одного государства: контур каждой провинции, из которого оставлены только участки,
   * где по другую сторону — другая провинция того же государства (каждая общая граница берётся один раз).
   * Возвращает { lines: [[[x, y], …], …], labels: [{name, x, y}] } в пикселях исходной карты или null. */
  function provinceLines(owner, prov, idx, names, W, H, box) {
    const count = names.length;
    if (count < 2 || !box) return null;
    const [x0, y0, x1, y1] = box, bw = x1 - x0 + 1;
    const cells = Array.from({ length: count + 1 }, () => []);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * W + x; if (owner[i] === idx) cells[Math.min(count, provOf(prov, i))].push(i); }
    const used = cells.filter((c) => c.length).length;
    if (used < 2) return null;
    const cellAt = (x, y) => {
      const cx = Math.floor(x), cy = Math.floor(y);
      return cx >= 0 && cy >= 0 && cx < W && cy < H ? cy * W + cx : -1;
    };
    const lines = [], labels = [];
    const values = new Float64Array(bw * (y1 - y0 + 1));
    for (let p = 1; p <= count; p++) {
      if (!cells[p].length) continue;
      values.fill(0);
      for (const i of cells[p]) values[(Math.floor(i / W) - y0) * bw + (i % W) - x0] = 1;
      let best = null;
      for (const poly of boxContours(values, box)) {
        for (const ring of poly) {
          // участок ring[k] → ring[k+1] — граница с провинцией с бо́льшим номером?
          const n = ring.length - 1, div = new Uint8Array(n);
          for (let k = 0; k < n; k++) {
            const [ax, ay] = ring[k], [bx, by] = ring[k + 1];
            const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
            const nx = (-dy / len) * 0.5, ny = (dx / len) * 0.5, mx = (ax + bx) / 2, my = (ay + by) / 2;
            const c1 = cellAt(mx + nx, my + ny), c2 = cellAt(mx - nx, my - ny);
            const other = c1 >= 0 && owner[c1] === idx && provOf(prov, c1) === p ? c2 : c1;
            div[k] = other >= 0 && owner[other] === idx && provOf(prov, other) > p ? 1 : 0;
          }
          let start = div.indexOf(0);
          if (start < 0) { lines.push(ring); continue; }           // провинция-анклав целиком внутри другой
          let run = null;
          for (let s = 1; s <= n; s++) {
            const k = (start + s) % n;
            if (div[k]) { if (!run) run = [ring[k]]; run.push(ring[k + 1]); }
            else if (run) { lines.push(run); run = null; }
          }
          if (run) lines.push(run);
        }
        // подпись — в центре самого большого куска провинции
        const r = poly[0]; let a = 0, cx = 0, cy = 0;
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
          a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f;
        }
        if (a && (!best || Math.abs(a) > best.a)) best = { a: Math.abs(a), x: cx / (3 * a), y: cy / (3 * a) };
      }
      if (best) {
        // центр тяжести изогнутой провинции может выпасть наружу — берём её ближайшую клетку
        let at = cellAt(best.x, best.y);
        if (at < 0 || owner[at] !== idx || provOf(prov, at) !== p) {
          let bd = Infinity;
          for (const i of cells[p]) { const d = (i % W + 0.5 - best.x) ** 2 + (Math.floor(i / W) + 0.5 - best.y) ** 2; if (d < bd) { bd = d; at = i; } }
          best.x = at % W + 0.5; best.y = Math.floor(at / W) + 0.5;
        }
        labels.push({ name: names[p - 1], x: Math.round(best.x * CELL), y: Math.round(best.y * CELL) });
      }
    }
    const out = lines.map((l) => simplify(l, 0.5).map(([x, y]) => [Math.round(x * CELL), Math.round(y * CELL)])).filter((l) => l.length >= 2);
    return out.length ? { lines: out, labels } : null;
  }

  // Слой с canvas поверх карты, растянутый на её границы (как ImageOverlay, но с canvas).
  const CanvasOverlay = L.ImageOverlay.extend({
    _initImage() {
      const c = this._url;
      this._image = c;
      L.DomUtil.addClass(c, "leaflet-image-layer");
      if (this._zoomAnimated) L.DomUtil.addClass(c, "leaflet-zoom-animated");
      c.style.opacity = this.options.opacity;
      c.style.pointerEvents = "none";
    },
  });

  /**
   * opts: { map, nativeZ, states: [{id, name, color}], loadGrid(): Promise<grid|null>, borders: GeoJSON,
   *         loadRegions(stateId): Promise<string[]>, save({grid, geometries, provinces}): Promise, onClose(saved),
   *         mountains: [[x, y, size, kind]] из map.json — дороги их обходят, lakes — кольца озёр (дороги не идут по воде),
   *         info(stateId) -> {regions, style} — регионы с постройками и стиль построек для режима «Дороги и постройки» }
   */
  async function open(opts) {
    const { map, nativeZ } = opts;
    const ui = document.getElementById("brushBar");
    const msg = (t, err) => { const m = ui.querySelector(".brush__msg"); m.textContent = t; m.classList.toggle("is-error", !!err); };
    ui.hidden = false;
    msg("Загружаю сетку…");

    await loadD3();
    const landImg = await loadImageData("assets/land_grid.png");
    const W = landImg.width, H = landImg.height;
    const land = new Uint8Array(W * H);
    // 1 — суша, 2 — прибрежная клетка (суши меньше половины), 0 — вода; см. tools/land_grid.py
    for (let i = 0; i < W * H; i++) { const v = landImg.data[i * 4]; land[i] = v > 191 ? 1 : v > 63 ? 2 : 0; }

    // владельцы: индекс 1..n -> id государства
    let owners = opts.states.map((s) => s.id);
    let owner = new Uint8Array(W * H);
    // провинции: номер в списке названий государства (1..n), 0 — не раскрашено, то есть первая провинция
    const prov = new Uint8Array(W * H);
    const provNames = new Map();
    // города: {stateId: {провинция: [x, y]}} в пикселях карты — куда админ поставил город провинции
    const cities = {};
    // ручные правки поселений: {stateId: {towns: {провинция: {v: {№ деревни: [x, y]}, b: {"Порт#0": [x, y]}}}, roads: {links, vroads}}}
    const manual = {};
    const saved = await opts.loadGrid().catch(() => null);
    if (saved && saved.w === W && saved.h === H && Array.isArray(saved.rle)) {
      const old = unrle(saved.rle, W * H);
      const remap = saved.owners.map((id) => owners.indexOf(id) + 1);    // государство могли удалить
      for (let i = 0; i < old.length; i++) if (old[i]) owner[i] = remap[old[i] - 1] || 0;
      if (saved.prov && Array.isArray(saved.prov.rle)) {
        const oldProv = unrle(saved.prov.rle, W * H);
        for (let i = 0; i < oldProv.length; i++) if (owner[i]) prov[i] = oldProv[i];
        Object.entries(saved.prov.names || {}).forEach(([id, names]) => { if (owners.includes(id) && Array.isArray(names)) provNames.set(id, names.map(String)); });
      }
      Object.entries(saved.cities || {}).forEach(([id, c]) => { if (owners.includes(id) && c && typeof c === "object") cities[id] = { ...c }; });
      Object.entries(saved.manual || {}).forEach(([id, m]) => { if (owners.includes(id) && m && typeof m === "object") manual[id] = JSON.parse(JSON.stringify(m)); });
    } else if (opts.borders && opts.borders.features.length) {
      // сетки ещё нет — переводим существующие границы в клетки
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const ctx = c.getContext("2d");
      opts.borders.features.forEach((f) => {
        const idx = owners.indexOf(f.properties.id) + 1; if (!idx) return;
        ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#fff"; ctx.beginPath();
        const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
        polys.forEach((p) => p.forEach((r) => { r.forEach(([x, y], i) => (i ? ctx.lineTo(x / CELL, y / CELL) : ctx.moveTo(x / CELL, y / CELL))); ctx.closePath(); }));
        ctx.fill("evenodd");
        const px = ctx.getImageData(0, 0, W, H).data;
        for (let i = 0; i < W * H; i++) if (px[i * 4 + 3] > 127 && land[i]) owner[i] = idx;
      });
    }

    /* Отдельные объекты карты (города, деревни, постройки, у которых нет своей провинции) и всё, что государства
     * показывали на карте до правки. При сохранении то, что оказалось вне своей провинции (территорию стёрли или
     * перекрасили в другое государство), не пропадает, а становится отдельным объектом в той же точке. */
    let objects = (opts.objects || []).filter((o) => o && Number.isFinite(o.x) && Number.isFinite(o.y)).map((o) => ({ ...o }));
    const stateOf = (id) => opts.states.find((s) => s.id === id);
    const objInfo = (id) => { const st = stateOf(id); return st ? { color: st.color, name: st.name, style: ((opts.info && opts.info(id)) || {}).style } : null; };
    const oldItems = [];
    if (window.VPISettlements && opts.borders) {
      for (const f of opts.borders.features || []) {
        const id = f.properties.id, pv = f.properties.provinces, st = stateOf(id);
        if (!st || !pv || !Array.isArray(pv.towns) || !pv.towns.length) continue;
        const inf = (opts.info && opts.info(id)) || {};
        try {
          const prep = opts.prepareSettlements(f, inf.regions, st.color, inf.style, inf.built);
          if (prep) for (const it of prep.items) if (!it.displayOnly) oldItems.push({ id, it });
        } catch (err) { console.error(err); }
      }
    }
    const resetIds = new Set();    // государства, которым в этот раз сбросили ручные правки поселений

    // старые раскраски делались по более грубой сетке — сразу добираем пропуски у берега
    const gapsOnOpen = saved || (opts.borders && opts.borders.features.length) ? fillGaps(owner, land, W, H) : 0;
    let dirty = gapsOnOpen > 0;

    // холст предпросмотра
    const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
    const cctx = canvas.getContext("2d");
    const img = cctx.createImageData(W, H);
    const colors = [[0, 0, 0]].concat(opts.states.map((s) => hexToRgb(s.color)));
    const provColors = PROV_COLORS.map(hexToRgb);
    let current = 1, mode = "brush", radius = Number(ui.querySelector("#brushSize").value) || 6, currentProv = 1;
    function paintCell(i) {
      const o = owner[i], j = i * 4;
      if (!o) { img.data[j + 3] = 0; return; }
      // в режиме провинций выбранное государство раскрашено по провинциям, остальные приглушены
      const own = mode === "prov" && o === current;
      const c = own ? provColors[(provOf(prov, i) - 1) % provColors.length] : colors[o];
      img.data[j] = c[0]; img.data[j + 1] = c[1]; img.data[j + 2] = c[2];
      img.data[j + 3] = mode !== "prov" ? 150 : own ? 170 : 50;
    }
    function repaint() { for (let i = 0; i < W * H; i++) paintCell(i); cctx.putImageData(img, 0, 0); }
    repaint();
    const toLL = (x, y) => map.unproject([x, y], nativeZ);
    const overlay = new CanvasOverlay(canvas, L.latLngBounds(toLL(0, H * CELL), toLL(W * CELL, 0)), { opacity: 1, interactive: false }).addTo(map);

    // элементы управления
    const escHtml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const sel = ui.querySelector("#brushState");
    sel.innerHTML = opts.states.map((s, i) => `<option value="${i + 1}">${escHtml(s.name)}</option>`).join("");
    const provSel = ui.querySelector("#brushProv"), provField = ui.querySelector("#brushProvField");
    const regionsLoaded = new Set();

    // Названия провинций: регионы из таблицы государства, затем сохранённые раньше, которых в таблице уже нет
    // (их клетки не теряются, пока админ их не перекрасит). Номера клеток переводятся на новый список.
    function mergeNames(id, fromTable) {
      const idx = owners.indexOf(id) + 1;
      const old = provNames.get(id) || [];
      const names = fromTable.slice();
      const has = new Uint8Array(old.length + 1);
      for (let i = 0; i < prov.length; i++) if (owner[i] === idx && prov[i]) has[Math.min(old.length, prov[i])] = 1;
      old.forEach((n, k) => { if (has[k + 1] && !names.includes(n)) names.push(n); });
      if (!names.length) names.push(old[0] || "Столица");
      const remap = old.map((n) => names.indexOf(n) + 1);
      for (let i = 0; i < prov.length; i++) if (owner[i] === idx && prov[i]) prov[i] = remap[prov[i] - 1] || 0;
      provNames.set(id, names);
    }
    function fillProvSelect() {
      const id = owners[current - 1], names = provNames.get(id) || ["Столица"];
      if (currentProv > names.length) currentProv = 1;
      provSel.innerHTML = names.map((n, k) => `<option value="${k + 1}">${escHtml(n)}${k ? "" : " (всё нераскрашенное)"}</option>`).join("")
        + `<option value="new">+ Новая провинция…</option>`;
      provSel.value = String(currentProv);
    }
    // регионы из таблицы — один раз на государство; false, если таблица не прочиталась
    async function loadNames(id) {
      if (regionsLoaded.has(id)) return true;
      let names = [], ok = true;
      try { names = (await opts.loadRegions(id)) || []; } catch { ok = false; }
      if (regionsLoaded.has(id)) return true;
      regionsLoaded.add(id);
      mergeNames(id, names.map((n) => String(n).trim()).filter(Boolean));
      return ok;
    }
    async function enterProvinces() {
      const id = owners[current - 1];
      if (!id) return;
      if (!regionsLoaded.has(id)) {
        msg("Читаю регионы государства из таблицы…");
        const ok = await loadNames(id);
        if (!ok) msg("Регионы из таблицы не прочитались, можно добавить провинции вручную.", true);
        if (mode !== "prov" || owners[current - 1] !== id) return;
      }
      currentProv = 1;
      fillProvSelect();
      repaint();
      const names = provNames.get(id);
      msg(names.length < 2
        ? "У государства один регион. Добавьте регионы в таблице («Статистика» в «Управлении») или «+ Новая провинция»."
        : `Выберите провинцию и красьте внутри территории. Всё нераскрашенное — «${names[0]}». Между провинциями на карте будет пунктир.`);
    }
    // Режим «Города»: значок на месте города каждой провинции (золотой — поставлен админом)
    const cityLayer = L.layerGroup();
    const settleOpts = () => ({ owner, prov, land, W, H, owners, names: (id) => provNames.get(id), cities, manual, mountains: opts.mountains || [], lakes: opts.lakes || [] });
    function drawCities() {
      cityLayer.clearLayers();
      if (!window.VPISettlements) return;
      for (const c of window.VPISettlements.cityPoints(settleOpts())) {
        L.circleMarker(toLL(c.x, c.y), { radius: 7, weight: 2, color: "#000", fillColor: c.set ? "#FFD700" : "#FFFFFF", fillOpacity: 0.95, interactive: false })
          .bindTooltip(escHtml(c.name), { permanent: true, direction: "top", offset: [0, -8], className: "province-label" }).addTo(cityLayer);
      }
    }
    // Названия провинций для режимов «Города» и «Дороги и постройки». Сохранённых в сетке хватает, ждём таблицу
    // только у государств без них, и не дольше 8 секунд: медленная таблица не должна вешать режим.
    async function namesReady() {
      const need = owners.filter((id, i) => owner.includes(i + 1) && !provNames.has(id) && !regionsLoaded.has(id));
      if (!need.length) return;
      msg(`Читаю регионы государств из таблиц (${need.length})…`);
      await Promise.race([Promise.all(need.map(loadNames)), new Promise((r) => setTimeout(r, 8000))]);
    }
    async function enterCities() {
      await namesReady();
      if (mode !== "city") return;
      cityLayer.addTo(map);
      drawCities();
      msg("Щёлкните внутри провинции — туда встанет её город. Белые точки — место по умолчанию (середина провинции), золотые — выбранные вами. Карту можно двигать мышью.");
    }
    function placeCity(e) {
      if (mode !== "city") return;
      const p = map.project(e.latlng, nativeZ), cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL);
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) return;
      const i = cy * W + cx, o = owner[i];
      if (!o) { msg("Здесь нет государства — щёлкните внутри провинции.", true); return; }
      const id = owners[o - 1], names = provNames.get(id) || ["Столица"];
      const name = names[Math.min(names.length, provOf(prov, i)) - 1];
      (cities[id] = cities[id] || {})[name] = [Math.round((cx + 0.5) * CELL), Math.round((cy + 0.5) * CELL)];
      dirty = true;
      drawCities();
      msg(`Город провинции «${name}» поставлен. Деревни, дороги и постройки разложатся вокруг него после «Сохранить».`);
    }
    map.on("click", placeCity);

    /* Режим «Дороги и постройки»: города, деревни и постройки — настоящие значки, их можно перетаскивать;
     * дорогу можно выбрать щелчком и двигать её точки, удалить или нарисовать новую. Правки хранятся
     * в сетке (grid.manual) и переживают следующее сохранение кисти. Дороги государства, которые тронули
     * руками, дальше не прокладываются заново, пока их не сбросить. */
    const settleLayer = L.layerGroup(), roadLayer = L.layerGroup(), handleLayer = L.layerGroup();
    const settleBar = ui.querySelector("#brushSettle");
    let res = null, costs = null, picked = null, drawingRoad = null;
    const S = () => window.VPISettlements;
    const cellIdx = (x, y) => { const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL); return cx >= 0 && cy >= 0 && cx < W && cy < H ? cy * W + cx : -1; };
    const provAt = (x, y) => {
      const i = cellIdx(x, y), o = i >= 0 ? owner[i] : 0;
      if (!o) return null;
      const id = owners[o - 1], names = provNames.get(id) || ["Столица"];
      return { id, name: names[Math.min(names.length, provOf(prov, i)) - 1] };
    };
    const wet = (x, y) => { const i = cellIdx(x, y); return i < 0 || !costs[i]; };
    // доля точек отрезков дороги, попавших в воду (по шагу в полклетки)
    const wetShare = (line) => {
      let n = 0, w = 0;
      for (let k = 1; k < line.length; k++) {
        const [ax, ay] = line[k - 1], [bx, by] = line[k], steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)));
        for (let s2 = 0; s2 <= steps; s2++) { n++; if (wet(ax + ((bx - ax) * s2) / steps, ay + ((by - ay) * s2) / steps)) w++; }
      }
      return n ? w / n : 0;
    };
    const mTown = (id, name) => { const m = (manual[id] = manual[id] || {}); m.towns = m.towns || {}; return (m.towns[name] = m.towns[name] || {}); };
    // первая ручная правка дорог государства «замораживает» его текущие дороги: дальше меняем копию
    function frozen(id) {
      const m = (manual[id] = manual[id] || {});
      if (!m.roads) {
        const r = res[id] || { links: [], towns: [] };
        m.roads = { links: r.links.map((l) => l.map((q) => q.slice())), vroads: Object.fromEntries(r.towns.map((t) => [t.name, t.vroads.map((l) => l.map((q) => q.slice()))])) };
      }
      return m.roads;
    }
    function recompute() {
      res = S().compute(settleOpts());
    }
    const iconCache = new WeakMap();
    const iconURL = (spr) => { let u = iconCache.get(spr); if (!u) { u = spr.c.toDataURL(); iconCache.set(spr, u); } return u; };
    function iconFor(it) {
      // тот же размер, что на карте (assets/settlements.js, drawIcons): в масштабе карты, но не крупнее своего
      const k = Math.pow(2, map.getZoom() - nativeZ);
      let w = Math.min(it.w * k, it.w);
      if (it.min) w = Math.max(w, it.min);
      const sc = w / it.spr.nw;
      return L.icon({ iconUrl: iconURL(it.spr), iconSize: [it.spr.w * sc, it.spr.h * sc], iconAnchor: [it.spr.ax * sc, it.spr.ay * sc], className: "settle-icon settle-icon--" + ["city", "village", "building"][it.kind] });
    }
    const markers = [];
    function drawSettle() {
      settleLayer.clearLayers(); roadLayer.clearLayers(); markers.length = 0;
      if (!res) return;
      for (const st of opts.states) {
        const r = res[st.id];
        if (!r || !r.towns.length) continue;
        const inf = (opts.info && opts.info(st.id)) || {};
        // дороги: link — между городами, v — к деревне (видна, только если деревня показана на карте)
        r.links.forEach((line, i) => addRoad(line, { id: st.id, kind: "link", i }));
        const regions = inf.regions || [];
        r.towns.forEach((t) => {
          const reg = regions.find((x) => x.name === t.name) || regions[t.i] || null;
          const nv = reg ? Math.min(t.villages.length, S().villagesFor(Number(reg.population) || 0)) : Math.min(t.villages.length, 2);
          t.vroads.forEach((line, v) => { if (v < nv) addRoad(line, { id: st.id, kind: "v", town: t.name, v }); });
        });
        const allowed = (t, x, y) => {
          const p = provAt(x, y);
          return p?.id === st.id && p.name === t.name && !wet(x, y);
        };
        const prep = S().prepare({ towns: r.towns, links: [] }, regions, st.color, inf.style, allowed, inf.built);
        if (!prep) continue;
        for (const it of prep.items) {
          const mk = L.marker(toLL(it.x, it.y), { icon: iconFor(it), draggable: !it.displayOnly, zIndexOffset: it.kind === 0 ? 0 : it.kind === 1 ? 100 : 200, autoPan: true })
            .bindTooltip(escHtml(it.kind === 0 ? it.ref.town : it.kind === 1 ? `Деревня · ${it.ref.town}` : `${it.tip.name} · ${it.tip.town}`), { direction: "top", offset: [0, -10] });
          mk.on("dragend", () => dropItem(st.id, it, mk));
          mk.addTo(settleLayer);
          markers.push([mk, it]);
        }
      }
      drawObjects();
      if (picked) showHandles();
    }
    // отдельные объекты: перетаскиваются куда угодно на суше, правая кнопка мыши — удалить
    function drawObjects() {
      const live = objects.map((o) => ({ ...o, o: (provAt(o.x, o.y) || {}).id || "" }));
      const prep = S().prepareObjects(live, objInfo);
      if (!prep) return;
      for (const it of prep.items) {
        const obj = objects.find((o) => o.id === it.ref.obj), own = live.find((o) => o.id === it.ref.obj).o;
        const what = it.kind === 0 ? it.tip.name : it.kind === 1 ? "Деревня" : it.tip.name;
        const mk = L.marker(toLL(it.x, it.y), { icon: iconFor(it), draggable: true, zIndexOffset: 300, autoPan: true })
          .bindTooltip(escHtml(`${what} · ${own ? (stateOf(own) || {}).name || own : "без хозяина"}`) + "<br><small>правая кнопка — удалить</small>", { direction: "top", offset: [0, -10] });
        mk.on("dragend", () => {
          const p = map.project(mk.getLatLng(), nativeZ), x = Math.round(p.x), y = Math.round(p.y);
          if (wet(x, y)) { mk.setLatLng(toLL(obj.x, obj.y)); msg("Сюда нельзя: это вода.", true); return; }
          obj.x = x; obj.y = y; dirty = true;
          const h = provAt(x, y);
          msg(h ? `Передвинуто. Хозяин — «${(stateOf(h.id) || {}).name || h.id}» (по территории под объектом).` : "Передвинуто. Здесь ничья земля: объект без хозяина.");
          drawSettle();
        });
        mk.on("contextmenu", (e) => {
          L.DomEvent.preventDefault(e.originalEvent || e);
          if (!confirm(`Удалить с карты: ${what}?`)) return;
          objects = objects.filter((o) => o !== obj); dirty = true;
          drawSettle(); msg("Объект удалён с карты.");
        });
        mk.addTo(settleLayer);
        markers.push([mk, it]);
      }
    }
    function addRoad(line, ref) {
      if (!line || line.length < 2) return;
      const lls = line.map(([x, y]) => toLL(x, y));
      const sel = picked && sameRoad(picked, ref);
      L.polyline(lls, { color: "#180f08", weight: 7, opacity: 0.7, interactive: false }).addTo(roadLayer);
      const pl = L.polyline(lls, { color: sel ? "#FF6A3D" : "#C2A262", weight: 4, opacity: 1, bubblingMouseEvents: false }).addTo(roadLayer);
      pl.on("click", () => { if (drawingRoad) return; picked = ref; drawSettle(); roadMsg(); });
      pl.bindTooltip(ref.kind === "link" ? "Дорога между городами" : `Дорога к деревне · ${ref.town}`, { sticky: true });
    }
    const sameRoad = (a, b) => a.id === b.id && a.kind === b.kind && (a.kind === "link" ? a.i === b.i : a.town === b.town && a.v === b.v);
    function roadRef(ref, roads) {
      if (ref.kind === "link") return roads.links[ref.i];
      const list = roads.vroads[ref.town] || (roads.vroads[ref.town] = []);
      return list[ref.v];
    }
    function setRoad(ref, line) {
      const roads = frozen(ref.id);
      if (ref.kind === "link") { if (line) roads.links[ref.i] = line; else roads.links.splice(ref.i, 1); }
      else { const list = roads.vroads[ref.town] || (roads.vroads[ref.town] = []); list[ref.v] = line || []; }
      dirty = true;
    }
    function currentLine() {
      if (!picked || !res[picked.id]) return null;
      if (manual[picked.id] && manual[picked.id].roads) return roadRef(picked, manual[picked.id].roads);
      const r = res[picked.id];
      if (picked.kind === "link") return r.links[picked.i];
      const t = r.towns.find((x) => x.name === picked.town);
      return t && t.vroads[picked.v];
    }
    // точки выбранной дороги: большие — двигать (правая кнопка — убрать точку), маленькие посередине — добавить точку
    function showHandles() {
      handleLayer.clearLayers();
      const line = currentLine();
      if (!line || line.length < 2) { picked = null; return; }
      const commit = (next) => { setRoad(picked, next); recompute(); drawSettle(); roadMsg(); };
      line.forEach((pt, k) => {
        const h = L.marker(toLL(pt[0], pt[1]), { draggable: true, icon: L.divIcon({ className: "road-handle", iconSize: [14, 14] }), zIndexOffset: 1000 }).addTo(handleLayer);
        h.on("dragend", () => { const p = map.project(h.getLatLng(), nativeZ); const next = line.map((q) => q.slice()); next[k] = [Math.round(p.x), Math.round(p.y)]; commit(next); });
        h.on("contextmenu", (e) => { L.DomEvent.preventDefault(e.originalEvent || e); if (line.length <= 2) return; commit(line.filter((_, j) => j !== k).map((q) => q.slice())); });
      });
      for (let k = 1; k < line.length; k++) {
        const mx = (line[k - 1][0] + line[k][0]) / 2, my = (line[k - 1][1] + line[k][1]) / 2;
        const h = L.marker(toLL(mx, my), { draggable: true, icon: L.divIcon({ className: "road-handle road-handle--mid", iconSize: [10, 10] }), zIndexOffset: 900 }).addTo(handleLayer);
        h.on("dragend", () => { const p = map.project(h.getLatLng(), nativeZ); const next = line.map((q) => q.slice()); next.splice(k, 0, [Math.round(p.x), Math.round(p.y)]); commit(next); });
      }
    }
    function roadMsg() {
      if (!picked) { msg("Перетаскивайте города, деревни и постройки. Щёлкните по дороге, чтобы править её точки, или нарисуйте новую."); return; }
      const line = currentLine(), w = line ? wetShare(line) : 0;
      msg(w > 0.02
        ? `Дорога выбрана. Часть её (${Math.round(w * 100)}%) идёт по воде — перетащите точки на сушу. Маленькие точки посередине добавляют изгиб, правая кнопка мыши по точке убирает её.`
        : "Дорога выбрана: тащите большие точки, маленькие посередине добавляют изгиб, правая кнопка мыши по точке убирает её. «Удалить дорогу» — убрать совсем.", w > 0.02);
    }
    // значок отпустили: проверяем место, запоминаем правку, раскладываем заново
    function dropItem(id, it, mk) {
      const p = map.project(mk.getLatLng(), nativeZ), x = Math.round(p.x), y = Math.round(p.y);
      const back = (t) => { mk.setLatLng(toLL(it.x, it.y)); msg(t, true); };
      if (wet(x, y)) return back("Сюда нельзя: это вода.");
      const here = provAt(x, y);
      if (it.kind === 0 || it.kind === 1) {
        if (!here || here.id !== id || here.name !== it.ref.town) return back(`${it.kind === 0 ? "Город" : "Деревня"} остаётся в своей провинции «${it.ref.town}».`);
        if (it.kind === 0) (cities[id] = cities[id] || {})[it.ref.town] = [x, y];
        else {
          const t = mTown(id, it.ref.town); (t.v = t.v || {})[it.ref.v] = [x, y];
          // если дороги государства правлены руками — тянем за деревней конец её дороги
          const m = manual[id];
          const vr = m && m.roads && m.roads.vroads[it.ref.town] && m.roads.vroads[it.ref.town][it.ref.v];
          if (vr && vr.length >= 2) vr[0] = [x, y];
        }
      } else {
        const t = mTown(id, it.ref.town); (t.b = t.b || {})[it.ref.b] = [x, y];
      }
      dirty = true;
      recompute(); drawSettle();
      const fixed = manual[id] && manual[id].roads;
      msg(it.kind === 2 ? "Постройка передвинута." : fixed ? "Передвинуто. Дороги этого государства правлены вручную, поэтому сами не перестроились — поправьте их или «Сбросить правки»." : "Передвинуто, дороги проложены заново.");
    }
    function refreshIcons() { for (const [mk, it] of markers) mk.setIcon(iconFor(it)); }
    async function enterSettle() {
      try {
        await namesReady();
        if (mode !== "settle") return;
        msg("Раскладываю города, деревни и дороги…");
        await new Promise((r) => setTimeout(r, 30));
        if (mode !== "settle") return;
        costs = S().costGrid(settleOpts());
        recompute();
        overlay.setOpacity(0.35);
        roadLayer.addTo(map); settleLayer.addTo(map); handleLayer.addTo(map);
        map.on("zoomend", refreshIcons);
        drawSettle();
        roadMsg();
      } catch (err) {
        console.error(err);
        msg("Не удалось показать города и дороги: " + err.message, true);
      }
    }
    function leaveSettle() {
      if (drawingRoad) { drawingRoad.layer.remove(); drawingRoad = null; }
      if (addSel.value !== "") { addSel.value = ""; addSel.onchange(); }
      picked = null;
      roadLayer.remove(); settleLayer.remove(); handleLayer.remove(); handleLayer.clearLayers();
      map.off("zoomend", refreshIcons);
      overlay.setOpacity(1);
    }
    const addSel = ui.querySelector("#settleAdd"), addName = ui.querySelector("#settleAddName"), addTier = ui.querySelector("#settleAddTier");
    const blist = ui.querySelector("#settleBList");
    if (blist && window.VPIBuildings && !blist.options.length) blist.innerHTML = window.VPIBuildings.LIBRARY.map((b) => `<option value="${escHtml(b.name)}">`).join("");
    addSel.onchange = () => {
      const t = addSel.value;
      addName.hidden = t === "" || t === "1";
      addTier.hidden = t !== "0";
      addName.placeholder = t === "0" ? "Название города" : "Постройка";
      addName.setAttribute("list", t === "2" ? "settleBList" : "");
      addName.value = "";
      if (t !== "") msg(t === "0" ? "Впишите название и щёлкните по карте — там встанет город. Хозяин — государство, чья территория под ним." : t === "1" ? "Щёлкните по карте — там встанет деревня." : "Выберите постройку из списка и щёлкните по карте.");
      else roadMsg();
    };
    function placeObject(pt) {
      const t = Number(addSel.value);
      if (wet(pt[0], pt[1])) { msg("Сюда нельзя: это вода.", true); return; }
      const name = addName.value.trim();
      const o = { id: S().newObjId(), t, x: pt[0], y: pt[1], o: "" };
      const h = provAt(pt[0], pt[1]);
      if (h) { o.o = h.id; o.from = (stateOf(h.id) || {}).name || h.id; const st = (opts.info && opts.info(h.id)) || {}; if (st.style) o.s = st.style; }
      if (t === 0) { o.n = name || "Город"; o.tier = Number(addTier.value) || 0; }
      if (t === 2) {
        const b = window.VPIBuildings && window.VPIBuildings.findBuilding(name);
        if (!b) { msg("Такой постройки нет в списке — выберите из подсказок.", true); return; }
        o.b = b.name;
      }
      objects.push(o); dirty = true;
      drawSettle();
      msg(`Поставлено${h ? `, хозяин — «${(stateOf(h.id) || {}).name || h.id}»` : ", без хозяина"}. Можно ставить ещё или выбрать «Поставить…», чтобы закончить.`);
    }
    function settleClick(e) {
      if (mode !== "settle") return;
      const p = map.project(e.latlng, nativeZ), pt = [Math.round(p.x), Math.round(p.y)];
      if (addSel.value !== "" && !drawingRoad) { placeObject(pt); return; }
      if (drawingRoad) {
        drawingRoad.pts.push(pt);
        drawingRoad.layer.setLatLngs(drawingRoad.pts.map(([x, y]) => toLL(x, y)));
        msg(wet(pt[0], pt[1]) ? "Эта точка в воде — дорога пройдёт по морю. Щёлкните на суше." : `Точек: ${drawingRoad.pts.length}. Щёлкайте дальше, затем «Готово».`, wet(pt[0], pt[1]));
        return;
      }
      if (picked) { picked = null; handleLayer.clearLayers(); drawSettle(); roadMsg(); }
    }
    map.on("click", settleClick);
    const newBtn = ui.querySelector("#settleNew");
    newBtn.onclick = () => {
      if (!res) return;
      if (!drawingRoad) {
        picked = null; handleLayer.clearLayers(); drawSettle();
        drawingRoad = { pts: [], layer: L.polyline([], { color: "#FF6A3D", weight: 4, dashArray: "6 6", interactive: false }).addTo(map) };
        newBtn.textContent = "Готово";
        msg("Щёлкайте по карте точки новой дороги (лучше от города к городу), затем «Готово».");
        return;
      }
      const pts = drawingRoad.pts;
      drawingRoad.layer.remove(); drawingRoad = null;
      newBtn.textContent = "Новая дорога";
      if (pts.length < 2) { roadMsg(); return; }
      // дорога принадлежит государству, в чьей провинции она начинается (иначе — выбранному в списке)
      const here = provAt(pts[0][0], pts[0][1]) || provAt(pts[pts.length - 1][0], pts[pts.length - 1][1]);
      const id = here ? here.id : owners[current - 1];
      if (!res[id] || !res[id].towns.length) { msg("Дорогу можно провести только у государства с городами.", true); return; }
      const roads = frozen(id);
      roads.links.push(pts);
      dirty = true;
      picked = { id, kind: "link", i: roads.links.length - 1 };
      recompute(); drawSettle(); roadMsg();
    };
    ui.querySelector("#settleDelete").onclick = () => {
      if (!picked) { msg("Сначала щёлкните по дороге.", true); return; }
      setRoad(picked, null);
      picked = null; handleLayer.clearLayers();
      recompute(); drawSettle();
      msg("Дорога удалена.");
    };
    ui.querySelector("#settleReset").onclick = () => {
      const id = owners[current - 1], st = opts.states[current - 1];
      if (!manual[id]) { msg(`У «${st ? st.name : id}» нет ручных правок.`); return; }
      if (!confirm(`Сбросить ручные правки дорог, деревень и построек государства «${st ? st.name : id}»?`)) return;
      delete manual[id];
      if (cities[id]) delete cities[id];
      resetIds.add(id);
      dirty = true;
      picked = null; handleLayer.clearLayers();
      recompute(); drawSettle();
      msg("Правки сброшены: дороги, деревни и постройки разложены автоматически.");
    };

    sel.onchange = () => { current = Number(sel.value); if (mode === "prov") enterProvinces(); };
    provSel.onchange = () => {
      if (provSel.value !== "new") { currentProv = Number(provSel.value); return; }
      const id = owners[current - 1], names = provNames.get(id) || ["Столица"];
      const name = (prompt("Название новой провинции") || "").trim();
      if (name && !names.includes(name)) {
        if (names.length >= 250) { msg("Слишком много провинций.", true); }
        else { names.push(name); provNames.set(id, names); currentProv = names.length; }
      } else if (name) currentProv = names.indexOf(name) + 1;
      fillProvSelect();
    };
    ui.querySelector("#brushSize").oninput = (e) => { radius = Number(e.target.value); ui.querySelector("#brushSizeOut").textContent = radius; };
    ui.querySelector("#brushSizeOut").textContent = radius;
    const setMode = (m) => {
      const was = mode;
      mode = m;
      provField.hidden = m !== "prov";
      settleBar.hidden = m !== "settle";
      if (m !== "city") cityLayer.remove();
      if (was === "settle" && m !== "settle") leaveSettle();
      if (m === "prov") enterProvinces();
      else if (m === "city") { if (was === "prov") repaint(); enterCities(); }
      else if (m === "settle") { if (was === "prov") repaint(); if (was !== "settle") enterSettle(); }
      else if (was === "prov" || was === "city" || was === "settle") { if (was === "prov") repaint(); msg("Выберите государство и красьте сушу. Колесо мыши — масштаб, «Рука» — двигать карту."); }
      ui.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
      const free = m === "pan" || m === "city" || m === "settle";
      if (free) map.dragging.enable(); else map.dragging.disable();
      map.getContainer().style.cursor = m === "pan" ? "" : "crosshair";
      map.getContainer().style.touchAction = free ? "" : "none";
      window.VPI_PAINTING = m !== "pan";
    };
    ui.querySelectorAll("[data-mode]").forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
    setMode("brush");
    msg(!opts.states.length ? "Сначала добавьте государство в «Управлении»."
      : gapsOnOpen ? `Пустые места у берегов и внутри границ заполнены (${gapsOnOpen} клеток) — нажмите «Сохранить», чтобы они появились на карте.`
      : "Выберите государство и красьте сушу. Колесо мыши — масштаб, «Рука» — двигать карту.");

    // рисование
    let drawing = false, last = null;
    const cellAt = (e) => {
      const p = map.project(map.mouseEventToLatLng(e), nativeZ);
      return [p.x / CELL, p.y / CELL];
    };
    function stamp(cx, cy) {
      const val = mode === "erase" ? 0 : current;
      const provMode = mode === "prov";
      const r = radius, x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        if (dx * dx + dy * dy > r * r) continue;
        const i = y * W + x;
        if (provMode) {
          // провинции красятся только внутри территории выбранного государства
          if (owner[i] !== current || prov[i] === currentProv) continue;
          prov[i] = currentProv; paintCell(i); dirty = true;
          continue;
        }
        if (!land[i] || owner[i] === val) continue;
        owner[i] = val; prov[i] = 0; paintCell(i); dirty = true;
      }
      cctx.putImageData(img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    }
    function strokeTo(c) {
      if (!last) { stamp(c[0], c[1]); last = c; return; }
      const d = Math.hypot(c[0] - last[0], c[1] - last[1]), steps = Math.max(1, Math.ceil(d / Math.max(1, radius / 2)));
      for (let s = 1; s <= steps; s++) stamp(last[0] + ((c[0] - last[0]) * s) / steps, last[1] + ((c[1] - last[1]) * s) / steps);
      last = c;
    }
    const el = map.getContainer();
    const down = (e) => { if (mode === "pan" || mode === "city" || mode === "settle" || e.button > 0) return; if (!current && mode === "brush") return; drawing = true; last = null; strokeTo(cellAt(e)); e.preventDefault(); };
    const move = (e) => { if (drawing) strokeTo(cellAt(e)); };
    const up = () => { drawing = false; last = null; };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);

    function close(savedFlag) {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      map.off("click", placeCity);
      map.off("click", settleClick);
      if (mode === "settle") leaveSettle();
      settleBar.hidden = true;
      cityLayer.remove();
      overlay.remove();
      map.dragging.enable();
      el.style.cursor = ""; el.style.touchAction = "";
      window.VPI_PAINTING = false;
      ui.hidden = true;
      opts.onClose(savedFlag);
    }

    ui.querySelector("#brushCancel").onclick = () => {
      if (dirty && !confirm("Выйти без сохранения? Нарисованное пропадёт.")) return;
      close(false);
    };
    /* Привязка к точкам карты, перед раскладкой поселений при сохранении (сетка уже новая):
     * 1) всё, что государство показывало до правки и что по-прежнему в его провинции, закрепляется на своём месте
     *    (город, деревня или постройка не переезжают, когда меняется форма провинции);
     * 2) то, что оказалось вне своей провинции, становится отдельным объектом в той же точке. Хозяин — государство,
     *    чья теперь там территория (захват), или никто (территорию стёрли);
     * 3) отдельный объект на территории государства занимает свободное место в его провинции: город — если
     *    у провинции ещё нет города (новая провинция из захваченной земли), деревня — свободную деревню,
     *    постройка — такую же постройку из списка региона, которой на карте ещё нет. Тогда он снова часть провинции. */
    function bindObjects() {
      const S = window.VPISettlements;
      const near = (a, b) => Array.isArray(a) && Array.isArray(b) && Math.abs(a[0] - b[0]) <= CELL && Math.abs(a[1] - b[1]) <= CELL;
      const pinOf = (id, it) => {
        const town = it.ref.town;
        if (it.kind === 0) return cities[id] && cities[id][town];
        const m = manual[id] && manual[id].towns && manual[id].towns[town];
        if (!m) return null;
        return it.kind === 1 ? m.v && m.v[it.ref.v] : m.b && m.b[it.ref.b];
      };
      const setPin = (id, kind, town, sub, pt) => {
        if (kind === 0) { (cities[id] = cities[id] || {})[town] = pt; return; }
        const t = mTown(id, town);
        if (kind === 1) (t.v = t.v || {})[sub] = pt; else (t.b = t.b || {})[sub] = pt;
      };
      const dropPin = (id, kind, town, sub) => {
        if (kind === 0) { if (cities[id]) delete cities[id][town]; return; }
        const m = manual[id] && manual[id].towns && manual[id].towns[town];
        if (m && kind === 1 && m.v) delete m.v[sub];
        if (m && kind === 2 && m.b) delete m.b[sub];
      };
      const lostB = [];          // постройки, которые государство потеряло (уходят из его таблицы)
      const stays = new Set();   // "id|провинция|c" / "|v3" / "|b:Ферма#0" — места, занятые тем, что осталось на месте
      let lost = 0, taken = 0;
      const takenBy = {};
      for (const { id, it } of oldItems) {
        const town = it.ref.town, sub = it.kind === 1 ? it.ref.v : it.kind === 2 ? it.ref.b : null;
        const tag = `${id}|${town}|${it.kind === 0 ? "c" : it.kind === 1 ? "v" + sub : "b:" + sub}`;
        const at = [Math.round(it.x), Math.round(it.y)], pin = pinOf(id, it);
        // админ в этот раз передвинул его сам — значит, он не потерян, а переехал
        if (pin && !near(pin, at)) { stays.add(tag); continue; }
        const here = provAt(at[0], at[1]);
        if (here && here.id === id && here.name === town) {
          stays.add(tag);
          if (!resetIds.has(id) && !pin) setPin(id, it.kind, town, sub, at);
          continue;
        }
        const st = stateOf(id), inf = (opts.info && opts.info(id)) || {};
        objects.push(S.itemsToObjects([it], here ? here.id : "", st ? st.name : id, inf.style)[0]);
        if (it.kind === 2) { const cut = sub.lastIndexOf("#"); lostB.push({ id, town, raw: sub.slice(0, cut), idx: Number(sub.slice(cut + 1)), b: it.bname }); }
        dropPin(id, it.kind, town, sub);
        if (here) { taken++; const n = (stateOf(here.id) || {}).name || here.id; takenBy[n] = (takenBy[n] || 0) + 1; } else lost++;
      }
      // хозяин каждого отдельного объекта — по территории под ним
      let moved = 0;
      for (const o of objects) { const h = provAt(o.x, o.y), was = o.o || ""; o.o = h ? h.id : ""; if (was !== o.o) moved++; }
      // объекты занимают свободные места в провинциях
      const adopted = [];
      const regionOf = (id, name) => { const regs = ((opts.info && opts.info(id)) || {}).regions || []; return regs.find((r) => r.name === name) || null; };
      const left = [];
      for (const o of objects) {
        const h = provAt(o.x, o.y);
        let done = false;
        if (h) {
          const key = `${h.id}|${h.name}|`;
          if (o.t === 0 && !stays.has(key + "c") && !(cities[h.id] && cities[h.id][h.name])) {
            setPin(h.id, 0, h.name, null, [o.x, o.y]); stays.add(key + "c"); adopted.push({ o, id: h.id, town: h.name, kind: 0 }); done = true;
          } else if (o.t === 1) {
            const reg = regionOf(h.id, h.name), nv = reg ? S.villagesFor(Number(reg.population) || 0) : 2;
            const m = manual[h.id] && manual[h.id].towns && manual[h.id].towns[h.name];
            for (let j = 0; j < Math.min(nv, S.VILLAGE_SLOTS); j++) {
              if (stays.has(key + "v" + j) || (m && m.v && m.v[j])) continue;
              setPin(h.id, 1, h.name, j, [o.x, o.y]); stays.add(key + "v" + j); adopted.push({ o, id: h.id, town: h.name, kind: 1, sub: j }); done = true; break;
            }
          } else if (o.t === 2) {
            const reg = regionOf(h.id, h.name), VB = window.VPIBuildings;
            const counts = {};
            for (const raw of (reg && reg.buildings) || []) {
              const { name, n } = S.parseBuilding(raw), b = VB.findBuilding(name);
              const have = counts[name] || 0;
              counts[name] = have + n;
              if ((b ? b.name : name) !== o.b) continue;
              for (let k = 0; k < n && !done; k++) {
                const sub = name + "#" + (have + k);
                const m = manual[h.id] && manual[h.id].towns && manual[h.id].towns[h.name];
                if (stays.has(key + "b:" + sub) || (m && m.b && m.b[sub])) continue;
                setPin(h.id, 2, h.name, sub, [o.x, o.y]); stays.add(key + "b:" + sub); adopted.push({ o, id: h.id, town: h.name, kind: 2, sub }); done = true;
              }
              if (done) break;
            }
          }
        }
        if (!done) left.push(o);
      }
      // Таблицы: потерянные постройки убираются из «Регионов» и «Построено» прежнего владельца, захваченные
      // добавляются в регион захватчика, под которым они стоят (если такой регион есть в его таблице).
      const VB = window.VPIBuildings, adds = [], addCount = {};
      for (const o of left) {
        if (o.t !== 2 || !o.b) continue;
        const h = provAt(o.x, o.y), reg = h && regionOf(h.id, h.name);
        if (!reg) continue;
        let raw = o.b, have = 0;
        for (const r0 of reg.buildings || []) {
          const { name, n } = S.parseBuilding(r0), lib = VB.findBuilding(name);
          if ((lib ? lib.name : name) === o.b) { raw = name; have += n; }
        }
        const ck = `${h.id}|${h.name}|${raw}`;
        const idx = have + (addCount[ck] || 0);
        addCount[ck] = (addCount[ck] || 0) + 1;
        adds.push({ o, id: h.id, town: h.name, raw, idx });
      }
      const transfers = [];
      if ((lostB.length || adds.length) && confirm(`Обновить таблицы государств по карте?\n`
        + (lostB.length ? `— убрать у прежних владельцев построек: ${lostB.length}\n` : "")
        + (adds.length ? `— добавить новым хозяевам (в регион под постройкой): ${adds.length}\n` : "")
        + `\nМеняются колонка «Постройки» на листе «Регионы» и «Построено» на листе «Стройки». «Отмена» — только карта.`)) {
        // у прежнего владельца оставшиеся постройки того же вида получают номера по порядку, места сохраняются
        const groups = new Map();
        for (const l of lostB) {
          const k = `${l.id}|${l.town}|${l.raw}`;
          if (!groups.has(k)) groups.set(k, { ...l, gone: new Set() });
          groups.get(k).gone.add(l.idx);
          transfers.push({ id: l.id, region: l.town, b: l.b, d: -1 });
        }
        for (const g of groups.values()) {
          const m = manual[g.id] && manual[g.id].towns && manual[g.id].towns[g.town];
          if (!m || !m.b) continue;
          const keep = Object.keys(m.b).filter((k) => k.slice(0, k.lastIndexOf("#")) === g.raw)
            .map((k) => Number(k.slice(k.lastIndexOf("#") + 1))).filter((i) => !g.gone.has(i)).sort((a, b) => a - b);
          const pts = keep.map((i) => m.b[g.raw + "#" + i]);
          for (const k of Object.keys(m.b)) if (k.slice(0, k.lastIndexOf("#")) === g.raw) delete m.b[k];
          pts.forEach((pt, j) => { m.b[g.raw + "#" + j] = pt; });
        }
        for (const a of adds) {
          transfers.push({ id: a.id, region: a.town, b: a.o.b, d: 1, obj: a.o });
          setPin(a.id, 2, a.town, a.raw + "#" + a.idx, [a.o.x, a.o.y]);
          left.splice(left.indexOf(a.o), 1);
        }
      }
      objects = left;
      let joined = 0;
      return {
        // раскладка не приняла место (деревня вне свободных мест провинции и т. п.) — объект остаётся отдельным
        verify(res) {
          for (const a of adopted) {
            const r = res[a.id], t = r && r.towns.find((x) => x.name === a.town);
            const ok = t && (a.kind === 0 ? near([t.x, t.y], [a.o.x, a.o.y])
              : a.kind === 1 ? t.villages[a.sub] && Math.hypot(t.villages[a.sub][0] - a.o.x, t.villages[a.sub][1] - a.o.y) < CELL * 1.5 : true);
            if (ok) { joined++; continue; }
            dropPin(a.id, a.kind, a.town, a.sub);
            objects.push(a.o);
          }
        },
        transfers,
        report() {
          const parts = [];
          if (taken) parts.push(`перешли к другому государству: ${taken} (${Object.entries(takenBy).map(([n, c]) => `«${n}» ${c}`).join(", ")})`);
          if (lost) parts.push(`остались на карте без хозяина: ${lost}`);
          if (moved) parts.push(`отдельные объекты сменили хозяина: ${moved}`);
          if (joined) parts.push(`вошли в провинции новых хозяев: ${joined}`);
          return parts.length ? "Города, деревни и постройки вне своих провинций не удалены:\n— " + parts.join("\n— ") + (transfers.length ? `\n\nТаблицы: изменений построек ${transfers.length}.` : "") : "";
        },
      };
    }

    ui.querySelector("#brushSave").onclick = async () => {
      const btn = ui.querySelector("#brushSave");
      btn.disabled = true; msg("Строю границы…");
      let report = "", transfers = [];
      try {
        await new Promise((r) => setTimeout(r, 30));
        fillGaps(owner, land, W, H);
        const geometries = {}, provinces = {};
        const boxes = cellBoxes(owner, owners.length, W, H, 2);
        // названия провинций нужны и одно-провинциальным государствам: по ним город получает население и постройки
        msg("Читаю регионы государств…");
        await Promise.all(owners.filter((id, i) => owner.includes(i + 1)).map(loadNames));
        msg("Строю границы…");
        await new Promise((r) => setTimeout(r, 0));
        owners.forEach((id, i) => {
          geometries[id] = gridToGeometry(owner, land, i + 1, W, H, boxes[i + 1]);
          provinces[id] = geometries[id] && provNames.has(id) ? provinceLines(owner, prov, i + 1, provNames.get(id), W, H, boxes[i + 1]) : null;
        });
        if (window.VPISettlements) {
          msg("Раскладываю города, деревни и дороги…");
          await new Promise((r) => setTimeout(r, 0));
          const bind = bindObjects();
          const towns = window.VPISettlements.compute(settleOpts());
          bind.verify(towns);
          report = bind.report();
          transfers = bind.transfers;
          owners.forEach((id) => {
            if (!geometries[id] || !towns[id] || !towns[id].towns.length) return;
            provinces[id] = { ...(provinces[id] || { lines: [], labels: [] }), towns: towns[id].towns, links: towns[id].links };
          });
        }
        msg("Сохраняю…");
        const grid = { w: W, h: H, owners, rle: rle(owner), prov: { rle: rle(prov), names: Object.fromEntries(provNames) }, cities, manual };
        await opts.save({ grid, geometries, provinces, objects });
        dirty = false;
        if (transfers.length && opts.applyTransfers) {
          msg("Записываю постройки в таблицы…");
          const fail = await opts.applyTransfers(transfers, objects).catch((err) => err.message);
          if (fail) report += "\n\nНе всё записалось в таблицы: " + fail;
        }
        close(true);
        if (report) setTimeout(() => alert(report), 50);
      } catch (err) {
        msg(err.message, true);
      } finally { btn.disabled = false; }
    };
  }

  window.VPITerritoryEditor = { open };
})();
