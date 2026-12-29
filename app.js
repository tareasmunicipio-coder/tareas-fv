'use strict';
/* Tareas FV — Dirección General de Delegación Previsional.
   Los datos se guardan en Supabase. Lo que cada persona puede ver y editar
   lo deciden las reglas de la base (supabase/esquema.sql); la web solo
   muestra u oculta botones para que sea cómodo. */

const sb = window.supabase.createClient(window.FV_CONFIG.url, window.FV_CONFIG.key);

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const z = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
const hoy = () => ymd(new Date());
const masDias = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const aFecha = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fechaCorta = s => {
  if (s === hoy()) return 'Hoy';
  if (s === masDias(1)) return 'Mañana';
  if (s === masDias(-1)) return 'Ayer';
  return aFecha(s).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
};
const fechaLarga = d => d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
const fechaHora = iso => new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const iniciales = n => String(n || '?').split(' ').filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join('');

const ESTADOS = { pendiente: 'Pendiente', en_curso: 'En curso', hecha: 'Realizada' };
const PRIOS = { alta: 'Alta', media: 'Media', baja: 'Baja' };
const ORDEN_PRIO = { alta: 0, media: 1, baja: 2 };
const ROLES = { direccion: 'Dirección', asigna: 'Asigna tareas', integrante: 'Integrante', soporte: 'Soporte' };
const TIPOS = {
  general: 'General', jubilacion: 'Jubilación', pension: 'Pensión', negativa: 'Negativa IPS',
  alta_sap: 'Alta SAP', baja_sap: 'Baja SAP', movimiento_sap: 'Movimiento SAP', decreto: 'Decreto',
  certificacion: 'Certificación de servicios',
};
const NOV_TIPOS = {
  alta: 'Alta / designación', baja_jubilacion: 'Baja por jubilación', baja_renuncia: 'Baja por renuncia', baja_cesantia: 'Baja por cesantía',
  baja_fallecimiento: 'Baja por fallecimiento', baja_otra: 'Baja (otra)', cambio_categoria: 'Cambio de categoría', cambio_sector: 'Cambio de sector',
  cambio_planta: 'Cambio de planta (temporario a permanente)', reubicacion: 'Reubicación', licencia: 'Licencia', otra: 'Otra',
};
const NOV_ORIGEN = { rrhh: 'Secretaría de RRHH', decreto: 'Decreto', otro: 'Otro' };
const NOV_DIAS_ALERTA = 7;   // pendientes de cargar en el SAP con más días que esto se marcan en rojo

// ---------- estado ----------
let sesion = null;       // sesión de Supabase
let db = vacio();        // datos visibles para esta persona
let cargando = true;
const ui = { tab: 'hoy', filtroPersona: 'todas', error: '', abiertos: {} };
// Secciones del menú con opciones que se despliegan debajo.
// En el celular, el menú de abajo muestra estas secciones y el resto va en "Más".
const MOVIL_PRINCIPALES = ['inicio', 'personal', 'tareas', 'novedades'];
const SUBMENUS = {
  personal: { get tabs() { return PERS_TABS; }, actual: () => pers.tab },
  herramientas: { get tabs() { return HERR_TABS; }, actual: () => herr.tab },
};

// Si no se tocó la flechita, se despliega sola al estar en una de sus opciones.
const subAbierta = (id, adentro) => ui.abiertos[`hijas-${id}`] ?? adentro;

function vacio() { return { users: [], tareas: [], notas: [], checklists: [], novedades: [], borradores: null, ajustes: null }; }

const me = () => db.users.find(u => u.id === sesion?.user?.id);
const rol = () => me()?.rol;
const esDir = () => rol() === 'direccion';
const veTodo = () => rol() === 'direccion' || rol() === 'soporte';
const puedeAsignar = () => rol() === 'direccion' || rol() === 'asigna';
const esGestor = () => veTodo() || puedeAsignar();
const nombre = id => id === 'todos' ? 'Todo el equipo' : (db.users.find(u => u.id === id)?.nombre ?? 'Sin asignar');
const activos = () => db.users.filter(u => u.activo);
const equipo = () => activos().filter(u => u.rol !== 'soporte');          // quienes pueden recibir tareas
const puedeEditar = x => esDir() || x.creadoPor === me()?.id;
const usaHerramientas = () => ['direccion', 'asigna', 'integrante'].includes(rol());   // calculadora, decretos, certificación, padrones

// ---------- datos (Supabase) ----------
async function recargar() {
  const [p, t, n, l, c, i] = await Promise.all([
    sb.from('perfiles').select('*').order('nombre'),
    sb.from('tareas').select('*'),
    sb.from('notas').select('*'),
    sb.from('notas_leidas').select('*'),
    sb.from('checklists').select('*'),
    sb.from('checklist_items').select('*'),
  ]);
  const err = [p, t, n, l, c, i].find(r => r.error);
  if (err) throw err.error;
  // Novedades va aparte: si la tabla todavía no se creó (novedades.sql), el resto sigue andando.
  // Lo mismo con borradores y ajustes (borradores-y-registro.sql).
  const [nov, bor, aju] = await Promise.all([sb.from('novedades').select('*'), sb.from('borradores').select('*'), sb.from('ajustes').select('*')]);
  const leidas = l.data || [];
  db = {
    users: (p.data || []).map(u => ({ id: u.id, nombre: u.nombre, email: u.email, cargo: u.cargo, rol: u.rol, activo: u.activo, debeCambiarClave: u.debe_cambiar_clave })),
    tareas: (t.data || []).map(x => ({
      id: x.id, titulo: x.titulo, descripcion: x.descripcion, tipo: x.tipo, asignadoA: x.asignado_a, creadoPor: x.creado_por,
      fecha: x.fecha, prioridad: x.prioridad, estado: x.estado, creadoEn: x.creado_en, completadoEn: x.completado_en, completadoPor: x.completado_por,
    })),
    notas: (n.data || []).map(x => ({
      id: x.id, tipo: x.tipo, titulo: x.titulo, texto: x.texto, para: x.para ?? 'todos', creadoPor: x.creado_por, creadoEn: x.creado_en,
      leidaPor: leidas.filter(r => r.nota_id === x.id).map(r => r.usuario_id),
    })),
    checklists: (c.data || []).map(x => ({
      id: x.id, titulo: x.titulo, para: x.para ?? 'todos', creadoPor: x.creado_por, creadoEn: x.creado_en,
      items: (i.data || []).filter(it => it.checklist_id === x.id).sort((a, b) => a.orden - b.orden)
        .map(it => ({ id: it.id, texto: it.texto, hecho: it.hecho, hechoPor: it.hecho_por })),
    })),
    novedades: nov.error ? null : (nov.data || []).map(x => ({
      id: x.id, tipo: x.tipo, legajo: x.legajo, decreto: x.decreto, fecha: x.fecha, origen: x.origen, observacion: x.observacion,
      responsable: x.responsable, estado: x.estado, cargadaPor: x.cargada_por, cargadaEn: x.cargada_en, creadoPor: x.creado_por, creadoEn: x.creado_en,
    })),
    borradores: bor.error ? null : (bor.data || []).map(x => ({ clave: x.clave, datos: x.datos, actualizadoEn: x.actualizado_en })),
    ajustes: aju.error ? null : Object.fromEntries((aju.data || []).map(x => [x.clave, x.valor])),
  };
}

// Ejecuta una operación en la base; si falla avisa, y si sale bien recarga los datos.
async function guardar(op, okMsg) {
  const { error } = await op;
  if (error) { toast(traducirError(error)); return false; }
  try { await recargar(); } catch (e) { toast(traducirError(e)); }
  render();
  if (okMsg) toast(okMsg);
  return true;
}

