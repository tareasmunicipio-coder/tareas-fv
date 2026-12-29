'use strict';
/* Tareas FV — Borradores automáticos y registro de movimientos.
   Lo que se está escribiendo se guarda solo en Supabase (tabla "borradores") y se puede
   retomar otro día o desde otra computadora. Cada persona ve solo los suyos.
   Si todavía no se corrió supabase/borradores-y-registro.sql, db.borradores es null
   y el resto del sistema sigue funcionando igual. */

const BORR_ESPERA = 2000;       // guarda como mucho cada 2 segundos mientras se escribe
const BORR_REINTENTO = 10000;   // si no hay conexión, vuelve a probar
const borr = { pend: new Map(), cola: Promise.resolve() };

const borradorDe = clave => (db.borradores || []).find(b => b.clave === clave);
const quitarLocal = clave => { if (db.borradores) db.borradores = db.borradores.filter(b => b.clave !== clave); };

// Anota que hay algo para guardar. "obtener" devuelve los datos, o null si ya no queda nada para guardar.
function programarBorrador(clave, obtener, avisar = () => {}, espera = BORR_ESPERA) {
  if (!db.borradores || !sesion) return;
  const antes = borr.pend.get(clave);
  if (antes) { antes.obtener = obtener; antes.avisar = avisar; return; }
  borr.pend.set(clave, { obtener, avisar, t: setTimeout(() => guardarBorrador(clave), espera) });
}
// Las escrituras van de a una y en orden, para que un guardado viejo no pise a uno nuevo.
function guardarBorrador(clave) {
  const p = borr.pend.get(clave);
  if (!p) return borr.cola;
  clearTimeout(p.t); borr.pend.delete(clave);
  const usuario_id = sesion?.user?.id, datos = p.obtener();
  borr.cola = borr.cola.then(async () => {
    if (!usuario_id || sesion?.user?.id !== usuario_id) return;
    if (!datos && !borradorDe(clave)) return;
    let error;
    try {
      ({ error } = datos
        ? await sb.from('borradores').upsert({ usuario_id, clave, datos }, { onConflict: 'usuario_id,clave' })
        : await sb.from('borradores').delete().eq('usuario_id', usuario_id).eq('clave', clave));
    } catch (e) { error = e; }
    if (error) {
      p.avisar('No se pudo guardar el borrador. Se vuelve a intentar solo.', true);
      programarBorrador(clave, p.obtener, p.avisar, BORR_REINTENTO);
      return;
    }
    quitarLocal(clave);
    if (datos && db.borradores) db.borradores.push({ clave, datos, actualizadoEn: new Date().toISOString() });
    p.avisar(datos ? `Borrador guardado a las ${new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : '');
  });
  return borr.cola;
}
async function guardarPendientes() {
  revisarHerramientas();
  [...borr.pend.keys()].forEach(guardarBorrador);
  await borr.cola;
}
// Borra el borrador (porque se guardó de forma definitiva o porque se descartó).
function borrarBorrador(clave) {
  const usuario_id = sesion?.user?.id;
  const olvidar = () => { clearTimeout(borr.pend.get(clave)?.t); borr.pend.delete(clave); };
  olvidar();
  borr.cola = borr.cola.then(async () => {
    olvidar();
    if (!borradorDe(clave)) return;
    let error;
    try { ({ error } = await sb.from('borradores').delete().eq('usuario_id', usuario_id).eq('clave', clave)); } catch (e) { error = e; }
    if (error) toast('No se pudo borrar el borrador. Podés descartarlo desde Inicio.');
    else quitarLocal(clave);
  });
  return borr.cola;
}
// Al cerrar o cambiar de pestaña: manda lo pendiente con un pedido que sigue aunque la página se cierre.
function enviarAlCerrar() {
  revisarHerramientas();
  if (!sesion) return;
  for (const [clave, p] of borr.pend) {
    const datos = p.obtener();
    if (!datos) continue;
    fetch(`${window.FV_CONFIG.url}/rest/v1/borradores?on_conflict=usuario_id,clave`, {
      method: 'POST', keepalive: true,
      headers: { apikey: window.FV_CONFIG.key, Authorization: `Bearer ${sesion.access_token}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ usuario_id: sesion.user.id, clave, datos }),
    }).catch(() => {});
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') enviarAlCerrar(); });
window.addEventListener('pagehide', enviarAlCerrar);

