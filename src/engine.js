/* Motor del modelo "Área efectiva plantable" v0.3 portado a JavaScript (raster).
   Replica la lógica del toolbox AreaEfectivaPlantable.pyt:
     1. Zonas (retiros, exclusiones, pendiente máx., divisorias, segmentación espina de pescado, fusión)
     2. Ajustar zonas por erosión (cortes rectos, azimut óptimo por pieza, criterio NRCS)
     3. Generar filas (optimización de azimut, filas paralelas, control de erosión NRCS)
     4. Plantas por fila
   Trabaja sobre una grilla regular (celda = MDT). Coordenadas locales en metros (x hacia el E, y hacia el N). */
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ utilidades
  const RAD = Math.PI / 180;
  function b64ToBytes(b64) {
    if (typeof atob === "function") {
      const s = atob(b64), u = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      return u;
    }
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  function pointInPoly(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function distSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + t * dx - px, qy = ay + t * dy - py;
    return Math.sqrt(qx * qx + qy * qy);
  }
  function ringArea(r) {
    let a = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
    return Math.abs(a) / 2;
  }
  const angAxial = (S, C) => (((Math.atan2(S, C) / RAD) / 2) % 180 + 180) % 180;
  function difAxial(a, b) { const d = Math.abs(a - b) % 180; return Math.min(d, 180 - d); }

  // ------------------------------------------------------------------ grilla
  class Grid {
    constructor(D) {
      this.nx = D.nx; this.ny = D.ny; this.cell = D.cell; this.N = D.nx * D.ny;
      if (D.demF32) this.dem = D.demF32;
      else {
        const bytes = b64ToBytes(D.dem);
        const q = new Uint16Array(bytes.buffer, bytes.byteOffset, this.N);
        this.dem = new Float32Array(this.N);
        for (let k = 0; k < this.N; k++) this.dem[k] = D.zmin + q[k] / 100;
      }
      // predio: lista de anillos (partes y huecos, regla par-impar); compatibilidad con un solo anillo
      this.predio = typeof D.predio[0][0] === "number" ? [D.predio] : D.predio;
      this.nativo = D.nativo || []; this.cursos = D.cursos || [];
      this.meta = { nombre: D.nombre, epsg: D.epsg, x0: D.x0, y0: D.y0 };
    }
    cx(i) { return (i + 0.5) * this.cell; }
    cy(j) { return (this.ny - j - 0.5) * this.cell; }
    idxAt(x, y) {
      const i = Math.floor(x / this.cell), j = Math.floor(this.ny - y / this.cell);
      if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return -1;
      return j * this.nx + i;
    }
    z(x, y) { const k = this.idxAt(x, y); return k < 0 ? null : this.dem[k]; }
  }

  // Filtro de media (ventana n×n, ignora bordes) con imagen integral
  function boxMean(g, src, n) {
    if (!n || n <= 1) return src;
    const { nx, ny } = g, W = nx + 1;
    const I = new Float64Array((nx + 1) * (ny + 1));
    for (let j = 0; j < ny; j++) {
      let s = 0;
      for (let i = 0; i < nx; i++) { s += src[j * nx + i]; I[(j + 1) * W + i + 1] = I[j * W + i + 1] + s; }
    }
    const out = new Float32Array(g.N), h0 = Math.floor((n - 1) / 2), h1 = n - 1 - h0;
    for (let j = 0; j < ny; j++) {
      const j0 = Math.max(0, j - h0), j1 = Math.min(ny - 1, j + h1);
      for (let i = 0; i < nx; i++) {
        const i0 = Math.max(0, i - h0), i1 = Math.min(nx - 1, i + h1);
        const s = I[(j1 + 1) * W + i1 + 1] - I[j0 * W + i1 + 1] - I[(j1 + 1) * W + i0] + I[j0 * W + i0];
        out[j * nx + i] = s / ((j1 - j0 + 1) * (i1 - i0 + 1));
      }
    }
    return out;
  }

  // Pendiente (%) y aspecto (azimut pendiente abajo, -1 = plano) — método de Horn (como ArcGIS)
  function slopeAspect(g, z) {
    const { nx, ny, cell } = g, slope = new Float32Array(g.N), asp = new Float32Array(g.N);
    for (let j = 0; j < ny; j++) {
      const jm = Math.max(0, j - 1), jp = Math.min(ny - 1, j + 1);
      for (let i = 0; i < nx; i++) {
        const im = Math.max(0, i - 1), ip = Math.min(nx - 1, i + 1);
        const a = z[jm * nx + im], b = z[jm * nx + i], c = z[jm * nx + ip];
        const d = z[j * nx + im], f = z[j * nx + ip];
        const gg = z[jp * nx + im], h = z[jp * nx + i], ii = z[jp * nx + ip];
        const gx = ((c + 2 * f + ii) - (a + 2 * d + gg)) / (8 * cell);   // dz/dx (E)
        const gy = ((a + 2 * b + c) - (gg + 2 * h + ii)) / (8 * cell);   // dz/dy (N)
        const k = j * nx + i;
        slope[k] = Math.sqrt(gx * gx + gy * gy) * 100;
        asp[k] = gx === 0 && gy === 0 ? -1 : ((Math.atan2(-gx, -gy) / RAD) + 360) % 360;
      }
    }
    return { slope, asp };
  }

  // Filtro de mayoría 3×3 (sobre 9 celdas; empate = conserva el valor)
  function majority(g, src, mask) {
    const { nx, ny } = g, out = new Int32Array(src);
    const vals = new Int32Array(9), cnt = new Int32Array(9);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (mask && !mask[k]) continue;
      let m = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const jj = j + dj, ii = i + di;
        if (jj < 0 || ii < 0 || jj >= ny || ii >= nx) continue;
        const kk = jj * nx + ii;
        if (mask && !mask[kk]) continue;
        const v = src[kk];
        let p = 0; while (p < m && vals[p] !== v) p++;
        if (p === m) { vals[m] = v; cnt[m] = 0; m++; }
        cnt[p]++;
      }
      let best = src[k], bc = 0;
      for (let p = 0; p < m; p++) if (vals[p] === src[k]) bc = cnt[p];
      for (let p = 0; p < m; p++) if (cnt[p] > bc) { bc = cnt[p]; best = vals[p]; }
      out[k] = best;
    }
    return out;
  }

  // Componentes conexas (4-vecinos) de celdas con el mismo valor (>0) de 'lab'
  function components(g, lab) {
    const { nx, ny } = g, comp = new Int32Array(g.N).fill(-1), stack = new Int32Array(g.N);
    const sizes = [];
    let nc = 0;
    for (let k = 0; k < g.N; k++) {
      if (lab[k] <= 0 || comp[k] >= 0) continue;
      const v = lab[k];
      let sp = 0, size = 0;
      stack[sp++] = k; comp[k] = nc;
      while (sp) {
        const c = stack[--sp]; size++;
        const i = c % nx, j = (c - i) / nx;
        if (i > 0 && comp[c - 1] < 0 && lab[c - 1] === v) { comp[c - 1] = nc; stack[sp++] = c - 1; }
        if (i < nx - 1 && comp[c + 1] < 0 && lab[c + 1] === v) { comp[c + 1] = nc; stack[sp++] = c + 1; }
        if (j > 0 && comp[c - nx] < 0 && lab[c - nx] === v) { comp[c - nx] = nc; stack[sp++] = c - nx; }
        if (j < ny - 1 && comp[c + nx] < 0 && lab[c + nx] === v) { comp[c + nx] = nc; stack[sp++] = c + nx; }
      }
      sizes.push(size); nc++;
    }
    return { comp, sizes, n: nc };
  }

  // ------------------------------------------------------------------ insumos estáticos
  // Divisorias: acumulación D8 sobre el MDT invertido (relleno priority-flood) -> pasillo
  // signo -1: divisorias (MDT invertido); +1: vías de escurrimiento (drenajes)
  function redFlujo(g, inPredio, signo, umbralHa, largoMin) {
    const { nx, ny, cell, N } = g;
    const s = new Float64Array(N);
    for (let k = 0; k < N; k++) s[k] = signo * g.dem[k];
    // priority-flood con épsilon (Barnes et al. 2014) para que toda celda drene
    const filled = new Float64Array(s), done = new Uint8Array(N);
    // montículo binario con arreglos tipados (misma lógica que la versión con [z, k], sin crear objetos)
    const hz = new Float64Array(N), hk = new Int32Array(N); let hn = 0;
    const push = (z, k) => {
      let c = hn++; hz[c] = z; hk[c] = k;
      while (c > 0) { const p = (c - 1) >> 1; if (hz[p] <= hz[c]) break; const tz = hz[p], tk = hk[p]; hz[p] = hz[c]; hk[p] = hk[c]; hz[c] = tz; hk[c] = tk; c = p; }
    };
    let popZ = 0;
    const pop = () => {
      const k = hk[0]; popZ = hz[0]; hn--;
      if (hn) {
        hz[0] = hz[hn]; hk[0] = hk[hn]; let c = 0;
        for (;;) {
          const l = 2 * c + 1, r = l + 1; let m = c;
          if (l < hn && hz[l] < hz[m]) m = l; if (r < hn && hz[r] < hz[m]) m = r; if (m === c) break;
          const tz = hz[m], tk = hk[m]; hz[m] = hz[c]; hk[m] = hk[c]; hz[c] = tz; hk[c] = tk; c = m;
        }
      }
      return k;
    };
    for (let i = 0; i < nx; i++) { for (const j of [0, ny - 1]) { const k = j * nx + i; if (!done[k]) { done[k] = 1; push(filled[k], k); } } }
    for (let j = 0; j < ny; j++) { for (const i of [0, nx - 1]) { const k = j * nx + i; if (!done[k]) { done[k] = 1; push(filled[k], k); } } }
    const DI = [1, 1, 0, -1, -1, -1, 0, 1], DJ = [0, 1, 1, 1, 0, -1, -1, -1];
    // el orden de salida del montículo es no decreciente en 'filled': al revés sirve para acumular
    const order = new Int32Array(N); let no = 0;
    while (hn) {
      const k = pop(), z = popZ; order[no++] = k; const i = k % nx, j = (k - i) / nx;
      for (let d = 0; d < 8; d++) {
        const ii = i + DI[d], jj = j + DJ[d];
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const kk = jj * nx + ii; if (done[kk]) continue;
        done[kk] = 1;
        if (filled[kk] <= z) filled[kk] = z + 1e-5;
        push(filled[kk], kk);
      }
    }
    // dirección D8 (máxima pendiente) y acumulación por orden de altura
    const down = new Int32Array(N).fill(-1);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i; let best = 0, bk = -1;
      for (let d = 0; d < 8; d++) {
        const ii = i + DI[d], jj = j + DJ[d];
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const kk = jj * nx + ii, dist = (d % 2 ? Math.SQRT2 : 1);
        const sl = (filled[k] - filled[kk]) / dist;
        if (sl > best) { best = sl; bk = kk; }
      }
      down[k] = bk;
    }
    // acumulación de aguas arriba hacia abajo (las celdas con igual 'filled' nunca drenan entre sí)
    const acc = new Float32Array(N).fill(1);
    for (let q = no - 1; q >= 0; q--) { const k = order[q]; if (down[k] >= 0) acc[down[k]] += acc[k]; }
    const thr = (umbralHa * 1e4) / (cell * cell);
    const lab = new Int32Array(N);
    for (let k = 0; k < N; k++) if (acc[k] > thr && inPredio[k]) lab[k] = 1;
    // redes (8-vecinos) más cortas que largoMin se descartan
    const comp = new Int32Array(N).fill(-1), keep = new Uint8Array(N); let nc = 0;
    for (let k = 0; k < N; k++) {
      if (!lab[k] || comp[k] >= 0) continue;
      const st = [k], mem = []; comp[k] = nc;
      while (st.length) {
        const c = st.pop(); mem.push(c); const i = c % nx, j = (c - i) / nx;
        for (let d = 0; d < 8; d++) {
          const ii = i + DI[d], jj = j + DJ[d];
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          const kk = jj * nx + ii; if (lab[kk] && comp[kk] < 0) { comp[kk] = nc; st.push(kk); }
        }
      }
      if (mem.length * cell * 1.08 >= largoMin) for (const c of mem) keep[c] = 1;
      nc++;
    }
    return keep; // celdas sobre divisoria
  }

  // Máscara de celdas a distancia <= d de un conjunto de celdas (transformada de distancia simple)
  function dilate(g, src, d) {
    const { nx, ny, cell } = g, out = new Uint8Array(g.N);
    const r = Math.ceil(d / cell), offs = [];
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++)
      if (Math.hypot(di, dj) * cell <= d + 1e-6) offs.push([di, dj]);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!src[j * nx + i]) continue;
      for (const [di, dj] of offs) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) out[jj * nx + ii] = 1;
      }
    }
    return out;
  }

  // Paridad de cruces por fila (regla par-impar) en los centros de celda: da exactamente el mismo
  // resultado que pointInPoly() celda por celda, pero cuesta O(celdas + bordes) en vez de O(celdas × vértices).
  // cb(k) se llama para cada celda adentro del conjunto de anillos (XOR entre anillos).
  function scanAnillos(g, rings, cb) {
    const { nx, ny } = g;
    let ymin = Infinity, ymax = -Infinity;
    for (const r of rings) for (const v of r) { if (v[1] < ymin) ymin = v[1]; if (v[1] > ymax) ymax = v[1]; }
    if (!(ymax > ymin)) return;
    const jA = Math.max(0, Math.floor(ny - 0.5 - ymax / g.cell) - 1), jB = Math.min(ny - 1, Math.ceil(ny - 0.5 - ymin / g.cell) + 1);
    const xs = [];
    for (let j = jA; j <= jB; j++) {
      const y = g.cy(j); xs.length = 0;
      for (const ring of rings)
        for (let i = 0, q = ring.length - 1; i < ring.length; q = i++) {
          const xi = ring[i][0], yi = ring[i][1], xj = ring[q][0], yj = ring[q][1];
          if ((yi > y) !== (yj > y)) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
        }
      if (!xs.length) continue;
      xs.sort((a, b) => a - b);
      // una celda está adentro si la cantidad de cruces a su derecha (x < xc) es impar
      let p = 0; const n = xs.length;
      const i0 = Math.max(0, Math.floor(xs[0] / g.cell - 0.5)), i1 = Math.min(nx - 1, Math.ceil(xs[n - 1] / g.cell - 0.5));
      for (let i = i0; i <= i1; i++) {
        const x = g.cx(i);
        while (p < n && xs[p] <= x) p++;
        if ((n - p) & 1) cb(j * nx + i);
      }
    }
  }
  // Recorre las celdas que pueden estar a menos de D del segmento (caja del segmento + D)
  function celdasCerca(g, ax, ay, bx, by, D, cb) {
    const { nx, ny, cell } = g;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - D) / cell - 0.5)), i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx) + D) / cell - 0.5));
    const j0 = Math.max(0, Math.floor(ny - 0.5 - (Math.max(ay, by) + D) / cell)), j1 = Math.min(ny - 1, Math.ceil(ny - 0.5 - (Math.min(ay, by) - D) / cell));
    for (let j = j0; j <= j1; j++) { const y = g.cy(j); for (let i = i0; i <= i1; i++) cb(j * nx + i, g.cx(i), y); }
  }
  // Distancia a los cursos de agua, exacta hasta dmax (más lejos queda en 1e9)
  function distanciaCursos(g, inPredio, dmax) {
    const d = new Float32Array(g.N).fill(1e9);
    for (const l of g.cursos) for (let p = 0; p < l.length - 1; p++) {
      const ax = l[p][0], ay = l[p][1], bx = l[p + 1][0], by = l[p + 1][1];
      celdasCerca(g, ax, ay, bx, by, dmax, (k, x, y) => {
        if (!inPredio[k]) return;
        const v = distSeg(x, y, ax, ay, bx, by); if (v < d[k]) d[k] = v;
      });
    }
    for (let k = 0; k < g.N; k++) if (d[k] >= dmax) d[k] = 1e9;
    return d;
  }
  const DIST_CURSO_MAX_M = 60; // el retiro a cursos de los sliders llega a 30 m

  function prepararEstatico(g, cfg) {
    const { nx, ny, N } = g;
    const rings = g.predio;
    const inside = (x, y) => { let c = false; for (const r of rings) if (pointInPoly(x, y, r)) c = !c; return c; };
    const inPredio = new Uint8Array(N);
    scanAnillos(g, rings, (k) => { inPredio[k] = 1; });
    // bordes del predio: tipo LINDERO / LINDERO_SUR por azimut de la normal exterior.
    // Los linderos internos entre padrones propios (adentro de ambos lados) no generan retiro.
    const segs = [];
    for (const pr of rings) for (let i = 0; i < pr.length - 1; i++) {
      const [ax, ay] = pr[i], [bx, by] = pr[i + 1];
      const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy); if (!L) continue;
      let nxv = dy / L, nyv = -dx / L;          // normal derecha
      const mx = ax + dx / 2, my = ay + dy / 2;
      const inR = inside(mx + nxv * 0.5, my + nyv * 0.5), inL = inside(mx - nxv * 0.5, my - nyv * 0.5);
      if (inR === inL) continue;                // borde interno (o degenerado)
      if (inR) { nxv = -nxv; nyv = -nyv; }      // la normal tiene que apuntar afuera
      const az = ((Math.atan2(nxv, nyv) / RAD) + 360) % 360;
      const sur = Math.abs(az - 180) <= cfg.tolerancia_sur_deg;
      segs.push({ ax, ay, bx, by, az, tipo: sur ? "LINDERO_SUR" : "LINDERO", dist: sur ? cfg.retiro_lindero_sur : cfg.retiro_lindero });
    }
    // Retiros: cada segmento marca solo las celdas cercanas (antes: cada celda contra todos los segmentos)
    const exLind = new Uint8Array(N), exNat = new Uint8Array(N);
    for (const s of segs) celdasCerca(g, s.ax, s.ay, s.bx, s.by, s.dist, (k, x, y) => {
      if (inPredio[k] && !exLind[k] && distSeg(x, y, s.ax, s.ay, s.bx, s.by) < s.dist) exLind[k] = 1;
    });
    const dCursoMax = Math.max(DIST_CURSO_MAX_M, cfg.retiro_agua);
    const dCurso = distanciaCursos(g, inPredio, dCursoMax);
    const dn = cfg.retiro_bosque_nativo;
    for (const r of g.nativo) {
      scanAnillos(g, [r], (k) => { if (inPredio[k]) exNat[k] = 1; });
      for (let p = 0; p < r.length - 1; p++) {
        const ax = r[p][0], ay = r[p][1], bx = r[p + 1][0], by = r[p + 1][1];
        celdasCerca(g, ax, ay, bx, by, dn, (k, x, y) => {
          if (inPredio[k] && !exNat[k] && distSeg(x, y, ax, ay, bx, by) < dn) exNat[k] = 1;
        });
      }
    }
    const div = redFlujo(g, inPredio, -1, cfg.umbral_divisoria_ha, cfg.largo_min_linea_m);
    const exDiv = dilate(g, div, cfg.ancho_pasillo_m / 2);
    // Sin hidrografía cargada: vías de escurrimiento calculadas con el MDT (como el toolbox)
    const hayHidro = g.cursos.length > 0;
    const dren = hayHidro ? new Uint8Array(N) : redFlujo(g, inPredio, 1, cfg.umbral_drenaje_ha, cfg.largo_min_linea_m);
    // distancia a la vía de escurrimiento más cercana (hasta 20 m), para que la faja sea un parámetro
    const dDren = new Float32Array(N).fill(1e9);
    if (!hayHidro) {
      const r = Math.ceil(20 / g.cell), offs = [];
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const d = Math.hypot(di, dj) * g.cell; if (d <= 20) offs.push([di, dj, d]); }
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        if (!dren[j * nx + i]) continue;
        for (const [di, dj, d] of offs) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) { const kk = jj * nx + ii; if (d < dDren[kk]) dDren[kk] = d; } }
      }
    }
    for (let k = 0; k < N; k++) if (!inPredio[k]) { exDiv[k] = 0; dDren[k] = 1e9; }
    let nP = 0; for (let k = 0; k < N; k++) nP += inPredio[k];
    return { inPredio, segs, exLind, dCurso, dCursoMax, exNat, div, exDiv, dren, dDren, hayHidro, A_predio: nP * g.cell * g.cell, A_predio_cells: nP * g.cell * g.cell };
  }

  // ------------------------------------------------------------------ fusión (port exacto de fusionar())
  function fusionar(data, edges, dtheta, aminM2) {
    const parent = new Map(), G = new Map();
    for (const [z, d] of data) { parent.set(z, z); G.set(z, { A: d.A, S: d.s * d.A, C: d.c * d.A, SL: d.sl * d.A, flat: d.flat }); }
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const union = (a, b) => {
      let ra = find(a), rb = find(b); if (ra === rb) return;
      if (G.get(ra).A < G.get(rb).A) [ra, rb] = [rb, ra];
      parent.set(rb, ra); const h = G.get(rb); G.delete(rb); const gr = G.get(ra);
      gr.A += h.A; gr.S += h.S; gr.C += h.C; gr.SL += h.SL;
    };
    const dif = (ra, rb) => {
      const ga = G.get(ra), gb = G.get(rb);
      if (ga.flat !== gb.flat) return null; if (ga.flat) return 0;
      return difAxial(angAxial(ga.S, ga.C), angAxial(gb.S, gb.C));
    };
    let changed = true;
    while (changed) {
      changed = false; const cands = [];
      for (const [a, b] of edges) { const ra = find(a), rb = find(b); if (ra !== rb) { const d = dif(ra, rb); if (d !== null && d < dtheta) cands.push([d, a, b]); } }
      cands.sort((p, q) => p[0] - q[0]);
      for (const [, a, b] of cands) { const ra = find(a), rb = find(b); if (ra === rb) continue; const d = dif(ra, rb); if (d !== null && d < dtheta) { union(a, b); changed = true; } }
    }
    for (;;) {
      const shared = new Map();
      for (const [a, b, L] of edges) {
        const ra = find(a), rb = find(b); if (ra === rb) continue;
        shared.set(ra + "|" + rb, (shared.get(ra + "|" + rb) || 0) + L);
        shared.set(rb + "|" + ra, (shared.get(rb + "|" + ra) || 0) + L);
      }
      const best = new Map();
      for (const [key, L] of shared) {
        const [ra, rb] = key.split("|").map(Number);
        if (G.get(ra).A < aminM2 && (!best.has(ra) || L > best.get(ra)[0])) best.set(ra, [L, rb]);
      }
      if (!best.size) break;
      let merged = false;
      for (const r of [...best.keys()].sort((a, b) => G.get(a).A - G.get(b).A)) {
        if (!G.has(r)) continue;
        if (find(r) !== find(best.get(r)[1])) { union(r, best.get(r)[1]); merged = true; }
      }
      if (!merged) break;
    }
    const asign = new Map(); for (const z of data.keys()) asign.set(z, find(z));
    const descart = new Set(); for (const [r, gr] of G) if (gr.A < aminM2) descart.add(r);
    return { asign, G, descart };
  }

  // Azimut (0-180) del lado largo del rectángulo de área mínima
  function convexHull(pts) {
    pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    up.pop(); lo.pop(); return lo.concat(up);
  }
  function ejeLargo(pts) {
    const h = convexHull(pts); h.push(h[0]); let best = null;
    for (let i = 0; i < h.length - 1; i++) {
      const dx = h[i + 1][0] - h[i][0], dy = h[i + 1][1] - h[i][1], L = Math.hypot(dx, dy); if (!L) continue;
      const ux = dx / L, uy = dy / L; let u0 = 1e18, u1 = -1e18, v0 = 1e18, v1 = -1e18;
      for (const [x, y] of h) { const u = x * ux + y * uy, v = -x * uy + y * ux; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
      const w = u1 - u0, hh = v1 - v0;
      if (!best || w * hh < best[0]) { const az = Math.atan2(ux, uy) / RAD; best = [w * hh, (((w >= hh ? az : az + 90) % 180) + 180) % 180]; }
    }
    return best ? best[1] : 0;
  }

  // ------------------------------------------------------------------ piezas (zona + semiplanos)
  // Una pieza = celdas con label === zid que cumplen todos los semiplanos 'cuts'
  function makePiece(M, zid, cuts, cells) {
    const g = M.g; let sx = 0, sy = 0;
    for (const k of cells) { const i = k % g.nx, j = (k - i) / g.nx; sx += g.cx(i); sy += g.cy(j); }
    return { zid, cuts, cells, A: cells.length * g.cell * g.cell, cx: sx / cells.length, cy: sy / cells.length, uid: M.uid++ };
  }
  function insidePiece(M, P, x, y) {
    const k = M.g.idxAt(x, y);
    if (k < 0 || M.label[k] !== P.zid) return false;
    for (const c of P.cuts) if (((x - c.px) * c.nx + (y - c.py) * c.ny >= 0) !== c.side) return false;
    return true;
  }
  function posicionesFilas(vmin, vmax, sep, inicio) {
    const ancho = vmax - vmin; if (ancho <= 0 || sep <= 0) return [];
    let v0;
    if (inicio === "BORDE") v0 = vmin + sep / 2;
    else { const n = Math.floor(ancho / sep); if (n < 1) return [vmin + ancho / 2]; v0 = vmin + (ancho - (n - 1) * sep) / 2; }
    const res = []; for (let v = v0; v <= vmax - 1e-9; v += sep) res.push(v); return res;
  }
  // Filas (segmentos) de una pieza: equivalente raster de geom.intersect(polilínea de filas)
  function filasDePieza(M, P, az, sep, inicio, cab, lmin) {
    const g = M.g, a = az * RAD, ux = Math.sin(a), uy = Math.cos(a), nxv = uy, nyv = -ux;
    const h = 0.5 * g.cell * (Math.abs(ux) + Math.abs(uy));
    let u0 = 1e18, u1 = -1e18, v0 = 1e18, v1 = -1e18;
    for (const k of P.cells) {
      const i = k % g.nx, j = (k - i) / g.nx, x = g.cx(i), y = g.cy(j);
      const u = x * ux + y * uy, v = x * nxv + y * nyv;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    u0 -= h + 1; u1 += h + 1; v0 -= h; v1 += h;
    const step = g.cell / 2, res = [];
    for (const v of posicionesFilas(v0, v1, sep, inicio)) {
      let start = null, prevIn = false, prevU = u0;
      for (let u = u0; u <= u1 + step; u += step) {
        const x = u * ux + v * nxv, y = u * uy + v * nyv;
        const inside = u <= u1 && insidePiece(M, P, x, y);
        if (inside && !prevIn) start = (u + prevU) / 2;
        if (!inside && prevIn) {
          let s0 = start + cab, s1 = (u + prevU) / 2 - cab;
          if (s1 - s0 >= Math.max(lmin, 1e-6))
            res.push([s0 * ux + v * nxv, s0 * uy + v * nyv, s1 * ux + v * nxv, s1 * uy + v * nyv]);
        }
        prevIn = inside; prevU = u;
      }
    }
    return res;
  }

  // ------------------------------------------------------------------ perfiles y criterio NRCS
  function perfil(g, f) {
    const [x0, y0, x1, y1] = f, L = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(2, Math.floor(L / g.cell) + 1), paso = n > 1 ? L / (n - 1) : L, z = new Array(n);
    for (let i = 0; i < n; i++) { const t = i / (n - 1); z[i] = g.z(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); }
    return { z, paso };
  }
  function perfil3(g, f, d) {
    const [x0, y0, x1, y1] = f, L = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(2, Math.floor(L / g.cell) + 1), paso = n > 1 ? L / (n - 1) : L;
    const ux = L ? (x1 - x0) / L : 0, uy = L ? (y1 - y0) / L : 0, nxv = -uy, nyv = ux;
    const zc = new Array(n), zl = new Array(n), zr = new Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      zc[i] = g.z(x, y); zl[i] = g.z(x + nxv * d, y + nyv * d); zr[i] = g.z(x - nxv * d, y - nyv * d);
    }
    return { zc, zl, zr, paso };
  }
  function pendMediaPerfil(z, paso, ventana) {
    const n = z.length; if (n < 2) return null;
    const k = Math.min(Math.max(1, Math.round(ventana / paso)), n - 1); let s = 0, c = 0;
    for (let i = 0; i < n - k; i++) if (z[i] !== null && z[i + k] !== null) { s += Math.abs(z[i + k] - z[i]) / (k * paso) * 100; c++; }
    return c ? s / c : null;
  }
  function toleranciaFila(sl, factor, tope, piso) { return Math.max(Math.min(factor * sl, tope), Math.min(piso, tope)); }

  function evaluarPerfil(pf, c) {
    const { zc, zl, zr, paso } = pf, n = zc.length; if (n < 2) return null;
    const d = c.d, k = Math.min(Math.max(1, Math.round(c.ventana / paso)), n - 1), L = (n - 1) * paso;
    const g = [], tol = [], viol = [], lad = [];
    for (let i = 0; i < n - k; i++) {
      const a = zc[i], b = zc[i + k];
      if (a === null || b === null) { g.push(null); tol.push(null); viol.push(false); continue; }
      const gl = Math.abs(b - a) / (k * paso) * 100;
      let cs = 0, cn = 0;
      for (let j = i; j <= i + k; j++) if (zl[j] !== null && zr[j] !== null) { cs += Math.abs(zl[j] - zr[j]) / (2 * d) * 100; cn++; }
      const gc = cn ? cs / cn : 0, sl = Math.hypot(gl, gc);
      lad.push(sl);
      let t = toleranciaFila(sl, c.factor, c.tope, c.piso);
      const xc = (i + k / 2) * paso;
      if (Math.min(xc, L - xc) <= c.dist_salida) t *= 1 + c.tol_salida_pct / 100;
      g.push(gl); tol.push(t); viol.push(gl > t && sl >= c.planicie);
    }
    const gv = g.filter((x) => x !== null); if (!gv.length) return null;
    let run = 0, best = 0, nv = 0;
    for (const v of viol) { run = v ? run + 1 : 0; if (run > best) best = run; if (v) nv++; }
    const tramo = best ? (best - 1 + k) * paso : 0;
    let sp = 0, sz = 0, np = 0;
    for (let i = 0; i < n; i++) if (zc[i] !== null) { sp += i * paso; sz += zc[i]; np++; }
    const md = sp / np, mz = sz / np; let sxx = 0, sxz = 0, zmin = 1e9, zmax = -1e9;
    for (let i = 0; i < n; i++) if (zc[i] !== null) { const x = i * paso - md; sxx += x * x; sxz += x * (zc[i] - mz); if (zc[i] < zmin) zmin = zc[i]; if (zc[i] > zmax) zmax = zc[i]; }
    const tend = sxx ? Math.abs(sxz / sxx) * 100 : 0;
    const tv = tol.filter((x) => x !== null).sort((a, b) => a - b), tolMed = tv[Math.floor(tv.length / 2)];
    const ls = lad.slice().sort((a, b) => a - b), ladera = ls.length ? ls[Math.floor(ls.length / 2)] : 0;
    const plano = ladera < c.planicie, riesgo = !plano && tramo >= c.tramo_min && best > 0;
    let pmax = 0, ps = 0; for (const x of gv) { if (x > pmax) pmax = x; ps += x; }
    return { pmax, pmed: ps / gv.length, tolMed, ladera, plano, pct: 100 * nv / viol.length, tramo, tend,
      desnivel: zmax - zmin, riesgo, causa: riesgo ? (tend > 0.5 * tolMed ? "DIRECCION" : "ONDULACION") : "" };
  }

  // ------------------------------------------------------------------ ajuste por erosión (geoproceso 2)
  function evaluar(M, P, az) {
    const key = P.uid + "|" + (Math.round((((az % 180) + 180) % 180) * 10) / 10);
    const hit = M.cache.get(key); if (hit) return hit;
    let Lt = 0, Lr = 0, ps = 0, n = 0;
    for (const f of filasDePieza(M, P, ((az % 180) + 180) % 180, M.aj.sep, "CENTRADO", 0, 10)) {
      const e = evaluarPerfil(perfil3(M.g, f, M.crit.d), M.crit); if (!e) continue;
      const L = Math.hypot(f[2] - f[0], f[3] - f[1]);
      n++; Lt += L; if (e.riesgo) Lr += L; ps += e.ladera;
    }
    const r = [Lt, Lr, n ? ps / n : 0, n]; M.cache.set(key, r); M.nEval++; return r;
  }
  const ratio = (ev) => (ev[0] > 0 ? ev[1] / ev[0] : 1);
  function mejorAzimut(M, P, az0, paso) {
    paso = paso || 5; let best = [ratio(evaluar(M, P, az0)), az0];
    const n = Math.floor(M.aj.rango / paso);
    for (let i = -n; i <= n; i++) { if (!i) continue; const a = (((az0 + i * paso) % 180) + 180) % 180; const r = ratio(evaluar(M, P, a)); if (r < best[0] - 1e-9) best = [r, a]; }
    return [best[1], evaluar(M, P, best[1])];
  }
  function candidatosCorte(M, P, az) {
    const g = M.g, a = az * RAD, rx = Math.sin(a), ry = Math.cos(a);
    let umin = 1e18, umax = -1e18;
    for (const k of P.cells) { const i = k % g.nx, j = (k - i) / g.nx; const u = (g.cx(i) - P.cx) * rx + (g.cy(j) - P.cy) * ry; if (u < umin) umin = u; if (u > umax) umax = u; }
    const out = [];
    for (const frac of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
      const u = umin + frac * (umax - umin), px = P.cx + rx * u, py = P.cy + ry * u;
      for (const dang of [-25, 0, 25]) {
        const b = (az + 90 + dang) * RAD, dx = Math.sin(b), dy = Math.cos(b);
        const cut = { px, py, nx: -dy, ny: dx };
        const c1 = [], c2 = [];
        for (const k of P.cells) { const i = k % g.nx, j = (k - i) / g.nx; ((g.cx(i) - px) * cut.nx + (g.cy(j) - py) * cut.ny >= 0 ? c1 : c2).push(k); }
        const amin = M.aj.amin / (g.cell * g.cell);
        if (c1.length < amin || c2.length < amin) continue;
        const p1 = makePiece(M, P.zid, P.cuts.concat([{ ...cut, side: true }]), c1);
        const p2 = makePiece(M, P.zid, P.cuts.concat([{ ...cut, side: false }]), c2);
        out.push([p1, p2, { px, py, dx, dy, parent: P }]);
      }
    }
    return out;
  }
  function lineaCorte(M, ln) {
    // tramo de la línea de corte dentro de la pieza padre
    const R = 2000, step = M.g.cell / 2; let s0 = null, s1 = null;
    for (let t = -R; t <= R; t += step) {
      const x = ln.px + ln.dx * t, y = ln.py + ln.dy * t;
      if (insidePiece(M, ln.parent, x, y)) { if (s0 === null) s0 = t; s1 = t; }
    }
    return s0 === null ? null : [ln.px + ln.dx * s0, ln.py + ln.dy * s0, ln.px + ln.dx * s1, ln.py + ln.dy * s1];
  }
  function dividirZona(M, P, az, nivel, log) {
    const ev = evaluar(M, P, az);
    if (ev[0] === 0 || ratio(ev) * 100 <= M.aj.objetivo || nivel >= M.aj.max_niv || ev[2] < M.crit.planicie) return [[P, az, ev]];
    const cands = [];
    for (const [p1, p2, ln] of candidatosCorte(M, P, az)) {
      const e1 = evaluar(M, p1, az), e2 = evaluar(M, p2, az), Lt = e1[0] + e2[0];
      if (Lt > 0 && e1[3] >= 2 && e2[3] >= 2) cands.push([(e1[1] + e2[1]) / Lt, p1, p2, ln]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    let mejor = null;
    for (const [, p1, p2, ln] of cands.slice(0, 3)) {
      const [a1, e1] = mejorAzimut(M, p1, az), [a2, e2] = mejorAzimut(M, p2, az);
      const r = (e1[1] + e2[1]) / (e1[0] + e2[0]);
      if (!mejor || r < mejor[0]) mejor = [r, p1, a1, p2, a2, ln];
    }
    if (!mejor || mejor[0] > ratio(ev) * (1 - M.aj.mejora)) return [[P, az, ev]];
    const [r, p1, a1, p2, a2, ln] = mejor;
    log.push(`nivel ${nivel + 1}: riesgo ${(ratio(ev) * 100).toFixed(1)} % → ${(r * 100).toFixed(1)} % (az ${a1.toFixed(0)}° / ${a2.toFixed(0)}°)`);
    const seg = lineaCorte(M, ln); if (seg) M.cortes.push(seg);
    return dividirZona(M, p1, a1, nivel + 1, log).concat(dividirZona(M, p2, a2, nivel + 1, log));
  }

  // ------------------------------------------------------------------ modelo completo
  const DEFAULTS = {
    retiro_lindero: 12, retiro_lindero_sur: 25, tolerancia_sur_deg: 45, retiro_agua: 20, retiro_bosque_nativo: 20,
    suavizado_celdas: 7, pend_plana_pct: 3, pend_max_pct: 25, delta_theta_deg: 35, suavizado_bordes_m: 15,
    area_min_subbloque_ha: 1, umbral_drenaje_ha: 5, buffer_drenaje_m: 5, umbral_divisoria_ha: 5, ancho_pasillo_m: 6, largo_min_linea_m: 100,
    max_cuadro_ha: 50, ancho_cortafuego_m: 12,
    factor_pend_fila: 0.5, tope_pend_fila_pct: 4, piso_pend_fila_pct: 2, pend_planicie_pct: 3, tolerancia_salida_pct: 25,
    dist_salida_m: 45, tramo_min_m: 20, ventana_control_m: 20,
    max_niveles_division: 3, objetivo_pct_riesgo: 10, mejora_min_pct: 15, area_min_ha: 0.5, rango_azimut_deg: 40,
    sep_prueba_m: 15,
    separacion_filas_m: 3.5, inicio_filas: "CENTRADO", cabecera_m: 0, largo_min_fila_m: 20,
    optimizar_azimut: true, rango_optimizacion_deg: 30, paso_optimizacion_deg: 2, distancia_plantas_m: 2,
  };

  // Parámetros que usa la etapa 1 (zonificar). Si se agrega uno, sumarlo acá.
  const CLAVES_ZONAS = ["suavizado_celdas", "pend_max_pct", "retiro_agua", "buffer_drenaje_m", "area_min_subbloque_ha",
    "max_cuadro_ha", "ancho_cortafuego_m", "pend_plana_pct", "delta_theta_deg", "suavizado_bordes_m"];
  const MAX_CACHE_ZONAS = 6; // el barrido usa 5 posiciones de relieve

  class Modelo {
    constructor(D) {
      this.g = new Grid(D);
      this.st = prepararEstatico(this.g, DEFAULTS);
      this.cacheRel = new Map();
      this.cacheZonas = new Map();
    }
    relieve(n) {
      if (!this.cacheRel.has(n)) {
        const sm = boxMean(this.g, this.g.dem, n);
        this.cacheRel.set(n, slopeAspect(this.g, sm));
      }
      return this.cacheRel.get(n);
    }
    // Etapa 1 (zonas por relieve). Solo depende de CLAVES_ZONAS: si se mueven los sliders de erosión,
    // se reutiliza el resultado guardado y se rehacen solo las etapas 2 y 3.
    zonificar(p, prog) {
      const clave = CLAVES_ZONAS.map((k) => p[k]).join("|");
      const hit = this.cacheZonas.get(clave);
      if (hit) { this.cacheZonas.delete(clave); this.cacheZonas.set(clave, hit); return hit; }
      const g = this.g, st = this.st, N = g.N, c2 = g.cell * g.cell;
      prog("Relieve");
      const { slope, asp } = this.relieve(p.suavizado_celdas);
      // --- exclusiones
      const steep0 = new Int32Array(N);
      if (p.pend_max_pct > 0) for (let k = 0; k < N; k++) steep0[k] = slope[k] > p.pend_max_pct ? 1 : 0;
      let steep = majority(g, steep0);
      { const cc = components(g, steep), minc = 0.1e4 / c2; for (let k = 0; k < N; k++) if (steep[k] && cc.sizes[cc.comp[k]] < minc) steep[k] = 0; }
      const excl = new Uint8Array(N); // código de exclusión dominante (prioridad legal)
      const A = { LINDEROS: 0, CURSOS_AGUA: 0, BOSQUE_NATIVO: 0, DRENAJES: 0, PASILLOS_DIVISORIA: 0, PENDIENTE_EXCESIVA: 0 };
      for (let k = 0; k < N; k++) {
        if (!st.inPredio[k]) continue;
        let e = 0;
        if (st.exLind[k]) e = 1; else if (st.dCurso[k] < p.retiro_agua) e = 2; else if (st.exNat[k]) e = 3;
        else if (steep[k]) e = 5; else if (st.dDren[k] <= p.buffer_drenaje_m + 1e-6) e = 7; else if (st.exDiv[k]) e = 4;
        excl[k] = e;
        if (e === 1) A.LINDEROS += c2; else if (e === 2) A.CURSOS_AGUA += c2; else if (e === 3) A.BOSQUE_NATIVO += c2;
        else if (e === 4) A.PASILLOS_DIVISORIA += c2; else if (e === 5) A.PENDIENTE_EXCESIVA += c2; else if (e === 7) A.DRENAJES += c2;
      }
      const amin = p.area_min_subbloque_ha * 1e4;
      // parches brutos >= área mínima
      const bru = new Int32Array(N); for (let k = 0; k < N; k++) bru[k] = st.inPredio[k] && !excl[k] ? 1 : 0;
      const pc = components(g, bru), cuadro = new Int32Array(N);
      let A_descarte = 0;
      const piezas = [];
      for (let c = 0; c < pc.n; c++) piezas.push([]);
      for (let k = 0; k < N; k++) if (bru[k]) piezas[pc.comp[k]].push(k);
      let ncu = 0;
      for (const cells of piezas) {
        if (cells.length * c2 < amin) { A_descarte += cells.length * c2; continue; }
        // compartimentación en cuadros <= max_cuadro_ha (franjas de igual área sobre el eje largo)
        const nq = Math.ceil(cells.length * c2 / (p.max_cuadro_ha * 1e4));
        if (nq <= 1) { ncu++; for (const k of cells) cuadro[k] = ncu; continue; }
        const pts = cells.map((k) => { const i = k % g.nx, j = (k - i) / g.nx; return [g.cx(i), g.cy(j)]; });
        const az = ejeLargo(pts) * RAD, ux = Math.sin(az), uy = Math.cos(az);
        const us = pts.map(([x, y]) => x * ux + y * uy), srt = us.slice().sort((a, b) => a - b);
        const cuts = []; for (let q = 1; q < nq; q++) cuts.push(srt[Math.floor((srt.length * q) / nq)]);
        const base = ncu;
        cells.forEach((k, idx) => {
          const u = us[idx]; let q = 0; while (q < cuts.length && u >= cuts[q]) q++;
          if (cuts.some((cu) => Math.abs(u - cu) < p.ancho_cortafuego_m / 2)) { excl[k] = 6; return; }
          cuadro[k] = base + q + 1;
        });
        ncu += nq;
      }
      // --- clases de dirección (espina de pescado)
      prog("Segmentación");
      const nsec = Math.max(2, Math.round(180 / p.delta_theta_deg)), w = 180 / nsec;
      let cls = new Int32Array(N); const s2 = new Float32Array(N), cc2 = new Float32Array(N);
      for (let k = 0; k < N; k++) {
        const flat = slope[k] < p.pend_plana_pct || asp[k] < 0;
        if (flat) { cls[k] = 0; continue; }
        const row = (asp[k] + 90) % 180;
        cls[k] = Math.min(nsec, Math.floor(row / w) + 1);
        s2[k] = Math.sin(row * Math.PI / 90); cc2[k] = Math.cos(row * Math.PI / 90);
      }
      cls = majority(g, majority(g, cls));
      // sub-bloques iniciales = componentes de (clase, cuadro)
      const lab0 = new Int32Array(N);
      for (let k = 0; k < N; k++) if (cuadro[k]) lab0[k] = cuadro[k] * 100 + cls[k] + 1;
      const sc = components(g, lab0);
      const data = new Map();
      for (let z = 0; z < sc.n; z++) data.set(z, { A: 0, s: 0, c: 0, sl: 0, flat: false, cu: 0 });
      for (let k = 0; k < N; k++) {
        const z = sc.comp[k]; if (z < 0) continue; const d = data.get(z);
        d.A += c2; d.s += s2[k]; d.c += cc2[k]; d.sl += slope[k]; d.flat = cls[k] === 0; d.cu = cuadro[k];
      }
      for (const d of data.values()) { const n = d.A / c2; d.s /= n; d.c /= n; d.sl /= n; }
      const eMap = new Map();
      for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
        const k = j * g.nx + i, a = sc.comp[k]; if (a < 0) continue;
        for (const kk of [i < g.nx - 1 ? k + 1 : -1, j < g.ny - 1 ? k + g.nx : -1]) {
          if (kk < 0) continue; const b = sc.comp[kk];
          if (b < 0 || b === a || cuadro[k] !== cuadro[kk]) continue;
          const key = a < b ? a * 1e6 + b : b * 1e6 + a; eMap.set(key, (eMap.get(key) || 0) + g.cell);
        }
      }
      const edges = []; for (const [key, L] of eMap) edges.push([Math.floor(key / 1e6), key % 1e6, L]);
      const { asign, G, descart } = fusionar(data, edges, p.delta_theta_deg, amin);
      let label = new Int32Array(N); let A_descSeg = 0;
      for (let k = 0; k < N; k++) {
        const z = sc.comp[k]; if (z < 0) continue; const r = asign.get(z);
        if (descart.has(r)) { A_descSeg += c2; continue; }
        label[k] = r + 1;
      }
      // regularización de bordes internos (equivalente raster de la simplificación Douglas-Peucker)
      const iters = Math.round(p.suavizado_bordes_m / (2 * g.cell));
      const lm = new Uint8Array(N); for (let k = 0; k < N; k++) lm[k] = label[k] > 0 ? 1 : 0;
      for (let it = 0; it < iters; it++) label = majority(g, label, lm);
      // zonas (grupos, pueden ser multiparte como en el Dissolve MULTI_PART)
      const zonasMap = new Map();
      for (let k = 0; k < N; k++) { const z = label[k]; if (!z) continue; if (!zonasMap.has(z)) zonasMap.set(z, []); zonasMap.get(z).push(k); }
      const zonas = [];
      let zn = 0;
      for (const [z, cells] of zonasMap) {
        const gr = G.get(z - 1); let az, clase;
        if (gr.flat) { const pts = cells.map((k) => { const i = k % g.nx, j = (k - i) / g.nx; return [g.cx(i), g.cy(j)]; }); az = ejeLargo(pts); clase = "PLANO"; }
        else { az = angAxial(gr.S, gr.C); clase = "LADERA"; }
        let sl = 0; for (const k of cells) sl += slope[k];
        zonas.push({ id: ++zn, zid: z, clase, az, pend: sl / cells.length, cells: Int32Array.from(cells) }); // arreglo tipado: menos memoria en la caché
      }
      const res = { label, zonas, excl, A, A_descarte, A_descSeg };
      this.cacheZonas.set(clave, res);
      while (this.cacheZonas.size > MAX_CACHE_ZONAS) this.cacheZonas.delete(this.cacheZonas.keys().next().value);
      return res;
    }
    run(params, progress) {
      const t0 = Date.now();
      const p = Object.assign({}, DEFAULTS, params), g = this.g, st = this.st, N = g.N, c2 = g.cell * g.cell;
      if (p.retiro_agua > st.dCursoMax) { st.dCursoMax = 2 * p.retiro_agua; st.dCurso = distanciaCursos(g, st.inPredio, st.dCursoMax); }
      const prog = progress || (() => {});
      const S1 = this.zonificar(p, prog);
      const { label, A, A_descarte, A_descSeg } = S1;
      const excl = S1.excl.slice(); // copia: el resultado se transfiere al hilo principal y el original queda guardado
      const M = { g, label, uid: 1, cache: new Map(), cortes: [], nEval: 0 };
      M.crit = { d: 5, ventana: p.ventana_control_m, factor: p.factor_pend_fila, tope: p.tope_pend_fila_pct, tol_salida_pct: p.tolerancia_salida_pct,
        dist_salida: p.dist_salida_m, tramo_min: p.tramo_min_m, piso: p.piso_pend_fila_pct, planicie: p.pend_planicie_pct };
      M.aj = { sep: p.sep_prueba_m, objetivo: p.objetivo_pct_riesgo, mejora: p.mejora_min_pct / 100, max_niv: p.max_niveles_division,
        amin: p.area_min_ha * 1e4, rango: p.rango_azimut_deg };
      const zonas = S1.zonas.map((z) => ({ id: z.id, zid: z.zid, clase: z.clase, az: z.az, pend: z.pend, P: makePiece(M, z.zid, [], z.cells) }));
      // --- 2. ajuste por erosión
      prog("Ajuste por erosión");
      const piezasF = []; let Lt0 = 0, Lr0 = 0, Lt1 = 0, Lr1 = 0;
      for (const Z of zonas) {
        const ev0 = evaluar(M, Z.P, Z.az); Lt0 += ev0[0]; Lr0 += ev0[1];
        const log = []; let ps;
        if (Z.clase === "PLANO" || ev0[2] < M.crit.planicie || p.max_niveles_division <= 0) {
          ps = [[Z.P, Z.az, ev0]];
          if (Z.clase === "PLANO" || ev0[2] < M.crit.planicie) log.push("planicie: sin ajustes");
        } else {
          ps = dividirZona(M, Z.P, Z.az, 0, log);
          if (ps.length === 1 && ratio(ev0) * 100 > M.aj.objetivo) { const [a1, e1] = mejorAzimut(M, Z.P, Z.az); if (ratio(e1) < ratio(ev0)) ps = [[Z.P, a1, e1]]; }
        }
        Z.log = log; Z.riesgoAntes = ratio(ev0) * 100;
        for (const [P, paz, pev] of ps) {
          Lt1 += pev[0]; Lr1 += pev[1];
          piezasF.push({ P, zona: Z.id, clase: Z.clase, az: paz, azOrig: Z.az, pend: pev[2], pctAntes: Z.riesgoAntes, pctTest: ratio(pev) * 100, ha: P.A / 1e4 });
        }
      }
      // --- 3. filas
      prog("Filas");
      const sepP = Math.max(p.separacion_filas_m, 10);
      const filas = []; const zonasOut = [];
      piezasF.forEach((pz, idx) => {
        let az = pz.az; const esPlano = pz.clase === "PLANO" || pz.pend < p.pend_planicie_pct;
        if (p.optimizar_azimut && !esPlano) {
          const costo = (a) => { let t = 0, s = 0; for (const f of filasDePieza(M, pz.P, a, sepP, "CENTRADO", 0, 10)) { const pr = perfil(g, f); const m = pendMediaPerfil(pr.z, pr.paso, p.ventana_control_m); const L = Math.hypot(f[2] - f[0], f[3] - f[1]); if (m !== null) { s += m * L; t += L; } } return t ? s / t : null; };
          const c0 = costo(az);
          if (c0 !== null) {
            let ba = az, bc = c0; const n = Math.floor(p.rango_optimizacion_deg / p.paso_optimizacion_deg);
            for (let i = -n; i <= n; i++) { if (!i) continue; const a = (((az + i * p.paso_optimizacion_deg) % 180) + 180) % 180; const c = costo(a); if (c !== null && c < bc) { ba = a; bc = c; } }
            if (bc <= c0 * 0.95) az = ba;
          }
        }
        pz.azFinal = az;
        let Lz = 0, Lrz = 0, nz = 0, plz = 0;
        for (const f of filasDePieza(M, pz.P, az, p.separacion_filas_m, p.inicio_filas, p.cabecera_m, p.largo_min_fila_m)) {
          const L = Math.hypot(f[2] - f[0], f[3] - f[1]);
          const e = evaluarPerfil(perfil3(g, f, M.crit.d), M.crit);
          const riesgo = e ? (e.plano ? 2 : e.riesgo ? 1 : 0) : 3; // 0 NO, 1 SI, 2 PLANO, 3 SIN_MDT
          const plantas = Math.floor(L / p.distancia_plantas_m + 1e-9) + 1;
          filas.push({ f, zona: idx, L, riesgo, pmed: e ? e.pmed : null, tramo: e ? e.tramo : 0, causa: e ? e.causa : "", plantas });
          Lz += L; nz++; plz += plantas; if (riesgo === 1) Lrz += L;
        }
        zonasOut.push({ id: idx + 1, zonaOrig: pz.zona, clase: pz.clase, az: pz.azFinal, azOrig: pz.azOrig, pend: pz.pend, ha: pz.ha,
          pctRiesgoAntes: pz.pctAntes, pctRiesgo: Lz ? 100 * Lrz / Lz : 0, nFilas: nz, largoMedio: nz ? Lz / nz : 0, plantas: plz,
          cx: pz.P.cx, cy: pz.P.cy });
      });
      // raster de piezas para dibujar
      const pieceRaster = new Int16Array(N);
      piezasF.forEach((pz, idx) => { for (const k of pz.P.cells) pieceRaster[k] = idx + 1; });
      // --- indicadores
      const Ltot = filas.reduce((s, r) => s + r.L, 0), Lr = filas.reduce((s, r) => s + (r.riesgo === 1 ? r.L : 0), 0);
      let pmS = 0, pmL = 0; for (const r of filas) if (r.pmed !== null && r.riesgo !== 2) { pmS += r.pmed * r.L; pmL += r.L; }
      const A_ef = piezasF.reduce((s, z) => s + z.P.A, 0);
      const azs = new Set(zonasOut.map((z) => Math.round(z.az / 10) % 18));
      const ind = {
        A_predio: st.A_predio_cells / 1e4, A_efectiva: A_ef / 1e4, pct_efectiva: 100 * A_ef / st.A_predio_cells,
        excl: Object.fromEntries(Object.entries(A).map(([k, v]) => [k, v / 1e4])), A_descarte: (A_descarte + A_descSeg) / 1e4,
        n_zonas_relieve: zonas.length, n_zonas: zonasOut.length, n_cortes: M.cortes.length, area_media_zona: zonasOut.length ? A_ef / 1e4 / zonasOut.length : 0,
        n_filas: filas.length, km_filas: Ltot / 1000, largo_medio: filas.length ? Ltot / filas.length : 0,
        pct_filas_cortas: filas.length ? 100 * filas.filter((r) => r.L < 50).length / filas.length : 0,
        cabeceras_ha: A_ef ? (2 * filas.length) / (A_ef / 1e4) : 0, n_direcciones: azs.size,
        plantas: filas.reduce((s, r) => s + r.plantas, 0),
        pct_riesgo: Ltot ? 100 * Lr / Ltot : 0, km_riesgo: Lr / 1000, n_filas_riesgo: filas.filter((r) => r.riesgo === 1).length,
        pend_long_media: pmL ? pmS / pmL : 0,
        pct_riesgo_prueba_antes: Lt0 ? 100 * Lr0 / Lt0 : 0, pct_riesgo_prueba_despues: Lt1 ? 100 * Lr1 / Lt1 : 0,
        ms: Date.now() - t0, evals: M.nEval,
      };
      return { params: p, ind, zonas: zonasOut, filas, cortes: M.cortes, pieceRaster, excl, logs: zonas.map((z) => ({ zona: z.id, antes: z.riesgoAntes, log: z.log })) };
    }
  }

  // Sombreado y curvas de nivel para el fondo del mapa
  function hillshade(g) {
    const { slope, asp } = slopeAspect(g, boxMean(g, g.dem, 3)), out = new Uint8ClampedArray(g.N);
    const zen = 45 * RAD, az = 315 * RAD;
    for (let k = 0; k < g.N; k++) {
      const s = Math.atan(slope[k] / 100 * 2), a = asp[k] < 0 ? 0 : asp[k] * RAD;
      const v = Math.cos(zen) * Math.cos(s) + Math.sin(zen) * Math.sin(s) * Math.cos(az - a);
      out[k] = Math.max(0, Math.min(255, v * 255));
    }
    return out;
  }
  // Curvas de nivel (marching squares). Una sola pasada por celda: cada celda solo prueba los niveles
  // entre su cota mínima y máxima (antes se recorría la grilla entera una vez por nivel).
  function curvas(g, eq) {
    const z = boxMean(g, g.dem, 5), segs = [], { nx, ny } = g;
    let zmin = 1e9, zmax = -1e9; for (const v of z) { if (v < zmin) zmin = v; if (v > zmax) zmax = v; }
    const levs = [], major = [];
    for (let lev = Math.ceil(zmin / eq) * eq; lev <= zmax; lev += eq) {
      levs.push(lev); major.push(Math.abs(lev / (eq * 5) - Math.round(lev / (eq * 5))) < 1e-6 ? 1 : 0);
    }
    const nL = levs.length, pts = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = z[j * nx + i], b = z[j * nx + i + 1], c = z[(j + 1) * nx + i + 1], d = z[(j + 1) * nx + i];
      const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
      // primer nivel > lo (un nivel <= lo o > hi no corta ningún lado de la celda)
      let q0 = 0, q1 = nL;
      while (q0 < q1) { const m = (q0 + q1) >> 1; if (levs[m] > lo) q1 = m; else q0 = m + 1; }
      if (q0 >= nL || levs[q0] > hi) continue;
      const x0 = g.cx(i), x1 = g.cx(i + 1), y0 = g.cy(j), y1 = g.cy(j + 1);
      for (let q = q0; q < nL && levs[q] <= hi; q++) {
        const lev = levs[q]; pts.length = 0;
        const e = (va, vb, pax, pay, pbx, pby) => { if ((va < lev) !== (vb < lev)) { const t = (lev - va) / (vb - va); pts.push(pax + (pbx - pax) * t, pay + (pby - pay) * t); } };
        e(a, b, x0, y0, x1, y0); e(b, c, x1, y0, x1, y1); e(c, d, x1, y1, x0, y1); e(d, a, x0, y1, x0, y0);
        if (pts.length >= 4) segs.push([pts[0], pts[1], pts[2], pts[3], major[q], lev]);
        if (pts.length === 8) segs.push([pts[4], pts[5], pts[6], pts[7], major[q], lev]);
      }
    }
    return segs;
  }

  root.AEPEngine = { Modelo, DEFAULTS, hillshade, curvas, Grid };
})(typeof self !== "undefined" ? self : globalThis);
