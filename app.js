'use strict';
/* Tareas FV — versión de prueba.
   Por ahora los datos se guardan en este navegador (localStorage).
   En la etapa 2 esta capa se reemplaza por Supabase. */

const KEY = 'tareasfv_demo_v2';
const SKEY = 'tareasfv_sesion';

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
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
const iniciales = n => n.split(' ').filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join('');

const ESTADOS = { pendiente: 'Pendiente', en_curso: 'En curso', hecha: 'Realizada' };
const PRIOS = { alta: 'Alta', media: 'Media', baja: 'Baja' };
const ORDEN_PRIO = { alta: 0, media: 1, baja: 2 };

// ---------- datos de ejemplo ----------
function seed() {
  const ahora = new Date().toISOString();
  const users = [
    { id: 'u1', nombre: 'Natalia Luro', rol: 'directora', area: 'Dirección General', email: 'directora@ejemplo.com' },
    { id: 'u2', nombre: 'Jorge Ruiz', rol: 'integrante', area: 'Administración', email: 'jorge@ejemplo.com' },
    { id: 'u3', nombre: 'Carla Díaz', rol: 'integrante', area: 'Mesa de Entradas', email: 'carla@ejemplo.com' },
    { id: 'u4', nombre: 'Pablo Sosa', rol: 'integrante', area: 'Territorio', email: 'pablo@ejemplo.com' },
  ];
  const t = (titulo, descripcion, asignadoA, dias, prioridad, estado = 'pendiente') => ({
    id: uid(), titulo, descripcion, asignadoA, fecha: masDias(dias), prioridad, estado,
    creadoEn: ahora, completadoEn: estado === 'hecha' ? ahora : null, completadoPor: estado === 'hecha' ? asignadoA : null,
  });
  const tareas = [
    t('Responder notas del Concejo Deliberante', 'Revisar las 3 notas ingresadas el viernes y preparar la respuesta.', 'u2', 0, 'alta'),
    t('Actualizar planilla de expedientes', 'Cargar los expedientes ingresados esta semana.', 'u3', 0, 'media', 'en_curso'),
    t('Relevamiento en el barrio', 'Visitar y registrar los pedidos de los vecinos.', 'u4', 0, 'alta'),
    t('Preparar informe mensual', 'Resumen de actividades del mes para la Dirección.', 'u2', 1, 'media'),
    t('Coordinar entrega de materiales', 'Confirmar horario con el depósito.', 'u4', 1, 'baja'),
    t('Archivar documentación del mes pasado', '', 'u3', -2, 'baja'),
    t('Reunión con delegados', 'Llevar el listado de pedidos pendientes.', 'u4', 5, 'media'),
    t('Enviar listado de proveedores', '', 'u2', -1, 'media', 'hecha'),
    t('Escanear actas firmadas', '', 'u3', -1, 'baja', 'hecha'),
  ];
  const n = (tipo, titulo, texto, para, leidaPor = []) => ({ id: uid(), tipo, titulo, texto, para, creadoEn: ahora, leidaPor });
  const notas = [
    n('advertencia', 'Cierre de expedientes', 'El jueves vence el plazo para cerrar los expedientes del mes. No lo dejen para último momento.', 'todos', ['u4']),
    n('nota', 'Bienvenidos al sistema', 'A partir de ahora las tareas se asignan por acá. Cualquier duda, me consultan.', 'todos', ['u2', 'u3']),
    n('nota', 'Informe mensual', 'Jorge, sumá al informe los números de atención al público.', 'u2'),
    n('advertencia', 'Documentación incompleta', 'Carla, faltan firmas en dos actas de la semana pasada.', 'u3'),
  ];
  const cl = (titulo, para, items) => ({ id: uid(), titulo, para, creadoEn: ahora, items: items.map(texto => ({ id: uid(), texto, hecho: false, hechoPor: null })) });
  const checklists = [
    cl('Apertura de oficina', 'todos', ['Encender equipos y revisar el mail', 'Revisar mesa de entradas', 'Actualizar la agenda del día']),
    cl('Preparar reunión del lunes', 'u2', ['Reservar la sala', 'Imprimir el orden del día', 'Confirmar asistentes']),
  ];
  return { users, tareas, notas, checklists };
}

function load() {
  try { const s = localStorage.getItem(KEY); if (s) return JSON.parse(s); } catch (e) { /* sin almacenamiento */ }
  return seed();
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* sin almacenamiento */ } }