// ---------- formularios (ventanas) ----------
// Se guardan solo los campos que la persona cambió: al retomar la edición de algo que
// mientras tanto modificó otra persona, no se pisa el resto.
function valoresForm(f) {
  const v = {};
  for (const el of f.elements) {
    if (!el.name || el.disabled || el.type === 'password' || el.type === 'hidden' || el.type === 'file') continue;
    v[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return v;
}
// b = { clave, reabrir }. Devuelve lo que abrirModal necesita al enviar y al cerrar.
function conectarBorrador(f, b) {
  if (!db.borradores) return null;
  const inicial = valoresForm(f), guardado = borradorDe(b.clave);
  const estado = document.createElement('p');
  estado.className = 'sub borr-estado'; estado.setAttribute('role', 'status');
  f.querySelector('.acciones.fin').before(estado);
  const avisar = (txt, mal) => { estado.textContent = txt; estado.classList.toggle('rojo', !!mal); };
  const cambios = () => {
    const c = Object.entries(valoresForm(f)).filter(([k, v]) => v !== inicial[k]);
    return c.length ? Object.fromEntries(c) : null;
  };
  if (guardado) {
    for (const [k, v] of Object.entries(guardado.datos)) {
      const el = f.elements[k];
      if (!el || el.readOnly) continue;
      if (el.type === 'checkbox') el.checked = v; else el.value = v;
      const oculto = el.closest('#nov-mas'); if (oculto) oculto.hidden = false;
      const mas = el.closest('details'); if (mas) mas.open = true;
    }
    const tipo = f.querySelector('[data-a="tipo-tarea"]');
    if (tipo) tipo.dispatchEvent(new Event('change', { bubbles: true }));
    const aviso = document.createElement('p');
    aviso.className = 'info-txt';
    aviso.innerHTML = `Seguís con lo que dejaste sin terminar (${fechaHora(guardado.actualizadoEn)}). <button type="button" class="link borr-cero">Empezar de cero</button>`;
    f.querySelector('h2').after(aviso);
    aviso.querySelector('.borr-cero').addEventListener('click', async () => {
      enviado = true;
      await borrarBorrador(b.clave);
      $('#modal').close(); b.reabrir();
    });
  }
  let enviado = false;
  const anotar = () => { if (!enviado) programarBorrador(b.clave, cambios, avisar); };
  f.addEventListener('input', anotar); f.addEventListener('change', anotar);
  return {
    enviando() { enviado = true; clearTimeout(borr.pend.get(b.clave)?.t); borr.pend.delete(b.clave); },
    fallo() { enviado = false; anotar(); },
    listo() { return borrarBorrador(b.clave); },
    async cerrado() {
      if (enviado) return;
      const queda = cambios();
      await guardarBorrador(b.clave);
      if (queda && borradorDe(b.clave)) toast('Quedó como borrador. Lo retomás desde Inicio.');
      if (!$('#modal').open) render();
    },
  };
}

// ---------- calculadora y certificación ----------
// Cada cálculo o certificación tiene su propio borrador, así se pueden dejar varios a medio hacer.
const TIPOS_HERR = { calculo: { k: 'calc', nuevo: () => nuevaCalc() }, certificacion: { k: 'cert', nuevo: () => nuevaCert() }, cese: { k: 'cese', nuevo: () => nuevoCese() } };
const idsHerr = new WeakMap();    // objeto → { clave, base: contenido ya guardado o inicial }
const comoTexto = o => { const { mas, ...resto } = o; return JSON.stringify(resto); };
function fichaHerr(tipo) {
  const o = herr[TIPOS_HERR[tipo].k];
  if (!idsHerr.has(o)) idsHerr.set(o, { clave: `${tipo}:${crypto.randomUUID()}`, base: comoTexto(o) });
  return idsHerr.get(o);
}
function revisarHerramientas() {
  if (!db.borradores) return;
  for (const [tipo, { k, nuevo }] of Object.entries(TIPOS_HERR)) {
    const o = herr[k], info = fichaHerr(tipo), actual = comoTexto(o);
    if (actual === info.base) continue;
    info.base = actual;
    const vacio = actual === comoTexto(nuevo());
    programarBorrador(info.clave, () => vacio && comoTexto(o) === actual ? null : JSON.parse(JSON.stringify(o)));
  }
}
// Antes de cada cambio se anota cómo estaba, y después se mira si cambió algo.
for (const ev of ['input', 'change', 'click']) {
  document.addEventListener(ev, e => {
    if (!db.borradores || !e.target.closest?.('[data-h]')) return;
    Object.keys(TIPOS_HERR).forEach(fichaHerr);
    setTimeout(revisarHerramientas, 0);
  }, true);
}
// Se guardó en la ficha o se borró todo: el borrador ya no hace falta.
function terminarHerr(tipo) {
  if (!db.borradores) return;
  const info = fichaHerr(tipo);
  info.base = comoTexto(herr[TIPOS_HERR[tipo].k]);
  return borrarBorrador(info.clave);
}
// Al salir, la próxima persona que use esta computadora no tiene que ver lo anterior.
function limpiarHerramientas() {
  borr.pend.forEach(p => clearTimeout(p.t)); borr.pend.clear();
  herr.calc = nuevaCalc(); herr.cert = nuevaCert(); herr.cese = nuevoCese();
  if (arch.subida) arch.subida.frenar = true;
  Object.assign(arch, { elegidos: null, busqueda: { q: '', cargando: false }, verLista: false }); pers.decQ = '';
}

// ---------- "Sin terminar" ----------
const BORR_TIPOS = { tarea: 'Tarea', nota: 'Nota', checklist: 'Checklist', novedad: 'Novedad de personal', agente: 'Ficha', decreto: 'Decreto', calculo: 'Cálculo de servicios', certificacion: 'Certificación de servicios', cese: 'Certificado de cese' };
function describirBorrador(b) {
  const [tipo, modo, id] = b.clave.split(':'), d = b.datos;
  let que = d.titulo || d.apellido_nombre || d.nombre || (d.numero ? `N.º ${d.numero}` : '') || (d.legajos ? `Legajo ${d.legajos}` : '') || d.texto || '';
  if (tipo === 'tarea' && modo !== 'nueva') que = que || db.tareas.find(t => t.id === modo)?.titulo || '';
  if (tipo === 'agente' && modo === 'editar') que = que || pers.porLegajo.get(id)?.apellido_nombre || `Legajo ${id}`;
  const editando = (tipo === 'tarea' && modo !== 'nueva') || modo === 'editar';
  return { tipo: `${BORR_TIPOS[tipo] || tipo}${editando ? ' (cambios sin guardar)' : ''}`, que: String(que).slice(0, 90) };
}
function listaBorradores(filtro = () => true, titulo = 'Sin terminar') {
  const bs = (db.borradores || []).filter(filtro).sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn));
  if (!bs.length) return '';
  return `<section class="bloque borradores"><h2>${titulo}</h2>
    ${bs.map(b => { const t = describirBorrador(b); return `<div class="borrador"><div><b>${esc(t.tipo)}</b>${t.que ? ` · ${esc(t.que)}` : ''}<br><small class="sub">Guardado ${fechaHora(b.actualizadoEn)}</small></div>
      <div class="acciones"><button type="button" class="btn chico" data-b="seguir" data-clave="${esc(b.clave)}">Continuar</button><button type="button" class="btn-sec chico" data-b="descartar" data-clave="${esc(b.clave)}">Descartar</button></div></div>`; }).join('')}
  </section>`;
}
const borradoresHerr = tipo => listaBorradores(b => b.clave.startsWith(`${tipo}:`) && b.clave !== fichaHerr(tipo).clave, 'Otros sin terminar');

