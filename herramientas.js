'use strict';
/* Tareas FV — Herramientas de la Dirección.
   Todo lo de esta sección se procesa EN ESTE NAVEGADOR: los Excel que se abren
   no se suben a ningún servidor ni se guardan en la base. Lo que se escribe en la
   calculadora y en la certificación sí se guarda, como borrador (borradores.js). */

// [dirección, título, ícono, nombre corto para el menú, de cuál depende]
// Las que dependen de otra se despliegan con la flechita de esa opción.
const HERR_TABS = [['calculadora', 'Calculadora de servicios', '∑', 'Calculadora'], ['decretos', 'Buscador de decretos', '⌕', 'Decretos'], ['certificacion', 'Certificación año por año', '▤', 'Certificación'], ['planilla', 'Planilla mes por mes', '⊞', 'Planilla mensual', 'certificacion'], ['cese', 'Certificado de cese', '⊟', 'Certificado de cese', 'certificacion'], ['borradores', 'Borradores de certificaciones', '✎', 'Borradores', 'certificacion'], ['padrones', 'Padrones por año', '☷', 'Padrones'], ['respaldo', 'Copias de seguridad', '⛁', 'Respaldos']];
const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
const REP_MUNI = 'Municipalidad de Florencio Varela (Ejecutivo)';
const REP_HCD = 'Honorable Concejo Deliberante de Florencio Varela (HCD)';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const herr = {
  tab: 'calculadora',
  calc: nuevaCalc(),
  dec: { archivos: [], filas: [], q: '', sel: new Set() },
  cert: nuevaCert(),
  cese: nuevoCese(),
  pad: { archivo: '', columnas: [], filas: [], q: '', filtro: 'todos' },
};

// La calculadora completa sola lo que puede: con nacimiento e ingreso propone el cese,
// el tipo de jubilación y el primer periodo (ingreso → cese). Lo que se edita a mano deja de ser automático.
function nuevaCalc() {
  return { nombre: '', legajo: '', nac: '', ingreso: '', cese: '', tipo: '', mejorCargo: '', mas: false,
    ceseAuto: true, tipoAuto: true, cortes: [], periodos: [{ ...nuevoPeriodo(), auto: true }] };
}
// Días que estuvo fuera del municipio (entre cada baja y su reingreso).
function diasDeCortes(c) {
  return c.cortes.filter(k => k.tipo !== 'pase').reduce((t, k) => {
    const a = aFechaLocal(k.baja), b = aFechaLocal(k.reingreso);
    if (!a || !b) return t;
    const d = Math.round((new Date(b.y, b.m - 1, b.d) - new Date(a.y, a.m - 1, a.d)) / 86400000) - 1;
    return d > 0 ? t + d : t;
  }, 0);
}
function autocompletarCalc() {
  const c = herr.calc, e = estimarJubilacion(c.nac, c.ingreso, diasDeCortes(c));
  if (e && e.primera) {
    if (c.ceseAuto) c.cese = e.primera === 'ordinaria' ? e.ordinaria : e.edadAvanzada;
    if (c.tipoAuto) c.tipo = e.primera === 'ordinaria' ? 'Jubilación ordinaria' : 'Jubilación por edad avanzada';
  }
  // Los periodos automáticos son los tramos en el municipio, armados con el ingreso, los cortes
  // (baja y reingreso), los pases a otra repartición (por ejemplo al HCD) y el cese.
  const auto = c.periodos.filter(p => p.auto), manuales = c.periodos.filter(p => !p.auto);
  if (c.municipioManual) return;
  const tramos = [];
  let actual = { desde: c.ingreso, rep: REP_MUNI };
  const cerrar = hasta => {
    const t = auto[tramos.length] || { ...nuevoPeriodo(), auto: true };
    Object.assign(t, { desde: actual.desde, hasta, rep: actual.rep });
    tramos.push(t);
  };
  c.cortes.forEach(k => {
    if (k.tipo === 'pase') { cerrar(diaAnterior(k.fecha)); actual = { desde: k.fecha, rep: k.rep || REP_HCD }; }
    else { cerrar(k.baja); actual = { desde: k.reingreso, rep: actual.rep }; }
  });
  cerrar(c.cese);
  c.periodos = [...tramos, ...manuales];
}
function nuevoPeriodo(sim = false) { return { desde: '', hasta: '', rep: REP_MUNI, calidad: '', caja: 'IPS', sim }; }
function diaAnterior(iso) {
  const f = aFechaLocal(iso);
  if (!f) return '';
  const d = new Date(f.y, f.m - 1, f.d - 1);
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function nuevoCese() { return { nombre: '', dni: '', legajo: '', decreto: '', fechaDecreto: '', haberes: '', causal: '', fecha: hoy() }; }
function nuevaCert() {
  return {
    nombre: '', dni: '', codigo: '4037 - ', trato: 'Sr.', hasta: '', emision: hoy(),
    anios: [{ anio: String(new Date().getFullYear()), basico: '', dif: '', esc: '', sac: '', pct: '14' }],
    carrera: [{ fecha: '', texto: '' }],
    bonif: [],
    extras: [],     // columnas de bonificación que se agregan para esta persona: { id, nombre }
    desc: [{ pct: '14', desde: '', hasta: '' }],
  };
}

// ---------- utilidades ----------
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const soloDigitos = s => String(s ?? '').replace(/\D/g, '');
const pesos = n => (Number.isFinite(n) ? n : 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Acepta "2.725.819,79", "2725819,79" o "2725819.79".
function aNumero(s) {
  let t = String(s ?? '').trim().replace(/\s|\$/g, '');
  if (!t) return 0;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if ((t.match(/\./g) || []).length > 1) t = t.replace(/\./g, '');
  else if (/^\d{1,3}\.\d{3}$/.test(t)) t = t.replace('.', '');   // "35.275" es treinta y cinco mil, no 35 con decimales
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
function aFechaLocal(s) {
  if (!s) return null;
  const [y, m, d] = String(s).split('-').map(Number);
  if (!y || !m || !d || y < 1900 || y > 2100) return null;   // año a medio escribir: todavía no es una fecha
  return { y, m, d };
}
const fechaTexto = s => { const f = aFechaLocal(s); return f ? `${z(f.d)}/${z(f.m)}/${f.y}` : ''; };
const fechaLargaTexto = s => { const f = aFechaLocal(s); return f ? `${z(f.d)} de ${MESES[f.m - 1]} de ${f.y}` : ''; };
const diasDelMes = (y, m) => new Date(y, m, 0).getDate();

let xlsxCargando = null;
function cargarXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxCargando) {
    xlsxCargando = new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = XLSX_URL; s.onload = () => ok(window.XLSX); s.onerror = () => { xlsxCargando = null; mal(new Error('No se pudo cargar el lector de Excel. Revisá la conexión.')); };
      document.head.appendChild(s);
    });
  }
  return xlsxCargando;
}
async function leerLibro(file) {
  const X = await cargarXLSX();
  const buf = await file.arrayBuffer();
  return X.read(buf, { type: 'array', cellDates: true });
}
function hojaAFilas(libro, nombreHoja) {
  return window.XLSX.utils.sheet_to_json(libro.Sheets[nombreHoja], { header: 1, raw: true, defval: '' });
}
// Convierte una celda en texto legible (fechas como dd/mm/aaaa, números sin ".0").
function celdaTexto(v) {
  if (v instanceof Date) return `${z(v.getDate())}/${z(v.getMonth() + 1)}/${v.getFullYear()}`;
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v ?? '').trim();
}