// ---------- estado ----------
let db = load();
let meId = null;
try { meId = localStorage.getItem(SKEY); } catch (e) { /* nada */ }
const ui = { tab: 'hoy', filtroPersona: 'todas' };

const me = () => db.users.find(u => u.id === meId);
const esDir = () => me()?.rol === 'directora';
const nombre = id => id === 'todos' ? 'Todo el equipo' : (db.users.find(u => u.id === id)?.nombre ?? 'Sin asignar');
const integrantes = () => db.users.filter(u => u.rol !== 'directora');

function tareasVisibles(conFiltro = true) {
  let ts = db.tareas;
  if (!esDir()) ts = ts.filter(t => t.asignadoA === meId);
  else if (conFiltro && ui.filtroPersona !== 'todas') ts = ts.filter(t => t.asignadoA === ui.filtroPersona);
  return ts;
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
const notasVisibles = () => (esDir() ? db.notas : db.notas.filter(n => n.para === 'todos' || n.para === meId))
  .slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
const noLeida = n => !n.leidaPor.includes(meId);
const checklistsVisibles = () => esDir() ? db.checklists : db.checklists.filter(c => c.para === 'todos' || c.para === meId);
const ruta = () => location.hash.replace(/^#\/?/, '') || 'inicio';

// ---------- vistas ----------
function render() {
  const app = $('#app');
  if (!me()) { app.className = ''; app.innerHTML = vLogin(); return; }
  let r = ruta();
  const vistas = { inicio: vInicio, tareas: vTareas, notas: vNotas, checklists: vChecklists, equipo: vEquipo };
  if (!vistas[r] || (r === 'equipo' && !esDir())) r = 'inicio';
  const sinLeer = esDir() ? 0 : notasVisibles().filter(noLeida).length;
  const links = [['inicio', 'Inicio', '⌂'], ['tareas', 'Tareas', '✓'], ['notas', 'Notas', '✎'], ['checklists', 'Checklists', '☰']];
  if (esDir()) links.push(['equipo', 'Equipo', '◉']);
  app.className = 'shell';
  app.innerHTML = `
    <header class="top">
      <div class="marca"><img src="icons/icon-192.png" alt="" class="marca-logo">Tareas <b>FV</b><span class="demo">Versión de prueba</span></div>
      <div class="yo">
        <span class="avatar">${iniciales(me().nombre)}</span>
        <span class="yo-txt">${esc(me().nombre)}<small>${esDir() ? 'Directora General' : esc(me().area)}</small></span>
        <button class="btn-sec chico" data-a="salir">Salir</button>
      </div>
    </header>
    <nav class="nav">${links.map(([id, t, i]) => `
      <a href="#/${id}" class="${r === id ? 'act' : ''}"><span class="ico">${i}</span><span>${t}</span>${id === 'notas' && sinLeer ? `<b class="badge">${sinLeer}</b>` : ''}</a>`).join('')}
    </nav>
    <main class="main">${vistas[r]()}</main>`;
}

function vLogin() {
  return `
  <div class="login"><div class="login-card">
    <img src="icons/logo-transparente.png" alt="" class="login-logo">
    <h1>Tareas <b>FV</b></h1>
    <p class="sub">Organización y seguimiento de tareas del equipo</p>
    <div class="aviso-demo">Versión de prueba: elegí con qué usuario entrar para ver cómo lo ve cada uno.</div>
    ${db.users.map(u => `
      <button class="user-btn" data-a="entrar" data-id="${u.id}">
        <span class="avatar">${iniciales(u.nombre)}</span>
        <span><b>${esc(u.nombre)}</b><small>${u.rol === 'directora' ? 'Directora General' : esc(u.area)}</small></span>
      </button>`).join('')}
    <button class="link" data-a="reset">Restablecer datos de prueba</button>
  </div></div>`;
}

function saludo() {
  const h = new Date().getHours();
  return h < 13 ? 'Buen día' : h < 20 ? 'Buenas tardes' : 'Buenas noches';
}

function vInicio() {
  const g = grupos(tareasVisibles(false));
  const sinLeer = esDir() ? [] : notasVisibles().filter(noLeida);
  const cards = [
    ['hoy', 'Para hoy', g.hoy.length, ''],
    ['manana', 'Mañana', g.manana.length, ''],
    ['vencidas', 'Vencidas', g.vencidas.length, g.vencidas.length ? 'alerta' : ''],
    ['hechas', 'Realizadas', g.hechas.length, 'ok'],
  ];
  let resumen = '';
  if (esDir()) {
    resumen = `
    <section class="bloque"><h2>Resumen por persona</h2>
      <div class="tabla-wrap"><table class="tabla">
        <thead><tr><th>Integrante</th><th>Hoy</th><th>Vencidas</th><th>Realizadas</th></tr></thead>
        <tbody>${integrantes().map(u => {
          const gu = grupos(db.tareas.filter(t => t.asignadoA === u.id));
          return `<tr><td><b>${esc(u.nombre)}</b><br><small>${esc(u.area)}</small></td><td>${gu.hoy.length}</td>
            <td class="${gu.vencidas.length ? 'rojo' : ''}">${gu.vencidas.length}</td><td>${gu.hechas.length}</td></tr>`;
        }).join('')}</tbody>
      </table></div>
    </section>`;
  }
  return `
    <div class="cabecera"><div><h1>${saludo()}, ${esc(me().nombre.split(' ')[0])}</h1><p class="sub cap">${fechaLarga(new Date())}</p></div>
      ${esDir() ? '<button class="btn" data-a="nueva-tarea">+ Nueva tarea</button>' : ''}</div>
    <div class="cards">${cards.map(([tab, t, n, c]) => `
      <button class="card-num ${c}" data-a="ir-tab" data-tab="${tab}"><span class="num">${n}</span><span>${t}</span></button>`).join('')}
    </div>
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
  const acc = [];
  if (t.estado === 'pendiente') acc.push(`<button class="btn-sec chico" data-a="estado" data-id="${t.id}" data-v="en_curso">Empezar</button>`);
  if (t.estado !== 'hecha') acc.push(`<button class="btn chico" data-a="estado" data-id="${t.id}" data-v="hecha">Marcar realizada</button>`);
  if (t.estado === 'hecha' && esDir()) acc.push(`<button class="btn-sec chico" data-a="estado" data-id="${t.id}" data-v="pendiente">Reabrir</button>`);
  if (esDir()) {
    acc.push(`<button class="btn-sec chico" data-a="editar-tarea" data-id="${t.id}">Editar</button>`);
    acc.push(`<button class="btn-peligro chico" data-a="borrar-tarea" data-id="${t.id}">Eliminar</button>`);
  }
  return `
  <article class="tarea prio-${t.prioridad} ${t.estado === 'hecha' ? 'hecha' : ''}">
    <div class="tarea-top"><h3>${esc(t.titulo)}</h3><span class="chip est-${t.estado}">${ESTADOS[t.estado]}</span></div>
    ${t.descripcion ? `<p class="desc">${esc(t.descripcion)}</p>` : ''}
    <div class="meta">
      ${esDir() ? `<span>👤 ${esc(nombre(t.asignadoA))}</span>` : ''}
      <span class="${venc ? 'rojo' : ''}">📅 ${fechaCorta(t.fecha)}${venc ? ' · vencida' : ''}</span>
      <span class="prio-txt">Prioridad ${PRIOS[t.prioridad].toLowerCase()}</span>
      ${t.estado === 'hecha' && t.completadoEn ? `<span>✔ ${fechaHora(t.completadoEn)}</span>` : ''}
    </div>
    <div class="acciones">${acc.join('')}</div>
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
  return `
    <div class="cabecera"><h1>Tareas</h1>
      ${esDir() ? `<div class="fila">
        <select data-a="filtro" aria-label="Filtrar por persona">
          <option value="todas">Todas las personas</option>
          ${integrantes().map(u => `<option value="${u.id}" ${ui.filtroPersona === u.id ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
        </select>
        <button class="btn" data-a="nueva-tarea">+ Nueva tarea</button></div>` : ''}
    </div>
    <div class="tabs">${tabs.map(([id, t]) => `
      <button class="tab ${ui.tab === id ? 'act' : ''} ${id === 'vencidas' && g.vencidas.length ? 'tab-alerta' : ''}" data-a="tab" data-tab="${id}">${t} <span>${g[id].length}</span></button>`).join('')}
    </div>
    ${lista.length ? lista.map(tarjetaTarea).join('') : `<p class="vacio">${vacios[ui.tab]}</p>`}`;
}

function tarjetaNota(n) {
  const leida = !noLeida(n);
  let pie;
  if (esDir()) {
    const esperados = n.para === 'todos' ? integrantes().map(u => u.id) : [n.para];
    const leyeron = esperados.filter(id => n.leidaPor.includes(id));
    pie = `<span class="sub">Leída por ${leyeron.length} de ${esperados.length}${leyeron.length ? ': ' + leyeron.map(id => esc(nombre(id).split(' ')[0])).join(', ') : ''}</span>
      <button class="btn-peligro chico" data-a="borrar-nota" data-id="${n.id}">Eliminar</button>`;
  } else {
    pie = leida ? '<span class="ok-txt">✓ Leída</span>' : `<button class="btn chico" data-a="leida" data-id="${n.id}">Marcar como leída</button>`;
  }
  return `
  <article class="nota ${n.tipo} ${!esDir() && !leida ? 'sin-leer' : ''}">
    <div class="tarea-top"><h3>${n.tipo === 'advertencia' ? '⚠️ ' : ''}${esc(n.titulo)}</h3>
      <span class="chip">${n.para === 'todos' ? 'Todo el equipo' : (esDir() ? 'Para ' + esc(nombre(n.para)) : 'Personal')}</span></div>
    <p class="desc">${esc(n.texto)}</p>
    <div class="meta"><span>${fechaHora(n.creadoEn)}</span></div>
    <div class="acciones">${pie}</div>
  </article>`;
}

function vNotas() {
  const ns = notasVisibles();
  return `
    <div class="cabecera"><h1>Notas y avisos</h1>${esDir() ? '<button class="btn" data-a="nueva-nota">+ Nueva nota</button>' : ''}</div>
    ${ns.length ? ns.map(tarjetaNota).join('') : '<p class="vacio">No hay notas.</p>'}`;
}

function vChecklists() {
  const cs = checklistsVisibles();
  return `
    <div class="cabecera"><h1>Checklists</h1>${esDir() ? '<button class="btn" data-a="nueva-cl">+ Nueva checklist</button>' : ''}</div>
    ${cs.length ? cs.map(c => {
      const hechos = c.items.filter(i => i.hecho).length, pct = c.items.length ? Math.round(hechos / c.items.length * 100) : 0;
      return `
      <article class="checklist">
        <div class="tarea-top"><h3>${esc(c.titulo)}</h3><span class="chip">${c.para === 'todos' ? 'Todo el equipo' : esc(nombre(c.para))}</span></div>
        <div class="progreso"><div style="width:${pct}%"></div></div>
        <p class="sub">${hechos} de ${c.items.length} completos</p>
        <ul class="items">${c.items.map(i => `
          <li><label class="${i.hecho ? 'tachado' : ''}"><input type="checkbox" data-a="check" data-cl="${c.id}" data-it="${i.id}" ${i.hecho ? 'checked' : ''}>
            <span>${esc(i.texto)}${i.hecho && i.hechoPor ? ` <small>· ${esc(nombre(i.hechoPor).split(' ')[0])}</small>` : ''}</span></label></li>`).join('')}
        </ul>
        ${esDir() ? `<div class="acciones"><button class="btn-sec chico" data-a="reiniciar-cl" data-id="${c.id}">Reiniciar</button>
          <button class="btn-peligro chico" data-a="borrar-cl" data-id="${c.id}">Eliminar</button></div>` : ''}
      </article>`;
    }).join('') : '<p class="vacio">No hay checklists.</p>'}`;
}

function vEquipo() {
  return `
    <div class="cabecera"><h1>Equipo</h1><button class="btn" data-a="nuevo-integrante">+ Agregar integrante</button></div>
    <div class="tabla-wrap"><table class="tabla">
      <thead><tr><th>Nombre</th><th>Área</th><th>Mail</th><th>Pendientes</th><th></th></tr></thead>
      <tbody>${db.users.map(u => {
        const pend = db.tareas.filter(t => t.asignadoA === u.id && t.estado !== 'hecha').length;
        return `<tr><td><b>${esc(u.nombre)}</b>${u.rol === 'directora' ? ' <span class="chip">Directora</span>' : ''}</td><td>${esc(u.area)}</td>
          <td>${esc(u.email)}</td><td>${u.rol === 'directora' ? '—' : pend}</td>
          <td>${u.rol === 'directora' ? '' : `<button class="btn-peligro chico" data-a="quitar-integrante" data-id="${u.id}">Quitar</button>`}</td></tr>`;
      }).join('')}</tbody>
    </table></div>
    <p class="sub">En la versión final, cada integrante recibe una invitación por mail y crea su propia contraseña.</p>`;
}

// ---------- formularios ----------
function abrirModal(html, alGuardar) {
  const d = $('#modal');
  d.innerHTML = html;
  const f = d.querySelector('form');
  f.addEventListener('submit', e => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(f));
    if (alGuardar(datos) === false) return;
    d.close(); save(); render();
  });
  d.showModal();
  const primero = f.querySelector('input,textarea,select');
  if (primero) primero.focus();
}

const opcionesPersonas = (sel, conTodos) =>
  (conTodos ? `<option value="todos" ${sel === 'todos' ? 'selected' : ''}>Todo el equipo</option>` : '') +
  integrantes().map(u => `<option value="${u.id}" ${sel === u.id ? 'selected' : ''}>${esc(u.nombre)} — ${esc(u.area)}</option>`).join('');

const botonesForm = txt => `<div class="acciones fin"><button type="button" class="btn-sec" data-a="cerrar">Cancelar</button><button class="btn" type="submit">${txt}</button></div>`;

function formTarea(t) {
  const x = t || { titulo: '', descripcion: '', asignadoA: ui.filtroPersona !== 'todas' ? ui.filtroPersona : '', fecha: hoy(), prioridad: 'media' };
  abrirModal(`
    <form class="form"><h2>${t ? 'Editar tarea' : 'Nueva tarea'}</h2>
      <label>Tarea<input name="titulo" required maxlength="120" value="${esc(x.titulo)}"></label>
      <label>Detalle (opcional)<textarea name="descripcion" rows="3">${esc(x.descripcion)}</textarea></label>
      <label>Responsable<select name="asignadoA" required><option value="">Elegir…</option>${opcionesPersonas(x.asignadoA, false)}</select></label>
      <div class="dos">
        <label>Fecha<input type="date" name="fecha" required value="${x.fecha}"></label>
        <label>Prioridad<select name="prioridad">${Object.entries(PRIOS).map(([k, v]) => `<option value="${k}" ${x.prioridad === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      </div>
      ${botonesForm(t ? 'Guardar cambios' : 'Crear tarea')}
    </form>`, d => {
    if (t) Object.assign(t, d);
    else db.tareas.push({ id: uid(), ...d, estado: 'pendiente', creadoEn: new Date().toISOString(), completadoEn: null, completadoPor: null });
    toast(t ? 'Tarea actualizada' : `Tarea asignada a ${nombre(d.asignadoA)}`);
  });
}

function formNota() {
  abrirModal(`
    <form class="form"><h2>Nueva nota</h2>
      <div class="dos">
        <label>Tipo<select name="tipo"><option value="nota">Nota</option><option value="advertencia">Advertencia</option></select></label>
        <label>Para<select name="para">${opcionesPersonas('todos', true)}</select></label>
      </div>
      <label>Título<input name="titulo" required maxlength="100"></label>
      <label>Mensaje<textarea name="texto" rows="4" required></textarea></label>
      ${botonesForm('Publicar nota')}
    </form>`, d => {
    db.notas.push({ id: uid(), ...d, creadoEn: new Date().toISOString(), leidaPor: [] });
    toast('Nota publicada');
  });
}

function formChecklist() {
  abrirModal(`
    <form class="form"><h2>Nueva checklist</h2>
      <label>Título<input name="titulo" required maxlength="100"></label>
      <label>Para<select name="para">${opcionesPersonas('todos', true)}</select></label>
      <label>Ítems (uno por línea)<textarea name="items" rows="6" required placeholder="Revisar mail&#10;Ordenar escritorio&#10;Cargar planilla"></textarea></label>
      ${botonesForm('Crear checklist')}
    </form>`, d => {
    const items = d.items.split('\n').map(s => s.trim()).filter(Boolean);
    if (!items.length) { toast('Agregá al menos un ítem'); return false; }
    db.checklists.push({ id: uid(), titulo: d.titulo, para: d.para, creadoEn: new Date().toISOString(),
      items: items.map(texto => ({ id: uid(), texto, hecho: false, hechoPor: null })) });
    toast('Checklist creada');
  });
}

function formIntegrante() {
  abrirModal(`
    <form class="form"><h2>Agregar integrante</h2>
      <label>Nombre y apellido<input name="nombre" required maxlength="80"></label>
      <label>Área<input name="area" required maxlength="80"></label>
      <label>Mail<input type="email" name="email" required></label>
      ${botonesForm('Agregar')}
    </form>`, d => {
    db.users.push({ id: uid(), rol: 'integrante', ...d });
    toast(`${d.nombre} agregado al equipo`);
  });
}

// ---------- aviso flotante ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('ver');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('ver'), 2500);
}

// ---------- eventos ----------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (!b || b.dataset.a === 'check' || b.dataset.a === 'filtro') return;
  const { a, id } = b.dataset;
  const tarea = () => db.tareas.find(t => t.id === id);
  switch (a) {
    case 'entrar':
      meId = id; ui.tab = 'hoy'; ui.filtroPersona = 'todas';
      try { localStorage.setItem(SKEY, id); } catch (err) { /* nada */ }
      if (ruta() !== 'inicio') location.hash = '#/inicio'; else render();
      return;
    case 'salir':
      meId = null; try { localStorage.removeItem(SKEY); } catch (err) { /* nada */ }
      render(); return;
    case 'reset':
      if (confirm('¿Volver a los datos de prueba originales? Se pierden los cambios.')) { db = seed(); save(); render(); toast('Datos restablecidos'); }
      return;
    case 'ir-tab':
      e.preventDefault(); ui.tab = b.dataset.tab;
      if (ruta() !== 'tareas') location.hash = '#/tareas'; else render();
      return;
    case 'tab': ui.tab = b.dataset.tab; render(); return;
    case 'cerrar': $('#modal').close(); return;
    case 'estado': {
      const t = tarea(); if (!t) return;
      t.estado = b.dataset.v;
      if (t.estado === 'hecha') { t.completadoEn = new Date().toISOString(); t.completadoPor = meId; toast('¡Tarea realizada!'); }
      else { t.completadoEn = null; t.completadoPor = null; toast(t.estado === 'en_curso' ? 'Tarea en curso' : 'Tarea reabierta'); }
      break;
    }
    case 'nueva-tarea': formTarea(); return;
    case 'editar-tarea': formTarea(tarea()); return;
    case 'borrar-tarea':
      if (!confirm('¿Eliminar esta tarea?')) return;
      db.tareas = db.tareas.filter(t => t.id !== id); toast('Tarea eliminada'); break;
    case 'leida': {
      const n = db.notas.find(x => x.id === id);
      if (n && !n.leidaPor.includes(meId)) n.leidaPor.push(meId);
      break;
    }
    case 'nueva-nota': formNota(); return;
    case 'borrar-nota':
      if (!confirm('¿Eliminar esta nota?')) return;
      db.notas = db.notas.filter(n => n.id !== id); toast('Nota eliminada'); break;
    case 'nueva-cl': formChecklist(); return;
    case 'reiniciar-cl': {
      const c = db.checklists.find(x => x.id === id);
      if (c) c.items.forEach(i => { i.hecho = false; i.hechoPor = null; });
      toast('Checklist reiniciada'); break;
    }
    case 'borrar-cl':
      if (!confirm('¿Eliminar esta checklist?')) return;
      db.checklists = db.checklists.filter(c => c.id !== id); toast('Checklist eliminada'); break;
    case 'nuevo-integrante': formIntegrante(); return;
    case 'quitar-integrante': {
      const u = db.users.find(x => x.id === id);
      if (!u || !confirm(`¿Quitar a ${u.nombre} del equipo? Sus tareas quedan sin asignar.`)) return;
      db.users = db.users.filter(x => x.id !== id); toast('Integrante quitado'); break;
    }
    default: return;
  }
  save(); render();
});

document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.a === 'filtro') { ui.filtroPersona = el.value; render(); return; }
  if (el.dataset.a === 'check') {
    const c = db.checklists.find(x => x.id === el.dataset.cl);
    const i = c?.items.find(x => x.id === el.dataset.it);
    if (!i) return;
    i.hecho = el.checked; i.hechoPor = el.checked ? meId : null;
    save(); render();
  }
});

window.addEventListener('hashchange', render);
render();