function traducirError(e) {
  const m = String(e?.message || e || '');
  if (/Invalid login credentials/i.test(m)) return 'Mail o contraseña incorrectos.';
  if (/Password should be at least/i.test(m)) return 'La contraseña tiene que tener al menos 8 caracteres.';
  if (/different from the old/i.test(m)) return 'La contraseña nueva tiene que ser distinta de la anterior.';
  if (/row-level security|permission denied/i.test(m)) return 'No tenés permiso para hacer eso.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No hay conexión. Revisá internet y probá de nuevo.';
  return 'Algo salió mal: ' + m;
}

// ---------- selección de lo que se muestra ----------
function tareasVisibles(conFiltro = true) {
  const yo = me()?.id;
  if (!esGestor()) return db.tareas.filter(t => t.asignadoA === yo);
  if (!conFiltro) return veTodo() ? db.tareas : db.tareas.filter(t => t.asignadoA === yo);
  const f = ui.filtroPersona;
  if (f === 'todas') return db.tareas;
  if (f === 'mias') return db.tareas.filter(t => t.asignadoA === yo);
  if (f === 'asignadas') return db.tareas.filter(t => t.creadoPor === yo);
  return db.tareas.filter(t => t.asignadoA === f);
}
function grupos(ts) {
  const h = hoy(), m = masDias(1), abiertas = ts.filter(t => t.estado !== 'hecha');
  return {
    hoy: abiertas.filter(t => t.fecha === h),
    manana: abiertas.filter(t => t.fecha === m),
    proximas: abiertas.filter(t => t.fecha > m),
    vencidas: abiertas.filter(t => t.fecha < h),
    hechas: ts.filter(t => t.estado === 'hecha'),
  };
}
const notasVisibles = () => db.notas.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
const esLectorDe = n => n.creadoPor !== me()?.id && (n.para === 'todos' || n.para === me()?.id);
const noLeida = n => esLectorDe(n) && !n.leidaPor.includes(me()?.id);
const lectoresEsperados = n => n.para === 'todos' ? equipo().filter(u => u.id !== n.creadoPor).map(u => u.id) : [n.para];
const ruta = () => location.hash.replace(/^#\/?/, '') || 'inicio';

// ---------- vistas ----------
function render() {
  const app = $('#app');
  if (cargando) { app.className = ''; app.innerHTML = '<div class="login"><div class="login-card"><p class="sub">Cargando…</p></div></div>'; return; }
  if (!sesion) { app.className = ''; app.innerHTML = vLogin(); return; }
  if (!me() || !me().activo) { app.className = ''; app.innerHTML = vSinPerfil(); return; }
  if (me().debeCambiarClave) { app.className = ''; app.innerHTML = vClaveNueva(true); return; }
  let [r, sub, arg] = ruta().split('/');
  if (r === 'herramientas' && HERR_TABS.some(([id]) => id === sub)) herr.tab = sub;
  if (r === 'personal') pers.tab = sub === 'agente' ? 'agentes' : (PERS_TABS.some(([id]) => id === sub) ? sub : 'agentes');
  const vistas = { inicio: vInicio, tareas: vTareas, notas: vNotas, checklists: vChecklists, novedades: vNovedades, equipo: vEquipo, registro: vRegistro, herramientas: vHerramientas, personal: () => vPersonal(sub, arg) };
  if (!vistas[r] || ((r === 'equipo' || r === 'registro') && !veTodo()) || (r === 'herramientas' && !usaHerramientas()) || (r === 'personal' && !usaPersonal())) r = 'inicio';
  const sinLeer = notasVisibles().filter(noLeida).length;
  const links = [['inicio', 'Inicio', '⌂'], ['tareas', 'Tareas', '✓'], ['novedades', 'Novedades', '⇄'], ['notas', 'Notas', '✎'], ['checklists', 'Checklists', '☰']];
  if (usaPersonal()) links.splice(1, 0, ['personal', 'Personal', '☺']);
  if (usaHerramientas()) links.push(['herramientas', 'Herramientas', '⚒', 'Herram.']);
  if (veTodo()) links.push(['equipo', 'Equipo', '◉'], ['registro', 'Registro', '≡']);
  app.className = 'shell';
  app.innerHTML = `
    <header class="top">
      <div class="marca"><img src="icons/icon-192.png" alt="" class="marca-logo">Tareas <b>FV</b></div>
      ${cajaBuscador()}
      <div class="yo">
        <span class="avatar">${iniciales(me().nombre)}</span>
        <span class="yo-txt">${esc(me().nombre)}<small>${esc(me().cargo || ROLES[me().rol])}</small></span>
        ${botonInstalar('chico')}
        <button class="btn-sec chico" data-a="clave"><span class="t-largo">Contraseña</span><span class="t-corto">Clave</span></button>
        <button class="btn-sec chico" data-a="salir">Salir</button>
      </div>
    </header>
    <nav class="nav">${links.map(([id, t, i, corto]) => {
      const sm = SUBMENUS[id];
      const extra = MOVIL_PRINCIPALES.includes(id) ? '' : ' extra-movil';
      const a = `<a href="#/${sm ? `${id}/${sm.actual()}` : id}" class="${r === id ? 'act' : ''}${extra}"><span class="ico">${i}</span>${corto ? `<span class="t-largo">${t}</span><span class="t-corto">${corto}</span>` : `<span>${t}</span>`}${id === 'notas' && sinLeer ? `<b class="badge">${sinLeer}</b>` : ''}${id === 'novedades' && novAtrasadas().length ? `<b class="badge">${novAtrasadas().length}</b>` : ''}${id === 'personal' && urgentesJub().length ? `<b class="badge" title="Jubilaciones en el próximo mes">${urgentesJub().length}</b>` : ''}</a>`;
      if (!sm) return a;
      // Las secciones con submenú lo despliegan debajo (en la computadora; en el celular van arriba de la página).
      const abierto = r === id ? ui.abiertos[id] !== false : !!ui.abiertos[id];
      return `<div class="nav-grupo">${a}<button class="nav-flecha" data-a="sub-toggle" data-id="${id}" aria-expanded="${abierto}" aria-label="${abierto ? 'Ocultar' : 'Mostrar'} opciones de ${t}">${abierto ? '▴' : '▾'}</button></div>
        <div class="nav-sub" ${abierto ? '' : 'hidden'}>${sm.tabs.filter(t => !t[4]).map(tab => {
          const enlace = ([hid, , hi, hc]) => `<a href="#/${id}/${hid}" class="${r === id && sm.actual() === hid ? 'act' : ''}"><span class="ico">${hi}</span><span>${hc}</span></a>`;
          const hijas = sm.tabs.filter(t => t[4] === tab[0]);
          if (!hijas.length) return enlace(tab);
          const ab = subAbierta(tab[0], r === id && [tab, ...hijas].some(t => t[0] === sm.actual()));
          return `<div class="nav-grupo">${enlace(tab)}<button class="nav-flecha" data-a="sub-hijas" data-id="${tab[0]}" data-v="${ab}" aria-expanded="${ab}" aria-label="${ab ? 'Ocultar' : 'Mostrar'} opciones de ${tab[3]}">${ab ? '▴' : '▾'}</button></div>
            <div class="nav-sub" ${ab ? '' : 'hidden'}>${hijas.map(enlace).join('')}</div>`;
        }).join('')}</div>`;
    }).join('')}
      ${links.some(([id]) => !MOVIL_PRINCIPALES.includes(id)) ? `<button class="nav-mas ${links.some(([id]) => id === r && !MOVIL_PRINCIPALES.includes(id)) ? 'act' : ''}" data-a="mas-movil" aria-expanded="${!!ui.masMovil}"><span class="ico">⋯</span><span>Más</span></button>` : ''}
    </nav>
    ${ui.masMovil ? `<div class="hoja-movil" role="menu">${links.filter(([id]) => !MOVIL_PRINCIPALES.includes(id)).map(([id, t, i]) => `<a href="#/${SUBMENUS[id] ? `${id}/${SUBMENUS[id].actual()}` : id}" data-a="cerrar-mas"><span class="ico">${i}</span>${t}</a>`).join('')}</div>` : ''}
    <main class="main">${vistas[r]()}</main>`;
}

const OJITO = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="tachado" d="M4 4l16 16"/></svg>';
function vLogin() {
  return `
  <div class="login"><div class="login-card">
    <img src="icons/logo-transparente.png" alt="" class="login-logo">
    <h1>Tareas <b>FV</b></h1>
    <p class="sub">Dirección General de Delegación Previsional</p>
    <form class="form" id="form-login">
      <label>Mail<input type="email" name="email" required autocomplete="username"></label>
      <label>Contraseña<span class="clave"><input type="password" name="password" required autocomplete="current-password" aria-label="Contraseña"><button type="button" class="ojito" data-a="ver-clave" aria-label="Mostrar contraseña" title="Mostrar contraseña" aria-pressed="false">${OJITO}</button></span></label>
      ${ui.error ? `<p class="alerta-txt">${esc(ui.error)}</p>` : ''}
      <button class="btn" type="submit">Ingresar</button>
    </form>
    <p class="sub">¿Te olvidaste la contraseña? Pedile a la persona de soporte que te la reinicie.</p>
    ${botonInstalar('')}
  </div></div>`;
}

function vSinPerfil() {
  return `
  <div class="login"><div class="login-card">
    <img src="icons/logo-transparente.png" alt="" class="login-logo">
    <h1>Tareas <b>FV</b></h1>
    <p class="alerta-txt">Tu usuario no está habilitado todavía. Avisale a la persona de soporte.</p>
    <button class="btn-sec" data-a="salir">Salir</button>
  </div></div>`;
}

function vClaveNueva(obligatoria) {
  return `
  <div class="login"><div class="login-card">
    <img src="icons/logo-transparente.png" alt="" class="login-logo">
    <h1>Elegí tu contraseña</h1>
    <p class="sub">${obligatoria ? 'Es tu primer ingreso: reemplazá la contraseña provisoria por una tuya.' : ''}</p>
    <form class="form" id="form-clave">
      <label>Contraseña nueva<input type="password" name="p1" required minlength="8" autocomplete="new-password"></label>
      <label>Repetir contraseña<input type="password" name="p2" required minlength="8" autocomplete="new-password"></label>
      ${ui.error ? `<p class="alerta-txt">${esc(ui.error)}</p>` : ''}
      <button class="btn" type="submit">Guardar contraseña</button>
    </form>
    <button class="link" data-a="salir">Salir</button>
  </div></div>`;
}

function saludo() {
  const h = new Date().getHours();
  return h < 13 ? 'Buen día' : h < 20 ? 'Buenas tardes' : 'Buenas noches';
}

function vInicio() {
  const g = grupos(tareasVisibles(false));
  const sinLeer = notasVisibles().filter(noLeida);
  const cards = [
    ['hoy', 'Para hoy', g.hoy.length, ''],
    ['manana', 'Mañana', g.manana.length, ''],
    ['vencidas', 'Vencidas', g.vencidas.length, g.vencidas.length ? 'alerta' : ''],
    ['hechas', 'Realizadas', g.hechas.length, 'ok'],
  ];
  let resumen = '';
  if (veTodo()) {
    const personas = equipo().filter(u => db.tareas.some(t => t.asignadoA === u.id));
    resumen = `
    <section class="bloque"><h2>Resumen por persona</h2>
      ${personas.length ? `<div class="tabla-wrap"><table class="tabla">
        <thead><tr><th>Persona</th><th>Hoy</th><th>Vencidas</th><th>Realizadas</th></tr></thead>
        <tbody>${personas.map(u => {
          const gu = grupos(db.tareas.filter(t => t.asignadoA === u.id));
          return `<tr><td><b>${esc(u.nombre)}</b><br><small>${esc(u.cargo)}</small></td><td>${gu.hoy.length}</td>
            <td class="${gu.vencidas.length ? 'rojo' : ''}">${gu.vencidas.length}</td><td>${gu.hechas.length}</td></tr>`;
        }).join('')}</tbody>
      </table></div>` : '<p class="vacio">Todavía no hay tareas asignadas.</p>'}
    </section>`;
  }
  return `
    ${cajaBuscador('solo-movil')}
    <div class="cabecera"><div><h1>${saludo()}, ${esc(me().nombre.split(' ')[0])}</h1><p class="sub cap">${fechaLarga(new Date())}</p></div>
      ${puedeAsignar() ? '<button class="btn" data-a="nueva-tarea">+ Nueva tarea</button>' : ''}</div>
    <div class="cards">${cards.map(([tab, t, n, c]) => `
      <button class="card-num ${c}" data-a="ir-tab" data-tab="${tab}"><span class="num">${n}</span><span>${t}</span></button>`).join('')}
    </div>
    ${listaBorradores()}
    ${alertaJubilaciones()}
    ${usaHerramientas() ? avisoRespaldo() : ''}
    ${resumenNovedades()}
    ${sinLeer.length ? `<section class="bloque"><h2>Avisos sin leer</h2>${sinLeer.map(tarjetaNota).join('')}</section>` : ''}
    <section class="bloque"><h2>Para hoy</h2>
      ${g.vencidas.length ? `<p class="alerta-txt">Hay ${g.vencidas.length} tarea${g.vencidas.length > 1 ? 's' : ''} vencida${g.vencidas.length > 1 ? 's' : ''}. <a href="#/tareas" data-a="ir-tab" data-tab="vencidas">Ver</a></p>` : ''}
      ${g.hoy.length ? ordenar(g.hoy).map(tarjetaTarea).join('') : '<p class="vacio">No hay tareas pendientes para hoy.</p>'}
    </section>
    ${resumen}`;
}

function ordenar(ts) {
  return ts.slice().sort((a, b) => ORDEN_PRIO[a.prioridad] - ORDEN_PRIO[b.prioridad] || a.fecha.localeCompare(b.fecha));
}

function tarjetaTarea(t) {
  const venc = t.estado !== 'hecha' && t.fecha < hoy();
  const mia = t.asignadoA === me().id, editable = puedeEditar(t);
  const acc = [];
  if (mia || editable) {
    if (t.estado === 'pendiente') acc.push(`<button class="btn-sec chico" data-a="estado" data-id="${t.id}" data-v="en_curso">Empezar</button>`);
    if (t.estado !== 'hecha') acc.push(`<button class="btn chico" data-a="estado" data-id="${t.id}" data-v="hecha">Marcar realizada</button>`);
  }
  if (t.estado === 'hecha' && editable) acc.push(`<button class="btn-sec chico" data-a="estado" data-id="${t.id}" data-v="pendiente">Reabrir</button>`);
  if (editable) {
    acc.push(`<button class="btn-sec chico" data-a="editar-tarea" data-id="${t.id}">Editar</button>`);
    acc.push(`<button class="btn-peligro chico" data-a="borrar-tarea" data-id="${t.id}">Eliminar</button>`);
  }
  return `
  <article class="tarea prio-${t.prioridad} ${t.estado === 'hecha' ? 'hecha' : ''}">
    <div class="tarea-top"><h3>${esc(t.titulo)}</h3><span class="chip est-${t.estado}">${ESTADOS[t.estado]}</span></div>
    ${t.descripcion ? `<p class="desc">${esc(t.descripcion)}</p>` : ''}
    <div class="meta">
      ${t.tipo && t.tipo !== 'general' ? `<span class="chip">${esc(TIPOS[t.tipo] || t.tipo)}</span>` : ''}
      ${esGestor() && !mia ? `<span>👤 ${esc(nombre(t.asignadoA))}</span>` : ''}
      ${esGestor() && mia ? '<span>👤 Vos</span>' : ''}
      <span class="${venc ? 'rojo' : ''}">📅 ${fechaCorta(t.fecha)}${venc ? ' · vencida' : ''}</span>
      <span class="prio-txt">Prioridad ${PRIOS[t.prioridad].toLowerCase()}</span>
      ${t.creadoPor && t.creadoPor !== me().id ? `<span>Asignó: ${esc(nombre(t.creadoPor).split(' ')[0])}</span>` : ''}
      ${t.estado === 'hecha' && t.completadoEn ? `<span>✔ ${fechaHora(t.completadoEn)}</span>` : ''}
    </div>
    ${acc.length ? `<div class="acciones">${acc.join('')}</div>` : ''}
  </article>`;
}

function vTareas() {
  const g = grupos(tareasVisibles());
  const tabs = [['hoy', 'Hoy'], ['manana', 'Mañana'], ['proximas', 'Próximas'], ['vencidas', 'Vencidas'], ['hechas', 'Realizadas']];
  let lista = g[ui.tab] || [];
  lista = ui.tab === 'hechas'
    ? lista.slice().sort((a, b) => (b.completadoEn || '').localeCompare(a.completadoEn || ''))
    : ordenar(lista);
  const vacios = { hoy: 'No hay tareas para hoy.', manana: 'No hay tareas para mañana.', proximas: 'No hay tareas próximas.', vencidas: 'No hay tareas vencidas. ¡Bien!', hechas: 'Todavía no hay tareas realizadas.' };
  const filtros = [['todas', veTodo() ? 'Todas las personas' : 'Mías y las que asigné'], ['mias', 'Asignadas a mí']];
  if (puedeAsignar()) filtros.push(['asignadas', 'Las que asigné yo']);
  if (veTodo()) equipo().filter(u => u.id !== me().id).forEach(u => filtros.push([u.id, u.nombre]));
  return `
    <div class="cabecera"><h1>Tareas</h1>
      ${esGestor() ? `<div class="fila">
        <select data-a="filtro" aria-label="Filtrar tareas">
          ${filtros.map(([v, t]) => `<option value="${v}" ${ui.filtroPersona === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}
        </select>
        ${puedeAsignar() ? '<button class="btn" data-a="nueva-tarea">+ Nueva tarea</button>' : ''}</div>` : ''}
    </div>
    <div class="tabs">${tabs.map(([id, t]) => `
      <button class="tab ${ui.tab === id ? 'act' : ''} ${id === 'vencidas' && g.vencidas.length ? 'tab-alerta' : ''}" data-a="tab" data-tab="${id}">${t} <span>${g[id].length}</span></button>`).join('')}
    </div>
    ${lista.length ? lista.map(tarjetaTarea).join('') : `<p class="vacio">${vacios[ui.tab]}</p>`}`;
}

function tarjetaNota(n) {
  let pie;
  if (n.creadoPor === me().id || veTodo()) {
    const esperados = lectoresEsperados(n);
    const leyeron = esperados.filter(id => n.leidaPor.includes(id));
    pie = `<span class="sub">Leída por ${leyeron.length} de ${esperados.length}${leyeron.length ? ': ' + leyeron.map(id => esc(nombre(id).split(' ')[0])).join(', ') : ''}</span>
      ${puedeEditar(n) ? `<button class="btn-peligro chico" data-a="borrar-nota" data-id="${n.id}">Eliminar</button>` : ''}`;
  } else {
    pie = noLeida(n) ? `<button class="btn chico" data-a="leida" data-id="${n.id}">Marcar como leída</button>` : '<span class="ok-txt">✓ Leída</span>';
  }
  return `
  <article class="nota ${n.tipo} ${noLeida(n) ? 'sin-leer' : ''}">
    <div class="tarea-top"><h3>${n.tipo === 'advertencia' ? '⚠️ ' : ''}${esc(n.titulo)}</h3>
      <span class="chip">${n.para === 'todos' ? 'Todo el equipo' : (n.para === me().id ? 'Personal' : 'Para ' + esc(nombre(n.para)))}</span></div>
    <p class="desc">${esc(n.texto)}</p>
    <div class="meta"><span>${fechaHora(n.creadoEn)}</span>${n.creadoPor && n.creadoPor !== me().id ? `<span>De: ${esc(nombre(n.creadoPor))}</span>` : ''}</div>
    <div class="acciones">${pie}</div>
  </article>`;
}

function vNotas() {
  const ns = notasVisibles();
  return `
    <div class="cabecera"><h1>Notas y avisos</h1>${puedeAsignar() ? '<button class="btn" data-a="nueva-nota">+ Nueva nota</button>' : ''}</div>
    ${ns.length ? ns.map(tarjetaNota).join('') : '<p class="vacio">No hay notas.</p>'}`;
}

function vChecklists() {
  const cs = db.checklists.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
  return `
    <div class="cabecera"><h1>Checklists</h1>${puedeAsignar() ? '<button class="btn" data-a="nueva-cl">+ Nueva checklist</button>' : ''}</div>
    ${cs.length ? cs.map(c => {
      const hechos = c.items.filter(i => i.hecho).length, pct = c.items.length ? Math.round(hechos / c.items.length * 100) : 0;
      return `
      <article class="checklist">
        <div class="tarea-top"><h3>${esc(c.titulo)}</h3><span class="chip">${c.para === 'todos' ? 'Todo el equipo' : esc(nombre(c.para))}</span></div>
        <div class="progreso"><div style="width:${pct}%"></div></div>
        <p class="sub">${hechos} de ${c.items.length} completos</p>
        <ul class="items">${c.items.map(i => `
          <li><label class="${i.hecho ? 'tachado' : ''}"><input type="checkbox" data-a="check" data-it="${i.id}" ${i.hecho ? 'checked' : ''}>
            <span>${esc(i.texto)}${i.hecho && i.hechoPor ? ` <small>· ${esc(nombre(i.hechoPor).split(' ')[0])}</small>` : ''}</span></label></li>`).join('')}
        </ul>
        ${puedeEditar(c) ? `<div class="acciones"><button class="btn-sec chico" data-a="reiniciar-cl" data-id="${c.id}">Reiniciar</button>
          <button class="btn-peligro chico" data-a="borrar-cl" data-id="${c.id}">Eliminar</button></div>` : ''}
      </article>`;
    }).join('') : '<p class="vacio">No hay checklists.</p>'}`;
}

function vEquipo() {
  return `
    <div class="cabecera"><h1>Equipo</h1></div>
    <div class="tabla-wrap"><table class="tabla">
      <thead><tr><th>Nombre</th><th>Cargo</th><th>Permisos</th><th>Pendientes</th><th></th></tr></thead>
      <tbody>${db.users.map(u => {
        const pend = db.tareas.filter(t => t.asignadoA === u.id && t.estado !== 'hecha').length;
        return `<tr class="${u.activo ? '' : 'inactivo'}"><td><b>${esc(u.nombre)}</b><br><small>${esc(u.email)}</small></td>
          <td>${esc(u.cargo)}</td><td>${ROLES[u.rol]}${u.activo ? '' : ' · <span class="rojo">desactivado</span>'}</td>
          <td>${u.rol === 'soporte' ? '—' : pend}</td>
          <td><button class="btn-sec chico" data-a="editar-persona" data-id="${u.id}">Editar</button></td></tr>`;
      }).join('')}</tbody>
    </table></div>
    <p class="sub">Para sumar a alguien nuevo, la persona de soporte le crea el usuario en Supabase con una contraseña provisoria. Al entrar por primera vez, el sistema le pide que elija la suya.</p>`;
}

// ---------- novedades de personal ----------
const diasDesde = iso => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
const novPendientes = () => (db.novedades || []).filter(n => n.estado === 'pendiente');
const novAtrasadas = () => novPendientes().filter(n => diasDesde(n.creadoEn) > NOV_DIAS_ALERTA);
const puedeCargarNov = () => rol() && rol() !== 'soporte';

function resumenNovedades() {
  if (!db.novedades) return '';
  const pend = novPendientes(), mias = pend.filter(n => n.responsable === me().id), atr = novAtrasadas();
  if (!pend.length) return '';
  return `<p class="${atr.length ? 'alerta-txt' : 'info-txt'}">Hay ${pend.length} novedad${pend.length > 1 ? 'es' : ''} de personal sin cargar en el SAP${mias.length ? ` (${mias.length} a tu cargo)` : ''}${atr.length ? `, ${atr.length} con más de ${NOV_DIAS_ALERTA} días` : ''}. <a href="#/novedades">Ver</a></p>`;
}

function vNovedades() {
  if (!db.novedades) return `<div class="cabecera"><h1>Novedades de personal</h1></div>
    <p class="alerta-txt">Esta sección todavía no está activada en la base de datos. Soporte tiene que correr el archivo <b>supabase/novedades.sql</b> en Supabase.</p>`;
  const est = ui.novEstado || 'pendiente', q = (ui.novQ || '').trim(), f = ui.novFiltro || 'todas';
  let lista = db.novedades.filter(n => n.estado === est);
  if (f === 'mias') lista = lista.filter(n => n.responsable === me().id);
  else if (f === 'sin') lista = lista.filter(n => !n.responsable);
  else if (NOV_TIPOS[f]) lista = lista.filter(n => n.tipo === f);
  if (q) lista = lista.filter(n => n.legajo.includes(q.replace(/\D/g, '')) || n.decreto.includes(q));
  lista.sort((a, b) => est === 'pendiente' ? a.creadoEn.localeCompare(b.creadoEn) : (b.cargadaEn || '').localeCompare(a.cargadaEn || ''));
  const cuenta = e => db.novedades.filter(n => n.estado === e).length;
  return `
    <div class="cabecera"><div><h1>Novedades de personal</h1><p class="sub">Altas, bajas y movimientos que hay que cargar en el SAP del IPS. Solo se guarda el legajo y el decreto.</p></div>
      ${puedeCargarNov() ? '<button class="btn" data-a="nueva-nov">+ Nueva novedad</button>' : ''}</div>
    <div class="tabs">
      <button class="tab ${est === 'pendiente' ? 'act' : ''} ${novAtrasadas().length ? 'tab-alerta' : ''}" data-a="nov-estado" data-v="pendiente">Sin cargar en SAP <span>${cuenta('pendiente')}</span></button>
      <button class="tab ${est === 'cargada' ? 'act' : ''}" data-a="nov-estado" data-v="cargada">Cargadas <span>${cuenta('cargada')}</span></button>
    </div>
    <div class="fila">
      <select data-a="nov-filtro" aria-label="Filtrar novedades">
        <option value="todas">Todas</option><option value="mias" ${f === 'mias' ? 'selected' : ''}>A mi cargo</option><option value="sin" ${f === 'sin' ? 'selected' : ''}>Sin responsable</option>
        ${Object.entries(NOV_TIPOS).map(([k, v]) => `<option value="${k}" ${f === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <input type="search" data-a="nov-q" value="${esc(q)}" placeholder="Buscar legajo o decreto" aria-label="Buscar legajo o decreto">
    </div>
    ${lista.length ? `<div class="tabla-wrap"><table class="tabla">
      <thead><tr><th>Novedad</th><th>Legajo</th><th>Decreto</th><th>Responsable</th><th>${est === 'pendiente' ? 'Recibida' : 'Cargada'}</th><th></th></tr></thead>
      <tbody>${lista.map(filaNovedad).join('')}</tbody></table></div>`
    : `<p class="vacio">${est === 'pendiente' ? 'No hay novedades pendientes de cargar. ¡Bien!' : 'Todavía no hay novedades cargadas.'}</p>`}`;
}

function filaNovedad(n) {
  const dias = diasDesde(n.creadoEn), tarde = n.estado === 'pendiente' && dias > NOV_DIAS_ALERTA;
  const acc = [];
  if (n.estado === 'pendiente' && puedeCargarNov()) acc.push(`<button class="btn chico" data-a="nov-cargada" data-id="${n.id}">Cargada en SAP</button>`);
  if (n.estado === 'cargada' && esDir()) acc.push(`<button class="btn-sec chico" data-a="nov-pendiente" data-id="${n.id}">Volver a pendiente</button>`);
  if (esDir() || (n.creadoPor === me().id && n.estado === 'pendiente')) acc.push(`<button class="btn-peligro chico" data-a="nov-borrar" data-id="${n.id}" aria-label="Eliminar novedad">✕</button>`);
  return `<tr>
    <td><b>${esc(NOV_TIPOS[n.tipo] || n.tipo)}</b>${n.observacion ? `<br><small>${esc(n.observacion)}</small>` : ''}<br><small>${esc(NOV_ORIGEN[n.origen] || '')}${n.fecha ? ' · ' + fechaCorta(n.fecha) : ''}</small></td>
    <td><b>${esc(n.legajo)}</b></td><td>${esc(n.decreto) || '—'}</td>
    <td>${n.responsable ? esc(nombre(n.responsable)) : '<span class="sub">Sin asignar</span>'}</td>
    <td class="${tarde ? 'rojo' : ''}">${n.estado === 'pendiente' ? (dias === 0 ? 'Hoy' : `Hace ${dias} día${dias > 1 ? 's' : ''}`) : `${fechaHora(n.cargadaEn)}<br><small>${esc(nombre(n.cargadaPor))}</small>`}</td>
    <td><div class="acciones">${acc.join('')}</div></td></tr>`;
}

// Lee el texto de un decreto o de la novedad de RRHH y propone tipo, legajos y número de decreto.
// El texto pegado no se guarda: solo se usa para completar el formulario.
function detectarNovedad(texto) {
  const t = norm(texto);
  const reglas = [
    ['baja_fallecimiento', /FALLEC/], ['baja_jubilacion', /JUBILA/], ['baja_renuncia', /RENUNCIA/], ['baja_cesantia', /CESANT/],
    ['licencia', /LICENCIA/], ['reubicacion', /REUBIC/], ['cambio_categoria', /CATEGOR/], ['cambio_planta', /PLANTA|PERMANENTE/],
    ['cambio_sector', /SECTOR|TRASLAD|\bPASE\b/], ['alta', /DESIGN|\bALTA\b|INGRES|NOMBRA/], ['baja_otra', /\bCESE|\bBAJA\b/],
  ];
  const tipo = (reglas.find(([, re]) => re.test(t)) || [''])[0];
  const legajos = [...new Set([...t.matchAll(/LEG(?:AJO)?S?\.?\s*(?:N[°º]?\s*)?(\d{2,6})/g)].map(m => m[1]))];
  const dto = t.match(/(?:DECRETO|DTO|DCTO)\.?\s*(?:N[°º]?\s*)?(\d{1,5}(?:\/\d{2,4})?)/);
  return { tipo, legajos, decreto: dto ? dto[1] : '' };
}

function formNovedad() {
  const yoRecibo = rol() === 'integrante';
  abrirModal(`
    <form class="form"><h2>Nueva novedad de personal</h2>
      <label>Pegá el texto del decreto o de la novedad (opcional)
        <textarea data-a="nov-texto" rows="3" placeholder="Ej.: DESIGNASE EN LOS CARGOS QUE EN CADA CASO SE INDICAN (LEG. 2141 - LEG. 2223) Decreto 1876/25"></textarea>
        <small class="sub">Completa solo el tipo, los legajos y el decreto. Este texto no se guarda.</small></label>
      <div class="dos">
        <label>Tipo<select name="tipo" required><option value="">Elegir…</option>${Object.entries(NOV_TIPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label>Legajo(s)<input name="legajos" required placeholder="2141, 2223" inputmode="numeric"></label>
      </div>
      <div class="dos">
        <label>N.º de decreto<input name="decreto" maxlength="20" placeholder="1876/25"></label>
        <label>Fecha<input type="date" name="fecha" value="${hoy()}"></label>
      </div>
      <button type="button" class="mas-opciones" data-a="nov-mas">▾ Más opciones <small>origen, responsable y observación</small></button>
      <div id="nov-mas" hidden>
        <div class="dos">
          <label>Llegó de<select name="origen">${Object.entries(NOV_ORIGEN).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <label>Responsable de cargarla<select name="responsable"><option value="">Sin asignar</option>${opcionesPersonas(yoRecibo ? me().id : '', false)}</select></label>
        </div>
        <label>Observación (sin nombres ni DNI)<input name="observacion" maxlength="300"></label>
      </div>
      <p class="sub" id="nov-detectado"></p>
      ${botonesForm('Guardar')}
    </form>`, d => {
    const legajos = [...new Set(d.legajos.split(/\D+/).filter(Boolean))];
    if (!legajos.length) { toast('Escribí al menos un legajo'); return false; }
    const filas = legajos.map(legajo => ({
      tipo: d.tipo, legajo, decreto: d.decreto.trim(), fecha: d.fecha || null, origen: d.origen || 'rrhh',
      observacion: (d.observacion || '').trim(), responsable: d.responsable || null, creado_por: me().id,
    }));
    return guardar(sb.from('novedades').insert(filas), `${filas.length} novedad${filas.length > 1 ? 'es' : ''} guardada${filas.length > 1 ? 's' : ''}`);
  }, { clave: 'novedad:nueva', reabrir: formNovedad });
}

// ---------- formularios ----------
// borrador (opcional): { clave, reabrir } para que lo escrito se guarde solo mientras no se termina.
function abrirModal(html, alGuardar, borrador) {
  const d = $('#modal');
  d.innerHTML = html;
  const f = d.querySelector('form');
  const bo = borrador ? conectarBorrador(f, borrador) : null;
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const boton = f.querySelector('[type=submit]');
    boton.disabled = true;
    bo?.enviando();
    const ok = await alGuardar(Object.fromEntries(new FormData(f)), f);
    if (ok === false) { boton.disabled = false; bo?.fallo(); return; }
    d.close();
    if (bo) { await bo.listo(); if (!d.open) render(); }
  });
  if (bo) d.addEventListener('close', () => bo.cerrado(), { once: true });
  d.showModal();
  const primero = f.querySelector('input,textarea,select');
  if (primero) primero.focus();
}

const opcionesPersonas = (sel, conTodos) =>
  (conTodos ? `<option value="todos" ${sel === 'todos' ? 'selected' : ''}>Todo el equipo</option>` : '') +
  equipo().map(u => `<option value="${u.id}" ${sel === u.id ? 'selected' : ''}>${esc(u.nombre)}${u.id === me().id ? ' (yo)' : ''}${u.cargo ? ' — ' + esc(u.cargo) : ''}</option>`).join('');

const botonesForm = txt => `<div class="acciones fin"><button type="button" class="btn-sec" data-a="cerrar">Cancelar</button><button class="btn" type="submit">${txt}</button></div>`;

function formTarea(t) {
  const filtro = ui.filtroPersona;
  const x = t || { titulo: '', descripcion: '', tipo: 'general', asignadoA: db.users.some(u => u.id === filtro) ? filtro : '', fecha: hoy(), prioridad: 'media' };
  abrirModal(`
    <form class="form"><h2>${t ? 'Editar tarea' : 'Nueva tarea'}</h2>
      <label>Tarea<input name="titulo" required maxlength="200" value="${esc(x.titulo)}"></label>
      <label>Detalle (opcional)<textarea name="descripcion" rows="3">${esc(x.descripcion)}</textarea></label>
      <p class="sub">Sobre personas, escribí lo mínimo: por ejemplo "legajo 1234", sin DNI ni datos personales.</p>
      <div class="dos">
        <label>Tipo de trámite<select name="tipo" data-a="tipo-tarea">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${x.tipo === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Responsable<select name="asignadoA" required><option value="">Elegir…</option>${opcionesPersonas(x.asignadoA, false)}</select></label>
      </div>
      <div class="dos">
        <label>Fecha<input type="date" name="fecha" required value="${x.fecha}"></label>
        <label>Prioridad<select name="prioridad">${Object.entries(PRIOS).map(([k, v]) => `<option value="${k}" ${x.prioridad === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      </div>
      ${t ? '' : `<label class="check" id="con-pasos" ${PLANTILLA_DE_TIPO[x.tipo] ? '' : 'hidden'}><input type="checkbox" name="conPasos" checked> Crear también la checklist con los pasos de este trámite</label>`}
      ${botonesForm(t ? 'Guardar cambios' : 'Crear tarea')}
    </form>`, async d => {
    const fila = { titulo: d.titulo.trim(), descripcion: d.descripcion.trim(), tipo: d.tipo, asignado_a: d.asignadoA, fecha: d.fecha, prioridad: d.prioridad };
    if (t) return guardar(sb.from('tareas').update(fila).eq('id', t.id), 'Tarea actualizada');
    const plantilla = d.conPasos === 'on' ? PLANTILLA_DE_TIPO[d.tipo] : null;
    if (plantilla) {
      const { data, error } = await sb.from('checklists').insert({ titulo: `${fila.titulo} — pasos`, para: d.asignadoA, creado_por: me().id }).select('id').single();
      if (error) { toast(traducirError(error)); return false; }
      const items = PLANTILLAS_CL[plantilla].map((texto, orden) => ({ checklist_id: data.id, texto, orden }));
      const r = await sb.from('checklist_items').insert(items);
      if (r.error) { toast(traducirError(r.error)); return false; }
    }
    return guardar(sb.from('tareas').insert({ ...fila, creado_por: me().id }),
      `Tarea asignada a ${nombre(d.asignadoA)}${plantilla ? ', con su checklist de pasos' : ''}`);
  }, { clave: `tarea:${t ? t.id : 'nueva'}`, reabrir: () => formTarea(t) });
}

function formNota() {
  abrirModal(`
    <form class="form"><h2>Nueva nota</h2>
      <div class="dos">
        <label>Tipo<select name="tipo"><option value="nota">Nota</option><option value="advertencia">Advertencia</option></select></label>
        <label>Para<select name="para">${opcionesPersonas('todos', true)}</select></label>
      </div>
      <label>Título<input name="titulo" required maxlength="150"></label>
      <label>Mensaje<textarea name="texto" rows="4" required></textarea></label>
      ${botonesForm('Publicar nota')}
    </form>`, d => guardar(sb.from('notas').insert({
      tipo: d.tipo, titulo: d.titulo.trim(), texto: d.texto.trim(), para: d.para === 'todos' ? null : d.para, creado_por: me().id,
    }), 'Nota publicada'), { clave: 'nota:nueva', reabrir: formNota });
}

// Plantillas de pasos por trámite. Son un punto de partida: se pueden editar antes de crear la checklist.
const PLANTILLAS_CL = {
  'Certificación de servicios en papel': ['Buscar el legajo', 'Reconstruir la carrera en el municipio', 'Buscar el decreto de cada designación, reubicación y cese', 'Pedir a Legislación / Archivo los decretos que falten', 'Cargar los importes año por año', 'Revisar el % de aporte de cada año', 'Armar la certificación y revisarla', 'Pasar a firma: Contaduría, Gobierno e Intendencia', 'Entregar y registrar la entrega'],
  'Certificación de servicios digital (SAP)': ['Buscar el legajo', 'Verificar la carrera y los decretos', 'Cargar en el SAP del IPS', 'Revisar el cálculo del sistema', 'Imprimir y pasar a firma', 'Entregar y registrar la entrega'],
  'Jubilación': ['Citar a la persona', 'Verificar que el legajo esté completo', 'Pedir telex / certificación de otras cajas si tiene aportes', 'Hacer el cálculo de servicios', 'Preparar la documentación para el IPS', 'Registrar el estado en el padrón del año'],
  'Pensión': ['Recibir la documentación del familiar', 'Verificar el legajo del agente fallecido', 'Preparar la documentación', 'Sacar turno en el IPS', 'Avisar al familiar fecha, hora y qué llevar', 'Registrar la entrega'],
  'Alta en SAP': ['Recibir la documentación del alta', 'Verificar el decreto de designación', 'Cargar el alta en el SAP del IPS', 'Registrar en el control de altas'],
  'Baja en SAP': ['Recibir el decreto de baja (jubilación, renuncia, cesantía o fallecimiento)', 'Cargar la baja en el SAP del IPS', 'Registrar en el control de decretos'],
  'Movimiento en SAP': ['Recibir la novedad de RRHH o el decreto', 'Cargar el movimiento en el SAP (categoría, sector o planta)', 'Registrar en el control de decretos'],
};

// Qué plantilla de pasos corresponde a cada tipo de trámite de una tarea.
const PLANTILLA_DE_TIPO = {
  certificacion: 'Certificación de servicios en papel', jubilacion: 'Jubilación', pension: 'Pensión',
  alta_sap: 'Alta en SAP', baja_sap: 'Baja en SAP', movimiento_sap: 'Movimiento en SAP',
};

function formChecklist() {
  abrirModal(`
    <form class="form"><h2>Nueva checklist</h2>
      <label>Usar una plantilla (opcional)<select data-a="plantilla-cl"><option value="">Ninguna, la escribo yo</option>${Object.keys(PLANTILLAS_CL).map(k => `<option>${esc(k)}</option>`).join('')}</select></label>
      <label>Título<input name="titulo" required maxlength="150"></label>
      <label>Para<select name="para">${opcionesPersonas('todos', true)}</select></label>
      <label>Ítems (uno por línea)<textarea name="items" rows="6" required placeholder="Buscar legajo&#10;Armar carrera&#10;Buscar decretos"></textarea></label>
      ${botonesForm('Crear checklist')}
    </form>`, async d => {
    const items = d.items.split('\n').map(s => s.trim()).filter(Boolean);
    if (!items.length) { toast('Agregá al menos un ítem'); return false; }
    const { data, error } = await sb.from('checklists')
      .insert({ titulo: d.titulo.trim(), para: d.para === 'todos' ? null : d.para, creado_por: me().id })
      .select('id').single();
    if (error) { toast(traducirError(error)); return false; }
    return guardar(sb.from('checklist_items').insert(items.map((texto, orden) => ({ checklist_id: data.id, texto, orden }))), 'Checklist creada');
  }, { clave: 'checklist:nueva', reabrir: formChecklist });
}

function formPersona(u) {
  const roles = Object.entries(ROLES).filter(([k]) => k !== 'soporte' || rol() === 'soporte' || u.rol === 'soporte');
  abrirModal(`
    <form class="form"><h2>Editar persona</h2>
      <label>Nombre y apellido<input name="nombre" required maxlength="80" value="${esc(u.nombre)}"></label>
      <label>Cargo<input name="cargo" maxlength="120" value="${esc(u.cargo)}" placeholder="Ej.: Subdirectora de Certificación de Servicios"></label>
      <label>Permisos<select name="rol">${roles.map(([k, v]) => `<option value="${k}" ${u.rol === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" name="activo" ${u.activo ? 'checked' : ''} ${u.id === me().id ? 'disabled' : ''}> Usuario activo</label>
      <p class="sub">Dirección: ve y asigna todo. Asigna tareas: asigna al equipo y ve lo suyo. Integrante: recibe tareas.</p>
      ${botonesForm('Guardar')}
    </form>`, d => {
    if (u.id === me().id && d.rol !== u.rol && !confirm('Vas a cambiar tus propios permisos y podrías perder el acceso a esta pantalla. ¿Seguro?')) return false;
    const fila = { nombre: d.nombre.trim(), cargo: d.cargo.trim(), rol: d.rol };
    if (u.id !== me().id) fila.activo = d.activo === 'on';
    return guardar(sb.from('perfiles').update(fila).eq('id', u.id), 'Datos guardados');
  });
}

// ---------- aviso flotante ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('ver');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('ver'), 3500);
}

// ---------- eventos ----------
document.addEventListener('submit', async e => {
  if (e.target.id === 'form-login') {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    e.target.querySelector('[type=submit]').disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
    ui.error = error ? traducirError(error) : '';
    if (error) render();
  }
  if (e.target.id === 'form-clave') {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    if (d.p1 !== d.p2) { ui.error = 'Las dos contraseñas no coinciden.'; render(); return; }
    e.target.querySelector('[type=submit]').disabled = true;
    const { error } = await sb.auth.updateUser({ password: d.p1 });
    if (error) { ui.error = traducirError(error); render(); return; }
    ui.error = '';
    await guardar(sb.from('perfiles').update({ debe_cambiar_clave: false }).eq('id', me().id), 'Contraseña guardada');
  }
});

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  if (!b || b.dataset.a === 'check' || b.dataset.a === 'filtro') return;
  const { a, id } = b.dataset;
  const tarea = () => db.tareas.find(t => t.id === id);
  switch (a) {
    case 'salir': await guardarPendientes(); await sb.auth.signOut(); return;
    case 'instalar': instalarApp(); return;
    case 'clave':
      abrirModal(`
        <form class="form"><h2>Cambiar contraseña</h2>
          <label>Contraseña nueva<input type="password" name="p1" required minlength="8" autocomplete="new-password"></label>
          <label>Repetir contraseña<input type="password" name="p2" required minlength="8" autocomplete="new-password"></label>
          ${botonesForm('Guardar')}
        </form>`, async d => {
        if (d.p1 !== d.p2) { toast('Las dos contraseñas no coinciden.'); return false; }
        const { error } = await sb.auth.updateUser({ password: d.p1 });
        if (error) { toast(traducirError(error)); return false; }
        toast('Contraseña cambiada');
      });
      return;
    case 'ir-tab':
      e.preventDefault(); ui.tab = b.dataset.tab;
      if (ruta() !== 'tareas') location.hash = '#/tareas'; else render();
      return;
    case 'tab': ui.tab = b.dataset.tab; render(); return;
    case 'ver-clave': {
      const campo = b.parentElement.querySelector('input'), ver = campo.type === 'password', t = ver ? 'Ocultar contraseña' : 'Mostrar contraseña';
      campo.type = ver ? 'text' : 'password';
      b.setAttribute('aria-pressed', ver); b.setAttribute('aria-label', t); b.title = t;
      campo.focus(); return;
    }
    case 'cerrar': $('#modal').close(); return;
    case 'estado': {
      const v = b.dataset.v;
      b.disabled = true;
      await guardar(sb.from('tareas').update({ estado: v }).eq('id', id),
        v === 'hecha' ? '¡Tarea realizada!' : v === 'en_curso' ? 'Tarea en curso' : 'Tarea reabierta');
      return;
    }
    case 'nueva-tarea': formTarea(); return;
    case 'editar-tarea': formTarea(tarea()); return;
    case 'borrar-tarea':
      if (!confirm('¿Eliminar esta tarea?')) return;
      await guardar(sb.from('tareas').delete().eq('id', id), 'Tarea eliminada'); return;
    case 'leida': {
      b.disabled = true;
      const { error } = await sb.from('notas_leidas').insert({ nota_id: id, usuario_id: me().id });
      if (error && error.code !== '23505') { toast(traducirError(error)); b.disabled = false; return; }
      await guardar(Promise.resolve({ error: null }));
      return;
    }
    case 'nueva-nota': formNota(); return;
    case 'borrar-nota':
      if (!confirm('¿Eliminar esta nota?')) return;
      await guardar(sb.from('notas').delete().eq('id', id), 'Nota eliminada'); return;
    case 'nueva-cl': formChecklist(); return;
    case 'reiniciar-cl':
      if (!confirm('¿Destildar todos los ítems de esta checklist?')) return;
      await guardar(sb.from('checklist_items').update({ hecho: false }).eq('checklist_id', id), 'Checklist reiniciada'); return;
    case 'borrar-cl':
      if (!confirm('¿Eliminar esta checklist?')) return;
      await guardar(sb.from('checklists').delete().eq('id', id), 'Checklist eliminada'); return;
    case 'editar-persona': formPersona(db.users.find(u => u.id === id)); return;
    case 'mas-movil': ui.masMovil = !ui.masMovil; render(); return;
    case 'cerrar-mas': ui.masMovil = false; return;
    case 'sub-hijas': ui.abiertos[`hijas-${id}`] = b.dataset.v !== 'true'; render(); return;
    case 'sub-toggle': {
      const enSeccion = ruta().split('/')[0] === id;
      const abierto = enSeccion ? ui.abiertos[id] !== false : !!ui.abiertos[id];
      ui.abiertos[id] = !abierto; render(); return;
    }
    case 'nueva-nov': formNovedad(); return;
    case 'nov-mas': { const m = $('#nov-mas'); m.hidden = !m.hidden; b.innerHTML = m.hidden ? '▾ Más opciones <small>origen, responsable y observación</small>' : '▴ Menos opciones'; return; }
    case 'nov-estado': ui.novEstado = b.dataset.v; render(); return;
    case 'nov-cargada': b.disabled = true; await guardar(sb.from('novedades').update({ estado: 'cargada' }).eq('id', id), 'Marcada como cargada en el SAP'); return;
    case 'nov-pendiente': await guardar(sb.from('novedades').update({ estado: 'pendiente' }).eq('id', id), 'Volvió a pendiente'); return;
    case 'nov-borrar':
      if (!confirm('¿Eliminar esta novedad?')) return;
      await guardar(sb.from('novedades').delete().eq('id', id), 'Novedad eliminada'); return;
    default: return;
  }
});

document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.a === 'filtro') { ui.filtroPersona = el.value; render(); return; }
  if (el.dataset.a === 'nov-filtro') { ui.novFiltro = el.value; render(); return; }
  if (el.dataset.a === 'nov-q') { ui.novQ = el.value; render(); return; }
  if (el.dataset.a === 'tipo-tarea') {
    const c = $('#con-pasos');
    if (c) c.hidden = !PLANTILLA_DE_TIPO[el.value];
    return;
  }
  if (el.dataset.a === 'plantilla-cl') {
    const f = el.form, pasos = PLANTILLAS_CL[el.value];
    if (pasos) { f.titulo.value = el.value; f.items.value = pasos.join('\n'); }
    return;
  }
  if (el.dataset.a === 'check') {
    el.disabled = true;
    await guardar(sb.from('checklist_items').update({ hecho: el.checked }).eq('id', el.dataset.it));
  }
});