async function seguirBorrador(clave) {
  const [tipo, modo, id] = clave.split(':');
  if (TIPOS_HERR[tipo]) {
    await guardarPendientes();               // lo que haya ahora en pantalla no se pierde
    const b = borradorDe(clave);
    if (!b) return;
    const { k, nuevo } = TIPOS_HERR[tipo], o = { ...nuevo(), ...JSON.parse(JSON.stringify(b.datos)) };
    herr[k] = o; idsHerr.set(o, { clave, base: comoTexto(o) });
    const destino = `#/herramientas/${tipo === 'calculo' ? 'calculadora' : tipo}`;
    if (location.hash === destino) render(); else location.hash = destino;
    return;
  }
  if (tipo === 'agente' || tipo === 'decreto') {
    await cargarPersonal();
    if (!pers.cargado) { toast('No se pudo cargar Personal. Probá de nuevo.'); return; }
  }
  const noEsta = 'Eso ya no existe. Podés descartar el borrador.';
  switch (tipo) {
    case 'tarea': {
      if (modo === 'nueva') { formTarea(); return; }
      const t = db.tareas.find(x => x.id === modo);
      if (t) formTarea(t); else toast(noEsta);
      return;
    }
    case 'nota': formNota(); return;
    case 'checklist': formChecklist(); return;
    case 'novedad': formNovedad(); return;
    case 'decreto': formDecreto(modo === 'nuevo' ? undefined : modo); return;
    case 'agente': {
      if (modo === 'nuevo') { formAgente(null, id || undefined); return; }
      const a = pers.porLegajo.get(id);
      if (a) formAgente(a); else toast(noEsta);
    }
  }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-b]');
  if (!b) return;
  const { b: accion, clave } = b.dataset;
  if (accion === 'seguir') { b.disabled = true; await seguirBorrador(clave); b.disabled = false; }
  if (accion === 'descartar') {
    if (!confirm('¿Descartar este borrador? No se puede recuperar.')) return;
    // Si es lo que está abierto en la calculadora o la certificación, también se limpia la pantalla.
    for (const [tipo, { k, nuevo }] of Object.entries(TIPOS_HERR)) if (fichaHerr(tipo).clave === clave) herr[k] = nuevo();
    await borrarBorrador(clave); render();
  }
  if (accion === 'registro-mas') { b.disabled = true; await cargarRegistro(true); }
});

