'use strict';
/* Tareas FV — Subir carpetas y archivos, interpretarlos y buscar adentro.
   La lectura (Excel, PDF, Word y el reconocimiento de texto de los escaneos) se hace en esta
   computadora: ningún archivo pasa por servicios de terceros. Lo leído se guarda en Supabase
   (supabase/archivos.sql) y lo ven solo quienes usan Personal.
   IMPORTANTE: no subir archivos reales hasta tener la autorización del municipio. */

const LIB = {
  pdf: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/',
  word: 'https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js',
  ocr: 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/',
  ocrNucleo: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.1.2',
  ocrIdioma: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/spa@1.0.0/4.0.0_best_int',
};
const DEPOSITO = 'decretos';
const ESPACIO_GRATIS = 1000 * 1048576;     // 1 GB: lo que da el plan gratuito de Supabase para archivos
const MAX_ORIGINAL = 50 * 1048576;         // tamaño máximo por archivo en ese plan
const LARGO_PARTE = 4000;
const arch = { elegidos: null, subida: null, busqueda: { q: '', cargando: false }, ocr: null, verLista: false };

const extension = n => (n.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
const ES_PLANILLA = /^(xlsx?|xlsm|xlsb|ods|csv)$/, ES_IMAGEN = /^(jpe?g|png|webp|bmp)$/;
const IGNORAR = /^(\.|~\$|thumbs\.db$|desktop\.ini$)/i;
const megas = b => b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`;

// ---------- interpretar ----------
const sinCeros = n => n.replace(/^0+(?=\d)/, '');
const sinPuntos = t => t.replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1');         // 26.843.468 → 26843468
const paraBuscar = t => norm(t).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// Saca de un texto los legajos, DNI, decreto y todos los números, para poder buscarlos después.
function interpretar(texto) {
  const t = sinPuntos(norm(texto)), numeros = new Set(), legajos = new Set(), dnis = new Set();
  for (const m of t.matchAll(/\bLEG(?:AJO)?(S?)\b\.?\s*(?:N(?:RO|UMERO)?[°º.:]*\s*)?[:\-]?\s*(\d{1,6}(?!\d))((?:\s*(?:,|\bY\b)\s*\d{2,6}(?![\d\/]))*)/g)) {
    legajos.add(sinCeros(m[2]));
    if (m[1]) (m[3].match(/\d+/g) || []).forEach(n => legajos.add(sinCeros(n)));
  }
  for (const m of t.matchAll(/(?:\bD\.?\s?N\.?\s?I\b|\bDOCUMENTO\b)[^\dA-Z]{0,6}(?:N(?:RO)?[°º.:]*\s*)?(\d{7,8})(?!\d)/g)) dnis.add(m[1]);
  for (const m of t.matchAll(/(?<!\d)(\d{2})-?(\d{8})-?(\d)(?!\d)/g)) { numeros.add(m[1] + m[2] + m[3]); dnis.add(sinCeros(m[2])); }  // CUIL
  for (const m of t.match(/\d+/g) || []) if (m.length > 1 && m.length < 12) numeros.add(sinCeros(m));
  for (const m of t.matchAll(/(?<![\d\/])(\d{1,6})\/(\d{4}|\d{2})(?![\d\/])/g)) numeros.add(`${sinCeros(m[1])}/${anioCompleto(m[2])}`);
  legajos.forEach(l => { numeros.add(l); numeros.add(`L${l}`); });
  dnis.forEach(d => { numeros.add(d); numeros.add(`D${d}`); });
  const d = t.match(/\b(?:DECRETO|DTO|DCTO)\b\.?\s*(?:N(?:RO|UMERO)?[°º.:]*\s*)?(\d{1,6})(?:\s*\/\s*(\d{4}|\d{2})(?!\d))?/);
  return { numeros: [...numeros], legajos: [...legajos], numero: d ? sinCeros(d[1]) : '', anio: d?.[2] ? Number(anioCompleto(d[2])) : null };
}
// En Legislación hay una carpeta por año y un archivo por decreto: si el nombre lo dice, vale más que el texto,
// porque un decreto suele citar a otros.
function decretoDelNombre(titulo, ruta) {
  const anioCarpeta = ruta.split('/').map(c => c.match(/(?:^|\D)((?:19|20)\d{2}|\d{2})$/)?.[1]).filter(Boolean).pop();
  const m = titulo.replace(/\.[^.]+$/, '').match(/^\D*?(\d{1,6})(?:\s*[-_\/ .]\s*((?:19|20)\d{2}|\d{2}))?\D*$/);
  if (!m || (!anioCarpeta && !m[2] && !/D(?:ECRE)?TO/i.test(titulo))) return null;
  const a = anioCompleto(m[2] || anioCarpeta || '');
  return { numero: sinCeros(m[1]), anio: a ? Number(a) : null };
}
function enPartes(texto, lugar) {
  const limpio = texto.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim(), partes = [];
  for (let i = 0; i < limpio.length; i += LARGO_PARTE - 300) {      // se superponen, para no cortar un nombre
    partes.push({ lugar, texto: limpio.slice(i, i + LARGO_PARTE) });
    if (i + LARGO_PARTE >= limpio.length) break;
  }
  return partes;
}

// ---------- leer cada formato ----------
const cargados = {};
function cargarScript(url) {
  cargados[url] = cargados[url] || new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = url; s.onload = ok; s.onerror = () => { delete cargados[url]; mal(new Error('No se pudo cargar el lector. Revisá la conexión.')); };
    document.head.appendChild(s);
  });
  return cargados[url];
}
async function leerImagen(imagen) {
  if (!arch.ocr) {
    await cargarScript(`${LIB.ocr}tesseract.min.js`);
    arch.ocr = await window.Tesseract.createWorker('spa', 1, { workerPath: `${LIB.ocr}worker.min.js`, corePath: LIB.ocrNucleo, langPath: LIB.ocrIdioma });
  }
  return (await arch.ocr.recognize(imagen)).data.text;
}
async function leerPDF(file, avance) {
  const pdfjs = await import(`${LIB.pdf}pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${LIB.pdf}pdf.worker.min.mjs`;
  const tarea = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }), doc = await tarea.promise, partes = [];
  let ocr = false;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      if (arch.subida?.frenar) throw new Error('frenado');
      const pag = await doc.getPage(n);
      let texto = (await pag.getTextContent()).items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join('');
      if (texto.replace(/\s/g, '').length < 25) {                    // página escaneada: hay que reconocer el texto
        avance(`reconociendo el texto de la página ${n} de ${doc.numPages}`);
        const base = pag.getViewport({ scale: 1 }), vista = pag.getViewport({ scale: Math.min(4, 1800 / base.width) });
        const c = document.createElement('canvas'); c.width = vista.width; c.height = vista.height;
        await pag.render({ canvasContext: c.getContext('2d'), viewport: vista }).promise;
        texto = await leerImagen(c); ocr = true; c.width = 0;
      }
      partes.push(...enPartes(texto, `Pág. ${n}`));
    }
  } finally { await tarea.destroy(); }
  return { partes, lectura: ocr ? 'ocr' : 'texto' };
}
async function leerPlanilla(file) {
  const libro = await leerLibro(file), partes = [];
  for (const hoja of libro.SheetNames) {
    const filas = hojaAFilas(libro, hoja).map(r => r.map(celdaTexto));
    // La fila de títulos: la primera con LEGAJO, DECRETO o DNI, o con dos columnas conocidas.
    const iCab = filas.slice(0, 40).findIndex(r => r.some(c => /^(LEGAJO|LEG\.?|DECRETO|D\.?N\.?I\.?)$/.test(norm(c))) || Object.keys(mapearColumnas(r)).length > 1);
    const cab = iCab >= 0 ? filas[iCab] : [], mapa = iCab >= 0 ? mapearColumnas(cab) : {};
    const cDec = cab.findIndex(c => norm(c) === 'DECRETO'), cAnio = cab.findIndex(c => /^A[NÑ]O$/.test(norm(c)));
    filas.forEach((r, i) => {
      if (i <= iCab || !r.some(Boolean)) return;
      const texto = r.map((v, j) => v ? (cab[j] ? `${cab[j].trim()}: ${v}` : v) : '').filter(Boolean).join(' · ');
      const de = k => mapa[k] === undefined ? '' : r[mapa[k]] || '';
      const p = { legajo: sinCeros(soloDigitos(de('legajo'))), nombre: de('apellido_nombre'), dni: sinCeros(soloDigitos(de('dni') || de('cuil').replace(/^\s*\d{2}\D?(\d{8})\D?\d\s*$/, '$1'))) };
      if (p.legajo.length > 8) p.legajo = '';
      const extra = [];
      if (p.legajo) extra.push(p.legajo, `L${p.legajo}`);
      if (/^\d{6,8}$/.test(p.dni)) extra.push(p.dni, `D${p.dni}`); else p.dni = '';
      const num = cDec >= 0 ? sinCeros(soloDigitos((r[cDec] || '').split('/')[0])) : '', anio = anioCompleto(cAnio >= 0 ? r[cAnio] || '' : '');
      if (num && anio) extra.push(`${num}/${anio}`);
      partes.push({ lugar: `Hoja ${hoja}, fila ${i + 1}`, texto: texto.slice(0, 8000), valores: r.join(' '), persona: p.legajo || p.dni ? p : null, extra });
    });
  }
  return { partes, lectura: 'planilla' };
}
async function leerArchivo(file, avance) {
  const ext = extension(file.name);
  if (ES_PLANILLA.test(ext)) return leerPlanilla(file);
  if (ext === 'pdf') return leerPDF(file, avance);
  if (ES_IMAGEN.test(ext)) { avance('reconociendo el texto'); return { partes: enPartes(await leerImagen(file), 'Imagen'), lectura: 'ocr' }; }
  if (ext === 'docx') {
    await cargarScript(LIB.word);
    return { partes: enPartes((await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value, 'Documento'), lectura: 'texto' };
  }
  if (ext === 'txt') return { partes: enPartes(await file.text(), 'Documento'), lectura: 'texto' };
  return { partes: [], lectura: 'sin_texto', aviso: ext === 'doc' ? 'es un Word viejo (.doc): guardalo como .docx para que se pueda leer' : 'el sistema no puede leer este formato' };
}

// ---------- subir ----------
function elegirArchivos(lista) {
  const files = [...lista].filter(f => !IGNORAR.test(f.name) && f.size > 0);
  if (!files.length) { toast('No hay archivos para subir'); return; }
  arch.elegidos = files.map(file => ({ file, ruta: (file.webkitRelativePath || '').split('/').slice(0, -1).map(c => `${c}/`).join('') }))
    .sort((a, b) => (a.ruta + a.file.name).localeCompare(b.ruta + b.file.name, 'es', { numeric: true }));
  arch.subida = null; render();
}
const huellaDe = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
const espacioUsado = () => (pers.archivos || []).filter(a => a.original).reduce((t, a) => t + a.tamano, 0);
// Excel que ya se habían subido con el mismo nombre (y desde la misma carpeta): son una versión anterior.
const versionesAnteriores = () => (arch.elegidos || []).flatMap(e => ES_PLANILLA.test(extension(e.file.name))
  ? pers.archivos.filter(a => a.completo && a.titulo === e.file.name && a.ruta === e.ruta) : []);

async function quitarArchivo(a) {
  const { data, error } = await sb.from('archivos').delete().eq('id', a.id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('solo puede borrarlo quien lo subió o dirección');
  if (a.original) await sb.storage.from(DEPOSITO).remove([a.original]);
  pers.archivos = pers.archivos.filter(x => x.id !== a.id);
}
async function subirUno({ file, ruta }, conOriginal, reemplazar, avance) {
  avance('');
  const huella = await huellaDe(file), ya = pers.archivos.find(a => a.huella === huella);
  if (ya?.completo) return 'repetido';
  if (ya) await quitarArchivo(ya);                      // había quedado por la mitad
  const { partes, lectura, aviso } = await leerArchivo(file, avance);
  if (arch.subida.frenar) throw new Error('frenado');
  avance('guardando');
  const filas = partes.map(p => {
    const i = interpretar(p.valores ?? p.texto);
    return { ...p, legajosDe: [...i.legajos, ...(p.persona?.legajo ? [p.persona.legajo] : [])], i, numeros: [...new Set([...i.numeros, ...(p.extra || [])])], busca: paraBuscar(p.valores ?? p.texto) };
  });
  const planilla = lectura === 'planilla', conDecreto = filas.find(f => f.i.numero)?.i;
  const dec = planilla ? null : decretoDelNombre(file.name, ruta) || (conDecreto && { numero: conDecreto.numero, anio: conDecreto.anio });
  if (!filas.length) filas.push({ lugar: '', texto: '', legajosDe: [], numeros: [], busca: '' });
  // También se encuentra por el nombre del archivo y de la carpeta.
  if (!planilla) {
    const n = interpretar(`${ruta} ${file.name.replace(/\.[^.]+$/, '')}`);
    filas[0].busca = `${filas[0].busca} ${paraBuscar(ruta + ' ' + file.name)}`.trim();
    filas[0].numeros = [...new Set([...filas[0].numeros, ...n.numeros, ...(dec ? [dec.numero, ...(dec.anio ? [`${dec.numero}/${dec.anio}`] : [])] : [])])];
    filas[0].legajosDe.push(...n.legajos);
  }
  let original = '', avisoOriginal = '';
  if (conOriginal) {
    const lugar = `${huella}.${extension(file.name).replace(/[^a-z0-9]/g, '') || 'bin'}`;
    if (file.size > MAX_ORIGINAL) avisoOriginal = 'pesa más de 50 MB: se guardó solo el texto';
    else {
      const { error } = await sb.storage.from(DEPOSITO).upload(lugar, file, { contentType: file.type || undefined });
      if (error && !/exist|duplicate/i.test(error.message)) avisoOriginal = `no se pudo guardar el original (${error.message}); se guardó solo el texto`;
      else original = lugar;
    }
  }
  const legajos = planilla ? [] : [...new Set(filas.flatMap(f => f.legajosDe))];
  const { data: a, error } = await sb.from('archivos').insert({ titulo: file.name.slice(0, 300), ruta, huella, tamano: file.size, lectura: partes.length ? lectura : 'sin_texto', numero: dec?.numero || '', anio: dec?.anio || null, legajos, original, creado_por: me().id }).select('*').single();
  if (error) throw error;
  for (let i = 0; i < filas.length; i += 300) {
    const r = await sb.from('archivo_partes').insert(filas.slice(i, i + 300).map(f => ({ archivo_id: a.id, lugar: f.lugar, texto: f.texto, persona: f.persona || null, busca: f.busca, numeros: f.numeros })));
    if (r.error) throw r.error;
  }
  const fin = await sb.from('archivos').update({ completo: true }).eq('id', a.id);
  if (fin.error) throw fin.error;
  const anteriores = reemplazar && planilla ? pers.archivos.filter(x => x.completo && x.titulo === file.name && x.ruta === ruta) : [];
  pers.archivos.push({ ...a, completo: true });
  let avisoAnterior = '';
  for (const x of anteriores) { try { await quitarArchivo(x); } catch (e) { avisoAnterior = `quedó también la versión anterior: ${e.message}`; } }
  const avisos = [aviso || (!partes.length ? 'no se encontró texto para leer; se encuentra solo por el nombre' : ''), avisoOriginal, avisoAnterior].filter(Boolean);
  return avisos.length ? { avisos } : 'ok';
}
async function subirElegidos() {
  if (!$('#arch-confirmo')?.checked) { toast('Tildá la confirmación de la autorización'); return; }
  const conOriginal = $('#arch-original').checked, reemplazar = $('#arch-reemplazar')?.checked ?? false, lista = arch.elegidos, usuario = sesion.user.id;
  const s = arch.subida = { total: lista.length, hechos: 0, ok: 0, repetidos: 0, avisos: [], actual: '', frenar: false, fin: false };
  arch.elegidos = null; render();
  for (const e of lista) {
    if (s.frenar || sesion?.user?.id !== usuario) break;
    const nombreArchivo = e.ruta + e.file.name;
    try {
      const r = await subirUno(e, conOriginal, reemplazar, que => { s.actual = `${nombreArchivo}${que ? ` — ${que}` : ''}`; pintarSubida(); });
      if (r === 'repetido') s.repetidos++;
      else { s.ok++; r.avisos?.forEach(a => s.avisos.push(`${nombreArchivo}: ${a}`)); }
    } catch (err) {
      if (s.frenar) break;
      s.avisos.push(`${nombreArchivo}: no se subió (${/password/i.test(err?.message) ? 'tiene contraseña' : traducirError(err).replace(/^Algo salió mal: /, '')})`);
    }
    s.hechos++; pintarSubida();
  }
  try { await arch.ocr?.terminate(); } catch (e) { /* ya estaba cerrado */ }
  arch.ocr = null; s.fin = true; arch.busqueda = { q: '', cargando: false };
  if (sesion?.user?.id !== usuario) { arch.subida = null; return; }
  await cargarPersonal(true);
}
function htmlSubida() {
  const s = arch.subida;
  if (!s) return '';
  const pct = Math.round(s.hechos / s.total * 100);
  return `${s.fin ? `<p class="ok-txt"><b>${s.hechos < s.total ? `Se frenó: quedaron ${s.total - s.hechos} sin subir. Para seguir, elegí la misma carpeta; lo ya subido se saltea.` : 'Listo.'}</b> ${s.ok} archivo${s.ok === 1 ? '' : 's'} para buscar${s.repetidos ? `, ${s.repetidos} ya estaba${s.repetidos === 1 ? '' : 'n'}` : ''}.</p>`
    : `<p><b>${s.hechos} de ${s.total}</b> · <small class="sub">${esc(s.actual)}</small></p><div class="progreso"><div style="width:${pct}%"></div></div>
       <p class="sub">Dejá esta pestaña abierta. Podés seguir usando el resto del sistema mientras tanto.</p>
       <div class="acciones"><button class="btn-sec chico" data-r="frenar">Frenar</button></div>`}
    ${s.avisos.length ? `<details class="mas" ${s.fin ? 'open' : ''}><summary>▾ ${s.avisos.length} para revisar</summary><ul class="items">${s.avisos.slice(0, 200).map(a => `<li>${esc(a)}</li>`).join('')}</ul></details>` : ''}
    ${s.fin ? '<div class="acciones"><button class="btn-sec chico" data-r="cerrar-subida">Cerrar</button></div>' : ''}`;
}
function pintarSubida() { const el = $('#arch-subida'); if (el) el.innerHTML = htmlSubida(); }
window.addEventListener('beforeunload', e => { if (arch.subida && !arch.subida.fin) e.preventDefault(); });

// ---------- buscar ----------
// Separa lo que se escribió en palabras y números: "Pérez Juan", "2141", "26.843.468", "1859/25"…
function terminos(q) {
  const t = sinPuntos(norm(q)).replace(/\b(LEGAJO|LEG|DNI|DECRETO|DTO)\b\.?/g, m => /^LEG/.test(m) ? ' #L ' : ' ');
  const esLegajo = t.includes('#L'), limpio = t.replace(/#L/g, ' ');
  const dec = limpio.replace(/\s/g, '').match(/^(\d{1,6})\/(\d{2}|\d{4})$/);
  if (dec) return { palabras: [], numeros: [`${sinCeros(dec[1])}/${anioCompleto(dec[2])}`] };
  const cuil = limpio.replace(/\s/g, '').match(/^(\d{2})-?(\d{8})-?(\d)$/);
  if (cuil) return { palabras: [], numeros: [cuil[1] + cuil[2] + cuil[3]] };
  const piezas = paraBuscar(limpio).split(' ').filter(Boolean);
  return { palabras: piezas.filter(p => !/^\d+$/.test(p) && p.length > 1), numeros: piezas.filter(p => /^\d+$/.test(p)).map(n => (esLegajo ? 'L' : '') + sinCeros(n)) };
}
// "PEREZ JUAN CARLOS" también tiene que encontrar "JUAN CARLOS PEREZ".
const vueltas = ps => ps.length ? ps.map((_, i) => [...ps.slice(i), ...ps.slice(0, i)].join(' ')) : [];
async function consultar({ palabras, numeros }) {
  if (!palabras.length && !numeros.length) return [];
  const { data, error } = await sb.rpc('buscar_en_archivos', { q_palabras: palabras, q_numeros: numeros, q_frases: vueltas(palabras) });
  if (error) throw error;
  return data || [];
}
function sumarPersona(lista, p) {
  const n = paraBuscar(p.nombre);
  const x = lista.find(y => (p.legajo && y.legajo === p.legajo) || (p.dni && y.dni === p.dni));
  if (!x) { lista.push({ ...p, clave: n }); return; }
  ['legajo', 'dni', 'nombre'].forEach(k => { if (!x[k]) x[k] = p[k]; });
}
function fichasQueCoinciden({ palabras, numeros }) {
  if (numeros.some(n => n.includes('/'))) return [];
  return pers.agentes.filter(a => palabras.every(p => a._busca.includes(p)) && numeros.every(n => n.startsWith('L') ? a.legajo === n.slice(1) : a.legajo === n || sinCeros(soloDigitos(a.dni)) === n || soloDigitos(a.cuil) === n));
}
async function buscarTodo(q) {
  const b = arch.busqueda = { q, cargando: true, partes: [], personas: [], error: '' }, t = terminos(q);
  try {
    const partes = new Map(), personas = [];
    const orden = ['legajo', 'DNI', 'n.º de decreto', 'nombre', 'palabras sueltas', 'número en el texto'];
    const sumar = (filas, por) => filas.forEach(f => { if (!partes.has(f.id) || orden.indexOf(por) < orden.indexOf(partes.get(f.id).por)) partes.set(f.id, { ...f, por }); });
    fichasQueCoinciden(t).forEach(a => sumarPersona(personas, { legajo: a.legajo, nombre: a.apellido_nombre, dni: sinCeros(soloDigitos(a.dni)) }));
    const directas = pers.archivos ? await consultar(t) : [];
    const porNumero = t.numeros.length > 0;
    directas.forEach(f => {
      const archivo = pers.archivos.find(a => a.id === f.archivo_id);
      const por = f.es_legajo ? 'legajo' : f.es_dni ? 'DNI' : porNumero && (t.numeros.includes(archivo?.numero || '-') || t.numeros.includes(`${archivo?.numero}/${archivo?.anio}`)) ? 'n.º de decreto' : porNumero ? 'número en el texto' : f.exacta ? 'nombre' : 'palabras sueltas';
      sumar([f], por);
      const coincide = f.es_legajo || f.es_dni || (t.palabras.length && t.palabras.every(p => paraBuscar(f.persona?.nombre).includes(p)));
      if (f.persona && coincide) sumarPersona(personas, f.persona);
    });
    // Si se sabe quién es, se busca también por sus otros datos: con el legajo aparece lo que solo dice el DNI o el nombre.
    if (personas.length === 1) {
      const p = personas[0], nom = paraBuscar(p.nombre).split(' ').filter(x => x.length > 1);
      const [l, d, n] = await Promise.all([
        p.legajo ? consultar({ palabras: [], numeros: [`L${p.legajo}`] }) : [],
        p.dni ? consultar({ palabras: [], numeros: [p.dni] }) : [],
        nom.length > 1 ? consultar({ palabras: nom, numeros: [] }) : [],
      ]);
      sumar(l, 'legajo'); sumar(d, 'DNI'); sumar(n.filter(x => x.exacta), 'nombre');
    }
    b.partes = [...partes.values()].sort((x, y) => orden.indexOf(x.por) - orden.indexOf(y.por));
    b.personas = personas;
    b.tope = directas.length === 200;
  } catch (e) { b.error = traducirError(e); }
  b.cargando = false;
  if (arch.busqueda === b && ruta().startsWith('personal/decretos')) render();
}
// Muestra el pedazo de texto donde está lo buscado, resaltado.
function fragmento(texto, claves) {
  const plano = [...texto].map(c => norm(c) || ' ').map(c => c[0]).join('');
  const marcas = [];
  for (const c of claves) {
    const re = new RegExp(/^\d+$/.test(c) ? `(?<!\\d)0*${[...c].join('\\.?')}(?!\\d)` : c.replace(/[^A-Z0-9]/g, '.'), 'g');
    for (const m of plano.matchAll(re)) if (m[0]) marcas.push([m.index, m.index + m[0].length]);
  }
  marcas.sort((a, b) => a[0] - b[0]);
  const letras = [...texto], desde = letras.length > 420 && marcas.length ? Math.max(0, marcas[0][0] - 140) : 0, hasta = Math.min(letras.length, desde + 420);
  let html = desde ? '… ' : '', i = desde;
  for (const [a, z2] of marcas) { if (a < i || z2 > hasta) continue; html += `${esc(letras.slice(i, a).join(''))}<mark>${esc(letras.slice(a, z2).join(''))}</mark>`; i = z2; }
  return `${html}${esc(letras.slice(i, hasta).join(''))}${hasta < letras.length ? ' …' : ''}`;
}
function htmlResultados() {
  const b = arch.busqueda;
  if (b.cargando) return '<p class="sub">Buscando…</p>';
  if (b.error) return `<p class="alerta-txt">${esc(b.error)}</p>`;
  const t = terminos(b.q), una = b.personas.length === 1 ? b.personas[0] : null;
  const claves = [...t.palabras, ...t.numeros.map(n => n.replace(/^L/, '').split('/')[0]), ...(una ? [una.legajo, una.dni, ...paraBuscar(una.nombre).split(' ').filter(x => x.length > 2)].filter(Boolean) : [])];
  const personas = una
    ? `<div class="persona-enc"><b>${esc(una.nombre || 'Sin nombre')}</b> <span class="sub">${[una.legajo && `Legajo ${esc(una.legajo)}`, una.dni && `DNI ${esc(una.dni)}`].filter(Boolean).join(' · ')}</span>
        ${una.legajo ? (pers.porLegajo.has(una.legajo) ? `<a class="btn-sec chico" href="#/personal/agente/${una.legajo}">Ver la ficha</a>` : `<button class="btn-sec chico" data-a="nuevo-agente" data-id="${esc(una.legajo)}">Crear la ficha</button>`) : ''}</div>`
    : b.personas.length ? `<p class="sub">Hay ${b.personas.length} personas que coinciden. Elegí una para ver todo lo suyo:</p><div class="fila">${b.personas.slice(0, 12).map(p => `<button class="btn-sec chico" data-r="persona" data-q="${esc(p.legajo ? `legajo ${p.legajo}` : p.dni)}">${esc(p.nombre || 'Sin nombre')}${p.legajo ? ` · ${esc(p.legajo)}` : ''}</button>`).join('')}</div>` : '';
  if (!pers.archivos) return personas;
  const res = b.partes.slice(0, 100).map(f => ({ f, a: pers.archivos.find(x => x.id === f.archivo_id) })).filter(x => x.a);
  return `${personas}<h2>En los archivos subidos (${b.partes.length}${b.tope ? ' o más' : ''})</h2>
    ${res.length ? res.map(({ f, a }) => `<article class="hallazgo"><div class="tarea-top"><div><b>${a.numero ? `Decreto ${esc(a.numero)}${a.anio ? `/${a.anio}` : ''}` : esc(a.titulo)}</b><br><small class="sub">${esc(a.ruta + a.titulo)}${f.lugar ? ` · ${esc(f.lugar)}` : ''}</small></div><span class="chip">por ${f.por}</span></div>
      ${f.texto ? `<p class="desc">${fragmento(f.texto, claves)}</p>` : ''}
      <div class="acciones">${botonOriginal(a)}${a.lectura === 'ocr' ? '<small class="sub">Texto reconocido de un escaneo: verificá los números con el original.</small>' : ''}</div></article>`).join('')
      : `<p class="vacio">No aparece en los archivos subidos.${pers.archivos.some(a => a.lectura === 'ocr') ? ' En los escaneos borrosos puede fallar: probá con otro dato (legajo, DNI o solo el apellido).' : ''}</p>`}
    ${b.partes.length > 100 ? '<p class="sub">Se muestran los primeros 100. Agregá otro dato para achicar la búsqueda.</p>' : ''}`;
}
const botonOriginal = a => a.original ? `<button class="btn-sec chico" data-r="abrir" data-id="${a.id}">Abrir</button>` : '<small class="sub">Se guardó solo el texto</small>';
const archivoDeDecreto = (numero, anio) => (pers.archivos || []).find(a => a.completo && a.original && a.numero === sinCeros(soloDigitos(numero)) && a.anio === Number(anioCompleto(anio)));
async function abrirOriginal(a) {
  const w = window.open('', '_blank');          // se abre ya, para que el navegador no la bloquee
  const { data, error } = await sb.storage.from(DEPOSITO).createSignedUrl(a.original, 120, /^(pdf|jpe?g|png|webp|bmp|txt)$/.test(extension(a.titulo)) ? {} : { download: a.titulo });
  if (error) { w?.close(); toast(traducirError(error)); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}

// ---------- pantalla (dentro de Personal → Decretos) ----------
function vSubirArchivos() {
  if (!pers.archivos) return '<p class="alerta-txt">Para subir carpetas y archivos, soporte tiene que correr <b>supabase/archivos.sql</b> en Supabase.</p>';
  const e = arch.elegidos, listos = pers.archivos.filter(a => a.completo), usado = espacioUsado();
  let cuerpo;
  if (arch.subida) cuerpo = `<div id="arch-subida">${htmlSubida()}</div>`;
  else if (e) {
    const peso = e.reduce((t, x) => t + x.file.size, 0), entra = usado + peso <= ESPACIO_GRATIS;
    const lentos = e.filter(x => ES_IMAGEN.test(extension(x.file.name)) || extension(x.file.name) === 'pdf').length;
    const repes = versionesAnteriores().length;
    cuerpo = `<p><b>${e.length} archivo${e.length > 1 ? 's' : ''}</b> (${megas(peso)})</p>
      ${lentos ? `<p class="sub">Los escaneos llevan más tiempo, porque hay que reconocer el texto página por página. Si son muchos, subilos de a una carpeta por año.</p>` : ''}
      <label class="check"><input type="checkbox" id="arch-original" ${entra ? 'checked' : ''}> Guardar también los originales, para abrirlos desde cualquier computadora</label>
      <p class="${entra ? 'sub' : 'alerta-txt'}">Espacio: ${megas(usado)} usados de 1 GB.${entra ? '' : ' Los originales no entran en el plan gratuito. Sin ellos igual se guarda el texto y se puede buscar.'}</p>
      ${repes ? `<label class="check"><input type="checkbox" id="arch-reemplazar" checked> Reemplazar la versión anterior de los Excel que ya estaban (${repes})</label>` : ''}
      <label class="check"><input type="checkbox" id="arch-confirmo"> Confirmo que el municipio autorizó guardar estos datos en el sistema</label>
      <div class="acciones"><button class="btn" data-r="subir">Subir y leer</button><button class="btn-sec" data-r="cancelar">Cancelar</button></div>`;
  } else cuerpo = `<p class="sub">Excel, PDF, escaneos, fotos (JPG, PNG) o Word. El sistema los lee y reconoce legajos, DNI, nombres y números de decreto para que los busques arriba.</p>
      <div class="fila"><label class="archivo">Subir una carpeta<input type="file" webkitdirectory multiple data-r="elegir"></label><label class="archivo">Subir archivos<input type="file" multiple data-r="elegir"></label></div>
      ${listos.length ? `<p class="sub">${listos.length} archivo${listos.length > 1 ? 's' : ''} subido${listos.length > 1 ? 's' : ''}. <button class="link" data-r="lista">${arch.verLista ? 'Ocultar' : 'Ver la lista'}</button></p>` : ''}
      ${arch.verLista && listos.length ? `<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Archivo</th><th>Reconoció</th><th>Subido</th><th></th></tr></thead><tbody>
        ${listos.slice().sort((a, b) => b.creado_en.localeCompare(a.creado_en)).slice(0, 200).map(a => `<tr><td><b>${esc(a.titulo)}</b><br><small>${esc(a.ruta)} ${megas(a.tamano)}</small></td>
          <td>${a.lectura === 'planilla' ? 'Planilla' : a.lectura === 'sin_texto' ? '<span class="rojo">Sin texto</span>' : [a.numero && `Dto. ${esc(a.numero)}${a.anio ? `/${a.anio}` : ''}`, a.legajos.length && `Leg. ${esc(a.legajos.slice(0, 5).join(', '))}${a.legajos.length > 5 ? '…' : ''}`].filter(Boolean).join('<br>') || 'Texto'}</td>
          <td>${fechaHora(a.creado_en)}<br><small>${esc(nombre(a.creado_por))}</small></td>
          <td><div class="acciones">${a.original ? botonOriginal(a) : ''}${esDir() || a.creado_por === me().id ? `<button class="btn-peligro chico" data-r="borrar" data-id="${a.id}" aria-label="Eliminar ${esc(a.titulo)}">✕</button>` : ''}</div></td></tr>`).join('')}
      </tbody></table></div>${listos.length > 200 ? `<p class="sub">Se muestran los últimos 200 de ${listos.length}.</p>` : ''}` : ''}`;
  return `<section class="bloque form"><h2>Subir carpetas y archivos</h2>${cuerpo}</section>`;
}
document.addEventListener('change', e => { if (e.target.dataset?.r === 'elegir') elegirArchivos(e.target.files); });
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-r]');
  if (!b || b.matches('input')) return;
  const a = () => pers.archivos.find(x => x.id === b.dataset.id);
  switch (b.dataset.r) {
    case 'subir': await subirElegidos(); return;
    case 'cancelar': arch.elegidos = null; render(); return;
    case 'frenar': arch.subida.frenar = true; b.disabled = true; b.textContent = 'Frenando…'; return;
    case 'cerrar-subida': arch.subida = null; render(); return;
    case 'lista': arch.verLista = !arch.verLista; render(); return;
    case 'persona': pers.decQ = b.dataset.q; render(); return;
    case 'abrir': await abrirOriginal(a()); return;
    case 'borrar':
      if (!confirm(`¿Eliminar “${a().titulo}” del sistema? No borra el archivo de tu computadora.`)) return;
      try { await quitarArchivo(a()); arch.busqueda = { q: '', cargando: false }; toast('Archivo eliminado'); } catch (err) { toast(traducirError(err)); }
      render();
  }
});