window.addEventListener('hashchange', () => { ui.masMovil = false; render(); });

// Actualiza los datos al volver a la pestaña y cada 2 minutos (si no hay un formulario abierto).
async function refrescar() {
  if (!sesion || $('#modal').open) return;
  const foco = document.activeElement;
  if (foco && /^(INPUT|TEXTAREA|SELECT)$/.test(foco.tagName)) return;   // alguien está escribiendo: no interrumpir
  try { await recargar(); render(); } catch (e) { /* sin conexión: se reintenta después */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refrescar(); });
setInterval(refrescar, 120000);

// ---------- inicio ----------
async function alCambiarSesion(s) {
  sesion = s;
  if (!sesion) { if (db.users.length) { limpiarHerramientas(); reg.filas = null; reg.quien = ''; } db = vacio(); cargando = false; $('#toast').classList.remove('ver'); render(); return; }
  cargando = true; render();
  try { await recargar(); }
  catch (e) { toast(traducirError(e)); }
  ui.tab = 'hoy'; ui.filtroPersona = 'todas'; ui.error = '';
  if (ruta() !== 'inicio') history.replaceState(null, '', '#/inicio');
  cargando = false; render();
}

sb.auth.onAuthStateChange((evento, s) => {
  if (evento === 'SIGNED_IN' && sesion?.user?.id === s?.user?.id) { sesion = s; return; }  // renovación de sesión
  if (evento === 'TOKEN_REFRESHED' || evento === 'USER_UPDATED') { sesion = s; return; }
  setTimeout(() => alCambiarSesion(s), 0);
});

