
"use strict";
// ---------------------------------------------------------------- controles
const SLIDERS = [
  { id: "relieve", k: "k1", titulo: "Ajuste de las zonas al relieve", izq: "Pocas zonas grandes", der: "Zonas que siguen la curva", def: 50, step: 1,
    desc: "Cuánto se divide el área según los cambios de dirección de la pendiente (criterio espina de pescado).",
    anchors: [[0, { delta_theta_deg: 60, suavizado_celdas: 13, area_min_subbloque_ha: 2.5, suavizado_bordes_m: 25 }],
              [50, { delta_theta_deg: 35, suavizado_celdas: 7, area_min_subbloque_ha: 1, suavizado_bordes_m: 15 }],
              [100, { delta_theta_deg: 18, suavizado_celdas: 3, area_min_subbloque_ha: 0.5, suavizado_bordes_m: 8 }]],
    ints: ["delta_theta_deg", "suavizado_celdas", "suavizado_bordes_m"],
    fmt: (p) => `Nueva zona si la dirección cambia ${p.delta_theta_deg}°; suavizado del MDT ${p.suavizado_celdas} celdas; zona mínima ${n1(p.area_min_subbloque_ha, 1)} ha; bordes ${p.suavizado_bordes_m} m` },
  { id: "criterio", k: "k2", titulo: "Exigencia del criterio de erosión", izq: "Tolerante (suelo poco erodable)", der: "Estricta (muy erodable)", def: 50, step: 1,
    desc: "Qué pendiente se le admite a una fila antes de considerarla en riesgo. El centro es el criterio NRCS 330/331 (laboreo en contorno).",
    anchors: [[0, { factor_pend_fila: 0.7, tope_pend_fila_pct: 6, piso_pend_fila_pct: 2.5, tramo_min_m: 40 }],
              [50, { factor_pend_fila: 0.5, tope_pend_fila_pct: 4, piso_pend_fila_pct: 2, tramo_min_m: 20 }],
              [100, { factor_pend_fila: 0.35, tope_pend_fila_pct: 2, piso_pend_fila_pct: 1.5, tramo_min_m: 10 }]],
    ints: ["tramo_min_m"],
    fmt: (p) => `Fila admitida hasta ${n1(p.factor_pend_fila, 2)} × pendiente de la ladera, tope ${n1(p.tope_pend_fila_pct, 1)} %, piso ${n1(p.piso_pend_fila_pct, 1)} %; riesgo si un tramo de ${p.tramo_min_m} m la supera` },
  { id: "correccion", k: "k3", titulo: "Corrección de zonas por erosión", izq: "Sin cortes", der: "Corrección intensa", def: 75, step: 25,
    ticks: ["0", "1", "2", "3", "4 niveles de corte"],
    desc: "Divide con líneas rectas las zonas donde las filas no pueden seguir la curva y da a cada pieza su azimut óptimo.",
    anchors: [[0, { max_niveles_division: 0, objetivo_pct_riesgo: 20, mejora_min_pct: 25, area_min_ha: 1 }],
              [25, { max_niveles_division: 1, objetivo_pct_riesgo: 20, mejora_min_pct: 25, area_min_ha: 1 }],
              [50, { max_niveles_division: 2, objetivo_pct_riesgo: 15, mejora_min_pct: 20, area_min_ha: 0.75 }],
              [75, { max_niveles_division: 3, objetivo_pct_riesgo: 10, mejora_min_pct: 15, area_min_ha: 0.5 }],
              [100, { max_niveles_division: 4, objetivo_pct_riesgo: 5, mejora_min_pct: 10, area_min_ha: 0.3 }]],
    ints: ["max_niveles_division", "objetivo_pct_riesgo", "mejora_min_pct"],
    fmt: (p) => p.max_niveles_division === 0 ? "No se divide ninguna zona: se mantienen las zonas por relieve"
      : `Hasta ${p.max_niveles_division} niveles (máx. ${2 ** p.max_niveles_division} piezas por zona); objetivo ≤ ${p.objetivo_pct_riesgo} % del largo en riesgo; un corte debe mejorar ${p.mejora_min_pct} %; pieza mínima ${n1(p.area_min_ha, 2)} ha` },
  { id: "proteccion", k: "k4", titulo: "Margen de protección", izq: "Más área plantable", der: "Más protección", def: 33, step: 1,
    desc: "Cuánto terreno sensible se deja sin plantar: laderas empinadas y franja junto al agua (cursos de agua, mínimo legal 20 m, o vías de escurrimiento).",
    anchors: [[0, { pend_max_pct: 35, retiro_agua: 20, buffer_drenaje_m: 3 }],
              [33, { pend_max_pct: 25, retiro_agua: 20, buffer_drenaje_m: 5 }],
              [100, { pend_max_pct: 15, retiro_agua: 30, buffer_drenaje_m: 10 }]],
    ints: ["pend_max_pct", "retiro_agua"],
    fmt: (p) => `Se excluye pendiente > ${p.pend_max_pct} %; ` + (G && !G.hayHidro ? `faja empastada de ${n1(p.buffer_drenaje_m, 1)} m a cada lado de las vías de escurrimiento` : `retiro a cursos ${p.retiro_agua} m`) },
];
const PRESETS = { suelo: { relieve: 85, correccion: 100, proteccion: 75 }, equilibrio: { relieve: 50, correccion: 75, proteccion: 33 }, operacion: { relieve: 10, correccion: 0, proteccion: 5 } };
const nf = (d) => new Intl.NumberFormat("es-UY", { minimumFractionDigits: d, maximumFractionDigits: d });
const n1 = (v, d = 1) => nf(d).format(v);

function interp(def, pos) {
  const a = def.anchors; let i = 0;
  while (i < a.length - 2 && pos > a[i + 1][0]) i++;
  const [p0, v0] = a[i], [p1, v1] = a[i + 1], t = Math.max(0, Math.min(1, (pos - p0) / (p1 - p0))), out = {};
  for (const k in v0) { let v = v0[k] + (v1[k] - v0[k]) * t; out[k] = def.ints.includes(k) ? Math.round(v) : Math.round(v * 100) / 100; }
  return out;
}
const state = { pos: Object.fromEntries(SLIDERS.map((s) => [s.id, s.def])) };
function paramsFrom(pos) { const p = {}; for (const s of SLIDERS) Object.assign(p, interp(s, pos[s.id])); return p; }

const slWrap = document.getElementById("sliders");
for (const s of SLIDERS) {
  const d = document.createElement("div"); d.className = "sl " + s.k;
  d.innerHTML = `<h2 id="h-${s.id}">${s.titulo}</h2><p class="d">${s.desc}</p>
    <input type="range" id="s-${s.id}" min="0" max="100" step="${s.step}" value="${s.def}" aria-labelledby="h-${s.id}">
    ${s.ticks ? `<div class="ticks">${s.ticks.map((t) => `<span>${t}</span>`).join("")}</div>` : ""}
    <div class="ends"><span class="l">${s.izq}</span><span class="r">${s.der}</span></div>
    <div class="pv" id="pv-${s.id}"></div>`;
  slWrap.appendChild(d); slWrap.style.display = "flex"; slWrap.style.flexDirection = "column"; slWrap.style.gap = "22px";
  const inp = d.querySelector("input");
  inp.addEventListener("input", () => { state.pos[s.id] = +inp.value; showParams(); schedule(); });
}
function showParams() {
  for (const s of SLIDERS) {
    document.getElementById("s-" + s.id).value = state.pos[s.id];
    document.getElementById("pv-" + s.id).textContent = s.fmt(interp(s, state.pos[s.id]));
  }
}
document.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
  Object.assign(state.pos, PRESETS[b.dataset.preset]); showParams(); schedule(0);
}));

