'use strict';
/* Tareas FV — Personal: fichas de agentes, decretos, próximos a jubilarse e importación.
   Reemplaza los Excel de la oficina. Los datos se guardan en Supabase (tablas de
   supabase/personal.sql) y solo los ven Dirección, quienes asignan e integrantes.
   IMPORTANTE: no importar datos reales hasta tener la autorización del municipio. */

// [dirección, título, ícono, nombre corto para el menú]
const PERS_TABS = [['agentes', 'Agentes', '☺', 'Agentes'], ['decretos', 'Decretos', '§', 'Decretos'], ['jubilaciones', 'Próximos a jubilarse', '⌛', 'Jubilaciones'], ['importar', 'Importar Excel', '⇪', 'Importar']];
const ESTADOS_AG = { activo: 'Activo', baja: 'Baja', jubilado: 'Jubilado', fallecido: 'Fallecido' };
const PLANTAS = { '': '—', temporario: 'Temporario', permanente: 'Permanente' };
const REPARTICIONES = { Ejecutivo: 'Ejecutivo (Municipalidad)', HCD: 'HCD (Concejo Deliberante)', Otra: 'Otra' };

const pers = { cargado: false, cargando: null, error: '', archivos: null, agentes: [], porLegajo: new Map(), decretos: [], tab: 'agentes', q: '', decQ: '', anioNac: '', filtroSit: 'todos', docs: {}, historial: {}, importar: null };
const usaPersonal = () => ['direccion', 'asigna', 'integrante'].includes(rol());

// ---------- datos ----------
// Supabase entrega hasta 1000 filas por pedido: se piden de a tandas.
async function traerTodo(tabla, orden) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb.from(tabla).select('*').order(orden).range(desde, desde + 999);
    if (error) throw error;
    filas.push(...(data || []));
    if (!data || data.length < 1000) return filas;
  }
}
async function cargarPersonal(forzar = false) {
  if (pers.cargado && !forzar) return;
  if (pers.cargando) return pers.cargando;
  pers.cargando = (async () => {
    try {
      // Los archivos van aparte: si todavía no se corrió archivos.sql, el resto de Personal sigue andando.
      const [ag, de, ar] = await Promise.all([traerTodo('agentes', 'legajo'), traerTodo('decretos', 'anio'), traerTodo('archivos', 'id').catch(() => null)]);
      pers.archivos = ar;
      pers.agentes = ag.map(a => ({ ...a, _busca: norm(`${a.legajo} ${a.apellido_nombre} ${a.dni} ${a.cuil}`) }));
      pers.porLegajo = new Map(pers.agentes.map(a => [a.legajo, a]));
      pers.decretos = de.map(d => ({ ...d, _busca: norm(`${d.numero}/${d.anio} ${d.organismo} ${d.tipo} ${d.texto} ${d.legajos.join(' ')}`) }));
      pers.cargado = true; pers.error = '';
    } catch (e) {
      pers.error = /relation|does not exist|schema cache/i.test(e.message || '') ? 'falta-tabla' : traducirError(e);
    }
    pers.cargando = null;
  })();
  await pers.cargando;
  render();
}
async function guardarPers(op, okMsg) {
  const { error } = await op;
  if (error) { toast(/duplicate key|unique/i.test(error.message) ? 'Ya existe un registro con esos datos.' : traducirError(error)); return false; }
  await cargarPersonal(true);
  if (okMsg) toast(okMsg);
  return true;
}
const decretosDe = legajo => pers.decretos.filter(d => d.legajos.includes(legajo))
  .sort((a, b) => (a.fecha || `${a.anio}`).localeCompare(b.fecha || `${b.anio}`) || a.anio - b.anio || Number(a.numero) - Number(b.numero));