// ---------- ajustes de la oficina ----------
// Antes quedaban en cada computadora; ahora son los mismos para todo el equipo.
const AJUSTES_LOCAL = { mail_legislacion: 'tareasfv_mail_legislacion', ultimo_respaldo: 'tareasfv_ultimo_respaldo' };
function leerAjuste(clave) {
  if (db.ajustes) return db.ajustes[clave] || '';
  try { return localStorage.getItem(AJUSTES_LOCAL[clave]) || ''; } catch (e) { return ''; }
}
async function guardarAjuste(clave, valor) {
  if (!db.ajustes) { try { localStorage.setItem(AJUSTES_LOCAL[clave], valor); } catch (e) { /* nada */ } return true; }
  const { error } = await sb.from('ajustes').upsert({ clave, valor }, { onConflict: 'clave' });
  if (error) { toast(traducirError(error)); return false; }
  db.ajustes[clave] = valor;
  return true;
}

// ---------- registro de movimientos (dirección y soporte) ----------
const REG_TABLAS = { tareas: 'la tarea', notas: 'la nota', checklists: 'la checklist', checklist_items: 'el ítem', novedades: 'la novedad', perfiles: 'el usuario', ajustes: 'el ajuste', agentes: 'la ficha', decretos: 'el decreto', documentos: 'un documento', archivos: 'el archivo' };
const REG_ACCIONES = { insert: 'creó', update: 'cambió', delete: 'borró' };
const REG_AJUSTES = { mail_legislacion: 'mail de Legislación', ultimo_respaldo: 'última copia de seguridad' };
const REG_PAGINA = 100;
const reg = { filas: null, quien: '', hayMas: false, error: '', turno: 0 };