// ---------------------------------------------------------------- worker
const WORKER_GLUE = `
let modelo=null, queue=[], busy=false;
function serial(r){
  const n=r.filas.length, F=new Float32Array(n*4), R=new Uint8Array(n), Z=new Int16Array(n);
  r.filas.forEach((f,i)=>{F.set(f.f,i*4);R[i]=f.riesgo;Z[i]=f.zona;});
  const C=new Float32Array(r.cortes.length*4); r.cortes.forEach((c,i)=>C.set(c,i*4));
  return {ind:r.ind,zonas:r.zonas,params:r.params,logs:r.logs,F,R,Z,C,piece:r.pieceRaster,excl:r.excl};
}
function pump(){
  if(busy||!queue.length) return; busy=true;
  const m=queue.shift();
  setTimeout(()=>{
    try{
      if(m.type==='run'){ const r=modelo.run(m.params); const s=serial(r); postMessage({type:'run',id:m.id,res:s},[s.F.buffer,s.R.buffer,s.Z.buffer,s.C.buffer,s.piece.buffer,s.excl.buffer]); }
      else if(m.type==='sweep'){ const r=modelo.run(m.params); postMessage({type:'sweep',id:m.id,key:m.key,pos:m.pos,ind:r.ind}); }
    }catch(e){ postMessage({type:'error',msg:String(e&&e.message||e)}); }
    busy=false; pump();
  },0);
}
onmessage=(e)=>{
  const m=e.data;
  if(m.type==='init'){
    try{
      modelo=new AEPEngine.Modelo(m.data); const g=modelo.g;
      if(m.soloModelo){ postMessage({type:'listo'}); return; }   // hilo del barrido: no hace falta sombreado ni curvas
      const hs=AEPEngine.hillshade(g); const cv=AEPEngine.curvas(g,1); const C=new Float32Array(cv.length*5);
      cv.forEach((s,i)=>{C[i*5]=s[0];C[i*5+1]=s[1];C[i*5+2]=s[2];C[i*5+3]=s[3];C[i*5+4]=s[4];});
      postMessage({type:'init',nx:g.nx,ny:g.ny,cell:g.cell,hs,curvas:C,inPredio:modelo.st.inPredio,predio:g.predio,nativo:g.nativo,cursos:g.cursos,nombre:g.meta.nombre,A_predio:modelo.st.A_predio,hayHidro:modelo.st.hayHidro});
    }catch(e){ postMessage({type:'error',msg:'No se pudo preparar el predio: '+(e&&e.message||e)}); }
    return;
  }
  if(m.type==='run'){ queue=queue.filter(q=>q.type!=='run'); queue.unshift(m); }
  else if(m.type==='sweep'){ queue.push(m); }
  else if(m.type==='cancelSweep'){ queue=queue.filter(q=>q.type!=='sweep'); }
  pump();
};`;
let worker = null, runId = 0, lastShown = 0, timer = null, datosPredio = null, workerURL = null;
// Hilos extra para el barrido de combinaciones: corren en paralelo con el hilo principal del motor,
// así mover un slider no espera a que termine el barrido. En celulares se usan menos por memoria.
let pool = [];
const POOL_MAX = Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, navigator.maxTouchPoints > 0 ? 2 : 3));
function nuevoWorker() {
  if (!workerURL) workerURL = URL.createObjectURL(new Blob([document.getElementById("engine-src").textContent + "\n" + WORKER_GLUE], { type: "text/javascript" }));
  return new Worker(workerURL);
}
function cerrarPool() { for (const w of pool) w.terminate(); pool = []; }
function asegurarPool() {
  while (pool.length < POOL_MAX) {
    const w = nuevoWorker();
    w.onmessage = onWorker;
    w.onerror = (e) => setStatus("Error en el motor: " + (e.message || "desconocido"), false);
    w.postMessage({ type: "init", data: datosPredio, soloModelo: true });
    pool.push(w);
  }
}
function startWorker(data) {
  if (worker) worker.terminate();
  cerrarPool(); datosPredio = data;
  worker = nuevoWorker();
  worker.onmessage = onWorker;
  worker.onerror = (e) => setStatus("Error en el motor: " + (e.message || "desconocido"), false);
  setStatus("Preparando el terreno…", true);
  worker.postMessage({ type: "init", data });
}
function schedule(delay = 220) {
  clearTimeout(timer);
  timer = setTimeout(() => { if (!G) return; runId++; setStatus("Calculando…", true); worker.postMessage({ type: "run", id: runId, params: paramsFrom(state.pos) }); }, delay);
}
function setStatus(t, busy) { const el = document.getElementById("status"); el.textContent = t; el.classList.toggle("busy", !!busy); }

// ---------------------------------------------------------------- estado de resultados
let G = null;        // capas estáticas
let R = null;        // resultado actual
let BASE = null;     // indicadores de referencia (equilibrio por defecto)
const scenarios = []; const sweep = new Map(); let sweepId = 0;
const SCN_COLORS = ["#7a4fa0", "#c07a12", "#1f8a8a", "#a63d5a", "#4b6b2a"];

function onWorker(e) {
  const m = e.data;
  if (m.type === "error") { setStatus(m.msg, false); return; }
  if (m.type === "listo") return;
  if (m.type === "init") {
    G = m; userMoved = false; buildStaticLayers(); fitView(); showParams(); document.getElementById("predioName").textContent = `${m.nombre} · ${n1(m.A_predio / 1e4, 2)} ha`;
    BASE = null; schedule(0); return;
  }
  if (m.type === "run") {
    if (m.id < lastShown) return; lastShown = m.id;
    R = m.res; R.pos = { ...state.pos };
    if (!BASE) BASE = R.ind;
    buildResultLayers(); draw(); renderIndicators(); renderZonas(); renderCompare(); renderTrade();
    setStatus(`Listo en ${n1(R.ind.ms / 1000, 1)} s`, false);
    return;
  }
  if (m.type === "sweep") {
    if (m.id !== sweepId) return;
    sweep.set(m.key, { pos: m.pos, ind: m.ind }); renderTrade();
    const btn = document.getElementById("sweepBtn");
    btn.textContent = sweep.size >= 25 ? "Explorar combinaciones" : `Explorando ${sweep.size}/25…`;
    if (sweep.size >= 25) btn.disabled = false;
  }
}

// ---------------------------------------------------------------- mapa
const cv = document.getElementById("map"), ctx = cv.getContext("2d");
let view = { s: 1, ox: 0, oy: 0 }; let dpr = 1;
const off = { base: document.createElement("canvas"), zonas: document.createElement("canvas"), excl: document.createElement("canvas") };
const EXCL_COLORS = { 1: [120, 120, 112], 2: [64, 128, 196], 3: [46, 110, 58], 4: [150, 110, 160], 5: [196, 70, 50], 6: [230, 140, 30], 7: [60, 165, 170] };
const EXCL_NAMES = { LINDEROS: ["Retiros a linderos", 1], CURSOS_AGUA: ["Retiro a cursos de agua", 2], BOSQUE_NATIVO: ["Bosque nativo y retiro", 3], DRENAJES: ["Vías de escurrimiento (faja empastada)", 7], PASILLOS_DIVISORIA: ["Pasillos en divisorias", 4], PENDIENTE_EXCESIVA: ["Pendiente excesiva", 5] };
const ZPAL = ["#c9b27c", "#9fbf8f", "#d7a58a", "#8fb3c4", "#c4a8cf", "#b9c97a", "#e0c58f", "#a5c7b5", "#d1a3a3", "#a9b0d6", "#cfbf9a", "#9cc2a0"];
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

