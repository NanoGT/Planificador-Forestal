// Prueba de regresión del motor: corre el modelo con varias combinaciones de parámetros
// y compara indicadores, filas, zonas y exclusiones con los resultados de referencia.
//
//   node tests/test_motor.js                      compara con tests/referencia/<predio>.json
//   node tests/test_motor.js --generar            regenera la referencia (solo si el cambio de resultados es buscado)
//   node tests/test_motor.js --datos otro.json    usa otro predio (referencia en otro.referencia.json, al lado)
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const RAIZ = path.resolve(__dirname, "..");
require(path.join(RAIZ, "src", "engine.js"));
const { Modelo } = globalThis.AEPEngine;

const args = process.argv.slice(2);
const generar = args.includes("--generar");
const iDatos = args.indexOf("--datos");
const archivoDatos = iDatos >= 0 ? path.resolve(args[iDatos + 1]) : path.join(RAIZ, "datos", "cerro_las_espinas.json");
// La referencia del ejemplo va en tests/referencia/; la de otro predio, al lado de su JSON (no se sube al repo)
const archivoRef = iDatos >= 0 ? archivoDatos.replace(/\.json$/, "") + ".referencia.json"
  : path.join(__dirname, "referencia", "cerro_las_espinas.json");

// Posiciones de los sliders en los puntos de anclaje (no hace falta interpolar)
const RELIEVE = { 0: { delta_theta_deg: 60, suavizado_celdas: 13, area_min_subbloque_ha: 2.5, suavizado_bordes_m: 25 },
  50: { delta_theta_deg: 35, suavizado_celdas: 7, area_min_subbloque_ha: 1, suavizado_bordes_m: 15 },
  100: { delta_theta_deg: 18, suavizado_celdas: 3, area_min_subbloque_ha: 0.5, suavizado_bordes_m: 8 } };
const CRITERIO = { 0: { factor_pend_fila: 0.7, tope_pend_fila_pct: 6, piso_pend_fila_pct: 2.5, tramo_min_m: 40 },
  50: { factor_pend_fila: 0.5, tope_pend_fila_pct: 4, piso_pend_fila_pct: 2, tramo_min_m: 20 },
  100: { factor_pend_fila: 0.35, tope_pend_fila_pct: 2, piso_pend_fila_pct: 1.5, tramo_min_m: 10 } };
const CORRECCION = { 0: { max_niveles_division: 0, objetivo_pct_riesgo: 20, mejora_min_pct: 25, area_min_ha: 1 },
  50: { max_niveles_division: 2, objetivo_pct_riesgo: 15, mejora_min_pct: 20, area_min_ha: 0.75 },
  75: { max_niveles_division: 3, objetivo_pct_riesgo: 10, mejora_min_pct: 15, area_min_ha: 0.5 },
  100: { max_niveles_division: 4, objetivo_pct_riesgo: 5, mejora_min_pct: 10, area_min_ha: 0.3 } };
const PROTECCION = { 0: { pend_max_pct: 35, retiro_agua: 20, buffer_drenaje_m: 3 },
  33: { pend_max_pct: 25, retiro_agua: 20, buffer_drenaje_m: 5 },
  100: { pend_max_pct: 15, retiro_agua: 30, buffer_drenaje_m: 10 } };
const CASOS = [
  ["referencia", 50, 50, 75, 33],
  ["criterio tolerante", 50, 0, 75, 33],   // mismo relieve: reutiliza las zonas
  ["criterio estricto", 50, 100, 75, 33],
  ["sin cortes", 50, 50, 0, 33],
  ["pocas zonas", 0, 50, 0, 0],
  ["mucha corrección", 100, 100, 100, 100],
  ["referencia otra vez", 50, 50, 75, 33],  // tiene que dar igual que la primera
  ["intermedio", 0, 100, 50, 100],
];
const params = ([, r, c, k, p]) => Object.assign({}, RELIEVE[r], CRITERIO[c], CORRECCION[k], PROTECCION[p]);

const hash = (arr) => crypto.createHash("sha1").update(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)).digest("hex").slice(0, 16);
function resumen(res) {
  const ind = Object.assign({}, res.ind); delete ind.ms;
  for (const k in ind) if (typeof ind[k] === "number") ind[k] = +ind[k].toFixed(6);
  const F = new Float64Array(res.filas.length * 4); res.filas.forEach((f, i) => F.set(f.f, i * 4));
  const R = Uint8Array.from(res.filas.map((f) => f.riesgo));
  const Z = Float64Array.from(res.zonas.flatMap((z) => [z.az, z.ha, z.pctRiesgo, z.nFilas]));
  return { ind, filas: hash(F), riesgo: hash(R), zonas: hash(Z), piezas: hash(res.pieceRaster), excl: hash(res.excl) };
}

const D = JSON.parse(fs.readFileSync(archivoDatos, "utf8"));
let t = Date.now();
const M = new Modelo(D);
console.log(`${path.basename(archivoDatos)}: ${D.nx}×${D.ny} celdas de ${D.cell} m — preparación ${Date.now() - t} ms`);
const salida = {};
let total = 0;
for (const caso of CASOS) {
  t = Date.now();
  const r = M.run(params(caso));
  const ms = Date.now() - t; total += ms;
  salida[caso[0]] = resumen(r);
  console.log(`  ${caso[0].padEnd(22)} ${String(ms).padStart(5)} ms  ${r.ind.n_zonas} zonas, ${r.ind.A_efectiva.toFixed(2)} ha, ${r.ind.pct_riesgo.toFixed(1)} % en riesgo`);
}
console.log(`  total corridas: ${total} ms`);

if (generar) {
  fs.mkdirSync(path.dirname(archivoRef), { recursive: true });
  fs.writeFileSync(archivoRef, JSON.stringify(salida, null, 1));
  console.log(`Referencia guardada en ${path.relative(RAIZ, archivoRef)}`);
  process.exit(0);
}
if (!fs.existsSync(archivoRef)) { console.error(`No hay referencia (${archivoRef}). Corré con --generar.`); process.exit(2); }
const ref = JSON.parse(fs.readFileSync(archivoRef, "utf8"));
let fallas = 0;
for (const nombre of Object.keys(ref)) {
  const a = ref[nombre], b = salida[nombre];
  const dif = [];
  if (!b) dif.push("falta el caso");
  else {
    for (const k of ["filas", "riesgo", "zonas", "piezas", "excl"]) if (a[k] !== b[k]) dif.push(k);
    for (const k of Object.keys(a.ind)) if (JSON.stringify(a.ind[k]) !== JSON.stringify(b.ind[k])) dif.push(`${k}: ${JSON.stringify(a.ind[k])} → ${JSON.stringify(b.ind[k])}`);
  }
  if (dif.length) { fallas++; console.log(`✗ ${nombre}: ${dif.join("; ")}`); }
}
if (fallas) { console.log(`${fallas} de ${Object.keys(ref).length} casos difieren de la referencia.`); process.exit(1); }
console.log(`✓ Los ${Object.keys(ref).length} casos coinciden con la referencia.`);