// Convierte lo que viene de un Excel (fecha, "dd/mm/aaaa", "aaaa-mm-dd") a "aaaa-mm-dd".
function aISO(v) {
  if (v instanceof Date && !isNaN(v)) return ymd(v);
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${z(m[2])}-${z(m[3])}`;
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? (Number(m[3]) > 30 ? '19' : '20') + m[3] : m[3]; return `${y}-${z(m[2])}-${z(m[1])}`; }
  return null;
}
const edadHoy = nac => { const e = edad(nac, hoy()); return e ? e.anios : null; };

// ---------- buscador global (encabezado) ----------
function buscarGlobal(q) {
  const n = norm(q), dig = soloDigitos(q);
  if (n.length < 2) return [];
  const res = [];
  const mDec = q.replace(/\s/g, '').match(/^(\d{1,6})\/(\d{2,4})$/);
  if (mDec) {
    const anio = Number(anioCompleto(mDec[2]));
    pers.decretos.filter(d => d.numero === mDec[1].replace(/^0+(?=\d)/, '') && d.anio === anio).forEach(d => res.push({ tipo: 'decreto', d }));
  }
  const palabras = n.split(' ').filter(Boolean);
  pers.agentes.filter(a => (dig && dig.length === n.replace(/[.\s-]/g, '').length)
    ? a.legajo === dig || soloDigitos(a.dni) === dig || soloDigitos(a.cuil).includes(dig) || (dig.length >= 3 && a.legajo.startsWith(dig))
    : palabras.every(p => a._busca.includes(p)))
    .sort((a, b) => (a.legajo === dig ? -1 : 0) - (b.legajo === dig ? -1 : 0))
    .slice(0, 8).forEach(a => res.push({ tipo: 'agente', a }));
  if (dig && !mDec) pers.decretos.filter(d => d.numero === dig).slice(0, 4).forEach(d => res.push({ tipo: 'decreto', d }));
  return res.slice(0, 10);
}
// Hay dos cajas: una en el encabezado (computadora) y otra arriba de Inicio (celular).
function cajaBuscador(clase = '') {
  if (!usaPersonal()) return '';
  return `<div class="buscador-global ${clase}" role="search">
    <input type="search" class="bg-input" placeholder="Buscar legajo, nombre, DNI o decreto (1859/25)" aria-label="Buscar en Personal" autocomplete="off">
    <div class="buscador-res" hidden></div></div>`;
}
function pintarResultadosGlobal(q, input) {
  const caja = input && input.nextElementSibling;
  if (!caja) return;
  if (!q.trim()) { caja.hidden = true; return; }
  if (!pers.cargado) { caja.hidden = false; caja.innerHTML = `<p class="sub">${pers.error === 'falta-tabla' ? 'Personal todavía no está activado.' : 'Cargando…'}</p>`; return; }
  const res = buscarGlobal(q);
  caja.hidden = false;
  caja.innerHTML = res.length ? res.map((r, i) => r.tipo === 'agente'
    ? `<a href="#/personal/agente/${r.a.legajo}" class="${i === 0 ? 'primero' : ''}"><b>${esc(r.a.apellido_nombre)}</b><small>Legajo ${r.a.legajo}${r.a.dni ? ` · DNI ${esc(r.a.dni)}` : ''} · ${ESTADOS_AG[r.a.estado]}</small></a>`
    : `<a href="#/personal/decretos" data-a="ver-decreto" data-q="${r.d.numero}/${r.d.anio}" class="${i === 0 ? 'primero' : ''}"><b>Decreto ${r.d.numero}/${r.d.anio}</b><small>${esc(r.d.organismo)} · ${esc(r.d.texto.slice(0, 70))}</small></a>`).join('')
    : '<p class="sub">Sin resultados en las fichas.</p>';
  if (pers.archivos) caja.innerHTML += `<a href="#/personal/decretos" data-a="ver-decreto" data-q="${esc(q)}"><b>Buscar “${esc(q)}” en decretos y archivos</b></a>`;
}

// ---------- vistas ----------
function vPersonal(sub, arg) {
  if (!usaPersonal()) return '<p class="vacio">No tenés acceso a Personal.</p>';
  if (!pers.cargado) {
    if (pers.error === 'falta-tabla') return `<div class="cabecera"><h1>Personal</h1></div><p class="alerta-txt">Esta sección todavía no está activada en la base de datos. Soporte tiene que correr el archivo <b>supabase/personal.sql</b> en Supabase.</p>`;
    if (pers.error) return `<div class="cabecera"><h1>Personal</h1></div><p class="alerta-txt">${esc(pers.error)}</p>`;
    cargarPersonal();
    return '<p class="sub">Cargando Personal…</p>';
  }
  if (sub === 'agente') return vFicha(arg);
  const vistas = { agentes: vAgentes, decretos: vDecretosReg, jubilaciones: vJubilaciones, importar: vImportar };
  return (vistas[sub] || vAgentes)();
}
function encabezadoPers(titulo, extra = '') {
  return `<div class="cabecera"><div><p class="eyebrow">Personal</p><h1>${titulo}</h1></div>${extra}</div>
    <div class="tabs solo-movil">${PERS_TABS.map(([id, t]) => `<a class="tab ${pers.tab === id ? 'act' : ''}" href="#/personal/${id}">${t}</a>`).join('')}</div>`;
}

function vAgentes() {
  const q = norm(pers.q), dig = soloDigitos(pers.q);
  let lista = pers.agentes;
  if (q) lista = lista.filter(a => dig && dig.length === q.replace(/[.\s-]/g, '').length ? a.legajo.startsWith(dig) || soloDigitos(a.dni).includes(dig) : q.split(' ').every(p => a._busca.includes(p)));
  const activos = pers.agentes.filter(a => a.estado === 'activo').length;
  return `${encabezadoPers('Agentes', '<button class="btn" data-a="nuevo-agente">+ Nuevo agente</button>')}
    <p class="sub">${pers.agentes.length} fichas (${activos} activos).</p>
    <input type="search" data-a="pers-q" value="${esc(pers.q)}" placeholder="Filtrar por legajo, nombre o DNI" aria-label="Filtrar agentes" class="buscador">
    ${lista.length ? `<div class="tabla-wrap"><table class="tabla">
      <thead><tr><th>Legajo</th><th>Apellido y nombre</th><th>Ingreso</th><th>Sector</th><th>Estado</th></tr></thead>
      <tbody>${lista.slice(0, 200).map(a => `<tr class="clic" data-a="abrir-ficha" data-id="${a.legajo}">
        <td><b>${a.legajo}</b></td><td><a href="#/personal/agente/${a.legajo}">${esc(a.apellido_nombre)}</a></td>
        <td>${a.fecha_ingreso ? fechaTexto(a.fecha_ingreso) : '—'}</td><td>${esc(a.sector || a.cargo)}</td><td>${ESTADOS_AG[a.estado]}</td></tr>`).join('')}</tbody>
    </table></div>${lista.length > 200 ? `<p class="sub">Se muestran 200 de ${lista.length}. Escribí algo para filtrar.</p>` : ''}`
    : `<p class="vacio">${pers.agentes.length ? 'No hay agentes que coincidan.' : 'Todavía no hay fichas. Cargá un agente o importá el Excel de altas.'}</p>`}`;
}

function vFicha(legajo) {
  const a = pers.porLegajo.get(legajo);
  if (!a) return `${encabezadoPers('Agente no encontrado')}<p class="vacio">No hay ficha para el legajo ${esc(legajo)}. <button class="link" data-a="nuevo-agente" data-id="${esc(legajo)}">Crear la ficha</button></p>`;
  if (!pers.docs[legajo]) cargarDocs(legajo);
  const est = estimarJubilacion(a.fecha_nacimiento, a.fecha_ingreso);
  const e = edadHoy(a.fecha_nacimiento), antig = edad(a.fecha_ingreso, a.fecha_baja || hoy());
  const decs = decretosDe(legajo), novs = (db.novedades || []).filter(n => n.legajo === legajo);
  const docs = pers.docs[legajo] || [];
  const dato = (t, v) => `<div><span>${t}</span><b>${v || '—'}</b></div>`;
  const herramientas = usaHerramientas();
  return `${encabezadoPers(esc(a.apellido_nombre), `<div class="fila">
      ${herramientas ? `<button class="btn" data-a="ficha-calcular" data-id="${legajo}">Calcular jubilación</button><button class="btn-sec" data-a="ficha-certificar" data-id="${legajo}">Hacer certificación</button>${a.estado !== 'activo' || a.fecha_baja ? `<button class="btn-sec" data-a="ficha-cese" data-id="${legajo}">Certificado de cese</button>` : ''}` : ''}
      <button class="btn-sec" data-a="editar-agente" data-id="${legajo}">Editar</button></div>`)}
    <p class="sub">Legajo <b>${legajo}</b> · ${ESTADOS_AG[a.estado]}${a.fecha_baja ? ` desde ${fechaTexto(a.fecha_baja)}` : ''} · ${REPARTICIONES[a.reparticion] || a.reparticion}</p>
    <section class="bloque ficha">
      <div class="datos">
        ${dato('Nacimiento', a.fecha_nacimiento ? `${fechaTexto(a.fecha_nacimiento)}${e !== null ? ` (${e} años)` : ''}` : '')}
        ${dato('Ingreso', a.fecha_ingreso ? `${fechaTexto(a.fecha_ingreso)}${antig ? ` (${antig.anios} año${antig.anios === 1 ? '' : 's'} de antigüedad)` : ''}` : '')}
        ${dato('Cargo', esc(a.cargo))}${dato('Categoría', esc(a.categoria))}${dato('Sector', esc(a.sector))}${dato('Planta', PLANTAS[a.planta])}
      </div>
      <details class="mas"><summary>▾ Más datos</summary><div class="datos">
        ${dato('DNI', esc(a.dni))}${dato('CUIL', esc(a.cuil))}${dato('Teléfono', esc(a.telefono))}
        ${dato('Aportes nacionales', esc(a.aportes_nacionales))}${dato('Ubicación del legajo', esc(a.ubicacion_legajo))}
        ${a.observaciones ? `<div class="ancho"><span>Observaciones</span><b>${esc(a.observaciones)}</b></div>` : ''}
        <div class="ancho"><span>Última modificación</span><b>${fechaHora(a.actualizado_en)}${a.actualizado_por ? ' · ' + esc(nombre(a.actualizado_por)) : ''}</b></div>
      </div></details>
    </section>
    <section class="bloque"><h2>Situación jubilatoria</h2>
      <div class="datos">
        ${dato('Tipo de jubilación', esc(a.tipo_jubilacion) || (est?.primera ? `<span class="auto">${est.primera === 'ordinaria' ? 'Ordinaria' : 'Edad avanzada'} (estimada)</span>` : ''))}
        ${dato('Ordinaria (estimada)', est?.ordinaria ? fechaTexto(est.ordinaria) : '')}
        ${dato('Edad avanzada (estimada)', est?.edadAvanzada ? fechaTexto(est.edadAvanzada) : '')}
        ${dato('Situación', esc(a.situacion))}
      </div>
      <p class="sub">Estimación con el régimen general, sin cortes ni otras cajas. Para el cálculo completo usá "Calcular jubilación".</p>
    </section>
    <section class="bloque"><h2>Carrera: decretos (${decs.length})</h2>
      ${decs.length ? `<div class="tabla-wrap"><table class="tabla">
        <thead><tr><th>Decreto</th><th>Fecha</th><th>Detalle</th><th>Escaneado</th></tr></thead>
        <tbody>${decs.map(d => `<tr><td><b>${d.numero}/${d.anio}</b><br><small>${d.organismo}${d.tipo ? ' · ' + esc(NOV_TIPOS[d.tipo] || d.tipo) : ''}</small></td>
          <td>${d.fecha ? fechaTexto(d.fecha) : d.anio}</td><td>${esc(d.texto)}</td><td>${celdaEscaneo({ decreto: d.numero, anio: d.anio })}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="vacio">No hay decretos cargados para este legajo.</p>'}
      <div class="acciones"><button class="btn-sec chico" data-a="nuevo-decreto" data-id="${legajo}">+ Cargar decreto</button>
        ${!herr.carpeta.archivos.length ? '<a href="#/herramientas/decretos" class="sub">Elegí la carpeta de Legislación para abrir los escaneos</a>' : ''}</div>
    </section>
    ${db.novedades ? `<section class="bloque"><h2>Novedades para el SAP (${novs.length})</h2>
      ${novs.length ? novs.map(n => `<p>${n.estado === 'cargada' ? '✓' : '⏳'} <b>${esc(NOV_TIPOS[n.tipo])}</b>${n.decreto ? ` · Dto. ${esc(n.decreto)}` : ''} · ${n.estado === 'cargada' ? `cargada ${fechaHora(n.cargadaEn)}` : '<span class="rojo">sin cargar en SAP</span>'}</p>`).join('') : '<p class="vacio">Sin novedades.</p>'}
    </section>` : ''}
    <section class="bloque"><h2>Cálculos y certificaciones guardados (${docs.length})</h2>
      ${docs.length ? docs.map(d => `<div class="fila doc"><span>${d.tipo === 'calculo' ? '∑' : '▤'} <b>${esc(d.titulo)}</b> <small class="sub">${fechaHora(d.creado_en)} · ${esc(nombre(d.creado_por))}</small></span>
        <span>${herramientas ? `<button class="btn-sec chico" data-a="abrir-doc" data-id="${d.id}" data-l="${legajo}">Abrir</button>` : ''}
        ${esDir() || d.creado_por === me().id ? `<button class="btn-peligro chico" data-a="borrar-doc" data-id="${d.id}" data-l="${legajo}" aria-label="Eliminar">✕</button>` : ''}</span></div>`).join('')
        : '<p class="vacio">Todavía no se guardó ningún cálculo ni certificación.</p>'}
    </section>
    ${veTodo() ? `<section class="bloque"><h2>Historial de cambios</h2><div id="historial">${vHistorial(legajo)}</div></section>` : ''}`;
}
async function cargarDocs(legajo) {
  pers.docs[legajo] = pers.docs[legajo] || [];
  const { data } = await sb.from('documentos').select('*').eq('legajo', legajo).order('creado_en', { ascending: false });
  pers.docs[legajo] = data || [];
  if (veTodo()) {
    const h = await sb.from('auditoria').select('*').eq('clave', legajo).order('cuando', { ascending: false }).limit(15);
    pers.historial[legajo] = h.data || [];
  }
  if (ruta() === `personal/agente/${legajo}`) render();
}
function vHistorial(legajo) {
  const h = pers.historial[legajo];
  if (!h) return '<p class="sub">Cargando…</p>';
  if (!h.length) return '<p class="vacio">Sin cambios registrados.</p>';
  const acc = { insert: 'creó', update: 'cambió', delete: 'borró' };
  return h.map(x => `<p class="sub">${fechaHora(x.cuando)} · ${esc(nombre(x.usuario))} ${acc[x.accion] || x.accion} ${REG_TABLAS[x.tabla] || x.tabla}${x.campos.length ? `: ${x.campos.map(esc).join(', ')}` : ''}</p>`).join('');
}

// ---------- alta y edición de agentes ----------
function formAgente(a, legajoNuevo) {
  const x = a || { legajo: legajoNuevo || '', apellido_nombre: '', fecha_nacimiento: '', fecha_ingreso: '', cargo: '', categoria: '', sector: '', reparticion: 'Ejecutivo', planta: '', estado: 'activo', fecha_baja: '', dni: '', cuil: '', telefono: '', aportes_nacionales: '', tipo_jubilacion: '', situacion: '', ubicacion_legajo: '', observaciones: '' };
  const sel = (n, op, v) => `<select name="${n}">${Object.entries(op).map(([k, t]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  abrirModal(`
    <form class="form"><h2>${a ? 'Editar ficha' : 'Nuevo agente'}</h2>
      <div class="dos">
        <label>Legajo<input name="legajo" required inputmode="numeric" pattern="[0-9]{1,8}" value="${esc(x.legajo)}" ${a ? 'readonly' : ''}></label>
        <label>Apellido y nombre<input name="apellido_nombre" required maxlength="120" value="${esc(x.apellido_nombre)}" placeholder="PÉREZ, JUAN"></label>
      </div>
      <div class="dos">
        <label>Fecha de nacimiento<input type="date" name="fecha_nacimiento" value="${x.fecha_nacimiento || ''}"></label>
        <label>Fecha de ingreso<input type="date" name="fecha_ingreso" value="${x.fecha_ingreso || ''}"></label>
      </div>
      <div class="dos">
        <label>Cargo<input name="cargo" value="${esc(x.cargo)}"></label>
        <label>Sector<input name="sector" value="${esc(x.sector)}"></label>
      </div>
      <div class="dos">
        <label>Estado${sel('estado', ESTADOS_AG, x.estado)}</label>
        <label>Fecha de baja (si corresponde)<input type="date" name="fecha_baja" value="${x.fecha_baja || ''}"></label>
      </div>
      <details class="mas"><summary>▾ Más datos</summary>
        <div class="dos"><label>DNI<input name="dni" value="${esc(x.dni)}"></label><label>CUIL<input name="cuil" value="${esc(x.cuil)}"></label></div>
        <div class="dos"><label>Categoría<input name="categoria" value="${esc(x.categoria)}"></label><label>Planta${sel('planta', PLANTAS, x.planta)}</label></div>
        <div class="dos"><label>Repartición${sel('reparticion', REPARTICIONES, x.reparticion)}</label><label>Teléfono<input name="telefono" value="${esc(x.telefono)}"></label></div>
        <div class="dos"><label>Tipo de jubilación<input name="tipo_jubilacion" value="${esc(x.tipo_jubilacion)}" list="tipos-jub-f"></label><label>Aportes nacionales<input name="aportes_nacionales" value="${esc(x.aportes_nacionales)}"></label></div>
        <datalist id="tipos-jub-f"><option>Jubilación ordinaria</option><option>Jubilación por edad avanzada</option><option>Jubilación por invalidez</option></datalist>
        <div class="dos"><label>Situación<input name="situacion" value="${esc(x.situacion)}" placeholder="Legajo completo, debe telex…"></label><label>Ubicación del legajo<input name="ubicacion_legajo" value="${esc(x.ubicacion_legajo)}"></label></div>
        <label>Observaciones<textarea name="observaciones" rows="3" maxlength="2000">${esc(x.observaciones)}</textarea></label>
      </details>
      ${botonesForm(a ? 'Guardar cambios' : 'Crear ficha')}
    </form>`, async d => {
    const fila = { ...d, legajo: soloDigitos(d.legajo), apellido_nombre: d.apellido_nombre.trim().toUpperCase() };
    ['fecha_nacimiento', 'fecha_ingreso', 'fecha_baja'].forEach(k => { fila[k] = fila[k] || null; });
    if (!a && pers.porLegajo.has(fila.legajo)) { toast(`Ya existe la ficha del legajo ${fila.legajo}`); return false; }
    const ok = await guardarPers(a ? sb.from('agentes').update(fila).eq('legajo', a.legajo) : sb.from('agentes').insert(fila), a ? 'Ficha actualizada' : 'Ficha creada');
    if (ok && !a) location.hash = `#/personal/agente/${fila.legajo}`;
    return ok;
  }, { clave: a ? `agente:editar:${a.legajo}` : `agente:nuevo:${legajoNuevo || ''}`, reabrir: () => formAgente(a, legajoNuevo) });
}

// ---------- registro de decretos ----------
function vDecretosReg() {
  const q = norm(pers.decQ);
  let lista = pers.decretos.slice().sort((a, b) => b.anio - a.anio || Number(b.numero) - Number(a.numero));
  if (q) {
    const m = pers.decQ.replace(/\s/g, '').match(/^(\d{1,6})\/(\d{2,4})$/);
    lista = m ? lista.filter(d => d.numero === m[1].replace(/^0+(?=\d)/, '') && d.anio === Number(anioCompleto(m[2])))
      : lista.filter(d => q.replace(/\b(LEGAJO|LEG|DNI)\b\.?/g, '').split(' ').filter(Boolean).every(p => d._busca.includes(p)));
  }
  if (pers.decQ.trim() && arch.busqueda.q !== pers.decQ) buscarTodo(pers.decQ);
  // Con una persona identificada, también entran los decretos del control que tienen su legajo.
  if (q && arch.busqueda.q === pers.decQ && arch.busqueda.personas?.length === 1) {
    const l = arch.busqueda.personas[0].legajo, estan = new Set(lista.map(d => d.id));
    if (l) lista = [...lista, ...pers.decretos.filter(d => d.legajos.includes(l) && !estan.has(d.id))];
  }
  return `${encabezadoPers('Decretos', '<button class="btn" data-a="nuevo-decreto">+ Cargar decreto</button>')}
    <input type="search" data-a="dec-q" value="${esc(pers.decQ)}" placeholder="Legajo, nombre, DNI o decreto (1859/25)" aria-label="Buscar en decretos y archivos" class="buscador">
    <p class="sub">Escribí un dato y apretá Enter. Busca en el control de decretos y adentro de los archivos subidos.</p>
    ${q ? `<section class="bloque">${htmlResultados()}</section>` : vSubirArchivos()}
    ${q && arch.subida && !arch.subida.fin ? '<p class="sub">La subida de archivos sigue en marcha.</p>' : ''}
    <h2>Control de decretos${q ? ` (${lista.length})` : ''}</h2>
    <p class="sub">Al cargar un decreto, se vincula solo a la ficha de cada legajo y se crean las novedades para el SAP.</p>
    ${lista.length ? `<div class="tabla-wrap"><table class="tabla">
      <thead><tr><th>Decreto</th><th>Fecha</th><th>Detalle</th><th>Legajos</th><th>Escaneado</th><th></th></tr></thead>
      <tbody>${lista.slice(0, 150).map(d => `<tr><td><b>${d.numero}/${d.anio}</b><br><small>${d.organismo}${d.tipo ? ' · ' + esc(NOV_TIPOS[d.tipo] || d.tipo) : ''}</small></td>
        <td>${d.fecha ? fechaTexto(d.fecha) : '—'}</td><td>${esc(d.texto)}</td>
        <td>${d.legajos.map(l => pers.porLegajo.has(l) ? `<a href="#/personal/agente/${l}">${l}</a>` : `<span title="Sin ficha">${l}</span>`).join(', ')}</td>
        <td>${celdaEscaneo({ decreto: d.numero, anio: d.anio })}</td>
        <td>${esDir() || d.creado_por === me().id ? `<button class="btn-peligro chico" data-a="borrar-decreto" data-id="${d.id}" aria-label="Eliminar">✕</button>` : ''}</td></tr>`).join('')}</tbody>
    </table></div>${lista.length > 150 ? `<p class="sub">Se muestran 150 de ${lista.length}. Buscá para filtrar.</p>` : ''}`
    : `<p class="vacio">${pers.decretos.length ? 'No hay decretos que coincidan.' : 'Todavía no hay decretos cargados.'}</p>`}`;
}
function formDecreto(legajo) {
  abrirModal(`
    <form class="form"><h2>Cargar decreto</h2>
      <label>Pegá el texto del decreto
        <textarea data-a="dec-texto" name="texto" rows="4" maxlength="4000" placeholder="Ej.: DESIGNASE EN LOS CARGOS QUE EN CADA CASO SE INDICAN (LEG. 2141 - LEG. 2223) Decreto 1876/25"></textarea>
        <small class="sub">Completa solo el número, el año, el tipo y los legajos. Revisalos antes de guardar.</small></label>
      <div class="tres">
        <label>N.º de decreto<input name="numero" required inputmode="numeric" pattern="[0-9]{1,6}"></label>
        <label>Año<input name="anio" required inputmode="numeric" pattern="[0-9]{4}" value="${new Date().getFullYear()}"></label>
        <label>Organismo<select name="organismo"><option value="MFV">MFV (Ejecutivo)</option><option value="HCD">HCD</option></select></label>
      </div>
      <div class="dos">
        <label>Tipo<select name="tipo"><option value="">—</option>${Object.entries(NOV_TIPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label>Fecha<input type="date" name="fecha"></label>
      </div>
      <label>Legajo(s)<input name="legajos" required value="${esc(legajo || '')}" placeholder="2141, 2223" inputmode="numeric"></label>
      <p class="sub" id="dec-detectado"></p>
      ${db.novedades ? '<label class="check"><input type="checkbox" name="crearNov" checked> Crear las novedades para cargar en el SAP</label>' : ''}
      ${botonesForm('Guardar decreto')}
    </form>`, async d => {
    const legajos = [...new Set(d.legajos.split(/\D+/).filter(Boolean))];
    if (!legajos.length) { toast('Escribí al menos un legajo'); return false; }
    const fila = { numero: soloDigitos(d.numero).replace(/^0+(?=\d)/, ''), anio: Number(d.anio), organismo: d.organismo, tipo: d.tipo, fecha: d.fecha || null, texto: d.texto.trim(), legajos, creado_por: me().id };
    const { error } = await sb.from('decretos').insert(fila);
    if (error) { toast(/duplicate key|unique/i.test(error.message) ? `El decreto ${fila.numero}/${fila.anio} (${fila.organismo}) ya está cargado.` : traducirError(error)); return false; }
    if (d.crearNov === 'on' && db.novedades && fila.tipo) {
      await sb.from('novedades').insert(legajos.map(l => ({ tipo: fila.tipo, legajo: l, decreto: `${fila.numero}/${String(fila.anio).slice(-2)}`, fecha: fila.fecha, origen: 'decreto', creado_por: me().id })));
      try { await recargar(); } catch (e) { /* se actualiza en el próximo refresco */ }
    }
    const sinFicha = legajos.filter(l => !pers.porLegajo.has(l));
    await cargarPersonal(true);
    toast(`Decreto ${fila.numero}/${fila.anio} guardado${d.crearNov === 'on' && fila.tipo ? ' y novedades creadas' : ''}${sinFicha.length ? `. Sin ficha: legajo ${sinFicha.join(', ')}` : ''}`);
    return true;
  }, { clave: `decreto:${legajo || 'nuevo'}`, reabrir: () => formDecreto(legajo) });
}

// ---------- próximos a jubilarse (reemplaza los padrones "AÑO 61", "AÑO 67"…) ----------
// Para cada agente activo calcula cuándo se jubila: si el padrón trae la fecha ("JUB. ORD. al 31/10/2027")
// usa esa; si no, la estima con nacimiento e ingreso. Después los agrupa por cuánto falta.
const PLAZOS = [
  ['ya', 'Ya reúne los requisitos', -Infinity, -1, 'plazo-ya'],
  ['15', 'En 15 días o menos', 0, 15, 'plazo-15'],
  ['30', 'Dentro de 1 mes', 16, 31, 'plazo-30'],
  ['60', 'Dentro de 2 meses', 32, 62, 'plazo-60'],
  ['180', 'Dentro de 6 meses', 63, 183, 'plazo-180'],
  ['365', 'Dentro de 1 año', 184, 366, 'plazo-365'],
];
const ESTADOS_JUB = [
  ['citado', 'Citado', t => /CITAD|CITACION/.test(t) && !/NO VINO|NO CONCURRIO/.test(t)],
  ['completo', 'Legajo completo', t => t.includes('LEGAJO COMPLETO')],
  ['telex', 'Debe telex', t => t.includes('TELEX')],
  ['falta', 'Falta documentación', t => /FALTA|DEBE/.test(t) && !t.includes('TELEX')],
  ['novino', 'No se presentó', t => /NO VINO|NO CONCURRIO|NO SE PRESENTO/.test(t)],
  ['notificado', 'Notificado', t => /NOTIFICADO/.test(t)],
];
function fechaJubilacion(a) {
  const t = norm(a.tipo_jubilacion);
  const m = t.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const iso = aISO(m[0]);
    if (iso) return { fecha: iso, tipo: /ORD/.test(t) ? 'Ordinaria' : /E\.?\s?A\b|EDAD AV|J\.E\.A/.test(t) ? 'Edad avanzada' : 'Jubilación', fuente: 'padrón' };
  }
  const e = estimarJubilacion(a.fecha_nacimiento, a.fecha_ingreso);
  if (!e || !e.primera) return null;
  return { fecha: e.primera === 'ordinaria' ? e.ordinaria : e.edadAvanzada, tipo: e.primera === 'ordinaria' ? 'Ordinaria' : 'Edad avanzada', fuente: 'estimada' };
}
const diasHasta = iso => Math.round((aFecha(iso) - aFecha(hoy())) / 86400000);
function proximos() {
  return pers.agentes.filter(a => a.estado === 'activo').map(a => {
    const j = fechaJubilacion(a);
    if (!j) return null;
    const dias = diasHasta(j.fecha), plazo = PLAZOS.find(p => dias >= p[2] && dias <= p[3]);
    return plazo ? { a, ...j, dias, plazo } : null;
  }).filter(Boolean).sort((x, y) => x.dias - y.dias);
}
const urgentesJub = () => (pers.cargado ? proximos().filter(p => p.dias <= 31) : []);
function alertaJubilaciones() {
  if (!usaPersonal()) return '';
  if (!pers.cargado) { if (!pers.cargando && !pers.error) cargarPersonal(); return ''; }
  const l = proximos(), ya = l.filter(p => p.dias < 0).length, mes = l.filter(p => p.dias >= 0 && p.dias <= 31).length;
  const sinCitar = l.filter(p => p.dias <= 62 && !ESTADOS_JUB.slice(0, 2).some(e => e[2](norm(p.a.situacion)))).length;   // ni citado ni con legajo completo
  if (!ya && !mes && !sinCitar) return '';
  const partes = [];
  if (ya) partes.push(`<b>${ya}</b> ya reúne${ya > 1 ? 'n' : ''} los requisitos`);
  if (mes) partes.push(`<b>${mes}</b> se jubila${mes > 1 ? 'n' : ''} en el próximo mes`);
  if (sinCitar) partes.push(`<b>${sinCitar}</b> sin citar con menos de 2 meses`);
  return `<p class="alerta-txt">Jubilaciones: ${partes.join(' · ')}. <a href="#/personal/jubilaciones">Ver</a></p>`;
}
function tarjetaProximo(p) {
  const a = p.a, t = norm(a.situacion);
  const estados = ESTADOS_JUB.filter(e => e[2](t));
  const falta = [];
  if (p.dias <= 62 && !estados.some(e => e[0] === 'citado' || e[0] === 'completo')) falta.push('Citar');
  if (estados.some(e => e[0] === 'telex')) falta.push('Pedir telex');
  if (estados.some(e => e[0] === 'falta')) falta.push('Completar documentación');
  const cuando = p.dias < 0 ? `cumplió hace ${-p.dias} día${p.dias === -1 ? '' : 's'}` : p.dias === 0 ? 'hoy' : `faltan ${p.dias} día${p.dias === 1 ? '' : 's'}`;
  const citado = estados.some(e => e[0] === 'citado'), notificado = /NOTIFICADO/.test(t);
  return `<article class="proximo ${p.plazo[4]}">
    <div class="proximo-top"><label class="check sel"><input type="checkbox" data-a="sel-citar" data-id="${a.legajo}" ${pers.selCitar.has(a.legajo) ? 'checked' : ''} aria-label="Elegir para citar"><a href="#/personal/agente/${a.legajo}"><b>${esc(a.apellido_nombre)}</b></a></label><span class="cuando">${fechaTexto(p.fecha)} · ${cuando}</span></div>
    <div class="meta"><span>Legajo ${a.legajo}</span>${a.sector ? `<span>${esc(a.sector)}</span>` : ''}<span>${p.tipo}${p.fuente === 'estimada' ? ' <small class="auto">(estimada)</small>' : ''}</span></div>
    <div class="chips">${estados.map(e => `<span class="chip est-${e[0]}">${e[1]}</span>`).join('')}${falta.map(f => `<span class="chip falta">Falta: ${f}</span>`).join('')}${!estados.length && !falta.length ? '<span class="chip">Sin novedades</span>' : ''}</div>
    <input class="en-linea" data-a="situacion" data-id="${a.legajo}" value="${esc(a.situacion)}" aria-label="Situación de ${esc(a.apellido_nombre)}" placeholder="Situación: citado el…, legajo completo, debe telex…">
    <div class="acciones"><button class="${citado ? 'btn-sec' : 'btn'} chico" data-a="citar-uno" data-id="${a.legajo}">${citado ? 'Citar de nuevo' : 'Citar'}</button>
      ${citado && !notificado ? `<button class="btn-sec chico" data-a="notificado" data-id="${a.legajo}">Volvió el talón: notificado</button>` : ''}</div>
  </article>`;
}
function vJubilaciones() {
  const modo = pers.jubModo || 'fecha';
  const tabs = `<div class="tabs"><button class="tab ${modo === 'fecha' ? 'act' : ''}" data-a="jub-modo" data-v="fecha">Por fecha de jubilación</button><button class="tab ${modo === 'anio' ? 'act' : ''}" data-a="jub-modo" data-v="anio">Por año de nacimiento</button></div>`;
  if (modo === 'fecha') {
    const l = proximos();
    const f = pers.plazoFiltro || 'todos';
    const grupos = PLAZOS.map(p => [p, l.filter(x => x.plazo[0] === p[0])]).filter(([, xs]) => xs.length);
    return `${encabezadoPers('Próximos a jubilarse')}${tabs}
      <p class="sub">Se arma solo con las fichas: usa la fecha del padrón si está, y si no la estima con nacimiento e ingreso. Muestra el próximo año. La situación se escribe en cada tarjeta y queda guardada.</p>
      <div class="barra-citar" id="barra-citar" ${pers.selCitar.size ? '' : 'hidden'}><span><b>${pers.selCitar.size}</b> elegidas</span><button class="btn" data-a="citar-sel">Citar a las elegidas</button></div>
      ${l.length ? `<div class="chips">
        <button class="chip-btn ${f === 'todos' ? 'act' : ''}" data-a="plazo-filtro" data-v="todos">Todos <span>${l.length}</span></button>
        ${grupos.map(([p, xs]) => `<button class="chip-btn ${p[4]} ${f === p[0] ? 'act' : ''}" data-a="plazo-filtro" data-v="${p[0]}">${p[1]} <span>${xs.length}</span></button>`).join('')}
      </div>
      ${grupos.filter(([p]) => f === 'todos' || f === p[0]).map(([p, xs]) => `<section class="bloque"><h2 class="${p[4]}-txt">${p[1]} (${xs.length})</h2><div class="proximos">${xs.map(tarjetaProximo).join('')}</div></section>`).join('')}`
      : '<p class="vacio">No hay agentes activos que se jubilen en el próximo año (o falta cargar nacimiento e ingreso en las fichas).</p>'}`;
  }
  const activos = pers.agentes.filter(a => a.estado === 'activo' && a.fecha_nacimiento);
  const anios = [...new Set(activos.map(a => Number(a.fecha_nacimiento.slice(0, 4))))].sort();
  const sugerido = new Date().getFullYear() - 60;
  const anio = Number(pers.anioNac) || (anios.includes(sugerido) ? sugerido : anios[0]);
  const delAnio = activos.filter(a => Number(a.fecha_nacimiento.slice(0, 4)) === anio);
  const g = GRUPOS_PADRON.find(x => x[0] === pers.filtroSit);
  const lista = delAnio.filter(a => !g || g[2](norm(a.situacion))).sort((a, b) => a.apellido_nombre.localeCompare(b.apellido_nombre));
  return `${encabezadoPers('Próximos a jubilarse')}${tabs}
    <p class="sub">Como los padrones por año, pero armado solo con las fichas.</p>
    ${anios.length ? `<div class="fila"><label>Nacidos en el año <select data-a="anio-nac">${anios.map(y => `<option ${y === anio ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <span class="sub">Cumplen 60 en ${anio + 60} y 65 en ${anio + 65}.</span></div>
    <div class="chips">
      <button class="chip-btn ${pers.filtroSit === 'todos' ? 'act' : ''}" data-a="filtro-sit" data-v="todos">Todos <span>${delAnio.length}</span></button>
      ${GRUPOS_PADRON.map(([k, t, fn]) => `<button class="chip-btn ${pers.filtroSit === k ? 'act' : ''}" data-a="filtro-sit" data-v="${k}">${t} <span>${delAnio.filter(a => fn(norm(a.situacion))).length}</span></button>`).join('')}
    </div>
    <div class="tabla-wrap"><table class="tabla chica">
      <thead><tr><th>Legajo</th><th>Apellido y nombre</th><th>Nacimiento</th><th>Ingreso</th><th>Sector</th><th>Jubilación</th><th>Situación</th></tr></thead>
      <tbody>${lista.map(a => {
        const j = fechaJubilacion(a);
        return `<tr><td><a href="#/personal/agente/${a.legajo}">${a.legajo}</a></td><td>${esc(a.apellido_nombre)}</td><td>${fechaTexto(a.fecha_nacimiento)}</td>
          <td>${a.fecha_ingreso ? fechaTexto(a.fecha_ingreso) : '—'}</td><td>${esc(a.sector)}</td><td>${j ? `${j.tipo} ${fechaTexto(j.fecha)}${j.fuente === 'estimada' ? ' <small class="auto">(est.)</small>' : ''}` : '—'}</td>
          <td><input class="en-linea" data-a="situacion" data-id="${a.legajo}" value="${esc(a.situacion)}" aria-label="Situación de ${esc(a.apellido_nombre)}" placeholder="Escribí y salí del campo"></td></tr>`;
      }).join('')}</tbody></table></div>` : '<p class="vacio">No hay agentes activos con fecha de nacimiento cargada.</p>'}`;
}

// ---------- importación de los Excel actuales ----------
// Reconoce las columnas por su título (LEGAJO, APELLIDO Y NOMBRE, F. NAC…), así sirve para los
// Excel de altas, los padrones por año y los de decretos sin tener que acomodarlos.
const COLUMNAS_AG = [
  ['legajo', ['LEGAJO', 'LEG', 'LEG.']],
  ['apellido_nombre', ['APELLIDO Y NOMBRE', 'NOMBRE Y APELLIDO', 'APELLIDO Y NOMBRES', 'NOMBRE', 'AGENTE']],
  ['dni', ['DNI', 'D.N.I.', 'DOCUMENTO']], ['cuil', ['CUIL', 'C.U.I.L.']],
  ['fecha_nacimiento', ['F. NAC', 'F.NAC', 'FECHA NAC', 'FECHA DE NACIMIENTO', 'NACIMIENTO', 'F. NACIMIENTO']],
  ['fecha_ingreso', ['F. INGRESO', 'F.INGRESO', 'FECHA INGRESO', 'FECHA DE INGRESO', 'INGRESO']],
  ['cargo', ['CARGO']], ['categoria', ['CATEGORIA', 'CAT']], ['sector', ['SECTOR', 'OFICINA', 'DEPENDENCIA']],
  ['telefono', ['TELEFONO', 'TEL', 'CELULAR']], ['tipo_jubilacion', ['TIPO DE JUBILACION', 'TIPO JUBILACION', 'JUBILACION']],
  ['aportes_nacionales', ['APORTES NAC', 'APORTES NACIONALES', 'APORTES']],
  ['situacion', ['SITUACION', 'OBSERVACIONES', 'OBSERVACION', 'ESTADO']], ['ubicacion_legajo', ['UBICACION', 'UBICACION DEL LEGAJO', 'BIBLIORATO']],
];
function mapearColumnas(cabecera) {
  const cab = cabecera.map(c => norm(c).replace(/\s+/g, ' '));
  const mapa = {};
  COLUMNAS_AG.forEach(([campo, nombres]) => {
    const i = cab.findIndex((h, j) => !Object.values(mapa).includes(j) && nombres.some(n => h === n));
    const i2 = i >= 0 ? i : cab.findIndex((h, j) => h && !Object.values(mapa).includes(j) && nombres.some(n => n.length > 3 && h.startsWith(n)));
    if (i2 >= 0) mapa[campo] = i2;
  });
  return mapa;
}
async function prepararImportacion(files) {
  const nuevos = new Map(), cambios = new Map(), decretos = new Map(), avisos = [];
  for (const f of files) {
    const libro = await leerLibro(f);
    for (const hoja of libro.SheetNames) {
      const filas = hojaAFilas(libro, hoja);
      const iDec = filas.findIndex(r => r.some(c => norm(c) === 'DECRETO'));
      const iLeg = filas.findIndex(r => r.some(c => norm(c) === 'LEGAJO'));
      if (iDec >= 0 && (iLeg < 0 || iDec <= iLeg)) {
        // Hoja de decretos (MFV / HCD)
        const cab = filas[iDec].map(norm), col = ns => cab.findIndex(h => ns.includes(h));
        const cAnio = col(['AÑO', 'ANO']), cDec = col(['DECRETO']), cDisp = col(['DISPOSICION', 'FECHA']), cObs = col(['OBSERVACIONES', 'OBSERVACION', 'DETALLE']);
        const org = /HCD/i.test(hoja) ? 'HCD' : 'MFV';
        filas.slice(iDec + 1).forEach(r => {
          const numero = soloDigitos(celdaTexto(r[cDec])).replace(/^0+(?=\d)/, ''), anio = Number(soloDigitos(celdaTexto(r[cAnio])));
          if (!numero || !(anio > 1900)) return;
          const texto = celdaTexto(r[cObs]), det = detectarNovedad(texto), clave = `${org}|${anio}|${numero}`;
          const prev = decretos.get(clave);
          if (prev) { prev.texto = `${prev.texto} · ${texto}`.slice(0, 4000); prev.legajos = [...new Set([...prev.legajos, ...det.legajos])]; return; }
          decretos.set(clave, { organismo: org, numero, anio, fecha: aISO(r[cDisp]), tipo: det.tipo, texto: texto.slice(0, 4000), legajos: det.legajos });
        });
        continue;
      }
      if (iLeg < 0) {
        if (filas.filter(r => r.some(c => celdaTexto(c))).length > 2) avisos.push(`${f.name} / ${hoja}: no encontré la columna LEGAJO ni DECRETO, así que esa hoja no se carga.`);
        continue;   // hojas vacías o de notas: se saltean sin avisar
      }
      const mapa = mapearColumnas(filas[iLeg]);
      if (mapa.apellido_nombre === undefined) { avisos.push(`${f.name} / ${hoja}: no encontré la columna del nombre.`); continue; }
      filas.slice(iLeg + 1).forEach(r => {
        const legajo = soloDigitos(celdaTexto(r[mapa.legajo])).replace(/^0+(?=\d)/, '');
        const nom = celdaTexto(r[mapa.apellido_nombre]);
        if (!legajo || legajo.length > 8 || !nom) return;     // títulos de sección ("JUNIO 2024"), filas vacías
        const dato = {};
        Object.entries(mapa).forEach(([campo, i]) => {
          if (campo === 'legajo') return;
          const v = campo.startsWith('fecha_') ? aISO(r[i]) : celdaTexto(r[i]);
          if (v) dato[campo] = campo === 'apellido_nombre' ? v.toUpperCase() : v;
        });
        const existente = pers.porLegajo.get(legajo) || nuevos.get(legajo) || cambios.get(legajo);
        if (!existente) { nuevos.set(legajo, { legajo, ...dato }); return; }
        // Solo completa lo que está vacío: nunca pisa lo que ya se cargó a mano.
        const agregado = {};
        Object.entries(dato).forEach(([k, v]) => { if (!existente[k]) agregado[k] = v; });
        if (!Object.keys(agregado).length) return;
        if (nuevos.has(legajo)) Object.assign(nuevos.get(legajo), agregado);
        else cambios.set(legajo, { ...(cambios.get(legajo) || {}), legajo, ...agregado });
      });
    }
  }
  const decNuevos = [...decretos.values()].filter(d => !pers.decretos.some(x => x.organismo === d.organismo && x.anio === d.anio && x.numero === d.numero));
  pers.importar = { archivos: files.map(f => f.name), nuevos: [...nuevos.values()], cambios: [...cambios.values()], decretos: decNuevos, repetidos: decretos.size - decNuevos.length, avisos };
}
function vImportar() {
  const p = pers.importar;
  return `${encabezadoPers('Importar Excel')}
    <p class="alerta-txt"><b>Antes de importar datos reales:</b> tiene que estar la autorización escrita del municipio para guardar datos de personal en el sistema.</p>
    <p class="sub">Abrí los Excel que usan hoy: altas, padrones por año ("AÑO 61"…) y control de decretos. El sistema reconoce las columnas por su título, te muestra qué va a cargar y recién después lo guarda. Si un legajo ya tiene ficha, solo completa los datos que falten: nunca pisa lo cargado.</p>
    <label class="archivo">Elegir Excel<input type="file" accept=".xlsx,.xls,.ods,.csv" multiple data-a="importar-archivos"></label>
    ${p ? `<section class="bloque"><h2>Vista previa</h2>
      <p class="sub">${p.archivos.map(esc).join(', ')}</p>
      <div class="resultado">
        <div><span>Fichas nuevas</span><b>${p.nuevos.length}</b></div>
        <div><span>Fichas existentes que se completan</span><b>${p.cambios.length}</b></div>
        <div><span>Decretos nuevos</span><b>${p.decretos.length}</b></div>
        ${p.repetidos ? `<div><span>Decretos que ya estaban (se saltean)</span><b>${p.repetidos}</b></div>` : ''}
      </div>
      ${p.avisos.length ? `<p class="alerta-txt">${p.avisos.map(esc).join('<br>')}</p>` : ''}
      ${p.nuevos.length ? `<details class="mas"><summary>▾ Ver las primeras fichas nuevas</summary><ul class="items">${p.nuevos.slice(0, 15).map(a => `<li>${a.legajo} · ${esc(a.apellido_nombre)}${a.fecha_nacimiento ? ' · nac. ' + fechaTexto(a.fecha_nacimiento) : ''}${a.fecha_ingreso ? ' · ingr. ' + fechaTexto(a.fecha_ingreso) : ''}</li>`).join('')}</ul></details>` : ''}
      <label class="check"><input type="checkbox" id="imp-confirmo"> Confirmo que el municipio autorizó guardar estos datos en el sistema</label>
      <div class="acciones"><button class="btn" data-a="importar-ok" ${p.nuevos.length + p.cambios.length + p.decretos.length ? '' : 'disabled'}>Importar</button><button class="btn-sec" data-a="importar-cancelar">Cancelar</button></div>
    </section>` : ''}`;
}
async function ejecutarImportacion(boton) {
  const p = pers.importar;
  if (!$('#imp-confirmo')?.checked) { toast('Tildá la confirmación de la autorización'); return; }
  boton.disabled = true;
  const tandas = (arr, n = 400) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
  try {
    for (const t of tandas(p.nuevos)) { const { error } = await sb.from('agentes').insert(t); if (error) throw error; }
    for (const c of p.cambios) { const { legajo, ...resto } = c; const { error } = await sb.from('agentes').update(resto).eq('legajo', legajo); if (error) throw error; }
    for (const t of tandas(p.decretos.map(d => ({ ...d, creado_por: me().id })))) { const { error } = await sb.from('decretos').insert(t); if (error) throw error; }
    toast(`Importado: ${p.nuevos.length} fichas nuevas, ${p.cambios.length} completadas, ${p.decretos.length} decretos`);
    pers.importar = null;
  } catch (e) { toast('Se cortó la importación: ' + traducirError(e) + '. Lo ya cargado quedó guardado; podés volver a importar.'); }
  await cargarPersonal(true);
}

// ---------- desde la ficha a las herramientas y de vuelta ----------
function calcularDesdeFicha(legajo) {
  const a = pers.porLegajo.get(legajo);
  herr.calc = nuevaCalc();
  Object.assign(herr.calc, { nombre: a.apellido_nombre, legajo, nac: a.fecha_nacimiento || '', ingreso: a.fecha_ingreso || '' });
  if (a.tipo_jubilacion) { herr.calc.tipo = a.tipo_jubilacion; herr.calc.tipoAuto = false; }
  if (a.reparticion === 'HCD') herr.calc.periodos[0].rep = REP_HCD;
  autocompletarCalc();
  location.hash = '#/herramientas/calculadora';
}
function certificarDesdeFicha(legajo) {
  const a = pers.porLegajo.get(legajo);
  herr.cert = nuevaCert();
  Object.assign(herr.cert, { nombre: a.apellido_nombre, dni: a.dni, legajo });
  const decs = decretosDe(legajo);
  if (decs.length) herr.cert.carrera = decs.map(d => ({ fecha: d.fecha ? fechaLargaTexto(d.fecha) : String(d.anio), texto: `${d.texto} (Dto. ${d.numero}/${String(d.anio).slice(-2)})` }));
  location.hash = '#/herramientas/certificacion';
}
// Botón "Guardar en la ficha" dentro de la calculadora y de la certificación.
function botonGuardarEnFicha(tipo) {
  if (!usaPersonal() || !pers.cargado) return '';
  const legajo = soloDigitos(tipo === 'calculo' ? herr.calc.legajo : herr.cert.legajo);
  if (!legajo) return '';
  const a = pers.porLegajo.get(legajo);
  return a ? `<button class="btn-sec" data-a="guardar-en-ficha" data-v="${tipo}">Guardar en la ficha de ${esc(a.apellido_nombre.split(',')[0])}</button>`
    : `<span class="sub">El legajo ${legajo} no tiene ficha.</span>`;
}
async function guardarEnFicha(tipo) {
  const legajo = soloDigitos(tipo === 'calculo' ? herr.calc.legajo : herr.cert.legajo);
  let titulo;
  if (tipo === 'calculo') {
    const r = calcular();
    titulo = `Cálculo de servicios: ${r.deducido ? ymdTexto(r.deducido) : '—'}${r.haber && !r.haber.error ? ` · ${String(r.haber.pct).replace('.', ',')}%` : ''}${herr.calc.cese ? ` · cese ${fechaTexto(herr.calc.cese)}` : ''}`;
  } else titulo = `Certificación de servicios (${herr.cert.anios.filter(a => a.anio).length} años) · emitida ${fechaTexto(herr.cert.emision)}`;
  if (tipo !== 'calculo') fijarIniciales();
  const datos = JSON.parse(JSON.stringify(tipo === 'calculo' ? herr.calc : herr.cert));
  const { error } = await sb.from('documentos').insert({ legajo, tipo, titulo, datos, creado_por: me().id });
  if (error) { toast(traducirError(error)); return; }
  await terminarHerr(tipo);
  delete pers.docs[legajo];
  toast('Guardado en la ficha');
}
async function abrirDocumento(id, legajo) {
  const d = (pers.docs[legajo] || []).find(x => x.id === id);
  if (!d) return;
  if (d.tipo === 'calculo') { herr.calc = { ...nuevaCalc(), ...d.datos }; location.hash = '#/herramientas/calculadora'; }
  else { herr.cert = { ...nuevaCert(), ...d.datos }; location.hash = '#/herramientas/certificacion'; }
}

// ---------- eventos ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const { a, id } = b.dataset;
  switch (a) {
    case 'nuevo-agente': formAgente(null, id); return;
    case 'editar-agente': formAgente(pers.porLegajo.get(id)); return;
    case 'abrir-ficha': if (!e.target.closest('a')) location.hash = `#/personal/agente/${id}`; return;
    case 'nuevo-decreto': formDecreto(id); return;
    case 'borrar-decreto':
      if (!confirm('¿Eliminar este decreto del control? (no borra las novedades que se crearon)')) return;
      await guardarPers(sb.from('decretos').delete().eq('id', id), 'Decreto eliminado'); return;
    case 'ver-decreto': pers.decQ = b.dataset.q; return;   // el link lleva a Decretos ya filtrado
    case 'filtro-sit': pers.filtroSit = b.dataset.v; render(); return;
    case 'jub-modo': pers.jubModo = b.dataset.v; render(); return;
    case 'plazo-filtro': pers.plazoFiltro = b.dataset.v; render(); return;
    case 'importar-ok': await ejecutarImportacion(b); return;
    case 'importar-cancelar': pers.importar = null; render(); return;
    case 'ficha-calcular': calcularDesdeFicha(id); return;
    case 'ficha-cese': herr.cese = { ...nuevoCese(), legajo: id }; ceseDesdeFicha(pers.porLegajo.get(id)); location.hash = '#/herramientas/cese'; return;
    case 'ficha-certificar': certificarDesdeFicha(id); return;
    case 'guardar-en-ficha': b.disabled = true; await guardarEnFicha(b.dataset.v); b.disabled = false; return;
    case 'abrir-doc': abrirDocumento(id, b.dataset.l); return;
    case 'borrar-doc':
      if (!confirm('¿Eliminar este documento de la ficha?')) return;
      { const { error } = await sb.from('documentos').delete().eq('id', id); if (error) toast(traducirError(error)); else { delete pers.docs[b.dataset.l]; render(); toast('Documento eliminado'); } }
      return;
    default:
  }
});
document.addEventListener('change', async e => {
  const el = e.target, a = el.dataset?.a;
  if (a === 'pers-q') { pers.q = el.value; render(); }
  else if (a === 'dec-q') { pers.decQ = el.value; render(); }
  else if (a === 'anio-nac') { pers.anioNac = el.value; render(); }
  else if (a === 'situacion') {
    const ag = pers.porLegajo.get(el.dataset.id);
    if (!ag || ag.situacion === el.value) return;
    const { error } = await sb.from('agentes').update({ situacion: el.value.trim() }).eq('legajo', ag.legajo);
    if (error) { toast(traducirError(error)); el.value = ag.situacion; return; }
    ag.situacion = el.value.trim(); toast(`Situación de ${ag.apellido_nombre.split(',')[0]} guardada`);
    if ((pers.jubModo || 'fecha') === 'fecha' && ruta().startsWith('personal/jubilaciones')) render();
  } else if (a === 'importar-archivos') {
    if (!el.files.length) return;
    toast('Leyendo los Excel…');
    try { await prepararImportacion([...el.files]); } catch (err) { toast(err.message || 'No se pudo leer el archivo'); }
    render();
  } else if (el.dataset?.h === 'cese' && el.dataset.k === 'legajo') {
    if (!pers.cargado) await cargarPersonal();
    const ag = pers.porLegajo.get(soloDigitos(el.value));
    if (ag) { ceseDesdeFicha(ag); render(); revisarHerramientas(); toast('Datos traídos de la ficha'); }
  } else if (el.dataset?.h === 'calc' && el.dataset.k === 'legajo') {
    // En la calculadora: si el legajo tiene ficha, completa nombre, nacimiento e ingreso solos.
    const ag = pers.porLegajo.get(soloDigitos(el.value));
    if (!ag) return;
    const c = herr.calc;
    if (!c.nombre) c.nombre = ag.apellido_nombre;
    if (!c.nac) c.nac = ag.fecha_nacimiento || '';
    if (!c.ingreso) c.ingreso = ag.fecha_ingreso || '';
    autocompletarCalc(); render(); toast('Datos traídos de la ficha');
  }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.classList?.contains('bg-input')) {
    if (!pers.cargado) cargarPersonal().then(() => { const i = document.querySelector('.bg-input:focus') || el; pintarResultadosGlobal(i.value, i); });
    pintarResultadosGlobal(el.value, el);
  } else if (el.dataset?.a === 'dec-texto') {
    const f = el.form, d = detectarNovedad(el.value), avisos = [];
    const m = norm(el.value).match(/(?:DECRETO|DTO|DCTO)\.?\s*(?:N[°º]?\s*)?(\d{1,6})(?:\/(\d{2,4}))?/);
    if (m) { f.numero.value = m[1].replace(/^0+(?=\d)/, ''); avisos.push(`decreto ${m[1]}`); if (m[2]) { f.anio.value = anioCompleto(m[2]); avisos.push(`año ${f.anio.value}`); } }
    if (/HCD|CONCEJO/.test(norm(el.value))) f.organismo.value = 'HCD';
    if (d.tipo) { f.tipo.value = d.tipo; avisos.push(NOV_TIPOS[d.tipo]); }
    if (d.legajos.length) { f.legajos.value = d.legajos.join(', '); avisos.push(`${d.legajos.length} legajo${d.legajos.length > 1 ? 's' : ''}`); }
    $('#dec-detectado').textContent = avisos.length ? `Completado automáticamente: ${avisos.join(' · ')}.` : '';
  }
});
document.addEventListener('keydown', e => {
  if (!e.target.classList?.contains('bg-input')) return;
  if (e.key === 'Enter') { const p = e.target.nextElementSibling.querySelector('a'); if (p) { e.preventDefault(); p.click(); } }
  if (e.key === 'Escape') { e.target.value = ''; pintarResultadosGlobal('', e.target); }
});
document.addEventListener('focusin', e => { if (e.target.classList?.contains('bg-input') && usaPersonal() && !pers.cargado && !pers.cargando) cargarPersonal(); });
document.addEventListener('click', e => { if (!e.target.closest('.buscador-global')) document.querySelectorAll('.buscador-res').forEach(c => { c.hidden = true; }); });

// =====================================================================
// Citaciones a jubilarse
// =====================================================================
const OFICINA = {
  dependencia: 'Dirección General de Delegación Previsional',
  lugar: 'Oficina de Delegación Previsional',
  horario: 'de lunes a viernes de 8 a 14 h',
  telefono: '4237-1601 (internos 2284 / 2352)',
};
const DOC_CITACION = [
  'DNI.',
  'Telex de las 4 pantallas de ANSES (actualizado).',
  'Si trabajó en otros lugares de la Provincia de Buenos Aires: certificaciones de servicios, certificado de trabajo o documentación que acredite los años aportados.',
];
const MESES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const fechaCita = iso => { const d = aFecha(iso); return `${DIAS_SEMANA[d.getDay()]} ${d.getDate()} de ${MESES_LARGO[d.getMonth()]}`; };
const fechaCarta = iso => { const d = aFecha(iso); return `${d.getDate()} de ${MESES_LARGO[d.getMonth()]} de ${d.getFullYear()}`; };
function proximoHabil() { const d = new Date(); do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6); return ymd(d); }
const enLugar = l => `en ${/^(oficina|sede|direcci|sala|mesa)/i.test(l) ? 'la ' : ''}${l}`;
const sumarMinutos = (hhmm, min) => { const [h, m] = hhmm.split(':').map(Number), t = h * 60 + m + min; return `${z(Math.floor(t / 60) % 24)}:${z(t % 60)}`; };