// =====================================================================
// 1. Calculadora de servicios (réplica de la planilla "CALCULO PERIODOS JUBILATORIOS")
// =====================================================================
// Misma cuenta que la planilla: meses completos entre las fechas; días con mes de 30.
function tramo(desde, hasta) {
  const a = aFechaLocal(desde), b = aFechaLocal(hasta);
  if (!a || !b) return null;
  if (b.y * 10000 + b.m * 100 + b.d < a.y * 10000 + a.m * 100 + a.d) return { error: 'La fecha "hasta" es anterior a "desde"' };
  const meses = (b.y - a.y) * 12 + (b.m - a.m) - (b.d < a.d ? 1 : 0);
  const anios = Math.floor(meses / 12);
  const dias = a.d === b.d ? 0 : a.d < b.d ? b.d - a.d + 1 : 30 - a.d + b.d;
  return { anios, meses: meses - anios * 12, dias };
}
function sumar(lista) {
  const s = lista.reduce((t, x) => ({ anios: t.anios + x.anios, meses: t.meses + x.meses, dias: t.dias + x.dias }), { anios: 0, meses: 0, dias: 0 });
  const meses = s.meses + Math.floor(s.dias / 30);
  return { anios: s.anios + Math.floor(meses / 12), meses: meses % 12, dias: s.dias % 30 };
}
const enDias = x => x.anios * 360 + x.meses * 30 + x.dias;
const deDias = n => ({ anios: Math.floor(n / 360), meses: Math.floor((n % 360) / 30), dias: n % 30 });
const ymdTexto = x => x ? `${x.anios} año${x.anios === 1 ? '' : 's'}, ${x.meses} mes${x.meses === 1 ? '' : 'es'}, ${x.dias} día${x.dias === 1 ? '' : 's'}` : '—';
function edad(nac, cese) {
  const a = aFechaLocal(nac), b = aFechaLocal(cese);
  if (!a || !b) return null;
  let anios = b.y - a.y, meses = b.m - a.m, dias = b.d - a.d;
  if (dias < 0) { meses -= 1; dias += diasDelMes(b.m === 1 ? b.y - 1 : b.y, b.m === 1 ? 12 : b.m - 1); }
  if (meses < 0) { anios -= 1; meses += 12; }
  return anios < 0 ? null : { anios, meses, dias };
}
// Suma años a una fecha y devuelve el último día de ese mes (como en los padrones: "JUB. ORD. al 31/10/2027").
function finDeMesAlCumplir(base, anios) {
  const f = aFechaLocal(base);
  if (!f) return null;
  const y = f.y + anios, m = f.m;
  return `${y}-${z(m)}-${z(diasDelMes(y, m))}`;
}
const masTarde = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
// Estimación con el régimen general del Decreto-Ley 9650/80:
// ordinaria = 60 años de edad y 35 de servicio; edad avanzada = 65 años y 10 de aportes al IPS.
// Cuenta el servicio desde el ingreso al municipio, sin cortes. No contempla regímenes especiales.
// Fecha en que se completan N años de servicio desde el ingreso, corrida por los días fuera del municipio.
function finDeMesConServicio(ingreso, anios, diasFuera) {
  const f = aFechaLocal(ingreso);
  if (!f) return null;
  const d = new Date(f.y + anios, f.m - 1, f.d + (diasFuera || 0));
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(diasDelMes(d.getFullYear(), d.getMonth() + 1))}`;
}
function estimarJubilacion(nac, ingreso, diasFuera = 0) {
  if (!aFechaLocal(nac)) return null;
  const e60 = finDeMesAlCumplir(nac, 60), e65 = finDeMesAlCumplir(nac, 65);
  const s35 = finDeMesConServicio(ingreso, 35, diasFuera), s10 = finDeMesConServicio(ingreso, 10, diasFuera);
  const ordinaria = ingreso ? masTarde(e60, s35) : null;
  const edadAvanzada = ingreso ? masTarde(e65, s10) : null;
  const primera = ordinaria && edadAvanzada ? (ordinaria <= edadAvanzada ? 'ordinaria' : 'edad') : null;
  return { e60, e65, s35, ordinaria, edadAvanzada, primera, diasFuera };
}

// Porcentaje del haber según el Decreto-Ley 9650/80 (régimen general):
// - Ordinaria: 70% (art. 41); 75% si todos los servicios fueron con aportes al IPS (art. 43).
//   Si al cese supera la edad requerida (60) en 3 años suma 5 puntos; en 5 años o más, 10 (arts. 42 y 43).
// - Edad avanzada (art. 46): 50% del haber de la ordinaria + 2 puntos por cada año de servicio que pase de 10,
//   con tope del 100% de la ordinaria.
function porcentajeHaber(c, r) {
  const tipo = norm(c.tipo);
  const comunes = c.periodos.filter(p => !p.sim && p.desde && p.hasta);
  const purosAuto = comunes.length > 0 && comunes.every(p => norm(p.caja) === 'IPS');
  const puros = c.purosManual ?? purosAuto;
  const base = puros ? 75 : 70;
  const exceso = r.edad ? r.edad.anios - 60 : 0;
  const extra = exceso >= 5 ? 10 : exceso >= 3 ? 5 : 0;
  const ordinaria = base + extra;
  if (tipo.includes('EDAD AVANZADA')) {
    const anios = r.deducido ? r.deducido.anios : 0;
    if (anios < 10) return { tipo: 'edad', puros, purosAuto, error: 'Para edad avanzada hacen falta al menos 10 años de servicio con aportes.' };
    const sobreOrd = Math.min(100, 50 + 2 * (anios - 10));
    return { tipo: 'edad', puros, purosAuto, anios, sobreOrd, base, pct: Math.round(base * sobreOrd) / 100 };
  }
  if (tipo.includes('ORDINARIA')) return { tipo: 'ordinaria', puros, purosAuto, base, extra, exceso, pct: ordinaria };
  return null;
}

function calcular() {
  const c = herr.calc;
  const filas = c.periodos.map(p => tramo(p.desde, p.hasta));
  const validos = (sim) => c.periodos.map((p, i) => ({ p, t: filas[i] })).filter(x => x.p.sim === sim && x.t && !x.t.error).map(x => x.t);
  const total = sumar(validos(false)), simult = sumar(validos(true));
  const neto = enDias(total) - enDias(simult);
  const tramosMuni = c.periodos.map((p, i) => ({ p, t: filas[i] })).filter(x => x.p.auto && x.t && !x.t.error).map(x => x.t);
  const antig = c.cortes.length ? (tramosMuni.length ? sumar(tramosMuni) : null) : edad(c.ingreso, c.cese);
  const r = { filas, total, simult, deducido: neto >= 0 ? deDias(neto) : null, edad: edad(c.nac, c.cese), antig, est: estimarJubilacion(c.nac, c.ingreso, diasDeCortes(c)) };
  r.haber = porcentajeHaber(c, r);
  return r;
}

function vCalculadora() {
  const c = herr.calc, r = calcular(), mas = c.mas || c.cortes.some(k => k.tipo === 'pase');
  const fila = (p, i) => `
    <tr>
      <td><input type="date" data-h="calc-per" data-i="${i}" data-k="desde" value="${p.desde}" aria-label="Desde"></td>
      <td><input type="date" data-h="calc-per" data-i="${i}" data-k="hasta" value="${p.hasta}" aria-label="Hasta"></td>
      ${mas ? `<td><input data-h="calc-per" data-i="${i}" data-k="rep" value="${esc(p.rep)}" aria-label="Repartición"></td>
      <td><input data-h="calc-per" data-i="${i}" data-k="calidad" value="${esc(p.calidad)}" aria-label="Calidad" placeholder="Permanente…"></td>
      <td><input data-h="calc-per" data-i="${i}" data-k="caja" value="${esc(p.caja)}" aria-label="Caja" class="corto"></td>` : ''}
      <td class="centro"><input type="checkbox" data-h="calc-per" data-i="${i}" data-k="sim" ${p.sim ? 'checked' : ''} aria-label="Periodo simultáneo"></td>
      <td class="num" id="calc-r-${i}">${r.filas[i]?.error ? `<span class="rojo">${r.filas[i].error}</span>` : r.filas[i] ? `${r.filas[i].anios}a ${r.filas[i].meses}m ${r.filas[i].dias}d` : '—'}</td>
      <td>${p.auto ? '<small class="auto" title="Se completa solo con el ingreso y el cese">auto</small>' : `<button class="btn-peligro chico" data-h="calc-quitar" data-i="${i}" aria-label="Quitar periodo">✕</button>`}</td>
    </tr>`;
  return `
    <p class="sub">Cargá la fecha de nacimiento y la de ingreso: el sistema propone el cese, el tipo de jubilación y el periodo de servicio en el municipio. Todo se puede corregir.</p>
    <div class="tres">
      <label>Fecha de nacimiento<input type="date" data-h="calc" data-k="nac" value="${c.nac}"></label>
      <label>Fecha de ingreso al municipio<input type="date" data-h="calc" data-k="ingreso" value="${c.ingreso}"></label>
      <label>Fecha de cese jubilatorio<input type="date" data-h="calc" data-k="cese" value="${c.cese}">
        <small class="auto" id="calc-cese-auto" ${c.cese && c.ceseAuto ? '' : 'hidden'}>Calculada automáticamente. Podés cambiarla.</small></label>
    </div>
    ${c.cortes.length ? `<div class="cortes"><h3>Cambios en la carrera, en orden</h3>
      ${c.cortes.map((k, i) => k.tipo === 'pase' ? `<div class="fila-form">
        <label>Pasó a<input data-h="calc-corte" data-i="${i}" data-k="rep" value="${esc(k.rep)}" list="reparticiones"></label>
        <label>Desde<input type="date" data-h="calc-corte" data-i="${i}" data-k="fecha" value="${k.fecha}"></label>
        <button class="btn-peligro chico" data-h="calc-quitar-corte" data-i="${i}" aria-label="Quitar pase">✕</button></div>` : `<div class="fila-form">
        <label>Baja / renuncia<input type="date" data-h="calc-corte" data-i="${i}" data-k="baja" value="${k.baja}"></label>
        <label>Reingreso<input type="date" data-h="calc-corte" data-i="${i}" data-k="reingreso" value="${k.reingreso}"></label>
        <button class="btn-peligro chico" data-h="calc-quitar-corte" data-i="${i}" aria-label="Quitar corte">✕</button></div>`).join('')}
      <datalist id="reparticiones"><option>${REP_HCD}</option><option>${REP_MUNI}</option></datalist>
    </div>` : ''}
    <div class="fila">
      <button class="mas-opciones" data-h="calc-corte-agregar">+ Agregar un corte <small>renunció y después volvió</small></button>
      <button class="mas-opciones" data-h="calc-pase-agregar">+ Pase a otra repartición <small>por ejemplo del Ejecutivo al HCD</small></button>
    </div>
    <div class="dos">
      <label>Apellido y nombre<input data-h="calc" data-k="nombre" value="${esc(c.nombre)}"></label>
      <label>Legajo<input data-h="calc" data-k="legajo" value="${esc(c.legajo)}"></label>
    </div>
    <button class="mas-opciones" data-h="calc-mas" aria-expanded="${mas}">${mas ? '▴ Menos opciones' : '▾ Más opciones'} <small>tipo de jubilación, mejor cargo, repartición, calidad y caja</small></button>
    ${mas ? `<div class="dos">
      <label>Tipo de jubilación<input data-h="calc" data-k="tipo" value="${esc(c.tipo)}" list="tipos-jub"></label>
      <label>Periodo y cargo del mejor cargo<input data-h="calc" data-k="mejorCargo" value="${esc(c.mejorCargo)}"></label>
      <datalist id="tipos-jub"><option>Jubilación ordinaria</option><option>Jubilación por edad avanzada</option><option>Jubilación por invalidez</option></datalist>
    </div>` : ''}
    <h3>Periodos de servicio</h3>
    <p class="sub">Los tramos en el municipio (marcados "auto") salen del ingreso, los cortes y el cese. Si trabajó en otro lugar, agregá esos periodos. Los simultáneos se descuentan solos.</p>
    <div class="tabla-wrap"><table class="tabla tabla-form">
      <thead><tr><th>Desde</th><th>Hasta</th>${mas ? '<th>Repartición</th><th>Calidad</th><th>Caja</th>' : ''}<th>Simult.</th><th>Total</th><th></th></tr></thead>
      <tbody>${c.periodos.map(fila).join('')}</tbody>
    </table></div>
    <div class="acciones"><button class="btn-sec chico" data-h="calc-agregar">+ Periodo</button><button class="btn-sec chico" data-h="calc-agregar-sim">+ Periodo simultáneo</button></div>
    <div class="resultado" id="calc-resultado">${resultadoCalc(r)}</div>
    <div class="acciones"><button class="btn" data-h="calc-imprimir">Imprimir / guardar PDF</button>${botonGuardarEnFicha('calculo')}<button class="btn-sec" data-h="calc-limpiar">Empezar de nuevo</button></div>`;
}
function resultadoCalc(r) {
  return `
    <div><span>Total periodos de servicio</span><b>${ymdTexto(r.total)}</b></div>
    <div><span>Total simultáneos</span><b>${ymdTexto(r.simult)}</b></div>
    <div class="grande"><span>Total deducidos simultáneos</span><b>${r.deducido ? ymdTexto(r.deducido) : '<span class="rojo">Los simultáneos superan al total</span>'}</b></div>
    <div><span>Edad al cese</span><b>${r.edad ? ymdTexto(r.edad) : '—'}</b></div>
    <div><span>Antigüedad en el municipio al cese</span><b>${r.antig ? ymdTexto(r.antig) : '—'}</b></div>
    ${bloqueHaber(r.haber)}
    ${bloqueEstimacion(r.est)}`;
}
function bloqueHaber(h) {
  if (!h) return '<p class="sub">Elegí el tipo de jubilación (en "Más opciones") para ver el porcentaje del haber.</p>';
  const c = herr.calc;
  const puros = `<label class="check"><input type="checkbox" data-h="calc-puros" ${h.puros ? 'checked' : ''}> Todos los servicios con aportes al IPS (años puros)
    ${c.purosManual === undefined ? '<small class="auto">detectado por la columna Caja</small>' : '<button class="link" data-h="calc-puros-auto">volver a lo automático</button>'}</label>`;
  if (h.error) return `<div class="estimacion"><h3>Porcentaje del haber</h3><p class="rojo">${h.error}</p></div>`;
  const detalle = h.tipo === 'ordinaria'
    ? `Base ${h.base}% (${h.puros ? 'años puros al IPS' : 'servicios mixtos'})${h.extra ? ` + ${h.extra} puntos por superar en ${h.exceso} años la edad requerida` : ''}.`
    : `${h.sobreOrd}% del haber de la ordinaria (50% + 2 puntos por cada uno de los ${h.anios - 10} años que pasan de 10), sobre una base de ${h.base}%.`;
  return `
    <div class="estimacion">
      <h3>Porcentaje del haber</h3>
      <div class="grande"><span>${h.tipo === 'ordinaria' ? 'Jubilación ordinaria' : 'Jubilación por edad avanzada'}</span><b>${String(h.pct).replace('.', ',')}% de la remuneración</b></div>
      <p class="sub">${detalle} Según el Decreto-Ley 9650/80 (régimen general). Revisar siempre.</p>
      ${puros}
    </div>`;
}
function bloqueEstimacion(e) {
  if (!e) return '<p class="sub">Cargá la fecha de nacimiento y la de ingreso para ver la fecha estimada de jubilación.</p>';
  const fila = (t, f, marca) => `<div class="${marca ? 'grande' : ''}"><span>${t}</span><b>${f ? fechaTexto(f) : '—'}</b></div>`;
  return `
    <div class="estimacion">
      <h3>Fecha estimada de jubilación (régimen general)</h3>
      ${fila('Cumple 60 años', e.e60)}${fila('Cumple 65 años', e.e65)}${fila('Cumple 35 años de servicio en el municipio', e.s35)}
      ${fila('Jubilación ordinaria (60 años y 35 de servicio)', e.ordinaria, e.primera === 'ordinaria')}
      ${fila('Jubilación por edad avanzada (65 años y 10 de aportes)', e.edadAvanzada, e.primera === 'edad')}
      <p class="sub">Es una estimación: cuenta el servicio desde el ingreso al municipio${e.diasFuera ? `, descontando ${e.diasFuera} días fuera por los cortes cargados` : ' sin cortes'}. No incluye servicios en otras cajas ni regímenes especiales (salud, docentes, tareas insalubres), que pueden adelantar la fecha. Confirmar siempre con el legajo.</p>
    </div>`;
}
function refrescarCalc() {
  const r = calcular();
  r.filas.forEach((t, i) => { const el = document.getElementById(`calc-r-${i}`); if (el) el.innerHTML = t?.error ? `<span class="rojo">${t.error}</span>` : t ? `${t.anios}a ${t.meses}m ${t.dias}d` : '—'; });
  const res = document.getElementById('calc-resultado'); if (res) res.innerHTML = resultadoCalc(r);
}
function imprimirCalc() {
  const c = herr.calc, r = calcular();
  const filas = c.periodos.filter((p, i) => r.filas[i] && !r.filas[i].error).map(p => {
    const t = tramo(p.desde, p.hasta);
    return `<tr><td>${fechaTexto(p.desde)}</td><td>${fechaTexto(p.hasta)}</td><td>${esc(p.rep)}</td><td>${esc(p.calidad)}</td><td>${esc(p.caja)}</td><td>${p.sim ? 'Sí' : ''}</td><td>${t.anios}</td><td>${t.meses}</td><td>${t.dias}</td></tr>`;
  }).join('');
  abrirImpresion('Cálculo de periodos jubilatorios', `
    <h1>Cálculo de periodos jubilatorios</h1>
    <p><b>Apellido y nombre:</b> ${esc(c.nombre)} &nbsp; <b>Legajo:</b> ${esc(c.legajo)}</p>
    <p><b>Fecha de nacimiento:</b> ${fechaTexto(c.nac)} &nbsp; <b>Fecha de ingreso al municipio:</b> ${fechaTexto(c.ingreso)} &nbsp; <b>Fecha de cese:</b> ${fechaTexto(c.cese)}</p>
    ${c.cortes.length ? `<p><b>Cambios en la carrera:</b> ${c.cortes.map(k => k.tipo === 'pase' ? `pase a ${esc(k.rep)} desde ${fechaTexto(k.fecha)}` : `baja ${fechaTexto(k.baja)}, reingreso ${fechaTexto(k.reingreso)}`).join('; ')}</p>` : ''}
    <p><b>Edad al cese:</b> ${r.edad ? ymdTexto(r.edad) : '—'} &nbsp; <b>Antigüedad en el municipio al cese:</b> ${r.antig ? ymdTexto(r.antig) : '—'}</p>
    <p><b>Tipo de jubilación:</b> ${esc(c.tipo)} &nbsp; <b>Mejor cargo:</b> ${esc(c.mejorCargo)}</p>
    <table><thead><tr><th>Desde</th><th>Hasta</th><th>Repartición</th><th>Calidad</th><th>Caja</th><th>Simult.</th><th>Años</th><th>Meses</th><th>Días</th></tr></thead><tbody>${filas}</tbody></table>
    <p><b>Total periodos de servicio:</b> ${ymdTexto(r.total)}</p>
    <p><b>Total simultáneos:</b> ${ymdTexto(r.simult)}</p>
    <p><b>Total deducidos simultáneos:</b> ${r.deducido ? ymdTexto(r.deducido) : '—'}</p>
    ${r.haber && !r.haber.error ? `<p><b>Porcentaje del haber:</b> ${String(r.haber.pct).replace('.', ',')}% de la remuneración (${r.haber.tipo === 'ordinaria' ? 'jubilación ordinaria' : 'jubilación por edad avanzada'}; ${r.haber.puros ? 'años puros al IPS' : 'servicios mixtos'}).</p>` : ''}
    ${r.est && r.est.ordinaria ? `<p><b>Estimación (régimen general):</b> jubilación ordinaria al ${fechaTexto(r.est.ordinaria)}; edad avanzada al ${fechaTexto(r.est.edadAvanzada)}.</p>` : ''}`);
}
function abrirImpresion(titulo, cuerpo, css = '') {
  const w = window.open('', '_blank');
  if (!w) { toast('El navegador bloqueó la ventana. Permití las ventanas emergentes para esta página.'); return; }
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
    <style>body{font-family:Arial,sans-serif;font-size:12pt;margin:2cm}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #444;padding:4px 6px;text-align:left}h1{font-size:16pt}${css}</style>
    </head><body>${cuerpo}<script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

// =====================================================================
// 2. Buscador de decretos
// =====================================================================
async function cargarDecretos(files) {
  const nuevos = [];
  for (const f of files) {
    const libro = await leerLibro(f);
    libro.SheetNames.forEach(hoja => {
      const filas = hojaAFilas(libro, hoja);
      const iCab = filas.findIndex(r => r.some(c => norm(c) === 'DECRETO'));
      const cab = iCab >= 0 ? filas[iCab].map(norm) : [];
      const col = nombres => cab.findIndex(h => nombres.includes(h));
      const cMes = col(['MES']), cAnio = col(['AÑO', 'ANO']), cDec = col(['DECRETO']), cDisp = col(['DISPOSICION', 'FECHA']), cObs = col(['OBSERVACIONES', 'OBSERVACION', 'DETALLE']);
      filas.slice(iCab + 1).forEach(r => {
        const texto = r.map(celdaTexto).filter(Boolean).join(' · ');
        if (!texto) return;
        const fila = iCab >= 0
          ? { mes: celdaTexto(r[cMes]), anio: celdaTexto(r[cAnio]), decreto: celdaTexto(r[cDec]), disp: r[cDisp], obs: celdaTexto(r[cObs]) }
          : { mes: '', anio: '', decreto: '', disp: '', obs: texto };
        if (!fila.decreto && !fila.obs) return;      // filas de título ("DICIEMBRE 2025 - ENERO 2026")
        fila.archivo = f.name; fila.hoja = hoja; fila.todo = norm(texto);
        fila.legajos = [...fila.todo.matchAll(/LEG(?:AJO)?\.?\s*(?:N[°º]?\s*)?(\d{2,6})/g)].map(m => m[1]);
        fila.digitos = soloDigitos(texto.replace(/\./g, ''));
        nuevos.push(fila);
      });
    });
    herr.dec.archivos.push(f.name);
  }
  herr.dec.filas.push(...nuevos);
  return nuevos.length;
}
function buscarDecretos() {
  const q = herr.dec.q.trim();
  if (!q) return [];
  const n = norm(q), dig = soloDigitos(q);
  if (dig && dig.length === n.replace(/[.\s-]/g, '').length) {
    // Solo números: legajo exacto, número de decreto o DNI dentro del texto.
    return herr.dec.filas.filter(f => f.legajos.includes(dig) || soloDigitos(f.decreto) === dig || (dig.length >= 7 && f.digitos.includes(dig)))
      .map(f => ({ ...f, por: f.legajos.includes(dig) ? 'legajo' : soloDigitos(f.decreto) === dig ? 'n.º de decreto' : 'DNI' }));
  }
  const palabras = n.replace(/,/g, ' ').split(' ').filter(p => p.length > 1);
  return herr.dec.filas.filter(f => palabras.every(p => f.todo.includes(p))).map(f => ({ ...f, por: 'nombre' }));
}
const dispTexto = v => v instanceof Date ? `${z(v.getDate())}/${z(v.getMonth() + 1)}/${v.getFullYear()}` : celdaTexto(v);
const clave = f => `${f.archivo}|${f.hoja}|${f.decreto}|${f.obs}`;

// ---------- Carpeta de decretos escaneados (Legislación) ----------
// Se elige la carpeta una vez (puede ser una carpeta de red, por ejemplo Z:\Legislación).
// El sistema solo lee los nombres de los archivos para encontrarlos; abre el que se pide en una pestaña
// para imprimir. No copia ni sube nada. Como lee la carpeta en el momento, siempre está al día.
const EXT_ESCANEO = /\.(pdf|jpe?g|png|tiff?|docx?)$/i;
herr.carpeta = { nombre: '', archivos: [], guardada: false, cargando: false };

function idb() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open('tareasfv', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('carpetas');
    r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
  });
}
async function idbGuardar(clave, valor) { const db = await idb(); return new Promise(ok => { const t = db.transaction('carpetas', 'readwrite'); t.objectStore('carpetas').put(valor, clave); t.oncomplete = ok; }); }
async function idbLeer(clave) { const db = await idb(); return new Promise(ok => { const r = db.transaction('carpetas').objectStore('carpetas').get(clave); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); }); }

const gruposNumeros = nombre => (nombre.replace(/\.[^.]+$/, '').match(/\d+/g) || []).map(n => n.replace(/^0+(?=\d)/, ''));
async function indexarCarpeta(dir, ruta = '', lista = [], nivel = 0) {
  if (nivel > 6 || lista.length > 30000) return lista;
  for await (const [nombre, h] of dir.entries()) {
    if (h.kind === 'directory') await indexarCarpeta(h, `${ruta}${nombre}/`, lista, nivel + 1);
    else if (EXT_ESCANEO.test(nombre)) lista.push({ nombre, ruta: ruta + nombre, abrir: () => h.getFile(), nums: gruposNumeros(nombre), anios: gruposNumeros(ruta) });
  }
  return lista;
}
async function usarCarpeta(dir) {
  herr.carpeta.cargando = true; render();
  try {
    herr.carpeta.archivos = await indexarCarpeta(dir);
    herr.carpeta.nombre = dir.name;
    try { await idbGuardar('legislacion', dir); herr.carpeta.guardada = true; } catch (e) { /* el navegador no permite recordarla */ }
    toast(`${herr.carpeta.archivos.length} archivos encontrados en la carpeta`);
  } catch (e) { toast('No se pudo leer la carpeta: ' + (e.message || e)); }
  herr.carpeta.cargando = false; render();
}
async function elegirCarpeta() {
  if (!window.showDirectoryPicker) { $('#carpeta-input')?.click(); return; }   // otros navegadores: selector clásico
  try { await usarCarpeta(await window.showDirectoryPicker({ id: 'legislacion', mode: 'read' })); }
  catch (e) { if (e.name !== 'AbortError') toast('No se pudo abrir la carpeta'); }
}
async function reabrirCarpeta() {
  const dir = await idbLeer('legislacion');
  if (!dir) { elegirCarpeta(); return; }
  if ((await dir.queryPermission({ mode: 'read' })) !== 'granted' && (await dir.requestPermission({ mode: 'read' })) !== 'granted') { toast('Hace falta dar permiso para leer la carpeta'); return; }
  usarCarpeta(dir);
}
idbLeer('legislacion').then(d => { if (d) { herr.carpeta.guardada = true; herr.carpeta.nombreGuardado = d.name; } }).catch(() => {});

// Archivos de la carpeta que corresponden a un decreto. En Legislación están ordenados por año
// (una carpeta por año: "1995", "1996"… o "95", "96"…) y dentro, por número de decreto.
// Como los números se repiten cada año, si se sabe el año solo vale el archivo de ese año.
function anioCompleto(a) {
  const d = soloDigitos(a);
  if (d.length === 2) return (Number(d) > 50 ? '19' : '20') + d;
  return d.length === 4 ? d : '';
}
function archivosDeDecreto(numero, anio) {
  const n = soloDigitos(numero).replace(/^0+(?=\d)/, '');
  if (!n) return [];
  const a4 = anioCompleto(anio), a2 = a4.slice(-2);
  const conNumero = herr.carpeta.archivos.filter(f => f.nums[0] === n || f.nums.includes(n));
  if (!a4) return conNumero.sort((x, y) => x.ruta.localeCompare(y.ruta));
  const delAnio = f => f.anios.includes(a4) || f.anios.includes(a2) || f.nums.includes(a4) || (f.nums.length > 1 && f.nums.slice(1).includes(a2));
  return conNumero.filter(delAnio);
}
async function abrirEscaneo(ruta) {
  const f = herr.carpeta.archivos.find(x => x.ruta === ruta);
  if (!f) return;
  const w = window.open('', '_blank');           // se abre ya, para que el navegador no la bloquee
  try { const file = await f.abrir(); const url = URL.createObjectURL(file); if (w) w.location = url; else window.location = url; }
  catch (e) { if (w) w.close(); toast('No se pudo abrir el archivo. Probá "Actualizar" la carpeta.'); }
}

// Pedido por mail de los decretos que no están escaneados.
async function cambiarMailLegislacion() {
  const para = (prompt('¿A qué mail se piden los decretos? (Legislación / Archivo). Queda guardado para todo el equipo.', leerAjuste('mail_legislacion')) || '').trim();
  if (!para) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) { toast('Ese mail no parece válido. Revisalo.'); return ''; }
  return await guardarAjuste('mail_legislacion', para) ? para : '';
}
async function pedirPorMail(decretos) {
  const para = leerAjuste('mail_legislacion') || await cambiarMailLegislacion();
  if (!para) return;
  const lineas = decretos.map(d => `- Decreto N.º ${d.decreto}${d.anio ? '/' + d.anio : ''}${d.mes ? ` (${String(d.mes).toLowerCase()} ${d.anio})` : ''}`).join('\n');
  const cuerpo = `Hola, ¿me podrían enviar escaneados los siguientes decretos?\n\n${lineas}\n\nMuchas gracias.\nDirección General de Delegación Previsional`;
  location.href = `mailto:${encodeURIComponent(para)}?subject=${encodeURIComponent('Pedido de decretos escaneados')}&body=${encodeURIComponent(cuerpo)}`;
}

function vDecretos() {
  const d = herr.dec, k = herr.carpeta, res = buscarDecretos();
  const hayAlgo = d.filas.length || k.archivos.length;
  return `
    ${usaPersonal() ? '<p class="info-txt">Para subir carpetas o Excel y buscar adentro desde cualquier computadora, usá <a href="#/personal/decretos">Personal → Decretos</a>. Esta pantalla solo lee los archivos de esta computadora.</p>' : ''}
    <h3>Decretos escaneados (carpeta de Legislación)</h3>
    ${k.cargando ? '<p class="sub">Leyendo la carpeta…</p>' : k.archivos.length
      ? `<p class="sub">Carpeta <b>${esc(k.nombre)}</b>: ${k.archivos.length} archivos. Se lee en el momento, así que siempre está al día.
          <button class="link" data-h="carpeta-actualizar">Actualizar</button> · <button class="link" data-h="carpeta-elegir">Cambiar de carpeta</button></p>`
      : `<p class="sub">Elegí una vez la carpeta donde están los decretos escaneados (puede ser una carpeta de red). El sistema busca el archivo de cada decreto y lo abre para imprimir. No copia ni sube nada.</p>
         <div class="fila">${k.guardada ? `<button class="btn" data-h="carpeta-reabrir">Abrir la carpeta ${esc(k.nombreGuardado || '')}</button>` : ''}
         <button class="${k.guardada ? 'btn-sec' : 'btn'}" data-h="carpeta-elegir">${k.guardada ? 'Elegir otra' : 'Elegir la carpeta'}</button></div>`}
    <input type="file" id="carpeta-input" data-h="carpeta-input" webkitdirectory multiple hidden>
    <p class="sub">Mail para pedir los que falten: <b>${esc(leerAjuste('mail_legislacion')) || 'sin cargar'}</b> <button class="link" data-h="mail-cambiar">Cambiar</button></p>
    <h3>Control de decretos (Excel)</h3>
    <p class="sub">Abrí uno o más Excel de decretos para buscar por legajo, nombre o DNI. Se leen en esta computadora y no se suben.</p>
    <label class="archivo">Abrir Excel de decretos<input type="file" accept=".xlsx,.xls,.ods,.csv" multiple data-h="dec-archivo"></label>
    ${d.archivos.length ? `<p class="sub">Cargados: ${d.archivos.map(esc).join(', ')} — ${d.filas.length} decretos. <button class="link" data-h="dec-limpiar">Quitar</button></p>` : ''}
    ${hayAlgo ? `
      <h3>Buscar</h3>
      <div class="fila"><input type="search" data-h="dec-q" value="${esc(d.q)}" placeholder="Ej.: 5766, Pérez Juan, 26843468, 1859" aria-label="Buscar decretos" class="buscador">
        <button class="btn" data-h="dec-buscar">Buscar</button></div>
      <div id="dec-res">${resultadosDecretos(res)}</div>` : ''}`;
}
function celdaEscaneo(f) {
  const subido = archivoDeDecreto(f.decreto, f.anio);
  if (subido) return botonOriginal(subido);
  if (!herr.carpeta.archivos.length) return '<small class="sub">Elegí la carpeta</small>';
  const a = archivosDeDecreto(f.decreto, f.anio);
  if (!a.length) return '<span class="rojo">No está</span>';
  return a.slice(0, 2).map(x => `<button class="btn-sec chico" data-h="escaneo-abrir" data-k="${esc(x.ruta)}" title="${esc(x.ruta)}">Abrir</button>`).join(' ');
}
function resultadosDecretos(res) {
  const d = herr.dec, q = d.q.trim();
  if (!q) return '';
  const soloNum = /^\d+([\/-]\d{2,4})?$/.test(q.replace(/\s/g, ''));
  // Archivos de la carpeta para un número de decreto escrito directamente (aunque no esté en el Excel).
  let sueltos = '';
  // Solo cuando el Excel no lo encontró (si no, un legajo se confundiría con un número de decreto).
  if (soloNum && herr.carpeta.archivos.length && (!d.filas.length || !res.length)) {
    const [num, anio] = q.replace(/\s/g, '').split(/[\/-]/);
    const a = archivosDeDecreto(num, anio || '');
    sueltos = a.length
      ? `<p class="sub">En la carpeta de Legislación, con el número ${esc(num)}:</p><ul class="items">${a.slice(0, 10).map(x => `<li><button class="btn-sec chico" data-h="escaneo-abrir" data-k="${esc(x.ruta)}">Abrir</button> ${esc(x.ruta)}</li>`).join('')}</ul>`
      : `<p class="sub">El decreto ${esc(q)} no está en la carpeta. <button class="link" data-h="mail-uno" data-k="${esc(q)}">Pedirlo por mail</button></p>`;
  }
  if (!d.filas.length) return sueltos || '<p class="vacio">Escribí un número de decreto para buscarlo en la carpeta.</p>';
  if (!res.length) return sueltos + '<p class="vacio">No se encontraron decretos en el Excel. Probá con otra forma del nombre, o con el legajo.</p>';
  const faltan = herr.carpeta.archivos.length ? res.filter(f => f.decreto && !archivosDeDecreto(f.decreto, f.anio).length) : [];
  return `
    ${sueltos}
    <p class="sub">${res.length} resultado${res.length > 1 ? 's' : ''} en el Excel. Tildá los que respaldan la carrera y pasalos a la certificación.</p>
    <div class="tabla-wrap"><table class="tabla">
      <thead><tr><th></th><th>Decreto</th><th>Fecha</th><th>Detalle</th><th>Escaneado</th></tr></thead>
      <tbody>${res.map(f => `<tr>
        <td><input type="checkbox" data-h="dec-sel" data-k="${esc(clave(f))}" ${d.sel.has(clave(f)) ? 'checked' : ''} aria-label="Elegir decreto ${esc(f.decreto)}"></td>
        <td><b>${esc(f.decreto)}</b>${f.anio ? `/${esc(f.anio)}` : ''}<br><small>${esc(f.hoja)} · por ${f.por}</small></td>
        <td>${esc(dispTexto(f.disp) || [f.mes, f.anio].filter(Boolean).join(' '))}</td>
        <td>${esc(f.obs)}</td><td>${celdaEscaneo(f)}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="acciones"><button class="btn" data-h="dec-pasar">Pasar elegidos a la certificación</button>
      ${faltan.length ? `<button class="btn-sec" data-h="mail-faltan">${faltan.length === 1 ? 'Pedir por mail el que no está escaneado' : `Pedir por mail los ${faltan.length} que no están escaneados`}</button>` : ''}</div>`;
}
function pasarDecretos() {
  const elegidos = herr.dec.filas.filter(f => herr.dec.sel.has(clave(f)));
  if (!elegidos.length) { toast('Tildá al menos un decreto'); return; }
  const c = herr.cert;
  c.carrera = c.carrera.filter(x => x.fecha || x.texto);
  elegidos.forEach(f => {
    const fecha = f.disp instanceof Date ? fechaLargaTexto(ymd(f.disp)) : dispTexto(f.disp) || [f.mes, f.anio].filter(Boolean).join(' ').toLowerCase();
    const anio = String(f.anio || '').slice(-2);
    c.carrera.push({ fecha, texto: `${f.obs}${f.decreto ? ` (Dto. ${f.decreto}${anio ? '/' + anio : ''})` : ''}` });
  });
  herr.dec.sel.clear();
  herr.tab = 'certificacion';
  if (location.hash !== '#/herramientas/certificacion') location.hash = '#/herramientas/certificacion'; else render();
  toast(`${elegidos.length} decreto${elegidos.length > 1 ? 's' : ''} agregado${elegidos.length > 1 ? 's' : ''} al detalle de carrera. Revisá y ajustá la redacción.`);
}

// =====================================================================
// 3. Certificación de servicios año por año (genera un Word)
// =====================================================================
// Columnas de importes de la certificación, en orden. Las agregadas van al lado de Dif. H. Básico y suman igual.
const columnasCert = (c = herr.cert) => [['basico', 'H. Básico'], ['dif', 'Dif. H. Básico'], ...(c.extras || []).map((x, i) => [x.id, x.nombre.trim() || `Dif. H. Básico ${i + 2}`]), ['esc', 'Escalafón'], ['sac', 'S.A.C.']];
const conPlanilla = (a, k) => !!a.meses?.[k]?.some(v => String(v || '').trim());    // el total de esa columna sale de la planilla
// Todas las columnas cuentan para el I.P.S.: las bonificaciones sin descuento previsional (como el presentismo) no se cargan.
function totalesAnio(a) {
  const nums = columnasCert().map(([k]) => aNumero(a[k]));
  const base = nums.reduce((t, n) => t + (Number.isFinite(n) ? n : 0), 0);
  const pct = aNumero(a.pct);
  return { base, ips: Math.round(base * (Number.isFinite(pct) ? pct : 0)) / 100, invalido: nums.some(n => Number.isNaN(n)) || Number.isNaN(pct) };
}
function vCertificacion() {
  const c = herr.cert;
  const lista = (arr, tipo, campos) => arr.map((x, i) => `
    <div class="fila-form">${campos.map(([k, ph, cls, type]) => `<input ${type ? `type="${type}"` : ''} data-h="cert-lista" data-l="${tipo}" data-i="${i}" data-k="${k}" value="${esc(x[k])}" placeholder="${ph}" aria-label="${ph}" class="${cls || ''}">`).join('')}
      <button class="btn-peligro chico" data-h="cert-quitar" data-l="${tipo}" data-i="${i}" aria-label="Quitar">✕</button></div>`).join('');
  return `
    <p class="sub">Completá los datos y descargá la certificación en Word para revisarla e imprimirla. Los importes se escriben como en el recibo (ej. 2.725.819,79). La columna I.P.S. se calcula sola con el % de cada año.</p>
    <div class="dos">
      <label>Apellido y nombres<input data-h="cert" data-k="nombre" value="${esc(c.nombre)}" placeholder="PÉREZ, JUAN"></label>
      <label>DNI<input data-h="cert" data-k="dni" value="${esc(c.dni)}" placeholder="26.843.468"></label>
    </div>
    <div class="dos">
      <label>Legajo<input data-h="cert" data-k="legajo" value="${esc(c.legajo || '')}" inputmode="numeric"></label>
      <label>Código<input data-h="cert" data-k="codigo" value="${esc(c.codigo)}"></label>
      <label>Trato<select data-h="cert" data-k="trato"><option ${c.trato === 'Sr.' ? 'selected' : ''}>Sr.</option><option ${c.trato === 'Sra.' ? 'selected' : ''}>Sra.</option></select></label>
    </div>
    <h3>Importes por año</h3>
    <p class="sub">¿Tenés los importes mes por mes? Cargalos en la <a href="#/herramientas/planilla">planilla mensual</a>: suma cada año y completa esta tabla sola.</p>
    ${editorExtras()}
    <div class="tabla-wrap"><table class="tabla tabla-form">
      <thead><tr><th>Año</th>${columnasCert().map(([, t]) => `<th>${esc(t)}</th>`).join('')}<th>% IPS</th><th>I.P.S.</th><th></th></tr></thead>
      <tbody>${c.anios.map((a, i) => { const t = totalesAnio(a); return `<tr>
        ${['anio', ...columnasCert().map(([k]) => k), 'pct'].map(k => `<td><input data-h="cert-anio" data-i="${i}" data-k="${k}" value="${esc(a[k])}" inputmode="decimal" ${conPlanilla(a, k) ? 'readonly title="Sale de la planilla mes por mes"' : ''} class="${k === 'anio' || k === 'pct' ? 'corto' : ''}" aria-label="${k}"></td>`).join('')}
        <td class="num" id="cert-ips-${i}">${t.invalido ? '<span class="rojo">revisar</span>' : pesos(t.ips)}</td>
        <td><button class="btn-peligro chico" data-h="cert-quitar" data-l="anios" data-i="${i}" aria-label="Quitar año">✕</button></td></tr>`; }).join('')}</tbody>
    </table></div>
    <div class="acciones fila"><button class="btn-sec chico" data-h="cert-agregar" data-l="anios">+ Año</button>
      <span class="sub">o cargá varios de una vez:</span>
      <input data-h="cert-rango" data-k="desde" class="corto" placeholder="desde" inputmode="numeric" aria-label="Desde el año">
      <input data-h="cert-rango" data-k="hasta" class="corto" placeholder="hasta" inputmode="numeric" aria-label="Hasta el año">
      <button class="btn-sec chico" data-h="cert-generar">Generar años</button></div>
    <label>Los importes son hasta el (opcional)<input type="date" data-h="cert" data-k="hasta" value="${c.hasta}"></label>
    <h3>Detalle de carrera</h3>
    <p class="sub">Una línea por designación, reubicación o cese, con su decreto. Podés traerlas desde el buscador de decretos.</p>
    ${lista(c.carrera, 'carrera', [['fecha', 'Fecha (ej. 06 de junio de 2025)', 'medio'], ['texto', 'Detalle y decreto', 'largo']])}
    <div class="acciones"><button class="btn-sec chico" data-h="cert-agregar" data-l="carrera">+ Línea</button></div>
    <h3>Bonificaciones sujetas a descuentos</h3>
    ${lista(c.bonif, 'bonif', [['nombre', 'Bonificación', 'largo'], ['pct', '%', 'corto'], ['desde', 'Desde', '', 'date'], ['hasta', 'Hasta', '', 'date']])}
    <div class="acciones"><button class="btn-sec chico" data-h="cert-agregar" data-l="bonif">+ Bonificación</button></div>
    <h3>Descuentos previsionales</h3>
    ${lista(c.desc, 'desc', [['pct', '%', 'corto'], ['desde', 'Desde', '', 'date'], ['hasta', 'Hasta', '', 'date']])}
    <div class="acciones"><button class="btn-sec chico" data-h="cert-agregar" data-l="desc">+ Periodo de descuento</button></div>
    <div class="dos"><label>Fecha de emisión<input type="date" data-h="cert" data-k="emision" value="${c.emision}"></label>
      <label>Iniciales de quien la hizo (sello escalera)<input data-h="cert" data-k="iniciales" value="${esc(inicialesCert())}" maxlength="10"></label></div>
    <div class="acciones"><button class="btn" data-h="cert-word">Descargar Word</button><button class="btn-sec" data-h="cert-imprimir">Imprimir / PDF</button>${botonGuardarEnFicha('certificacion')}<button class="btn-sec" data-h="cert-limpiar">Empezar de nuevo</button></div>`;
}
// Sello escalera: el recuadro con el nombre de la oficina y tres más abajo. El primero lleva las iniciales
// de quien hizo la certificación; los otros quedan vacíos para las oficinas que siguen.
const SELLO_ESCALERA = ['DIRECCIÓN', 'GENERAL', 'de', 'Delegación', 'Previsional'];
const inicialesCert = () => inicialesDe(herr.cert);
// Al emitirla o guardarla quedan fijas, para que no cambien si después la abre otra persona.
function fijarIniciales() { herr.cert.iniciales = inicialesCert(); }
function htmlCertificacion() {
  const c = herr.cert, f = aFechaLocal(c.emision);
  const agente = c.trato === 'Sra.' ? 'la agente' : 'el agente';
  const linea = '<span style="letter-spacing:1px">---------------</span>';
  const filas = c.anios.filter(a => a.anio).map(a => {
    const t = totalesAnio(a), v = k => aNumero(a[k]) ? pesos(aNumero(a[k])) : '—';
    return `<tr><td>${esc(a.anio)}</td><td>${columnasCert().map(([k]) => v(k)).join('</td><td>')}</td><td>${pesos(t.ips)}</td></tr>`;
  }).join('');
  const carrera = c.carrera.filter(x => x.fecha || x.texto).map(x => `<li>${esc(x.fecha)}${x.fecha ? ': ' : ''}${esc(x.texto)}</li>`).join('');
  const bonif = c.bonif.filter(b => b.nombre).map(b => `<p style="margin-left:1cm"><b>${esc(b.nombre.toUpperCase())}${b.pct ? ` (${esc(b.pct)}%)` : ''}</b><br>DESDE: ${fechaTexto(b.desde)} – HASTA: ${fechaTexto(b.hasta)}.</p>`).join('');
  const desc = c.desc.filter(d => d.pct && (d.desde || d.hasta)).map(d => `<p style="margin-left:1cm"><b>DESCUENTOS PREVISIONALES DEL ${esc(d.pct)}%</b><br>DESDE: ${fechaTexto(d.desde)} – HASTA: ${fechaTexto(d.hasta)}.</p>`).join('');
  const usados = [...new Set(c.anios.map(a => a.pct).filter(Boolean))];
  return `
    <h1 style="text-align:center;font-size:14pt;text-decoration:underline">Certificación de Servicios</h1>
    <p><b>APELLIDO Y NOMBRES:</b> ${esc(c.nombre.toUpperCase())}</p>
    <p><b>MATRÍCULA INDIVIDUAL:</b> DNI ${esc(c.dni)}</p>
    <p><b>Código:</b> ${esc(c.codigo)}</p>
    <table style="border-collapse:collapse;width:100%" border="1" cellpadding="4">
      <thead><tr><th>Año</th>${columnasCert().map(([, t]) => `<th>${esc(t)}</th>`).join('')}<th>I.P.S.${usados.length === 1 ? ` (${esc(usados[0])}%)` : ''}</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <p>${linea} Los importes están detallados en Pesos. ${linea}</p>
    <p>${linea} Se deja constancia de que ${c.trato === 'Sra.' ? 'la' : 'el'} ${c.trato} ${esc(c.nombre.toUpperCase())} se desempeñó en esta comuna según el siguiente detalle:</p>
    <ul>${carrera}</ul>
    ${c.hasta ? `<p>${linea} Cabe destacar que los importes consignados son hasta el ${fechaTexto(c.hasta)}.</p>` : ''}
    ${bonif ? `<p>${linea} Cabe mencionar que ${agente} percibió bonificaciones las cuales se encuentran detalladas en Diferencia de Haber Básico y estuvieron sujetas a descuentos previsionales:</p>${bonif}` : ''}
    ${desc}
    <p>${linea} Se extiende la presente en la ciudad de Florencio Varela, partido del mismo nombre al día ${f ? z(f.d) : '__'} del mes de ${f ? MESES[f.m - 1] : '______'} del año ${f ? f.y : '____'}. ${linea}</p>
    <table class="firmas"><colgroup><col style="width:10.3mm"><col style="width:6mm"><col><col style="width:5mm"><col><col style="width:5mm"><col></colgroup>
      <tr><td class="esc esc-1"><b>${SELLO_ESCALERA.join('<br>')}</b></td><td colspan="6"></td></tr>
      <tr><td class="esc">${esc(inicialesCert())}</td><td colspan="6"></td></tr>
      <tr><td class="esc esc-3"></td><td colspan="6"></td></tr>
      <tr><td class="esc esc-3"></td><td colspan="6"></td></tr>
      <tr><td></td><td></td><td class="firma">CONTADURÍA</td><td></td><td class="firma">GOBIERNO</td><td></td><td class="firma">INTENDENCIA</td></tr>
    </table>`;
}
// Impresión con el membrete municipal (franja, escudo y logo), que se repite en cada hoja.
function imprimirCertificacion() {
  fijarIniciales();
  const base = location.origin + location.pathname.replace(/[^/]*$/, '');
  abrirImpresion('Certificación de Servicios', `<table class="papel"><thead><tr><td><img class="franja" src="${base}icons/membrete-franja.jpg" alt=""><img class="logos" src="${base}icons/membrete-municipio.jpg" alt="Municipalidad de Florencio Varela"></td></tr></thead>
    <tbody><tr><td class="cuerpo">${htmlCertificacion()}</td></tr></tbody><tfoot><tr><td class="pie"></td></tr></tfoot></table>`, `
    @page{size:A4;margin:0}body{margin:0;font-size:11pt;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    table.papel{margin:0}table.papel>thead>tr>td,table.papel>tbody>tr>td,table.papel>tfoot>tr>td{border:0;padding:0}
    .franja{display:block;width:210mm;height:8.6mm}.logos{display:block;width:178mm;margin:5mm auto 6mm}
    table.papel>tbody>tr>td.cuerpo{padding:0 2cm}table.papel>tfoot>tr>td.pie{height:15mm}
    .cuerpo tr,.cuerpo li{break-inside:avoid}.cuerpo td,.cuerpo th{font-size:10pt;text-align:center}.cuerpo td+td{text-align:right}${columnasCert().length > 5 ? '.cuerpo table:not(.firmas) td,.cuerpo table:not(.firmas) th{font-size:7pt;padding:4px 3px}' : ''}
    table.firmas{margin-top:12mm;table-layout:fixed;break-inside:avoid}.cuerpo table.firmas td{border:0;padding:1mm 0;text-align:center;vertical-align:top;font-size:9pt}.cuerpo table.firmas td.esc{border:1.5px solid #000;height:10.6mm;padding:0;font-family:Calibri,Carlito,Arial,sans-serif;font-size:10pt;line-height:1.15;vertical-align:middle;box-sizing:border-box}.cuerpo table.firmas td.esc-1{font-size:5pt;height:11.5mm}.cuerpo table.firmas td.esc-3{height:7.6mm}.cuerpo table.firmas td.firma{border-top:1px solid #000}`);
}
const DOCX_URL = 'https://cdn.jsdelivr.net/npm/docx@9.22.0/dist/index.iife.js';
// Word verdadero (.docx): el membrete va en el encabezado, así sale en todas las hojas y no se mueve al editar.
async function armarWord() {
  await cargarScript(DOCX_URL);
  const D = window.docx, c = herr.cert, f = aFechaLocal(c.emision), sra = c.trato === 'Sra.', ANCHO = 9638;   // 17 cm
  const imagen = async n => { const r = await fetch(`icons/${n}`); if (!r.ok) throw new Error('No se pudo cargar el membrete. Revisá la conexión.'); return r.arrayBuffer(); };
  const [franja, logos] = await Promise.all([imagen('membrete-franja.jpg'), imagen('membrete-municipio.jpg')]);
  const mm = n => Math.round(n / 25.4 * 96), emu = n => Math.round(n * 36000);
  const t = (text, o = {}) => new D.TextRun({ text, ...o }), par = (children, o = {}) => new D.Paragraph({ spacing: { after: 140 }, ...o, children });
  const G = '---------------', nada = { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const tabla = (anchos, filas, bordes) => new D.Table({
    width: { size: ANCHO, type: D.WidthType.DXA }, columnWidths: anchos, layout: D.TableLayoutType.FIXED,
    borders: bordes ? undefined : { top: nada, bottom: nada, left: nada, right: nada, insideHorizontal: nada, insideVertical: nada }, rows: filas });
  const celda = (hijos, ancho) => new D.TableCell({ width: { size: ancho, type: D.WidthType.DXA }, margins: { top: 50, bottom: 50, left: 80, right: 80 }, children: hijos });
  const usados = [...new Set(c.anios.map(a => a.pct).filter(Boolean))];
  // Con más columnas la letra de la tabla se achica solo lo necesario para que entre el importe más largo.
  const importe = (a, k) => aNumero(a[k]) ? pesos(aNumero(a[k])) : '—', montos = columnasCert(), conAnio = c.anios.filter(a => a.anio);
  const anchoMonto = Math.floor((ANCHO - (montos.length > 5 ? 640 : 1238)) / (montos.length + 1)), cols = [ANCHO - anchoMonto * (montos.length + 1), ...Array(montos.length + 1).fill(anchoMonto)];
  const largo = Math.max(8, ...conAnio.flatMap(a => [...montos.map(([k]) => importe(a, k).length), pesos(totalesAnio(a).ips).length]));
  const letra = Math.max(13, Math.min(20, Math.floor((anchoMonto - 170) / 20 / (largo * 0.53) * 2)));   // en medios puntos
  const fila = (vs, titulo) => new D.TableRow({ cantSplit: true, tableHeader: titulo, children: vs.map((v, i) => celda([new D.Paragraph({ alignment: titulo || !i ? D.AlignmentType.CENTER : D.AlignmentType.RIGHT, children: [t(v, { size: titulo ? Math.min(letra, montos.length > 5 ? 15 : 20) : letra, bold: titulo || undefined })] })], cols[i])) });
  const importes = conAnio.map(a => fila([a.anio, ...montos.map(([k]) => importe(a, k)), pesos(totalesAnio(a).ips)]));
  const periodo = (titulo, x) => par([t(titulo, { bold: true }), new D.TextRun({ text: `DESDE: ${fechaTexto(x.desde)} – HASTA: ${fechaTexto(x.hasta)}.`, break: 1 })], { indent: { left: 567 }, keepLines: true });
  const bonif = c.bonif.filter(b => b.nombre), desc = c.desc.filter(d => d.pct && (d.desde || d.hasta)), quien = c.nombre.trim().toUpperCase();
  // Sello escalera a la izquierda y, al lado, las tres firmas sobre su línea.
  const anchos = [583, 341, 2718, 280, 2718, 280, 2718], linea = { style: D.BorderStyle.SINGLE, size: 12, color: '000000' }, sinBordes = { top: nada, bottom: nada, left: nada, right: nada };
  const casilla = (children, ancho, borders, verticalAlign = D.VerticalAlign.CENTER) => new D.TableCell({ width: { size: ancho, type: D.WidthType.DXA }, margins: { top: 0, bottom: 0, left: 0, right: 0 }, borders, verticalAlign, children });
  const doc = new D.Document({
    title: 'Certificación de Servicios', creator: 'Municipalidad de Florencio Varela',
    styles: { default: { document: { run: { font: 'Arial', size: 22 } }, title: { run: { font: 'Arial', size: 28, bold: true, underline: {} }, paragraph: { alignment: D.AlignmentType.CENTER, spacing: { before: 0, after: 240 }, keepNext: true } } } },
    numbering: { config: [{ reference: 'carrera', levels: [{ level: 0, format: D.LevelFormat.BULLET, text: '•', alignment: D.AlignmentType.LEFT, style: { paragraph: { indent: { left: 567, hanging: 283 } } } }] }] },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 2155, bottom: 1134, left: 1134, right: 1134, header: 737, footer: 567 } } },
      headers: { default: new D.Header({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [
        new D.ImageRun({ type: 'jpg', data: franja, transformation: { width: mm(210), height: mm(8.6) }, altText: { name: 'franja', title: 'Franja', description: 'Franja del membrete municipal' },
          floating: { horizontalPosition: { relative: D.HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: D.VerticalPositionRelativeFrom.PAGE, offset: 0 }, wrap: { type: D.TextWrappingType.NONE }, behindDocument: true } }),
        new D.ImageRun({ type: 'jpg', data: logos, transformation: { width: mm(178), height: mm(178 * 183 / 1722) }, altText: { name: 'membrete', title: 'Membrete', description: 'Escudo y logo de la Municipalidad de Florencio Varela' },
          floating: { horizontalPosition: { relative: D.HorizontalPositionRelativeFrom.PAGE, offset: emu(16) }, verticalPosition: { relative: D.VerticalPositionRelativeFrom.PAGE, offset: emu(13) }, wrap: { type: D.TextWrappingType.NONE }, behindDocument: true } }),
      ] })] }) },
      children: [
        new D.Paragraph({ heading: D.HeadingLevel.TITLE, children: [t('Certificación de Servicios')] }),
        par([t('APELLIDO Y NOMBRES: ', { bold: true }), t(quien)]), par([t('MATRÍCULA INDIVIDUAL: ', { bold: true }), t(`DNI ${c.dni}`)]), par([t('Código: ', { bold: true }), t(c.codigo)]),
        tabla(cols, [fila(['Año', ...montos.map(([, t2]) => t2), `I.P.S.${usados.length === 1 ? ` (${usados[0]}%)` : ''}`], true), ...importes], true),
        par([t(`${G} Los importes están detallados en Pesos. ${G}`)], { spacing: { before: 200, after: 140 } }),
        par([t(`${G} Se deja constancia de que ${sra ? 'la' : 'el'} ${c.trato} ${quien} se desempeñó en esta comuna según el siguiente detalle:`)], { keepNext: true }),
        ...c.carrera.filter(x => x.fecha || x.texto).map(x => new D.Paragraph({ numbering: { reference: 'carrera', level: 0 }, spacing: { after: 60 }, keepLines: true, children: [t(`${x.fecha}${x.fecha ? ': ' : ''}${x.texto}`)] })),
        ...(c.hasta ? [par([t(`${G} Cabe destacar que los importes consignados son hasta el ${fechaTexto(c.hasta)}.`)], { spacing: { before: 140, after: 140 } })] : []),
        ...(bonif.length ? [par([t(`${G} Cabe mencionar que ${sra ? 'la' : 'el'} agente percibió bonificaciones las cuales se encuentran detalladas en Diferencia de Haber Básico y estuvieron sujetas a descuentos previsionales:`)], { keepNext: true }), ...bonif.map(b => periodo(`${b.nombre.toUpperCase()}${b.pct ? ` (${b.pct}%)` : ''}`, b))] : []),
        ...desc.map(d => periodo(`DESCUENTOS PREVISIONALES DEL ${d.pct}%`, d)),
        // El cierre y las firmas van siempre en la misma hoja.
        par([t(`${G} Se extiende la presente en la ciudad de Florencio Varela, partido del mismo nombre al día ${f ? z(f.d) : '__'} del mes de ${f ? MESES[f.m - 1] : '______'} del año ${f ? f.y : '____'}. ${G}`)], { keepNext: true, keepLines: true, spacing: { after: 700 } }),
        tabla(anchos, [
          ...[SELLO_ESCALERA, [inicialesCert()], [''], ['']].map((textos, i) => new D.TableRow({ cantSplit: true, height: { value: [650, 600, 430, 430][i], rule: D.HeightRule.EXACT }, children: [
            casilla([new D.Paragraph({ alignment: D.AlignmentType.CENTER, keepNext: true, children: textos.map((x, k) => t(x, { font: 'Calibri', size: i ? 20 : 10, bold: i ? undefined : true, break: k ? 1 : undefined })) })], anchos[0], { top: linea, bottom: linea, left: linea, right: linea }),
            ...anchos.slice(1).map(a => casilla([new D.Paragraph({ keepNext: true, children: [] })], a, sinBordes))] })),
          new D.TableRow({ cantSplit: true, children: ['', '', 'CONTADURÍA', '', 'GOBIERNO', '', 'INTENDENCIA'].map((x, i) => casilla([new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 30 }, children: x ? [t(x, { size: 18 })] : [] })], anchos[i],
            { ...sinBordes, ...(x ? { top: { ...linea, size: 6 } } : !i ? { top: linea } : {}) }, D.VerticalAlign.TOP)) }),
        ], false),
        new D.Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: D.LineRuleType.EXACT }, children: [] }),
      ],
    }],
  });
  return D.Packer.toBlob(doc);
}
async function descargarWord() {
  const c = herr.cert;
  if (!c.nombre.trim()) { toast('Completá apellido y nombres'); return; }
  if (c.anios.some(a => totalesAnio(a).invalido)) { toast('Hay un importe o % mal escrito (marcado "revisar")'); return; }
  fijarIniciales();
  let blob;
  try { blob = await armarWord(); } catch (e) { toast(traducirError(e)); return; }
  bajarArchivo(blob, `Certificacion ${c.nombre}`);
  toast('Certificación descargada. Abrila con Word para revisarla.');
}
// =====================================================================
// 3a. Planilla mes por mes: reemplaza la hoja a mano. Suma cada columna y pasa el total del año a la certificación.
// Los meses se guardan adentro de cada año (anios[i].meses), así van con el borrador y con la ficha.
// =====================================================================
const MAX_EXTRAS = 6;
function editorExtras() {
  const x = herr.cert.extras;
  return `<div class="extras">${x.map((e, i) => `<div class="fila-form"><input data-h="cert-lista" data-l="extras" data-i="${i}" data-k="nombre" value="${esc(e.nombre)}" placeholder="Nombre de la bonificación (ej. Dedicación exclusiva)" aria-label="Nombre de la columna" maxlength="40" class="largo"><button class="btn-peligro chico" data-h="extra-quitar" data-i="${i}" aria-label="Quitar la columna">✕</button></div>`).join('')}
    ${x.length < MAX_EXTRAS ? '<button type="button" class="btn-sec chico" data-h="extra-agregar">+ Columna de bonificación</button>' : ''}
    <p class="sub">Cargá solo las bonificaciones con descuento previsional (por ejemplo, dedicación exclusiva). Las que no lo tienen, como el presentismo, no van.</p></div>`;
}
function anioPlanilla() {
  const as = herr.cert.anios;
  if (!as.length) as.push({ anio: String(new Date().getFullYear()), basico: '', dif: '', esc: '', sac: '', pct: '14' });
  herr.planAnio = Math.min(herr.planAnio || 0, as.length - 1);
  return as[herr.planAnio];
}
function sumarMeses(a, k) {
  const n = (a.meses?.[k] || []).map(aNumero);
  a[k] = !conPlanilla(a, k) ? '' : n.some(Number.isNaN) ? 'revisar' : pesos(Math.round(n.reduce((t, x) => t + x, 0) * 100) / 100);
}
// Bonificaciones que son un porcentaje del básico. Por año y columna: a.porc[k] = { pct, desde } (desde: mes 0 a 11)
// y a.aMano[k][mes] marca lo que se escribió a mano, que no se vuelve a calcular.
const esBonif = k => k === 'dif' || /^x\d+$/.test(k);
const leerPct = v => { const n = aNumero(String(v ?? '').replace('%', '')); return n > 0 ? n : 0; };
function calcularPorc(a, k) {
  const pct = leerPct(a.porc?.[k]?.pct), desde = a.porc?.[k]?.desde || 0, habia = conPlanilla(a, k);
  a.meses = a.meses || {}; a.meses[k] = a.meses[k] || Array(12).fill('');
  for (let m = 0; m < 12; m++) {
    if (a.aMano?.[k]?.[m]) continue;
    const base = aNumero(a.meses.basico?.[m]);
    a.meses[k][m] = pct && m >= desde && base > 0 ? pesos(Math.round(base * pct) / 100) : '';
    const el = celdaMes(k, m); if (el) el.value = a.meses[k][m];
  }
  if (habia || conPlanilla(a, k)) sumarMeses(a, k);
}
function cambiarPorc(a, k, cambio) {
  const antes = a.porc?.[k], nuevo = { pct: '', desde: 0, ...antes, ...cambio };
  if (cambio.pct !== undefined && cambio.pct.trim() && !leerPct(cambio.pct)) { toast('Escribí el porcentaje en números, por ejemplo 30'); return; }
  // Lo que ya estaba cargado antes de poner el porcentaje se respeta.
  if (!leerPct(antes?.pct) && leerPct(nuevo.pct)) {
    a.aMano = a.aMano || {}; a.aMano[k] = {};
    (a.meses?.[k] || []).forEach((v, m) => { if (String(v || '').trim()) a.aMano[k][m] = true; });
    if (!conPlanilla(a, k) && a[k]) toast(`El total de ${a.anio} que estaba a mano (${a[k]}) pasa a calcularse por mes.`);
    else if (Object.keys(a.aMano[k]).length) toast('Los meses que ya tenían importe no se cambiaron. Para calcularlos, tocá ↻.');
  }
  a.porc = { ...a.porc, [k]: nuevo };
  calcularPorc(a, k);
}
function filasPorc(a, cols) {
  if (!cols.length) return '';
  const fila = (t, f) => `<tr class="porc"><th scope="row">${t}</th>${cols.map(([k, n]) => `<td>${esBonif(k) ? f(k, n, a.porc?.[k] || {}) : ''}</td>`).join('')}</tr>`;
  return fila('% del básico', (k, n, p) => `<input data-h="plan-pct" data-k="${k}" value="${esc(p.pct || '')}" placeholder="ej. 30" inputmode="decimal" aria-label="Porcentaje del básico, ${esc(n)}">`)
    + fila('Desde', (k, n, p) => leerPct(p.pct) ? `<select data-h="plan-desde" data-k="${k}" aria-label="Desde qué mes, ${esc(n)}">${MESES.map((m, j) => `<option value="${j}" ${(p.desde || 0) === j ? 'selected' : ''}>${m}</option>`).join('')}</select>
      <div class="porc-ac"><button type="button" class="link" data-h="plan-recalcular" data-k="${k}" title="Volver a calcular todos los meses, también los escritos a mano" aria-label="Volver a calcular ${esc(n)}">↻</button>${herr.planAnio < herr.cert.anios.length - 1 ? `<button type="button" class="link" data-h="plan-siguientes" data-k="${k}">Usar en los años siguientes</button>` : ''}</div>` : '');
}
const totalPlanilla = (a, k) => a[k] === 'revisar' ? '<span class="rojo">revisar</span>' : a[k] ? esc(a[k]) : '—';
function vPlanilla() {
  const c = herr.cert, a = anioPlanilla(), i = herr.planAnio, cols = columnasCert(), t = totalesAnio(a);
  return `
    <p class="sub">Escribí lo de cada mes. Abajo se suma solo y el total pasa a la certificación. Con <b>Enter</b> bajás al mes siguiente, y podés pegar una columna copiada de Excel. Si la bonificación es un porcentaje del básico, poné el % y se calcula sola; si en un mes el recibo dice otra cosa, corregilo a mano.</p>
    <label>Apellido y nombres<input data-h="cert" data-k="nombre" value="${esc(c.nombre)}" placeholder="PÉREZ, JUAN"></label>
    <div class="tabs anios">${c.anios.map((x, j) => `<button type="button" class="tab ${j === i ? 'act' : ''}" data-h="plan-anio" data-i="${j}">${esc(x.anio) || 'Sin año'}</button>`).join('')}</div>
    <div class="acciones fila"><span class="sub">Cargar años:</span>
      <input data-h="cert-rango" data-k="desde" class="corto" placeholder="desde" inputmode="numeric" aria-label="Desde el año">
      <input data-h="cert-rango" data-k="hasta" class="corto" placeholder="hasta" inputmode="numeric" aria-label="Hasta el año">
      <button class="btn-sec chico" data-h="cert-generar">Generar años</button></div>
    <h3>Año ${esc(a.anio)}</h3>
    ${editorExtras()}
    <div class="tabla-wrap"><table class="tabla tabla-form planilla">
      <thead><tr><th>Mes</th>${cols.map(([, n]) => `<th>${esc(n)}</th>`).join('')}</tr></thead>
      <tbody>${filasPorc(a, cols)}${MESES.map((m, j) => `<tr><th scope="row">${m[0].toUpperCase()}${m.slice(1)}</th>${cols.map(([k, n]) => `<td><input data-h="mes" data-i="${i}" data-k="${k}" data-m="${j}" value="${esc(a.meses?.[k]?.[j] || '')}" inputmode="decimal" aria-label="${esc(n)}, ${m}"></td>`).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Total ${esc(a.anio)}</th>${cols.map(([k]) => `<td class="num"><b id="plan-t-${k}">${totalPlanilla(a, k)}</b></td>`).join('')}</tr></tfoot>
    </table></div>
    <p>I.P.S. del año (${esc(a.pct)}%): <b id="plan-ips">${t.invalido ? 'revisar' : pesos(t.ips)}</b></p>
    <div class="acciones"><a class="btn" href="#/herramientas/certificacion">Ir a la certificación</a><button class="btn-sec" data-h="plan-excel">Descargar Excel</button></div>`;
}
function escribirMes(i, k, m, valor) {
  const a = herr.cert.anios[i];
  // Si el total estaba escrito a mano, la planilla lo reemplaza: se avisa una vez.
  if (!conPlanilla(a, k) && a[k] && String(valor).trim()) toast(`El total de ${a.anio} que estaba a mano (${a[k]}) pasa a ser la suma de los meses.`);
  a.meses = a.meses || {}; a.meses[k] = a.meses[k] || Array(12).fill('');
  a.meses[k][m] = valor; sumarMeses(a, k);
  if (leerPct(a.porc?.[k]?.pct)) { a.aMano = a.aMano || {}; a.aMano[k] = { ...a.aMano[k], [m]: true }; }
  if (k === 'basico') columnasCert().forEach(([c]) => {
    if (!leerPct(a.porc?.[c]?.pct)) return;
    calcularPorc(a, c);
    const tot = document.getElementById(`plan-t-${c}`); if (tot) tot.innerHTML = totalPlanilla(a, c);
  });
  const t = totalesAnio(a), el = document.getElementById(`plan-t-${k}`), ips = $('#plan-ips');
  if (el) el.innerHTML = totalPlanilla(a, k);
  if (ips) ips.textContent = t.invalido ? 'revisar' : pesos(t.ips);
}
const celdaMes = (k, m) => $(`[data-h="mes"][data-k="${CSS.escape(k)}"][data-m="${m}"]`);
document.addEventListener('keydown', e => {
  const d = e.target.dataset;
  if (d?.h !== 'mes' || !['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault();
  const sig = celdaMes(d.k, Number(d.m) + (e.key === 'ArrowUp' ? -1 : 1));
  if (sig) { sig.focus(); sig.select(); }
});
// Pegar desde Excel: una columna o varias, a partir de la celda elegida.
document.addEventListener('paste', e => {
  const d = e.target.dataset, texto = e.clipboardData?.getData('text') || '';
  if (d?.h !== 'mes' || !/[\n\t]/.test(texto.trim())) return;
  e.preventDefault();
  const cols = columnasCert().map(([k]) => k), c0 = cols.indexOf(d.k), m0 = Number(d.m);
  let sobra = false;
  texto.replace(/\r/g, '').replace(/\n$/, '').split('\n').forEach((f, y) => f.split('\t').forEach((v, x) => {
    const k = cols[c0 + x], el = k && m0 + y < 12 ? celdaMes(k, m0 + y) : null;
    if (!el) { if (v.trim()) sobra = true; return; }
    el.value = v.trim(); escribirMes(Number(d.i), k, m0 + y, el.value);
  }));
  revisarHerramientas();
  toast(sobra ? 'Pegado. Había más datos que casilleros: revisá que esté completo.' : 'Pegado');
});
// Excel con una hoja por año y las sumas hechas con fórmulas.
async function descargarPlanilla() {
  const c = herr.cert, cols = columnasCert(), anios = c.anios.filter(a => a.anio && cols.some(([k]) => conPlanilla(a, k)));
  if (!anios.length) { toast('Todavía no hay meses cargados'); return; }
  try {
    const X = await cargarXLSX(), libro = X.utils.book_new(), usados = new Set();
    anios.forEach(a => {
      const filas = [[c.nombre.toUpperCase()], ['Mes', ...cols.map(([, n]) => n)], ...MESES.map((m, j) => [m, ...cols.map(([k]) => { const v = String(a.meses?.[k]?.[j] || '').trim(), n = aNumero(v); return !v ? null : Number.isNaN(n) ? v : n; })]), ['Total']];
      const h = X.utils.aoa_to_sheet(filas);
      cols.forEach(([k], j) => { const l = X.utils.encode_col(j + 1); h[`${l}15`] = conPlanilla(a, k) ? { t: 'n', f: `SUM(${l}3:${l}14)`, v: aNumero(a[k]) || 0 } : { t: 'n', v: aNumero(a[k]) || 0 }; });
      h['!ref'] = `A1:${X.utils.encode_col(cols.length)}15`; h['!cols'] = [{ wch: 13 }, ...cols.map(([, n]) => ({ wch: Math.max(15, n.length + 2) }))];
      Object.keys(h).forEach(r => { if (h[r]?.t === 'n') h[r].z = '#,##0.00'; });
      let n = soloDigitos(a.anio) || 'Año'; while (usados.has(n)) n += ' bis';
      usados.add(n); X.utils.book_append_sheet(libro, h, n);
    });
    bajarArchivo(new Blob([X.write(libro, { type: 'array', bookType: 'xlsx' })]), `Planilla mensual ${c.nombre}`, 'xlsx');
  } catch (e) { toast(traducirError(e)); }
}

// =====================================================================
// 3b. Certificado de cese ("Certificación de cesación de servicios")
// Usa el Word original de la oficina como plantilla (plantillas/certificado-cese.docx) y solo
// reemplaza los datos: el texto, la letra, el membrete y el sello salen tal cual.
// =====================================================================
const CAUSALES = { baja_renuncia: 'RENUNCIA', baja_jubilacion: 'JUBILACION', baja_fallecimiento: 'FALLECIMIENTO', baja_cesantia: 'CESANTIA' };
const inicialesDe = o => o.iniciales ?? me().nombre.trim().toLowerCase().split(/\s+/).map(p => `${p[0]}.`).join('');
const esFallecimiento = c => /FALLEC/.test(norm(c.causal));
function vCese() {
  const c = herr.cese, campo = (t, k, extra = '') => `<label>${t}<input data-h="cese" data-k="${k}" value="${esc(k === 'iniciales' ? inicialesDe(c) : c[k])}" ${extra}></label>`;
  return `
    <p class="sub">Sale con el formato original de la oficina. Si el legajo tiene ficha, al escribirlo se completan los datos que haya.</p>
    <div class="dos">${campo('Legajo', 'legajo', 'inputmode="numeric"')}${campo('Apellido y nombres', 'nombre', 'placeholder="PÉREZ, JUAN"')}</div>
    <div class="dos">${campo('DNI', 'dni', 'placeholder="26.843.468"')}${campo('Causal de baja', 'causal', 'list="causales" placeholder="RENUNCIA"')}</div>
    <datalist id="causales">${Object.values(CAUSALES).map(x => `<option>${x}</option>`).join('')}</datalist>
    <p class="info-txt" id="cese-aviso" ${avisoCese() ? '' : 'hidden'}>${avisoCese()}</p>
    <div class="dos">${campo('Decreto N.º', 'decreto', 'placeholder="1300/10"')}${campo('Fecha del decreto', 'fechaDecreto', 'type="date"')}</div>
    <div class="dos">${campo('Percibió haberes hasta el', 'haberes', 'type="date"')}${campo('Fecha del certificado', 'fecha', 'type="date"')}</div>
    ${campo('Iniciales de quien lo hizo (sello escalera)', 'iniciales', 'maxlength="10"')}
    <div class="acciones"><button class="btn" data-h="cese-word">Descargar Word</button><button class="btn-sec" data-h="cese-limpiar">Empezar de nuevo</button></div>`;
}
// Certificaciones de servicios y de cese que quedaron a medio hacer.
function vBorradoresCert() {
  if (!db.borradores) return '<p class="alerta-txt">Los borradores todavía no están activados en la base de datos. Soporte tiene que correr <b>supabase/borradores-y-registro.sql</b> en Supabase.</p>';
  if (borr.pend.size) guardarPendientes().then(() => { if (ruta() === 'herramientas/borradores') render(); });   // lo recién escrito también aparece
  return `<p class="sub">Lo que escribís en una certificación se guarda solo acá hasta que la termines. Cada persona ve únicamente los suyos.</p>
    ${listaBorradores(b => /^(certificacion|cese):/.test(b.clave), 'Para terminar') || '<p class="vacio">No hay certificaciones a medio hacer.</p>'}`;
}
function avisoCese() {
  const c = herr.cese;
  if (esFallecimiento(c)) return 'Por fallecimiento va solo la palabra “FALLECIMIENTO”: el decreto no se consigna.';
  if (/CESANT/.test(norm(c.causal))) return 'Por cesantía hay que acompañar copia auténtica de la resolución o el decreto.';
  return '';
}
// Completa con la ficha lo que esté vacío. "Haberes hasta" se escribe a mano: puede no coincidir con la fecha de baja.
function ceseDesdeFicha(a) {
  const c = herr.cese, d = decretosDe(a.legajo).filter(x => x.tipo.startsWith('baja_')).pop();
  const datos = { nombre: a.apellido_nombre, dni: a.dni, causal: CAUSALES[d?.tipo] || (a.estado === 'fallecido' ? 'FALLECIMIENTO' : a.estado === 'jubilado' ? 'JUBILACION' : ''),
    decreto: d ? `${d.numero}/${String(d.anio).slice(-2)}` : '', fechaDecreto: d?.fecha || '' };
  Object.entries(datos).forEach(([k, v]) => { if (!c[k] && v) c[k] = v; });
}
async function descargarCese() {
  const c = herr.cese, fallecio = esFallecimiento(c);
  const falta = [['nombre', 'apellido y nombres'], ['dni', 'DNI'], ['causal', 'causal de baja'], ...(fallecio ? [] : [['decreto', 'decreto'], ['fechaDecreto', 'fecha del decreto']]), ['haberes', 'haberes hasta'], ['fecha', 'fecha del certificado']].filter(([k]) => !c[k].trim()).map(x => x[1]);
  if (falta.length) { toast(`Falta completar: ${falta.join(', ')}`); return; }
  c.iniciales = inicialesDe(c);
  const dni = soloDigitos(c.dni);
  const datos = {
    nombre: c.nombre.trim().toUpperCase(), dni: dni ? Number(dni).toLocaleString('es-AR') : c.dni, haberes: fechaTexto(c.haberes), fecha: fechaTexto(c.fecha), iniciales: c.iniciales,
    causal: `${c.causal.trim().toUpperCase().replace(/[.\-\s]+$/, '')}.-`,
    cese: fallecio ? 'FALLECIMIENTO' : `DECRETO Nº ${c.decreto.trim()} de fecha: ${fechaTexto(c.fechaDecreto)}`,
  };
  try {
    await cargarScript(DOCX_URL);
    const D = window.docx, r = await fetch('plantillas/certificado-cese.docx');
    if (!r.ok) throw new Error('No se pudo cargar el modelo. Revisá la conexión.');
    const blob = await D.patchDocument({ outputType: 'blob', data: await r.arrayBuffer(), keepOriginalStyles: true,
      patches: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, { type: D.PatchType.PARAGRAPH, children: [new D.TextRun(v)] }])) });
    bajarArchivo(blob, `Certificado de cese ${c.nombre}`);
    toast('Certificado descargado. Abrilo con Word para revisarlo.');
  } catch (e) { toast(traducirError(e)); }
}
function bajarArchivo(blob, nombreBase, ext = 'docx') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${nombreBase.replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()}.${ext}`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function refrescarIps(i) {
  const el = document.getElementById(`cert-ips-${i}`), a = herr.cert.anios[i];
  if (!el || !a) return;
  const t = totalesAnio(a);
  el.innerHTML = t.invalido ? '<span class="rojo">revisar</span>' : pesos(t.ips);
}

// =====================================================================
// 4. Padrones por año de nacimiento ("AÑO 61", "AÑO 67"…)
// =====================================================================
const GRUPOS_PADRON = [
  ['completo', 'Legajo completo', t => t.includes('LEGAJO COMPLETO')],
  ['telex', 'Debe telex', t => t.includes('TELEX')],
  ['citar', 'Citar / citado', t => /CITA/.test(t)],
  ['falta', 'Falta o debe documentación', t => /FALTA|DEBE/.test(t) && !t.includes('TELEX')],
  ['jubilado', 'Ya jubilado / baja', t => /JUBILADO|BAJA/.test(t)],
];
async function cargarPadron(file) {
  const libro = await leerLibro(file);
  const hoja = libro.SheetNames[0];
  const filas = hojaAFilas(libro, hoja);
  const iCab = filas.findIndex(r => r.some(c => norm(c) === 'LEGAJO'));
  if (iCab < 0) throw new Error('No encontré la columna LEGAJO en la primera hoja.');
  const cab = filas[iCab].map(c => celdaTexto(c));
  const usadas = cab.map((h, i) => h ? i : -1).filter(i => i >= 0);
  const datos = filas.slice(iCab + 1).filter(r => r.some(c => celdaTexto(c))).map(r => {
    const celdas = usadas.map(i => celdaTexto(r[i]));
    const extra = r.slice(cab.length).map(celdaTexto).filter(Boolean);    // columnas sin título (ej. "CARGADO …")
    return { celdas, extra, todo: norm([...celdas, ...extra].join(' ')) };
  });
  herr.pad = { archivo: `${file.name} (${hoja})`, columnas: usadas.map(i => cab[i]), filas: datos, q: '', filtro: 'todos' };
}
function filasPadron() {
  const p = herr.pad, q = norm(p.q);
  const g = GRUPOS_PADRON.find(x => x[0] === p.filtro);
  return p.filas.filter(f => (!g || g[2](f.todo)) && (!q || q.split(' ').every(w => f.todo.includes(w))));
}
function vPadrones() {
  const p = herr.pad;
  const lista = p.filas.length ? filasPadron() : [];
  return `
    <p class="sub">Abrí el Excel de un año (por ejemplo "AÑO 61"). Se muestra acá para buscar y filtrar por situación. No se guarda nada.</p>
    <label class="archivo">Abrir padrón<input type="file" accept=".xlsx,.xls,.ods,.csv" data-h="pad-archivo"></label>
    ${p.filas.length ? `
      <p class="sub">${esc(p.archivo)} — ${p.filas.length} personas.</p>
      <div class="chips">
        <button class="chip-btn ${p.filtro === 'todos' ? 'act' : ''}" data-h="pad-filtro" data-k="todos">Todos <span>${p.filas.length}</span></button>
        ${GRUPOS_PADRON.map(([k, t, fn]) => `<button class="chip-btn ${p.filtro === k ? 'act' : ''}" data-h="pad-filtro" data-k="${k}">${t} <span>${p.filas.filter(f => fn(f.todo)).length}</span></button>`).join('')}
      </div>
      <input type="search" data-h="pad-q" value="${esc(p.q)}" placeholder="Buscar por legajo, nombre, oficina…" aria-label="Buscar en el padrón" class="buscador">
      <div id="pad-res">${tablaPadron(lista)}</div>` : ''}`;
}
function tablaPadron(lista) {
  const p = herr.pad, max = 300;
  return `
    <p class="sub">${lista.length} resultado${lista.length === 1 ? '' : 's'}${lista.length > max ? ` (se muestran los primeros ${max})` : ''}.</p>
    <div class="tabla-wrap"><table class="tabla chica">
      <thead><tr>${p.columnas.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${lista.slice(0, max).map(f => `<tr>${f.celdas.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
}

// =====================================================================
// 5. Copias de seguridad
// =====================================================================
function diasDesdeRespaldo() {
  const f = leerAjuste('ultimo_respaldo');
  if (!f) return null;
  return Math.floor((aFecha(hoy()) - aFecha(f)) / 86400000);
}
function avisoRespaldo() {
  const d = diasDesdeRespaldo();
  if (d !== null && d < 7) return '';
  return `<p class="alerta-txt">${d === null ? 'No hay registro de copias de seguridad.' : `Hace ${d} días que no se hace una copia de seguridad.`} <a href="#/herramientas/respaldo">Ver cómo hacerla</a></p>`;
}
function vRespaldo() {
  const d = diasDesdeRespaldo();
  return `
    <p class="sub">El control de decretos anterior a agosto de 2025 se perdió porque estaba en un solo archivo. Para que no vuelva a pasar, una vez por semana copiá los Excel de control a otro lugar.</p>
    <ol class="pasos">
      <li>Juntá los archivos de control: decretos, altas, padrones por año y la planilla de cálculo.</li>
      <li>Copialos a <b>un pendrive</b> y también a <b>Google Drive</b> (o al lugar que indique sistemas).</li>
      <li>Poné la fecha en el nombre de la carpeta, por ejemplo <i>Respaldo 2026-12-06</i>, así quedan varias versiones y no se pisan.</li>
      <li>Tocá el botón de abajo para registrar que lo hiciste. La web te avisa cuando pase una semana.</li>
    </ol>
    <p><b>Último respaldo registrado:</b> ${d === null ? 'ninguno' : d === 0 ? 'hoy' : `hace ${d} día${d > 1 ? 's' : ''}`}</p>
    <button class="btn" data-h="resp-hecho">Hice la copia de seguridad hoy</button>`;
}

// =====================================================================
// Vista principal de Herramientas
// Cada herramienta tiene su dirección (#/herramientas/calculadora, …) y aparece
// como submenú debajo de "Herramientas" en el menú lateral.
// =====================================================================
function vHerramientas() {
  const vistas = { calculadora: vCalculadora, decretos: vDecretos, certificacion: vCertificacion, planilla: vPlanilla, cese: vCese, borradores: vBorradoresCert, padrones: vPadrones, respaldo: vRespaldo };
  const actual = HERR_TABS.find(([id]) => id === herr.tab);
  const borrTipo = { calculadora: 'calculo', certificacion: 'certificacion', planilla: 'certificacion', cese: 'cese' }[herr.tab];
  return `
    <div class="cabecera"><div><p class="eyebrow">Herramientas</p><h1>${actual[1]}</h1>${herr.tab === 'borradores' ? '' : `<p class="sub">Los archivos que abras acá se leen en esta computadora: no se suben ni se guardan en el sistema.${db.borradores && borrTipo ? ' Lo que escribas se guarda solo como borrador, que ves únicamente vos.' : ''}</p>`}</div></div>
    <div class="tabs solo-movil">${HERR_TABS.map(([id, t]) => `<a class="tab ${herr.tab === id ? 'act' : ''}" href="#/herramientas/${id}">${t}</a>`).join('')}</div>
    ${borrTipo ? borradoresHerr(borrTipo) : ''}
    <section class="bloque herramienta form">${vistas[herr.tab]()}</section>`;
}

// Pone en pantalla lo que se completó solo, sin volver a dibujar los campos:
// así no se interrumpe a quien está escribiendo una fecha.
function mostrarAutocompletado() {
  const c = herr.calc, activo = document.activeElement;
  const poner = (sel, v) => { const el = $(sel); if (el && el !== activo && el.value !== (v || '')) el.value = v || ''; };
  poner('[data-h="calc"][data-k="cese"]', c.cese);
  poner('[data-h="calc"][data-k="tipo"]', c.tipo);
  c.periodos.forEach((p, i) => { if (p.auto) { ['desde', 'hasta', 'rep'].forEach(k => poner(`[data-h="calc-per"][data-i="${i}"][data-k="${k}"]`, p[k])); } });
  const aviso = $('#calc-cese-auto'); if (aviso) aviso.hidden = !(c.cese && c.ceseAuto);
  refrescarCalc();
}

// Vuelve a dibujar la pantalla sin perder el campo en el que se estaba escribiendo.
function renderConFoco() {
  const a = document.activeElement, d = a && a.dataset ? { ...a.dataset } : null;
  render();
  if (!d || !d.h) return;
  const sel = ['h', 'i', 'k', 'l', 'm'].filter(x => d[x] !== undefined).map(x => `[data-${x}="${CSS.escape(d[x])}"]`).join('');
  const el = document.querySelector(sel);
  if (el) el.focus();
}

// ---------- eventos de Herramientas ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-h]');
  if (!b || b.matches('input')) return;
  const h = b.dataset.h, i = Number(b.dataset.i), k = b.dataset.k, l = b.dataset.l;
  switch (h) {
    case 'tab': location.hash = `#/herramientas/${k}`; return;
    case 'calc-agregar': herr.calc.periodos.push(nuevoPeriodo()); break;
    case 'calc-agregar-sim': herr.calc.periodos.push(nuevoPeriodo(true)); break;
    case 'calc-quitar': herr.calc.periodos.splice(i, 1); if (!herr.calc.periodos.length) herr.calc.periodos.push(nuevoPeriodo()); break;
    case 'calc-corte-agregar': herr.calc.cortes.push({ tipo: 'corte', baja: '', reingreso: '' }); autocompletarCalc(); break;
    case 'calc-pase-agregar': herr.calc.cortes.push({ tipo: 'pase', rep: REP_HCD, fecha: '' }); autocompletarCalc(); break;
    case 'calc-quitar-corte': herr.calc.cortes.splice(i, 1); autocompletarCalc(); break;
    case 'calc-limpiar': if (!confirm('¿Borrar todos los datos de la calculadora?')) return; terminarHerr('calculo'); herr.calc = nuevaCalc(); break;
    case 'calc-mas': herr.calc.mas = !herr.calc.mas; break;
    case 'calc-puros-auto': delete herr.calc.purosManual; break;
    case 'calc-imprimir': imprimirCalc(); return;
    case 'dec-buscar': { const el = $('[data-h="dec-q"]'); herr.dec.q = el ? el.value : ''; break; }
    case 'dec-limpiar': herr.dec = { archivos: [], filas: [], q: '', sel: new Set() }; break;
    case 'dec-pasar': pasarDecretos(); return;
    case 'carpeta-elegir': elegirCarpeta(); return;
    case 'carpeta-reabrir': reabrirCarpeta(); return;
    case 'carpeta-actualizar': reabrirCarpeta(); return;
    case 'escaneo-abrir': abrirEscaneo(k); return;
    case 'mail-faltan': pedirPorMail(buscarDecretos().filter(f => f.decreto && !archivosDeDecreto(f.decreto, f.anio).length)); return;
    case 'mail-uno': { const [num, anio] = k.replace(/\s/g, '').split(/[\/-]/); pedirPorMail([{ decreto: num, anio: anio || '' }]); return; }
    case 'cert-agregar': herr.cert[l].push(l === 'anios' ? { anio: '', basico: '', dif: '', esc: '', sac: '', pct: '14' } : l === 'carrera' ? { fecha: '', texto: '' } : l === 'bonif' ? { nombre: '', pct: '', desde: '', hasta: '' } : { pct: '14', desde: '', hasta: '' }); break;
    case 'cert-quitar': herr.cert[l].splice(i, 1); break;
    case 'cert-generar': {
      const d = Number($('[data-h="cert-rango"][data-k="desde"]')?.value), h2 = Number($('[data-h="cert-rango"][data-k="hasta"]')?.value);
      if (!(d > 1900 && h2 >= d && h2 - d < 60)) { toast('Escribí los años, por ejemplo 1995 y 2026'); return; }
      const existentes = new Map(herr.cert.anios.filter(a => a.anio).map(a => [a.anio, a]));
      // Los años fuera del rango que ya tienen importes no se tocan.
      const conDatos = herr.cert.anios.filter(a => !(Number(a.anio) >= d && Number(a.anio) <= h2) && columnasCert().some(([k]) => a[k]));
      herr.cert.anios = [];
      for (let y = d; y <= h2; y++) herr.cert.anios.push(existentes.get(String(y)) || { anio: String(y), basico: '', dif: '', esc: '', sac: '', pct: '14' });
      herr.cert.anios = [...herr.cert.anios, ...conDatos].sort((a, b) => Number(a.anio) - Number(b.anio)); herr.planAnio = 0;
      toast(`${h2 - d + 1} años listos para completar`);
      break;
    }
    case 'plan-anio': herr.planAnio = i; break;
    case 'plan-recalcular': {
      const a = anioPlanilla();
      if (Object.keys(a.aMano?.[k] || {}).length && !confirm('¿Volver a calcular todos los meses de esta columna? Se reemplaza lo escrito a mano.')) return;
      if (a.aMano) delete a.aMano[k];
      calcularPorc(a, k); break;
    }
    case 'plan-siguientes': {
      const { pct } = anioPlanilla().porc[k], sig = herr.cert.anios.slice(herr.planAnio + 1);
      sig.forEach(a => cambiarPorc(a, k, { pct, desde: 0 }));
      toast(`${pct.replace('%', '')}% puesto en ${sig.length} año${sig.length > 1 ? 's' : ''}, desde enero`); break;
    }
    case 'plan-excel': await descargarPlanilla(); return;
    case 'extra-agregar': herr.cert.extras.push({ id: `x${Math.max(0, ...herr.cert.extras.map(x => Number(x.id.slice(1)))) + 1}`, nombre: '' }); break;
    case 'extra-quitar': {
      const { id, nombre: n } = herr.cert.extras[i];
      if (herr.cert.anios.some(a => a[id]) && !confirm(`¿Quitar la columna “${n || 'sin nombre'}” con sus importes de todos los años?`)) return;
      herr.cert.extras.splice(i, 1); herr.cert.anios.forEach(a => { delete a[id]; ['meses', 'porc', 'aMano'].forEach(x => { if (a[x]) delete a[x][id]; }); }); break;
    }
    case 'cese-word': b.disabled = true; await descargarCese(); b.disabled = false; return;
    case 'cese-limpiar': if (!confirm('¿Borrar todos los datos del certificado?')) return; terminarHerr('cese'); herr.cese = nuevoCese(); break;
    case 'cert-word': descargarWord(); return;
    case 'cert-imprimir': imprimirCertificacion(); return;
    case 'cert-limpiar': if (!confirm('¿Borrar todos los datos de la certificación?')) return; terminarHerr('certificacion'); herr.cert = nuevaCert(); break;
    case 'pad-filtro': herr.pad.filtro = k; break;
    case 'resp-hecho': if (await guardarAjuste('ultimo_respaldo', hoy())) toast('Copia de seguridad registrada'); break;
    case 'mail-cambiar': if (await cambiarMailLegislacion()) toast('Mail guardado'); break;
    default: return;
  }
  render();
});

document.addEventListener('input', e => {
  const el = e.target, h = el.dataset?.h;
  if (!h) return;
  const i = Number(el.dataset.i), k = el.dataset.k;
  const valor = el.type === 'checkbox' ? el.checked : el.value;
  if (h === 'calc') {
    herr.calc[k] = valor;
    if (k === 'cese') herr.calc.ceseAuto = !valor;
    if (k === 'tipo') herr.calc.tipoAuto = !valor;
    refrescarCalc();
  }
  else if (h === 'calc-corte') { herr.calc.cortes[i][k] = valor; }
  else if (h === 'calc-per') {
    const p = herr.calc.periodos[i];
    p[k] = valor;
    if ((k === 'desde' || k === 'hasta') && p.auto) { herr.calc.municipioManual = true; herr.calc.periodos.forEach(x => { x.auto = false; }); }
    refrescarCalc();
  }
  else if (h === 'cert') herr.cert[k] = valor;
  else if (h === 'cese') { herr.cese[k] = valor; const av = $('#cese-aviso'); av.textContent = avisoCese(); av.hidden = !av.textContent; }
  else if (h === 'mes') escribirMes(i, k, Number(el.dataset.m), valor);
  else if (h === 'cert-anio') { herr.cert.anios[i][k] = valor; refrescarIps(i); }
  else if (h === 'cert-lista') herr.cert[el.dataset.l][i][k] = valor;
  else if (h === 'dec-q') herr.dec.q = valor;
  else if (h === 'pad-q') { herr.pad.q = valor; const r = $('#pad-res'); if (r) r.innerHTML = tablaPadron(filasPadron()); }
});

document.addEventListener('change', async e => {
  const el = e.target, h = el.dataset?.h;
  if (h === 'calc-puros') { herr.calc.purosManual = el.checked; refrescarCalc(); return; }
  if (h === 'calc-per' && el.type === 'checkbox') { herr.calc.periodos[Number(el.dataset.i)].sim = el.checked; refrescarCalc(); return; }
  if ((h === 'calc' && ['nac', 'ingreso', 'cese'].includes(el.dataset.k)) || h === 'calc-corte') { autocompletarCalc(); mostrarAutocompletado(); return; }
  if (h === 'plan-pct' || h === 'plan-desde') { cambiarPorc(anioPlanilla(), el.dataset.k, h === 'plan-pct' ? { pct: el.value } : { desde: Number(el.value) }); setTimeout(renderConFoco, 0); return; }
  if (h === 'cert-lista' && el.dataset.l === 'extras') { setTimeout(() => { if (!document.activeElement?.dataset?.h) render(); else renderConFoco(); }, 0); return; }   // el nombre pasa al título de la columna
  if (h === 'dec-sel') { el.checked ? herr.dec.sel.add(el.dataset.k) : herr.dec.sel.delete(el.dataset.k); return; }
  if (h === 'carpeta-input') {
    // Navegadores sin selector de carpetas: se reciben los archivos de la carpeta elegida.
    herr.carpeta.archivos = [...el.files].filter(f => EXT_ESCANEO.test(f.name))
      .map(f => ({ nombre: f.name, ruta: f.webkitRelativePath || f.name, abrir: async () => f, nums: gruposNumeros(f.name), anios: gruposNumeros((f.webkitRelativePath || '').split('/').slice(0, -1).join('/')) }));
    herr.carpeta.nombre = (el.files[0]?.webkitRelativePath || '').split('/')[0] || 'elegida';
    toast(`${herr.carpeta.archivos.length} archivos encontrados en la carpeta`); render(); return;
  }
  if (h === 'dec-archivo' || h === 'pad-archivo') {
    const files = [...el.files];
    if (!files.length) return;
    toast('Leyendo el archivo…');
    try {
      if (h === 'dec-archivo') { const n = await cargarDecretos(files); toast(`${n} decretos leídos`); }
      else { await cargarPadron(files[0]); toast('Padrón cargado'); }
    } catch (err) { toast(err.message || 'No se pudo leer el archivo'); }
    render();
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset?.h === 'dec-q') { e.preventDefault(); herr.dec.q = e.target.value; render(); }
});