// Al pegar el texto de un decreto en "Nueva novedad", completa tipo, legajos y decreto.
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset?.a !== 'nov-texto') return;
  const f = el.form, d = detectarNovedad(el.value), avisos = [];
  if (d.tipo) { f.tipo.value = d.tipo; avisos.push(NOV_TIPOS[d.tipo]); }
  if (d.legajos.length) { f.legajos.value = d.legajos.join(', '); avisos.push(`${d.legajos.length} legajo${d.legajos.length > 1 ? 's' : ''}`); }
  if (d.decreto) { f.decreto.value = d.decreto; avisos.push(`decreto ${d.decreto}`); }
  $('#nov-detectado').textContent = avisos.length ? `Completado automáticamente: ${avisos.join(' · ')}. Revisalo antes de guardar.` : '';
});

// ---------- instalar como app (acceso directo en el celular o la computadora) ----------
let pedidoInstalar = null;   // lo da Chrome/Edge/Android cuando la web se puede instalar
const yaInstalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function botonInstalar(tam) {
  if (yaInstalada() || (!pedidoInstalar && !esIOS())) return '';
  return `<button class="btn-sec ${tam}" data-a="instalar">${tam ? '<span class="t-largo">Instalar app</span><span class="t-corto">Instalar</span>' : 'Instalar app'}</button>`;
}
async function instalarApp() {
  if (pedidoInstalar) {
    pedidoInstalar.prompt();
    const { outcome } = await pedidoInstalar.userChoice;
    pedidoInstalar = null;
    if (outcome === 'accepted') toast('Listo: Tareas FV quedó instalada');
    render();
    return;
  }
  // iPhone / iPad: Safari no tiene botón automático, se hace desde Compartir.
  const d = $('#modal');
  d.innerHTML = `<div class="form"><h2>Agregar a la pantalla de inicio</h2>
    <ol class="pasos">
      <li>Abrí esta página en <b>Safari</b>.</li>
      <li>Tocá el botón <b>Compartir</b> (el cuadrado con la flecha hacia arriba).</li>
      <li>Elegí <b>Agregar a pantalla de inicio</b> y tocá <b>Agregar</b>.</li>
    </ol>
    <p class="sub">Queda el ícono de Tareas FV en el celular y se abre como una app.</p>
    <div class="acciones fin"><button class="btn" data-a="cerrar">Entendido</button></div></div>`;
  d.showModal();
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); pedidoInstalar = e; render(); });
window.addEventListener('appinstalled', () => { pedidoInstalar = null; render(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