pers.selCitar = new Set();
function formCitacion(legajos) {
  const agentes = legajos.map(l => pers.porLegajo.get(l)).filter(Boolean)
    .sort((a, b) => (a.sector || '').localeCompare(b.sector || '') || a.apellido_nombre.localeCompare(b.apellido_nombre));
  if (!agentes.length) return;
  abrirModal(`
    <form class="form"><h2>Citar a ${agentes.length === 1 ? esc(agentes[0].apellido_nombre) : `${agentes.length} personas`}</h2>
      <div class="tres">
        <label>Día<input type="date" name="fecha" required value="${proximoHabil()}" min="${hoy()}"></label>
        <label>Hora${agentes.length > 1 ? ' de la primera' : ''}<input type="time" name="hora" required value="09:00" min="08:00" max="13:30"></label>
        ${agentes.length > 1 ? `<label>Cada cuántos minutos<select name="intervalo"><option value="0">Todos a la misma hora</option><option value="15">15</option><option value="20" selected>20</option><option value="30">30</option></select></label>` : '<input type="hidden" name="intervalo" value="0">'}
      </div>
      <label>Lugar<input name="lugar" required value="${esc(OFICINA.lugar)}"></label>
      <p class="sub" id="cita-horarios"></p>
      <p class="sub">Se genera una carta por persona con su talón de notificación, ordenadas por sector, y una hoja de entrega por sector para firmar el recibido. En cada ficha queda anotado "Citado para…".</p>
      ${botonesForm('Generar citaciones')}
    </form>`, async d => {
    const citas = agentes.map((a, i) => ({ a, fecha: d.fecha, hora: sumarMinutos(d.hora, i * Number(d.intervalo || 0)), lugar: d.lugar.trim() }));
    const tarde = citas.filter(c => c.hora > '13:45');
    if (tarde.length && !confirm(`${tarde.length} citación${tarde.length > 1 ? 'es quedan' : ' queda'} después de las 13:45 y la oficina atiende hasta las 14 h. ¿Seguir igual?`)) return false;
    imprimirCitaciones(citas);
    // Anota la citación en cada ficha, sin perder lo que ya decía la situación.
    for (const c of citas) {
      const previa = c.a.situacion.replace(/\s*·?\s*CITADO PARA EL [^·]*/i, '').trim();
      const situacion = `CITADO PARA EL ${fechaTexto(c.fecha)} ${c.hora}${previa ? ' · ' + previa : ''}`;
      const { error } = await sb.from('agentes').update({ situacion }).eq('legajo', c.a.legajo);
      if (!error) c.a.situacion = situacion;
    }
    pers.selCitar.clear();
    render();
    mostrarAvisosCitacion(citas);
    return true;
  });
  const actualizar = () => {
    const f = $('#modal form'); if (!f) return;
    const n = Number(f.intervalo?.value || 0), h = f.hora.value || '09:00';
    $('#cita-horarios').textContent = agentes.length > 1 && n ? `Horarios: de ${h} a ${sumarMinutos(h, (agentes.length - 1) * n)}.` : '';
  };
  $('#modal form').addEventListener('input', actualizar); actualizar();
}