function buildStaticLayers() {
  const { nx, ny, hs, inPredio } = G, c = off.base; c.width = nx; c.height = ny;
  const x = c.getContext("2d"), im = x.createImageData(nx, ny);
  const dark = matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light" || document.documentElement.dataset.theme === "dark";
  for (let k = 0; k < nx * ny; k++) {
    let v = hs[k]; v = dark ? 40 + v * 0.35 : 150 + v * 0.42;
    const inside = inPredio[k]; const a = inside ? 1 : 0.55;
    im.data[k * 4] = v * a + (dark ? 20 : 228) * (1 - a); im.data[k * 4 + 1] = v * a + (dark ? 24 : 231) * (1 - a); im.data[k * 4 + 2] = v * a + (dark ? 22 : 223) * (1 - a); im.data[k * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
}
function hex2rgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function riskColor(p) { // 0 -> verde, 50+ -> rojo
  const t = Math.min(1, p / 50), a = [120, 170, 110], b = [205, 70, 55];
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}
function buildResultLayers() {
  const { nx, ny } = G;
  for (const [name, fill] of [["zonas", (k) => {
    const z = R.piece[k]; if (!z) return null;
    if (document.getElementById("colorBy").value === "riesgo") { const zz = R.zonas[z - 1]; return zz.clase === "PLANO" ? hex2rgb("#9db0c4") : riskColor(zz.pctRiesgo); }
    return hex2rgb(ZPAL[(z - 1) % ZPAL.length]);
  }], ["excl", (k) => { const e = R.excl[k]; return e ? EXCL_COLORS[e] : null; }]]) {
    const c = off[name]; c.width = nx; c.height = ny; const x = c.getContext("2d"), im = x.createImageData(nx, ny);
    for (let k = 0; k < nx * ny; k++) { const col = fill(k); if (!col) continue; im.data[k * 4] = col[0]; im.data[k * 4 + 1] = col[1]; im.data[k * 4 + 2] = col[2]; im.data[k * 4 + 3] = 255; }
    x.putImageData(im, 0, 0);
  }
}
function predioBBox() { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of G.predio.flat()) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; }
function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1); const r = cv.getBoundingClientRect();
  cv.width = Math.max(1, r.width * dpr); cv.height = Math.max(1, r.height * dpr);
}
function fitView() {
  resize(); const [x0, y0, x1, y1] = predioBBox(), W = cv.width / dpr, H = cv.height / dpr, m = 40;
  const s = Math.min((W - 2 * m) / (x1 - x0), (H - 2 * m - 30) / (y1 - y0));
  view.s = s; view.ox = W / 2 - ((x0 + x1) / 2) * s; view.oy = H / 2 + 12 + ((y0 + y1) / 2) * s; draw();
}
const SX = (x) => view.ox + x * view.s, SY = (y) => view.oy - y * view.s;
const WX = (sx) => (sx - view.ox) / view.s, WY = (sy) => (view.oy - sy) / view.s;
function drawPoly(r, close) { ctx.beginPath(); r.forEach(([x, y], i) => (i ? ctx.lineTo(SX(x), SY(y)) : ctx.moveTo(SX(x), SY(y)))); if (close) ctx.closePath(); }
function draw() {
  if (!G) return;
  const W = cv.width / dpr, H = cv.height / dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = css("--mapbg"); ctx.fillRect(0, 0, W, H);
  const gw = G.nx * G.cell, gh = G.ny * G.cell; ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off.base, SX(0), SY(gh), gw * view.s, gh * view.s);
  ctx.imageSmoothingEnabled = false;
  if (R && document.getElementById("lyZonas").checked) { ctx.globalAlpha = 0.55; ctx.drawImage(off.zonas, SX(0), SY(gh), gw * view.s, gh * view.s); }
  if (R && document.getElementById("lyExcl").checked) { ctx.globalAlpha = 0.5; ctx.drawImage(off.excl, SX(0), SY(gh), gw * view.s, gh * view.s); }
  ctx.globalAlpha = 1;
  if (document.getElementById("lyCurvas").checked) {
    const C = G.curvas; ctx.strokeStyle = "rgba(110,80,40,0.38)";
    for (const major of [0, 1]) {
      ctx.lineWidth = major ? 1.1 : 0.5; ctx.beginPath();
      for (let i = 0; i < C.length; i += 5) if (C[i + 4] === major) { ctx.moveTo(SX(C[i]), SY(C[i + 1])); ctx.lineTo(SX(C[i + 2]), SY(C[i + 3])); }
      ctx.stroke();
    }
  }
  // cursos y nativo
  ctx.strokeStyle = "#3d7fc4"; ctx.lineWidth = 1.6; for (const l of G.cursos) { drawPoly(l, false); ctx.stroke(); }
  ctx.strokeStyle = "#2e6e3a"; ctx.lineWidth = 1.4; for (const r of G.nativo) { drawPoly(r, true); ctx.stroke(); }
  if (R && document.getElementById("lyFilas").checked) {
    const F = R.F, Rk = R.R, lw = Math.max(0.5, Math.min(1.6, view.s * 0.9));
    const cols = { 0: css("--ink"), 1: css("--risk"), 2: "#5f7a99", 3: "#999" };
    for (const k of [0, 2, 3, 1]) {
      ctx.strokeStyle = cols[k]; ctx.globalAlpha = k === 0 ? 0.55 : 0.95; ctx.lineWidth = k === 1 ? lw * 1.5 : lw; ctx.beginPath();
      for (let i = 0; i < Rk.length; i++) if (Rk[i] === k) { ctx.moveTo(SX(F[i * 4]), SY(F[i * 4 + 1])); ctx.lineTo(SX(F[i * 4 + 2]), SY(F[i * 4 + 3])); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  if (R && document.getElementById("lyCortes").checked && R.C.length) {
    ctx.strokeStyle = css("--ink"); ctx.lineWidth = 2.2; ctx.setLineDash([7, 4]); ctx.beginPath();
    for (let i = 0; i < R.C.length; i += 4) { ctx.moveTo(SX(R.C[i]), SY(R.C[i + 1])); ctx.lineTo(SX(R.C[i + 2]), SY(R.C[i + 3])); }
    ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.strokeStyle = css("--ink"); ctx.lineWidth = 2; for (const r of G.predio) { drawPoly(r, true); ctx.stroke(); }
  // etiquetas de zona con flecha de azimut
  if (R) {
    ctx.font = `600 12px ${css("--f-disp")}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const z of R.zonas) {
      const x = SX(z.cx), y = SY(z.cy), a = z.az * Math.PI / 180, L = 11, dx = Math.sin(a) * L, dy = -Math.cos(a) * L;
      ctx.fillStyle = "rgba(255,255,255,0.88)"; ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fill();
      ctx.strokeStyle = "#1d2621"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x - dx * 1.6, y - dy * 1.6); ctx.lineTo(x - dx, y - dy); ctx.moveTo(x + dx, y + dy); ctx.lineTo(x + dx * 1.6, y + dy * 1.6); ctx.stroke();
      ctx.fillStyle = "#1d2621"; ctx.fillText(z.id, x, y + 0.5);
    }
  }
  // escala y norte
  const mbar = niceLen(100 / view.s * 1), px = mbar * view.s; ctx.fillStyle = css("--ink"); ctx.strokeStyle = css("--ink"); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W - 60 - px, H - 22); ctx.lineTo(W - 60, H - 22); ctx.stroke();
  ctx.font = `500 12px ${css("--f-body")}`; ctx.textAlign = "center"; ctx.fillText(`${mbar} m`, W - 60 - px / 2, H - 32);
  ctx.beginPath(); ctx.moveTo(W - 75, 70); ctx.lineTo(W - 81, 86); ctx.lineTo(W - 69, 86); ctx.closePath(); ctx.fill(); ctx.fillText("N", W - 75, 62);
  renderLegend();
}
function niceLen(m) { const p = 10 ** Math.floor(Math.log10(m)); for (const f of [1, 2, 5, 10]) if (f * p >= m) return f * p; return 10 * p; }
function renderLegend() {
  const zByRisk = document.getElementById("colorBy").value === "riesgo";
  document.getElementById("legend").innerHTML = `
    <span><i style="background:${css("--ink")};opacity:.6"></i>Fila sin riesgo</span><span><i style="background:${css("--risk")}"></i>Fila en riesgo</span>
    <span><i style="background:#5f7a99"></i>Fila en planicie</span><span><i style="background:${css("--ink")};height:0;border-top:2px dashed ${css("--ink")}"></i>Corte por erosión</span>
    <span><i style="background:#3d7fc4"></i>Curso de agua</span><span><i style="background:rgba(110,80,40,.6);height:1px"></i>Curva de nivel</span>
    ${zByRisk ? `<span><i class="sq" style="background:rgb(${riskColor(0)})"></i>Zona 0 % en riesgo</span><span><i class="sq" style="background:rgb(${riskColor(50)})"></i>Zona ≥ 50 % en riesgo</span>` : ""}`;
}
["lyFilas", "lyZonas", "lyExcl", "lyCurvas", "lyCortes"].forEach((id) => document.getElementById(id).addEventListener("change", draw));
const lyLeg = document.getElementById("lyLeyenda");
if (matchMedia("(max-width:760px)").matches) lyLeg.checked = false;
const syncLeg = () => document.getElementById("legend").classList.toggle("off", !lyLeg.checked);
lyLeg.addEventListener("change", syncLeg); syncLeg();
document.getElementById("colorBy").addEventListener("change", () => { if (R) buildResultLayers(); draw(); });
// pan / zoom
// gestos: arrastrar (mouse o un dedo), pellizcar con dos dedos, tocar una zona para ver su detalle
const ptrs = new Map(); let drag = null, pinch = null, tap = null;
const relXY = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener("pointerdown", (e) => {
  try { cv.setPointerCapture(e.pointerId); } catch (_) { /* Safari viejo */ }
  ptrs.set(e.pointerId, relXY(e));
  if (ptrs.size === 1) { const [x, y] = relXY(e); drag = { x, y, ox: view.ox, oy: view.oy }; tap = { x, y, t: Date.now(), touch: e.pointerType !== "mouse" }; cv.classList.add("drag"); }
  else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()]; tap = null; drag = null;
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: view.s, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, ox: view.ox, oy: view.oy };
  }
});
cv.addEventListener("pointermove", (e) => {
  if (!ptrs.has(e.pointerId)) { if (e.pointerType === "mouse") showTip(e); return; }
  ptrs.set(e.pointerId, relXY(e));
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    const f = Math.max(0.2, Math.min(20, d / pinch.d)), wx = (pinch.cx - pinch.ox) / pinch.s, wy = (pinch.oy - pinch.cy) / pinch.s;
    view.s = pinch.s * f; view.ox = cx - wx * view.s; view.oy = cy + wy * view.s; draw(); hideTip(); return;
  }
  if (drag) {
    const [x, y] = relXY(e);
    if (tap && Math.hypot(x - tap.x, y - tap.y) > 6) tap = null;
    if (!tap) { view.ox = drag.ox + x - drag.x; view.oy = drag.oy + y - drag.y; draw(); hideTip(); }
  }
});
function endPtr(e) {
  ptrs.delete(e.pointerId);
  if (tap && Date.now() - tap.t < 500) showTipAt(tap.x, tap.y, tap.touch);
  tap = null;
  if (ptrs.size < 2) pinch = null;
  if (ptrs.size === 1) { const [p] = [...ptrs.values()]; drag = { x: p[0], y: p[1], ox: view.ox, oy: view.oy }; }
  if (!ptrs.size) { drag = null; cv.classList.remove("drag"); }
}
cv.addEventListener("pointerup", endPtr);
cv.addEventListener("pointercancel", endPtr);
cv.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hideTip(); });
// Safari (iOS): evita el zoom de la página con gestos sobre el mapa
["gesturestart", "gesturechange"].forEach((t) => cv.addEventListener(t, (e) => e.preventDefault()));
function zoomAt(f, sx, sy) { const wx = WX(sx), wy = WY(sy); view.s *= f; view.ox = sx - wx * view.s; view.oy = sy + wy * view.s; draw(); }
cv.addEventListener("wheel", (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
document.getElementById("zin").onclick = () => zoomAt(1.3, cv.width / dpr / 2, cv.height / dpr / 2);
document.getElementById("zout").onclick = () => zoomAt(1 / 1.3, cv.width / dpr / 2, cv.height / dpr / 2);
document.getElementById("zfit").onclick = () => { userMoved = false; fitView(); };
let userMoved = false;
cv.addEventListener("pointerdown", () => (userMoved = true));
cv.addEventListener("wheel", () => (userMoved = true), { passive: true });
function onMapResize() {
  if (!G) return;
  if (!userMoved) { fitView(); return; }
  const W0 = cv.width / dpr, H0 = cv.height / dpr; resize(); view.ox += (cv.width / dpr - W0) / 2; view.oy += (cv.height / dpr - H0) / 2; draw();
}
if (window.ResizeObserver) new ResizeObserver(onMapResize).observe(document.querySelector(".mapwrap"));
else window.addEventListener("resize", onMapResize);
const tip = document.getElementById("tip");
function hideTip() { tip.style.display = "none"; }
let tipTimer = null;
function showTip(e) { const [sx, sy] = relXY(e); showTipAt(sx, sy, false); }
function showTipAt(sx, sy, touch) {
  if (!R) return; const r = cv.getBoundingClientRect();
  clearTimeout(tipTimer); if (touch) tipTimer = setTimeout(hideTip, 5000);
  const x = WX(sx), y = WY(sy), i = Math.floor(x / G.cell), j = Math.floor(G.ny - y / G.cell);
  if (i < 0 || j < 0 || i >= G.nx || j >= G.ny) return hideTip();
  const k = j * G.nx + i, z = R.piece[k], ex = R.excl[k];
  let html = "";
  if (z) {
    const Z = R.zonas[z - 1];
    html = `<b>Zona ${Z.id}</b> <span class="pill ${Z.clase === "PLANO" ? "f" : Z.pctRiesgo > 20 ? "r" : "o"}">${Z.clase === "PLANO" ? "planicie" : n1(Z.pctRiesgo, 0) + " % en riesgo"}</span>
      <table><tr><td>Superficie</td><td>${n1(Z.ha, 2)} ha</td></tr><tr><td>Azimut de fila</td><td>${n1(Z.az, 0)}°</td></tr>
      <tr><td>Pendiente media</td><td>${n1(Z.pend, 1)} %</td></tr><tr><td>Filas</td><td>${Z.nFilas} (media ${n1(Z.largoMedio, 0)} m)</td></tr>
      <tr><td>Riesgo zona por relieve</td><td>${n1(Z.pctRiesgoAntes, 0)} %</td></tr>
</table>`;
  } else if (ex) {
    const name = Object.values(EXCL_NAMES).find((v) => v[1] === ex); html = `<b>Excluido</b><br>${name ? name[0] : "Cortafuego"}`;
  } else if (G.inPredio[k]) html = `<b>Sin plantar</b><br>Parche menor al área mínima`;
  else return hideTip();
  tip.innerHTML = html; tip.style.display = "block";
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = Math.min(sx + 14, r.width - tw - 8) + "px"; tip.style.top = Math.min(sy + 14, r.height - th - 8) + "px";
}

// ---------------------------------------------------------------- indicadores
const KPI = {
  pct_riesgo: { lab: "Largo de filas en riesgo de erosión", u: "%", d: 1, dir: -1 },
  pend_long_media: { lab: "Pendiente media a lo largo de la fila", u: "%", d: 2, dir: -1 },
  km_riesgo: { lab: "Filas en riesgo", u: "km", d: 2, dir: -1 },
  n_zonas: { lab: "Zonas de laboreo", u: "", d: 0, dir: -1 },
  largo_medio: { lab: "Largo medio de fila", u: "m", d: 0, dir: 1 },
  cabeceras_ha: { lab: "Cabeceras (giros) por ha", u: "", d: 0, dir: -1 },
  pct_filas_cortas: { lab: "Filas de menos de 50 m", u: "%", d: 0, dir: -1 },
  n_direcciones: { lab: "Direcciones de laboreo distintas", u: "", d: 0, dir: -1 },
  n_cortes: { lab: "Cortes por erosión", u: "", d: 0, dir: 0 },
  A_efectiva: { lab: "Área efectiva plantable", u: "ha", d: 2, dir: 1 },
  plantas: { lab: "Plantas (marco 3,5 × 2 m)", u: "", d: 0, dir: 1 },
  km_filas: { lab: "Largo total de filas", u: "km", d: 1, dir: 1 },
  pct_efectiva: { lab: "Del predio queda plantable", u: "%", d: 1, dir: 1 },
};
function kpiCard(key, ind, main, wide) {
  const k = KPI[key], v = ind[key], b = BASE ? BASE[key] : null;
  let dl = "";
  if (b !== null && R && BASE !== R.ind) {
    const diff = v - b, eps = 10 ** -k.d / 2;
    if (Math.abs(diff) < eps) dl = `<span class="dl">igual a la referencia</span>`;
    else { const cls = k.dir === 0 ? "" : (diff * k.dir > 0 ? "good" : "bad"); dl = `<span class="dl ${cls}">${diff > 0 ? "+" : "−"}${n1(Math.abs(diff), k.d)} ${k.u === "%" ? "pts" : k.u} vs. referencia</span>`; }
  } else dl = `<span class="dl">referencia</span>`;
  return `<div class="kpi${main ? " main" : ""}${wide ? " wide" : ""}"><div class="lab">${k.lab}</div><div class="val">${n1(v, k.d)}<small>${k.u}</small></div>${dl}</div>`;
}
function renderIndicators() {
  const I = R.ind;
  document.getElementById("kSoil").innerHTML = kpiCard("pct_riesgo", I, 1, 1) + kpiCard("pend_long_media", I) + kpiCard("km_riesgo", I);
  document.getElementById("kOps").innerHTML = kpiCard("n_zonas", I, 1) + kpiCard("largo_medio", I, 1) + kpiCard("cabeceras_ha", I) + kpiCard("pct_filas_cortas", I);
  document.getElementById("kArea").innerHTML = kpiCard("A_efectiva", I, 1) + kpiCard("plantas", I);
  const tot = I.A_predio, items = Object.entries(EXCL_NAMES).map(([k, [name, c]]) => [name, I.excl[k], EXCL_COLORS[c]]).filter((x) => x[1] > 0.005);
  items.push(["Parches chicos descartados", I.A_descarte, [190, 180, 160]]);
  document.getElementById("exBar").innerHTML = `<span style="width:${100 * I.A_efectiva / tot}%;background:var(--ok)" title="Plantable"></span>` +
    items.map(([n, a, c]) => `<span style="width:${100 * a / tot}%;background:rgb(${c})" title="${n}"></span>`).join("");
  document.getElementById("exList").innerHTML = `<i style="background:var(--ok)"></i><span>Plantable</span><span class="n">${n1(I.A_efectiva, 2)} ha</span>` +
    items.map(([n, a, c]) => `<i style="background:rgb(${c})"></i><span>${n}</span><span class="n">${n1(a, 2)} ha</span>`).join("") +
    `<i></i><span>Predio</span><span class="n">${n1(tot, 2)} ha</span>`;
  document.getElementById("lectura").innerHTML = lectura(I);
}
function lectura(I) {
  const base = BASE;
  if (!base || base === I) return `Diseño de referencia (parámetros recomendados): <b>${n1(I.pct_riesgo, 0)} %</b> del largo de filas en riesgo, <b>${I.n_zonas}</b> zonas y filas de <b>${n1(I.largo_medio, 0)} m</b> en promedio.`;
  const dr = I.pct_riesgo - base.pct_riesgo, dz = I.n_zonas - base.n_zonas, dl = (I.largo_medio / base.largo_medio - 1) * 100, da = I.A_efectiva - base.A_efectiva;
  const parts = [];
  parts.push(Math.abs(dr) < 0.5 ? "el mismo riesgo de erosión" : `${dr < 0 ? "<b style='color:var(--ok)'>" : "<b style='color:var(--risk)'>"}${dr < 0 ? "−" : "+"}${n1(Math.abs(dr), 0)} puntos</b> de filas en riesgo`);
  parts.push(dz === 0 ? "igual cantidad de zonas" : `${dz > 0 ? "+" : "−"}${Math.abs(dz)} zona${Math.abs(dz) === 1 ? "" : "s"}`);
  parts.push(Math.abs(dl) < 2 ? "filas de largo similar" : `filas ${n1(Math.abs(dl), 0)} % más ${dl > 0 ? "largas" : "cortas"}`);
  if (Math.abs(da) >= 0.05) parts.push(`${da > 0 ? "+" : "−"}${n1(Math.abs(da), 2)} ha plantables`);
  return `Frente a la referencia: ${parts.join(", ")}.`;
}
function renderZonas() {
  const rows = R.zonas.map((z) => `<tr data-z="${z.id}"><td>${z.id}</td><td>${n1(z.ha, 2)}</td><td>${n1(z.az, 0)}°</td><td>${n1(z.pend, 1)}</td><td>${z.clase === "PLANO" ? '<span class="pill f">plano</span>' : n1(z.pctRiesgo, 0) + " %"}</td><td>${z.nFilas}</td><td>${n1(z.largoMedio, 0)}</td></tr>`).join("");
  document.getElementById("zonas").innerHTML = `<table class="zt"><thead><tr><th>Zona</th><th>ha</th><th>Azimut</th><th>Pend. %</th><th>Riesgo</th><th>Filas</th><th>Largo m</th></tr></thead><tbody>${rows}</tbody></table>`;
  document.querySelectorAll(".zt tbody tr").forEach((tr) => tr.addEventListener("click", () => {
    const z = R.zonas[+tr.dataset.z - 1], W = cv.width / dpr, H = cv.height / dpr;
    view.s = Math.max(view.s, 1.6); view.ox = W / 2 - z.cx * view.s; view.oy = H / 2 + z.cy * view.s; draw();
  }));
}

// ---------------------------------------------------------------- escenarios
const CMP_ROWS = [["sec soil", "Protección del suelo"], "pct_riesgo", "pend_long_media", "km_riesgo",
  ["sec ops", "Eficiencia operativa"], "n_zonas", "largo_medio", "cabeceras_ha", "pct_filas_cortas", "n_direcciones", "n_cortes",
  ["sec", "Superficie"], "A_efectiva", "pct_efectiva", "plantas", "km_filas"];
document.getElementById("saveBtn").addEventListener("click", () => {
  if (!R) return;
  if (scenarios.length >= 5) scenarios.shift();
  const used = new Set(scenarios.map((s) => s.name)); let L = "A"; for (const c of "ABCDEFGH") if (!used.has(c)) { L = c; break; }
  const color = SCN_COLORS.find((c) => !scenarios.some((s) => s.color === c)) || SCN_COLORS[0];
  scenarios.push({ name: L, color, pos: { ...R.pos }, ind: R.ind });
  renderCompare(); renderTrade();
});
function renderCompare() {
  const box = document.getElementById("cmp"); if (!R) return;
  const cols = [...scenarios.map((s) => ({ ...s, title: `Escenario ${s.name}` })), { name: "Actual", title: "Actual", ind: R.ind, color: css("--ink"), cur: true }];
  if (!scenarios.length) { box.innerHTML = `<div class="empty">Todavía no guardaste escenarios. Ajustá los controles y tocá “Guardar escenario actual” para comparar diseños lado a lado.</div>`; return; }
  let h = `<table class="cmp"><thead><tr><th>Indicador</th>${cols.map((c, i) => `<th><span class="sw" style="background:${c.color}"></span>${c.title}${c.cur ? "" : `<div class="colbtns"><button data-load="${i}">Cargar</button><button data-del="${i}">Quitar</button></div>`}</th>`).join("")}</tr></thead><tbody>`;
  h += `<tr><td>Controles (relieve, criterio, corrección, protección)</td>${cols.map((c) => `<td>${c.cur ? SLIDERS.map((s) => state.pos[s.id]).join(" / ") : SLIDERS.map((s) => c.pos[s.id]).join(" / ")}</td>`).join("")}</tr>`;
  for (const r of CMP_ROWS) {
    if (Array.isArray(r)) { h += `<tr class="${r[0]}"><td colspan="${cols.length + 1}">${r[1]}</td></tr>`; continue; }
    const k = KPI[r], vals = cols.map((c) => c.ind[r]);
    const best = k.dir === 0 ? null : (k.dir > 0 ? Math.max(...vals) : Math.min(...vals));
    const allEq = vals.every((v) => Math.abs(v - vals[0]) < 10 ** -k.d / 2);
    h += `<tr><td>${k.lab}${k.u ? ` (${k.u})` : ""}</td>${vals.map((v) => `<td class="${!allEq && best !== null && Math.abs(v - best) < 10 ** -k.d / 2 ? "best" : ""}">${n1(v, k.d)}</td>`).join("")}</tr>`;
  }
  box.innerHTML = h + "</tbody></table>";
  box.querySelectorAll("[data-load]").forEach((b) => b.onclick = () => { Object.assign(state.pos, scenarios[+b.dataset.load].pos); showParams(); schedule(0); });
  box.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { scenarios.splice(+b.dataset.del, 1); renderCompare(); renderTrade(); });
}
// barrido de combinaciones
document.getElementById("sweepBtn").addEventListener("click", () => {
  if (!G) return; sweepId++; sweep.clear();
  asegurarPool(); for (const w of pool) w.postMessage({ type: "cancelSweep" });
  const btn = document.getElementById("sweepBtn"); btn.disabled = true; btn.textContent = "Explorando 0/25…";
  // cada posición de relieve va entera a un mismo hilo: las zonas se calculan una vez y se reutilizan
  // para las 5 posiciones de corrección
  [0, 25, 50, 75, 100].forEach((a, ia) => {
    const w = pool[ia % pool.length];
    for (const c of [0, 25, 50, 75, 100]) {
      const pos = { ...state.pos, relieve: a, correccion: c };
      w.postMessage({ type: "sweep", id: sweepId, key: a + "|" + c, pos, params: paramsFrom(pos) });
    }
  });
  renderTrade();
});
function renderTrade() {
  const svg = document.getElementById("trade"), W = svg.clientWidth || 500, H = svg.clientHeight || 300;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const ym = document.getElementById("yMetric").value, kY = KPI[ym];
  const pts = [];
  for (const [key, s] of sweep) pts.push({ kind: "sweep", ind: s.ind, pos: s.pos, key });
  for (const s of scenarios) pts.push({ kind: "scn", ind: s.ind, pos: s.pos, name: s.name, color: s.color });
  if (BASE) pts.push({ kind: "base", ind: BASE });
  if (R) pts.push({ kind: "cur", ind: R.ind, pos: R.pos });
  if (!pts.length) { svg.innerHTML = ""; return; }
  const xs = pts.map((p) => p.ind.pct_riesgo), ys = pts.map((p) => p.ind[ym]);
  const xmax = Math.max(10, Math.ceil(Math.max(...xs) / 10) * 10);
  let y0 = Math.min(...ys), y1 = Math.max(...ys); if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; } const pad = (y1 - y0) * 0.12; y0 = Math.max(0, y0 - pad); y1 += pad;
  const m = { l: 52, r: 14, t: 14, b: 40 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
  const X = (v) => m.l + (v / xmax) * pw, Y = (v) => m.t + ph - ((v - y0) / (y1 - y0)) * ph;
  const ink = css("--ink"), muted = css("--muted"), line = css("--line");
  let g = "";
  for (let v = 0; v <= xmax; v += xmax <= 40 ? 5 : 10) g += `<line x1="${X(v)}" x2="${X(v)}" y1="${m.t}" y2="${m.t + ph}" stroke="${line}"/><text x="${X(v)}" y="${m.t + ph + 15}" fill="${muted}" font-size="11" text-anchor="middle">${v}</text>`;
  const yt = niceTicks(y0, y1, 5);
  for (const v of yt) g += `<line x1="${m.l}" x2="${m.l + pw}" y1="${Y(v)}" y2="${Y(v)}" stroke="${line}"/><text x="${m.l - 6}" y="${Y(v) + 4}" fill="${muted}" font-size="11" text-anchor="end">${n1(v, kY.d)}</text>`;
  g += `<text x="${m.l + pw / 2}" y="${H - 6}" fill="${muted}" font-size="12" text-anchor="middle">Largo de filas en riesgo de erosión (%) — menos es mejor</text>`;
  g += `<text transform="translate(13 ${m.t + ph / 2}) rotate(-90)" fill="${muted}" font-size="12" text-anchor="middle">${kY.lab}${kY.u ? " (" + kY.u + ")" : ""}</text>`;
  // frontera de Pareto entre los puntos del barrido
  const sw = pts.filter((p) => p.kind === "sweep");
  const better = (a, b) => (a.ind.pct_riesgo <= b.ind.pct_riesgo && a.ind[ym] * kY.dir >= b.ind[ym] * kY.dir) && (a.ind.pct_riesgo < b.ind.pct_riesgo || a.ind[ym] * kY.dir > b.ind[ym] * kY.dir);
  const front = sw.filter((p) => !sw.some((q) => q !== p && better(q, p))).sort((a, b) => a.ind.pct_riesgo - b.ind.pct_riesgo);
  if (front.length > 1) g += `<polyline points="${front.map((p) => X(p.ind.pct_riesgo) + "," + Y(p.ind[ym])).join(" ")}" fill="none" stroke="${muted}" stroke-width="1.2" stroke-dasharray="4 3"/>`;
  for (const p of sw) {
    const onF = front.includes(p);
    g += `<circle cx="${X(p.ind.pct_riesgo)}" cy="${Y(p.ind[ym])}" r="${onF ? 5 : 3.5}" fill="${onF ? muted : "none"}" stroke="${muted}" stroke-width="1.2" data-k="${p.key}" style="cursor:pointer"><title>Relieve ${p.pos.relieve}, corrección ${p.pos.correccion}: ${n1(p.ind.pct_riesgo, 1)} % en riesgo, ${p.ind.n_zonas} zonas, filas de ${n1(p.ind.largo_medio, 0)} m. Clic para cargar.</title></circle>`;
  }
  for (const p of pts.filter((p) => p.kind === "base")) g += `<rect x="${X(p.ind.pct_riesgo) - 5}" y="${Y(p.ind[ym]) - 5}" width="10" height="10" fill="none" stroke="${ink}" stroke-width="1.5"><title>Referencia (por defecto)</title></rect>`;
  for (const p of pts.filter((p) => p.kind === "scn")) g += `<circle cx="${X(p.ind.pct_riesgo)}" cy="${Y(p.ind[ym])}" r="7" fill="${p.color}"/><text x="${X(p.ind.pct_riesgo)}" y="${Y(p.ind[ym]) + 4}" font-size="10" font-weight="700" fill="#fff" text-anchor="middle">${p.name}</text>`;
  for (const p of pts.filter((p) => p.kind === "cur")) g += `<circle cx="${X(p.ind.pct_riesgo)}" cy="${Y(p.ind[ym])}" r="8" fill="none" stroke="${ink}" stroke-width="2.5"/><circle cx="${X(p.ind.pct_riesgo)}" cy="${Y(p.ind[ym])}" r="2.5" fill="${ink}"/><text x="${X(p.ind.pct_riesgo) + 11}" y="${Y(p.ind[ym]) - 8}" font-size="11.5" font-weight="600" fill="${ink}">Actual</text>`;
  svg.innerHTML = g;
  svg.querySelectorAll("circle[data-k]").forEach((c) => c.addEventListener("click", () => { const s = sweep.get(c.dataset.k); Object.assign(state.pos, s.pos); showParams(); schedule(0); }));
}
function niceTicks(a, b, n) { const span = b - a, st0 = span / n, p = 10 ** Math.floor(Math.log10(st0)); let st = p; for (const f of [1, 2, 2.5, 5, 10]) if (f * p >= st0) { st = f * p; break; } const out = []; for (let v = Math.ceil(a / st) * st; v <= b + 1e-9; v += st) out.push(v); return out; }
document.getElementById("yMetric").addEventListener("change", renderTrade);
window.addEventListener("resize", renderTrade);


// ---------------------------------------------------------------- importar predio (contorno + MDT)
const LIBS = [
  "https://cdn.jsdelivr.net/npm/geotiff@2.1.3/dist-browser/geotiff.js",
  "https://cdn.jsdelivr.net/npm/proj4@2.11.0/dist/proj4.js",
  "https://cdn.jsdelivr.net/npm/shpjs@4.0.4/dist/shp.min.js",
  "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
];
let libsP = null;
function loadLibs() {
  if (!libsP) libsP = Promise.all(LIBS.map((src) => new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = src; s.onload = ok;
    s.onerror = () => fail(new Error("no se pudo descargar " + src.split("/npm/")[1].split("/")[0] + " (se necesita conexión a internet)"));
    document.head.appendChild(s);
  })));
  return libsP;
}
const CRS = {
  "EPSG:32721": ["UTM 21S, WGS 84", "+proj=utm +zone=21 +south +datum=WGS84 +units=m +no_defs"],
  "EPSG:5382": ["UTM 21S, SIRGAS-ROU98", "+proj=utm +zone=21 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs"],
  "EPSG:31981": ["UTM 21S, SIRGAS 2000", "+proj=utm +zone=21 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs"],
  "EPSG:32722": ["UTM 22S, WGS 84", "+proj=utm +zone=22 +south +datum=WGS84 +units=m +no_defs"],
  "EPSG:5383": ["UTM 22S, SIRGAS-ROU98", "+proj=utm +zone=22 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs"],
  "EPSG:31982": ["UTM 22S, SIRGAS 2000", "+proj=utm +zone=22 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs"],
};
const GEO_CRS = { "EPSG:4326": "+proj=longlat +datum=WGS84 +no_defs", "EPSG:5381": "+proj=longlat +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +no_defs", "EPSG:4674": "+proj=longlat +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +no_defs" };
const ext = (f) => f.name.toLowerCase().split(".").pop();
const baseName = (f) => f.name.replace(/\.[^.]+$/, "");

function parseKML(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml"), feats = [];
  const coords = (el) => (el ? el.textContent.trim().split(/\s+/).map((t) => t.split(",").map(Number)).filter((c) => c.length >= 2 && !isNaN(c[0])) : []);
  for (const pg of doc.getElementsByTagName("Polygon")) {
    const rings = [coords(pg.getElementsByTagName("outerBoundaryIs")[0]?.getElementsByTagName("coordinates")[0])];
    for (const ib of pg.getElementsByTagName("innerBoundaryIs")) rings.push(coords(ib.getElementsByTagName("coordinates")[0]));
    feats.push({ geometry: { type: "Polygon", coordinates: rings } });
  }
  for (const ls of doc.getElementsByTagName("LineString")) feats.push({ geometry: { type: "LineString", coordinates: coords(ls.getElementsByTagName("coordinates")[0]) } });
  return { features: feats, crs: "EPSG:4326" };
}
// Devuelve { features, crs } con crs = código EPSG de origen o "MDT" si son coordenadas proyectadas sin sistema declarado
async function readVector(files) {
  files = [...files];
  if (!files.length) return null;
  const by = (e) => files.find((f) => ext(f) === e);
  let fc, crs = "EPSG:4326";
  if (by("zip")) {
    let r = await shp(await by("zip").arrayBuffer()); if (!Array.isArray(r)) r = [r];
    fc = { features: r.flatMap((x) => x.features) };
  } else if (by("shp")) {
    const prj = by("prj") ? await by("prj").text() : undefined;
    const geoms = shp.parseShp(await by("shp").arrayBuffer(), prj);
    fc = { features: geoms.map((g) => ({ geometry: g })) };
  } else if (by("kmz")) {
    const z = await JSZip.loadAsync(await by("kmz").arrayBuffer());
    const k = Object.keys(z.files).find((n) => n.toLowerCase().endsWith(".kml"));
    if (!k) throw new Error("el KMZ no tiene un archivo KML adentro");
    return parseKML(await z.files[k].async("text"));
  } else if (by("kml")) return parseKML(await by("kml").text());
  else if (by("geojson") || by("json")) {
    const j = JSON.parse(await (by("geojson") || by("json")).text());
    if (j.nx && j.dem) return { prepared: j };
    fc = j.type === "FeatureCollection" ? j : j.type === "Feature" ? { features: [j] } : { features: [{ geometry: j }] };
    const name = j.crs?.properties?.name || "", m = name.match(/EPSG:{1,2}(\d+)/i) || name.match(/EPSG::?(\d+)$/i);
    if (m) crs = "EPSG:" + m[1];
  } else throw new Error(`formato no reconocido (${files.map((f) => f.name).join(", ")}). Usá shapefile (.zip o .shp + .dbf + .prj), GeoJSON, KML o KMZ`);
  // shapefile sin .prj o GeoJSON proyectado sin "crs": coordenadas en el sistema del MDT
  const first = fc.features.find((f) => f.geometry)?.geometry;
  const c0 = first && JSON.stringify(first.coordinates).match(/-?\d+(\.\d+)?/);
  if (c0 && Math.abs(+c0[0]) > 180 && crs === "EPSG:4326") crs = "MDT";
  return { features: fc.features, crs };
}
function geomParts(features) {
  const rings = [], lines = [];
  for (const f of features) {
    const g = f.geometry; if (!g) continue;
    if (g.type === "Polygon") rings.push(...g.coordinates);
    else if (g.type === "MultiPolygon") g.coordinates.forEach((p) => rings.push(...p));
    else if (g.type === "LineString") lines.push(g.coordinates);
    else if (g.type === "MultiLineString") lines.push(...g.coordinates);
  }
  return { rings: rings.filter((r) => r.length >= 4), lines: lines.filter((l) => l.length >= 2) };
}
function makeTransform(src, dstDef) {
  if (src === "MDT") return (p) => [p[0], p[1]];
  const def = GEO_CRS[src] || (CRS[src] && CRS[src][1]);
  if (!def) throw new Error(`no conozco el sistema ${src} de la capa; exportala en WGS 84 o en el mismo sistema que el MDT`);
  const t = proj4(def, dstDef); return (p) => t.forward([p[0], p[1]]);
}
async function buildPredio(opts, log) {
  log("Leyendo el MDT…");
  const tiff = await GeoTIFF.fromBlob(opts.mdt), img = await tiff.getImage();
  const keys = img.getGeoKeys() || {};
  let crs = opts.crs;
  if (crs === "auto") {
    const code = keys.ProjectedCSTypeGeoKey;
    if (code && CRS["EPSG:" + code]) crs = "EPSG:" + code;
    else if (!code && keys.GeographicTypeGeoKey) throw new Error("el MDT está en coordenadas geográficas (grados). Reproyectalo a UTM 21S o 22S en metros");
    else throw new Error(`no pude reconocer el sistema del MDT${code ? " (EPSG:" + code + ")" : ""}. Elegilo en “Sistema de coordenadas del MDT”`);
  }
  const dst = CRS[crs][1];
  const [ox, oy] = img.getOrigin(), [rx, ry0] = img.getResolution(), ry = Math.abs(ry0), W = img.getWidth(), H = img.getHeight();
  const nodata = img.getGDALNoData();
  log("Leyendo el contorno…");
  const vp = await readVector(opts.contorno);
  if (vp.prepared) return vp.prepared;
  const tP = makeTransform(vp.crs, dst);
  const { rings: r0 } = geomParts(vp.features);
  if (!r0.length) throw new Error("el contorno no tiene polígonos");
  let rings = r0.map((r) => r.map(tP));
  let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18, area = 0;
  for (const r of rings) { for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; area += Math.abs(a) / 2; }
  if (x1 < ox || x0 > ox + W * rx || y1 < oy - H * ry || y0 > oy)
    throw new Error("el contorno no cae dentro del MDT. Revisá que los dos estén en la misma zona y sistema de coordenadas");
  const ha = area / 1e4;
  let cell = opts.cell === "auto" ? (ha > 600 ? 10 : ha > 150 ? 5 : 2.5) : +opts.cell;
  cell = Math.max(cell, Math.floor(Math.min(rx, ry) * 2) / 2 || 0.5);
  const M = opts.cursos && opts.cursos.length ? 150 : 500; // sin hidrografía: 500 m para el aporte aguas arriba 
  const X0 = Math.floor((x0 - M) / cell) * cell, Y0 = Math.floor((y0 - M) / cell) * cell;
  const X1 = Math.ceil((x1 + M) / cell) * cell, Y1 = Math.ceil((y1 + M) / cell) * cell;
  const nx = Math.round((X1 - X0) / cell), ny = Math.round((Y1 - Y0) / cell);
  if (nx * ny > 2.5e6) throw new Error(`el predio es muy grande para la celda de ${n1(cell, 1)} m (${nx} × ${ny} celdas). Elegí una celda mayor`);
  const px0 = Math.max(0, Math.floor((X0 - ox) / rx) - 1), py0 = Math.max(0, Math.floor((oy - Y1) / ry) - 1);
  const px1 = Math.min(W, Math.ceil((X1 - ox) / rx) + 2), py1 = Math.min(H, Math.ceil((oy - Y0) / ry) + 2);
  log(`Recortando el MDT (${px1 - px0} × ${py1 - py0} píxeles)…`);
  const ras = await img.readRasters({ window: [px0, py0, px1, py1], samples: [0], interleave: true });
  const ww = px1 - px0, hh = py1 - py0;
  const val = (c, r) => { if (c < 0 || r < 0 || c >= ww || r >= hh) return NaN; const v = ras[r * ww + c]; return (nodata !== null && v === nodata) || !isFinite(v) || Math.abs(v) > 1e30 ? NaN : v; };
  log(`Remuestreando a ${n1(cell, 1)} m…`);
  const dem = new Float32Array(nx * ny); let sum = 0, cnt = 0, nan = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = X0 + (i + 0.5) * cell, y = Y1 - (j + 0.5) * cell;
    const fc = (x - ox) / rx - 0.5 - px0, fr = (oy - y) / ry - 0.5 - py0, c = Math.floor(fc), r = Math.floor(fr), dc = fc - c, dr = fr - r;
    const a = val(c, r), b = val(c + 1, r), d = val(c, r + 1), e = val(c + 1, r + 1);
    let z = a * (1 - dc) * (1 - dr) + b * dc * (1 - dr) + d * (1 - dc) * dr + e * dc * dr;
    if (isNaN(z)) { const vs = [a, b, d, e].filter((v) => !isNaN(v)); z = vs.length ? vs.reduce((s, v) => s + v, 0) / vs.length : NaN; }
    dem[j * nx + i] = z; if (isNaN(z)) nan++; else { sum += z; cnt++; }
  }
  if (!cnt) throw new Error("el MDT no tiene datos en la zona del predio");
  if (nan) { const m = sum / cnt; for (let k = 0; k < dem.length; k++) if (isNaN(dem[k])) dem[k] = m; }
  const loc = (p) => [Math.round((p[0] - X0) * 100) / 100, Math.round((p[1] - Y0) * 100) / 100];
  const D = { nombre: opts.nombre || baseName(opts.contorno[0]), epsg: +crs.split(":")[1], x0: X0, y0: Y0, cell, nx, ny, demF32: dem,
    predio: rings.map((r) => r.map(loc)), nativo: [], cursos: [], avisos: [] };
  if (nan / dem.length > 0.02) D.avisos.push(`el MDT no cubre ${n1(100 * nan / dem.length, 0)} % de la zona; se rellenó con la cota media`);
  const inBox = (pts) => pts.some(([x, y]) => x > -50 && y > -50 && x < nx * cell + 50 && y < ny * cell + 50);
  if (opts.cursos && opts.cursos.length) {
    log("Leyendo los cursos de agua…");
    const v = await readVector(opts.cursos), t = makeTransform(v.crs, dst), g = geomParts(v.features);
    D.cursos = [...g.lines, ...g.rings].map((l) => l.map(t).map(loc)).filter(inBox);
  }
  if (opts.nativo && opts.nativo.length) {
    log("Leyendo el bosque nativo…");
    const v = await readVector(opts.nativo), t = makeTransform(v.crs, dst);
    D.nativo = geomParts(v.features).rings.map((r) => r.map(t).map(loc)).filter(inBox);
  }
  return D;
}
const dlg = document.getElementById("dlg");
const crsSel = document.getElementById("inCrs");
crsSel.innerHTML = `<option value="auto">Detectar desde el GeoTIFF</option>` + Object.entries(CRS).map(([k, [n]]) => `<option value="${k}">${n} (${k})</option>`).join("");
document.getElementById("openDlg").addEventListener("click", () => { document.getElementById("dlgErr").textContent = ""; dlg.showModal(); loadLibs().catch(() => {}); });
document.getElementById("dlgCancel").addEventListener("click", () => dlg.close());
document.getElementById("inContorno").addEventListener("change", (e) => { const f = e.target.files[0], n = document.getElementById("inNombre"); if (f && !n.dataset.touched) n.value = baseName(f); });
document.getElementById("inNombre").addEventListener("input", (e) => (e.target.dataset.touched = "1"));
document.getElementById("dlgForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = document.getElementById("dlgErr"), go = document.getElementById("dlgGo"), log = (t) => (err.textContent = t);
  const contorno = document.getElementById("inContorno").files, mdt = document.getElementById("inMdt").files[0];
  err.className = "msg";
  if (contorno.length === 1 && ext(contorno[0]) === "json") {
    try { const j = JSON.parse(await contorno[0].text()); if (j.nx && j.dem && j.predio) { dlg.close(); cargarPredio(j); return; } } catch (_) { /* no es un JSON preparado: sigue como GeoJSON */ }
  }
  if (!contorno.length || !mdt) { err.className = "msg err"; err.textContent = !contorno.length ? "Elegí el archivo del contorno del predio." : "Elegí el MDT (GeoTIFF)."; return; }
  go.disabled = true;
  try {
    log("Descargando lectores de archivos…"); await loadLibs();
    const D = await buildPredio({ contorno, mdt, cursos: document.getElementById("inCursos").files, nativo: document.getElementById("inNativo").files,
      nombre: document.getElementById("inNombre").value.trim(), crs: crsSel.value, cell: document.getElementById("inCell").value }, log);
    dlg.close(); cargarPredio(D);
    if (D.avisos && D.avisos.length) setTimeout(() => setStatus("Aviso: " + D.avisos.join("; "), false), 4000);
  } catch (ex) { err.className = "msg err"; err.textContent = "No se pudo cargar: " + (ex.message || ex) + "."; }
  go.disabled = false;
});
function cargarPredio(D) {
  scenarios.length = 0; sweep.clear(); R = null; BASE = null; renderCompare(); renderTrade();
  const btn = document.getElementById("sweepBtn"); btn.disabled = false; btn.textContent = "Explorar combinaciones";
  startWorker(D);
}

showParams();
startWorker(JSON.parse(document.getElementById("datos").textContent));