function textoMovimiento(x) {
  let que = x.detalle ? `“${x.detalle}”` : '';
  if (x.tabla === 'novedades') que = `${NOV_TIPOS[x.detalle] || x.detalle} (legajo ${x.clave})`;
  if (x.tabla === 'agentes' || x.tabla === 'documentos') que = `${x.tabla === 'documentos' ? 'de la ficha ' : ''}del legajo ${x.clave}`;
  if (x.tabla === 'decretos') que = x.clave;
  if (x.tabla === 'ajustes') que = REG_AJUSTES[x.clave] || x.clave;
  if (x.tabla === 'archivos' && x.accion === 'insert') return `subió el archivo ${que}`;
  return `${REG_ACCIONES[x.accion] || x.accion} ${REG_TABLAS[x.tabla] || x.tabla} ${que}`;
}
async function cargarRegistro(mas = false) {
  const turno = ++reg.turno, desde = mas && reg.filas ? reg.filas.length : 0;
  let q = sb.from('auditoria').select('*').order('cuando', { ascending: false }).order('id', { ascending: false });
  if (reg.quien) q = q.eq('usuario', reg.quien);
  const { data, error } = await q.range(desde, desde + REG_PAGINA - 1);
  if (turno !== reg.turno) return;           // mientras tanto se cambió el filtro
  reg.error = error ? traducirError(error) : '';
  reg.filas = [...(desde ? reg.filas : []), ...(data || [])];
  reg.hayMas = (data || []).length === REG_PAGINA;
  if (ruta() === 'registro') render();
}
function vRegistro() {
  const cab = `<div class="cabecera"><div><h1>Registro</h1><p class="sub">Quién hizo qué y cuándo. Lo anota la base sola y no se puede modificar desde la web.</p></div>
    <select id="reg-quien" aria-label="Filtrar por persona"><option value="">Todas las personas</option>${db.users.map(u => `<option value="${u.id}" ${reg.quien === u.id ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}</select></div>`;
  if (!reg.filas) return `${cab}<p class="sub">Cargando…</p>`;
  if (reg.error) return `${cab}<p class="alerta-txt">${esc(reg.error)}</p>`;
  return `${cab}${db.borradores ? '' : '<p class="alerta-txt">Por ahora solo se registran fichas, decretos y documentos. Para registrar todo, soporte tiene que correr <b>supabase/borradores-y-registro.sql</b> en Supabase.</p>'}
    ${reg.filas.length ? `<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Cuándo</th><th>Quién</th><th>Qué hizo</th></tr></thead><tbody>
      ${reg.filas.map(x => `<tr><td>${fechaHora(x.cuando)}</td><td>${x.usuario ? esc(nombre(x.usuario)) : 'Desde Supabase'}</td>
        <td>${esc(textoMovimiento(x))}${x.campos.length ? `<br><small class="sub">Campos: ${x.campos.map(c => esc(c.replace(/_/g, ' '))).join(', ')}</small>` : ''}</td></tr>`).join('')}
    </tbody></table></div>${reg.hayMas ? '<div class="acciones"><button class="btn-sec" data-b="registro-mas">Ver más</button></div>' : ''}` : '<p class="vacio">Todavía no hay movimientos.</p>'}`;
}
document.addEventListener('change', e => {
  if (e.target.id !== 'reg-quien') return;
  reg.quien = e.target.value; reg.filas = null; render(); cargarRegistro();
});
const alEntrarARegistro = () => { if (ruta() === 'registro' && veTodo()) cargarRegistro(); };
window.addEventListener('hashchange', alEntrarARegistro);