// Formato de nota oficial tradicional: Arial negra, membrete centrado, sin colores ni recuadros decorativos.
const DOC_CSS = `
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, "Liberation Sans", Helvetica, sans-serif; font-size: 11pt; color: #000; line-height: 1.5; }
  .hoja { width: 210mm; height: 297mm; overflow: hidden; position: relative; padding: 13mm 22mm 12mm 25mm; display: flex; flex-direction: column; page-break-after: always; }
  .hoja:last-child { page-break-after: auto; }
  .franja { position: absolute; top: 0; left: 0; width: 210mm; height: 8.6mm; display: block; }
  .membrete { text-align: center; padding-bottom: 5px; border-bottom: 1px solid #000; }
  .membrete .logos { display: block; width: 178mm; margin: 0 auto 0 -7mm; }
  .membrete .dir { font-size: 11pt; font-weight: bold; margin-top: 2px; }
  .membrete .of { font-size: 8.5pt; margin-top: 1px; }
  .lugar-fecha { text-align: right; margin: 22px 0 18px; }
  .ref { margin: 0 0 16px; }
  .destinatario { margin-bottom: 16px; }
  p { margin: 0 0 10px; text-align: justify; }
  .sangria { text-indent: 1.25cm; }
  ol.docs { margin: 0 0 10px 1.25cm; padding-left: 1.5em; }
  ol.docs li { margin: 2px 0; }
  .firma { margin: auto 0 0 auto; width: 70mm; text-align: center; padding-top: 22mm; font-size: 10pt; }
  .firma div { border-top: 1px solid #000; padding-top: 3px; }
  .talon { margin-top: 10mm; font-size: 10pt; }
  .talon .corte { text-align: center; font-size: 8pt; letter-spacing: 1px; border-top: 1px dashed #000; padding-top: 3px; margin-bottom: 8px; }
  .talon .lineas { display: grid; grid-template-columns: 1fr 1fr; gap: 10mm 14mm; margin-top: 10mm; }
  .talon .lineas div { border-top: 1px solid #000; padding-top: 2px; font-size: 9pt; }
  h1 { font-size: 12pt; font-weight: bold; text-align: center; text-decoration: underline; margin: 22px 0 16px; }
  table.entrega { width: 100%; border-collapse: collapse; font-size: 10pt; }
  table.entrega th, table.entrega td { border: 1px solid #000; padding: 4px 6px; text-align: left; }
  table.entrega th { font-weight: bold; }
  table.entrega td { height: 13mm; vertical-align: middle; }
  .pie-firmas { margin-top: auto; display: grid; grid-template-columns: 1fr 1fr; gap: 20mm; padding-top: 30mm; font-size: 10pt; text-align: center; }
  .pie-firmas div { border-top: 1px solid #000; padding-top: 3px; }`;
// Membrete oficial: el mismo de la plantilla de certificación de servicios de la oficina
// (franja superior, escudo a la izquierda y logo de la Municipalidad a la derecha).
function membrete() {
  const base = location.origin + location.pathname.replace(/[^/]*$/, '');
  return `<img class="franja" src="${base}icons/membrete-franja.jpg" alt="">
    <div class="membrete"><img class="logos" src="${base}icons/membrete-municipio.jpg" alt="Municipalidad de Florencio Varela">
    <div class="dir">${OFICINA.dependencia}</div>
    <div class="of">${OFICINA.lugar} – Tel. ${OFICINA.telefono} – Atención ${OFICINA.horario}</div></div>`;
}
function cartaCitacion(c) {
  const a = c.a, j = fechaJubilacion(a), num = `CIT-${c.fecha.slice(0, 4)}-${a.legajo}`;
  const tipo = j ? (j.tipo === 'Ordinaria' ? 'jubilación ordinaria' : j.tipo === 'Edad avanzada' ? 'jubilación por edad avanzada' : 'jubilación') : 'jubilación';
  const reune = j ? (j.fecha < hoy() ? `, por reunir los requisitos de edad y servicios desde el ${fechaTexto(j.fecha)}` : `, por reunir los requisitos de edad y servicios a partir del ${fechaTexto(j.fecha)}`) : '';
  return `<section class="hoja">
    ${membrete()}
    <p class="lugar-fecha">Florencio Varela, ${fechaCarta(hoy())}.</p>
    <p class="ref"><b>Ref.:</b> Citación N.º ${num} – Inicio de trámite jubilatorio.</p>
    <p class="destinatario">Agente: <b>${esc(a.apellido_nombre)}</b><br>Legajo N.º ${a.legajo}${a.sector ? `<br>${esc(a.sector)}` : ''}<br><u>S / D</u></p>
    <p class="sangria">Por la presente se le cita a concurrir a esta Dirección General el día <b>${fechaCita(c.fecha)} de ${c.fecha.slice(0, 4)}, a las ${c.hora} horas</b>, ${esc(enLugar(c.lugar))}, a fin de iniciar los trámites de su ${tipo} ante el Instituto de Previsión Social de la Provincia de Buenos Aires${reune}.</p>
    <p class="sangria">Deberá presentarse con la siguiente documentación:</p>
    <ol class="docs" type="a">${DOC_CITACION.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
    <p class="sangria">Para cualquier consulta podrá comunicarse al teléfono ${OFICINA.telefono}, ${OFICINA.horario}.</p>
    <p class="sangria">Sin otro particular, saludo a usted atentamente.</p>
    <div class="firma"><div>Firma y sello<br>${OFICINA.dependencia}</div></div>
    <div class="talon"><div class="corte">RECORTAR Y DEVOLVER FIRMADO</div>
      <b>Constancia de notificación.</b> Me notifico de la Citación N.º ${num} para el día ${fechaTexto(c.fecha)} a las ${c.hora} horas. Legajo N.º ${a.legajo}.
      <div class="lineas"><div>Firma</div><div>Aclaración y DNI</div><div>Fecha</div><div>Recibió (Delegación Previsional)</div></div></div>
  </section>`;
}
function hojaEntrega(sector, citas) {
  return `<section class="hoja">
    ${membrete()}
    <p class="lugar-fecha">Florencio Varela, ${fechaCarta(hoy())}.</p>
    <h1>CONSTANCIA DE ENTREGA DE CITACIONES</h1>
    <p>Sector: <b>${esc(sector || 'Sin sector informado')}</b> – Cantidad: ${citas.length}.</p>
    <table class="entrega"><thead><tr><th>Legajo</th><th>Apellido y nombre</th><th>Citado para</th><th>Firma</th><th>Aclaración</th><th>Fecha</th></tr></thead>
      <tbody>${citas.map(c => `<tr><td>${c.a.legajo}</td><td>${esc(c.a.apellido_nombre)}</td><td>${fechaTexto(c.fecha)} ${c.hora} h</td><td></td><td></td><td></td></tr>`).join('')}</tbody></table>
    <div class="pie-firmas"><div>Entregó<br>Delegación Previsional</div><div>Recibió<br>Responsable del sector</div></div>
  </section>`;
}
function imprimirCitaciones(citas) {
  const porSector = new Map();
  citas.forEach(c => { const s = c.a.sector || ''; if (!porSector.has(s)) porSector.set(s, []); porSector.get(s).push(c); });
  const paginas = citas.map(c => cartaCitacion(c)).join('') +
    (citas.length > 1 ? [...porSector].map(([s, cs]) => hojaEntrega(s, cs)).join('') : '');
  const w = window.open('', '_blank');
  if (!w) { toast('El navegador bloqueó la ventana. Permití las ventanas emergentes para esta página.'); return; }
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Citaciones ${fechaTexto(citas[0].fecha)}</title>
    <style>${DOC_CSS}</style></head><body>${paginas}<script>window.onload = () => setTimeout(() => window.print(), 200)<\/script></body></html>`);
  w.document.close();
}

// Mensaje de recordatorio por WhatsApp (no reemplaza la carta).
function textoWhatsApp(c) {
  const nom = c.a.apellido_nombre.split(',')[1]?.trim().split(' ')[0] || c.a.apellido_nombre;
  const n = nom.charAt(0) + nom.slice(1).toLowerCase();
  return `Hola ${n}, te escribimos de la ${OFICINA.dependencia} de la Municipalidad de Florencio Varela. Te citamos el ${fechaCita(c.fecha)} a las ${c.hora} h ${enLugar(c.lugar)} para iniciar tu trámite de jubilación. Traé: DNI; telex de las 4 pantallas de ANSES (actualizado); y si trabajaste en otros lugares de la Provincia, certificaciones de servicios o documentación que acredite los años aportados. Consultas: ${OFICINA.telefono}, ${OFICINA.horario}.`;
}
function numeroWhatsApp(tel) {
  let d = soloDigitos(tel).replace(/^0/, '');
  if (d.startsWith('54')) return d.startsWith('549') ? d : '549' + d.slice(2);
  if (d.length === 8) return '54911' + d;                       // número local del AMBA sin característica
  if (d.length === 10) return '549' + d;                         // característica + número
  if (d.length === 12 && d.slice(2, 4) === '15') return '549' + d.slice(0, 2) + d.slice(4);   // 11 15 xxxx xxxx
  return '';
}
function mostrarAvisosCitacion(citas) {
  setTimeout(() => {
    const d = $('#modal');
    d.innerHTML = `<div class="form"><h2>Citaciones generadas</h2>
      <p class="sub">Se abrió una ventana con las cartas para imprimir${citas.length > 1 ? ' y las hojas de entrega por sector' : ''}. Si querés, mandá además un recordatorio por WhatsApp.</p>
      <div class="tabla-wrap"><table class="tabla chica"><thead><tr><th>Agente</th><th>Citado para</th><th>Recordatorio</th></tr></thead><tbody>
      ${citas.map((c, i) => { const n = numeroWhatsApp(c.a.telefono); return `<tr><td>${esc(c.a.apellido_nombre)}<br><small>Legajo ${c.a.legajo}</small></td><td>${fechaTexto(c.fecha)} ${c.hora} h</td>
        <td>${n ? `<a class="btn-sec chico" href="https://wa.me/${n}?text=${encodeURIComponent(textoWhatsApp(c))}" target="_blank" rel="noopener">WhatsApp</a>` : '<small class="sub">Sin teléfono</small>'}
        <button class="btn-sec chico" data-a="copiar-wa" data-i="${i}">Copiar mensaje</button></td></tr>`; }).join('')}
      </tbody></table></div>
      <div class="acciones fin"><button class="btn" data-a="cerrar">Listo</button></div></div>`;
    d._citas = citas;
    d.showModal();
  }, 50);
}

// Al volver el talón firmado: "Notificado el …".
async function marcarNotificado(legajo) {
  const a = pers.porLegajo.get(legajo);
  if (!a) return;
  const situacion = `${a.situacion.replace(/\s*·?\s*NOTIFICADO EL [^·]*/i, '').trim()} · NOTIFICADO EL ${fechaTexto(hoy())}`.replace(/^ · /, '');
  const { error } = await sb.from('agentes').update({ situacion }).eq('legajo', legajo);
  if (error) { toast(traducirError(error)); return; }
  a.situacion = situacion; render(); toast('Marcado como notificado');
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const { a } = b.dataset;
  if (a === 'citar-uno') formCitacion([b.dataset.id]);
  else if (a === 'citar-sel') formCitacion([...pers.selCitar]);
  else if (a === 'notificado') marcarNotificado(b.dataset.id);
  else if (a === 'copiar-wa') {
    const c = $('#modal')._citas?.[Number(b.dataset.i)];
    if (!c) return;
    try { await navigator.clipboard.writeText(textoWhatsApp(c)); toast('Mensaje copiado'); }
    catch (err) { prompt('Copiá el mensaje:', textoWhatsApp(c)); }
  }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset?.a !== 'sel-citar') return;
  el.checked ? pers.selCitar.add(el.dataset.id) : pers.selCitar.delete(el.dataset.id);
  const barra = $('#barra-citar');
  if (barra) { barra.hidden = !pers.selCitar.size; barra.querySelector('b').textContent = pers.selCitar.size; }
});
