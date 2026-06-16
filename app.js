/* ============================================================
   GEMBA NOTES — lógica principal
   Cámara + fotos + notas de TEXTO (teclado) +
   exportación a Word (.docx) + compartir.
   Sin backend. Todo en cliente.
   ============================================================ */

(() => {
  'use strict';

  // ---------- Estado ----------
  /**
   * Array ÚNICO de eventos en orden de llegada.
   * { id, tipo: 'foto', timestamp: Date, blob, url, width, height }
   * { id, tipo: 'nota', timestamp: Date, texto }
   */
  const eventos = [];
  let streamCamara = null;       // MediaStream de la cámara

  // ---------- Persistencia (IndexedDB) ----------
  // CRÍTICO: las capturas se guardan al instante, así sobreviven a que
  // Android mate la pestaña. Al reabrir, la sesión se restaura sola.
  const DB_NAME = 'gemba-db';
  const DB_VERSION = 1;
  let db = null;
  let idEvento = 0;

  function idbAbrir() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB no disponible')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('eventos')) d.createObjectStore('eventos', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('sesion')) d.createObjectStore('sesion', { keyPath: 'campo' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function idbGuardarEvento(ev) {
    if (!db) return;
    try {
      const registro = { id: ev.id, tipo: ev.tipo, timestamp: ev.timestamp.getTime() };
      if (ev.tipo === 'foto') {
        registro.blob = ev.blob;
        registro.width = ev.width;
        registro.height = ev.height;
      } else {
        registro.texto = ev.texto;
      }
      db.transaction('eventos', 'readwrite').objectStore('eventos').put(registro);
    } catch (e) { console.warn('No se pudo persistir el evento:', e); }
  }

  function idbLimpiarEventos() {
    if (!db) return;
    try { db.transaction('eventos', 'readwrite').objectStore('eventos').clear(); }
    catch (e) { console.warn('No se pudo limpiar IndexedDB:', e); }
  }

  function idbBorrarEvento(id) {
    if (!db) return;
    try { db.transaction('eventos', 'readwrite').objectStore('eventos').delete(id); }
    catch (e) { console.warn('No se pudo borrar el evento:', e); }
  }

  function idbGuardarCampo(campo, valor) {
    if (!db) return;
    try { db.transaction('sesion', 'readwrite').objectStore('sesion').put({ campo, valor }); }
    catch (e) { /* no crítico */ }
  }

  function idbLeerTodo(store) {
    return new Promise((resolve) => {
      if (!db) { resolve([]); return; }
      try {
        const req = db.transaction(store, 'readonly').objectStore(store).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      } catch (e) { resolve([]); }
    });
  }

  async function restaurarSesion() {
    try {
      db = await idbAbrir();
    } catch (e) {
      console.warn('Sin persistencia (IndexedDB no disponible):', e);
      avisar('Aviso: sin almacenamiento persistente. Exporta el Word antes de cerrar.', 5000);
      return;
    }

    const campos = await idbLeerTodo('sesion');
    campos.forEach((c) => {
      const input = document.getElementById(c.campo);
      if (input) input.value = c.valor;
    });

    const registros = await idbLeerTodo('eventos');
    registros.sort((a, b) => a.id - b.id);
    registros.forEach((r) => {
      const ev = { id: r.id, tipo: r.tipo, timestamp: new Date(r.timestamp) };
      if (r.tipo === 'foto') {
        ev.blob = r.blob;
        ev.url = URL.createObjectURL(r.blob);
        ev.width = r.width;
        ev.height = r.height;
      } else {
        ev.texto = r.texto;
      }
      eventos.push(ev);
      idEvento = Math.max(idEvento, r.id);
    });

    if (eventos.length) {
      renderLog();
      regenerarDocxEnSegundoPlano();
      avisar(`Sesión anterior restaurada (${eventos.length} capturas).`, 4000);
    }
  }

  // ---------- Referencias DOM ----------
  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const canvas = $('canvas');
  const btnFoto = $('btn-foto');
  const btnNota = $('btn-nota');
  const inputNota = $('input-nota');
  const btnWord = $('btn-word');
  const btnCompartir = $('btn-compartir');
  const btnReset = $('btn-reset');
  const btnToggleLog = $('btn-toggle-log');
  const listaEventos = $('lista-eventos');
  const contador = $('contador');
  const logPanel = $('log');
  const toast = $('toast');

  // ---------- Utilidades ----------
  function avisar(msg, ms = 3500) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(avisar._t);
    avisar._t = setTimeout(() => { toast.hidden = true; }, ms);
  }

  function horaCorta(d) {
    return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function fechaLarga(d) {
    return d.toLocaleString('es-ES', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  }

  // ---------- Cámara ----------
  async function iniciarCamara() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      avisar('Este navegador no soporta acceso a cámara (getUserMedia).');
      return;
    }
    try {
      streamCamara = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
      video.srcObject = streamCamara;
    } catch (err) {
      console.error('Error de cámara:', err);
      avisar('No se pudo acceder a la cámara. Revisa los permisos del navegador.');
    }
  }

  // ---------- Foto ----------
  function tomarFoto() {
    if (!video.videoWidth) { avisar('La cámara aún no está lista.'); return; }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);

    canvas.toBlob((blob) => {
      if (!blob) { avisar('Error al capturar la foto.'); return; }
      const evento = {
        id: ++idEvento,
        tipo: 'foto',
        timestamp: new Date(),
        blob,
        url: URL.createObjectURL(blob),
        width: canvas.width,
        height: canvas.height
      };
      eventos.push(evento);
      idbGuardarEvento(evento);
      invalidarDocx();
      renderLog();
      video.style.filter = 'brightness(2)';
      setTimeout(() => { video.style.filter = ''; }, 120);
    }, 'image/jpeg', 0.85);
  }

  // ---------- Nota de texto ----------
  function anadirNota() {
    const texto = inputNota.value.trim();
    if (!texto) { inputNota.focus(); return; }
    const evento = {
      id: ++idEvento,
      tipo: 'nota',
      timestamp: new Date(),
      texto
    };
    eventos.push(evento);
    idbGuardarEvento(evento);
    invalidarDocx();
    inputNota.value = '';
    renderLog();
  }

  // ---------- Edición y caché del Word ----------
  let editandoId = null;
  let docxCache = null;     // Blob del .docx listo para compartir/descargar
  let generando = false;    // evita regeneraciones solapadas

  function invalidarDocx() {
    docxCache = null;
    regenerarDocxEnSegundoPlano();
  }

  /*
   * Genera el .docx en segundo plano tras cada cambio, con un pequeño debounce.
   * Así, cuando el usuario pulse Compartir, el Blob ya está listo y podemos
   * llamar a navigator.share() SIN await previo → no se rompe el "gesto de
   * usuario" que exige Android (causa típica del fallo al compartir).
   */
  let debounceTimer = null;
  function regenerarDocxEnSegundoPlano() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      if (!eventos.length || generando) return;
      generando = true;
      try { docxCache = await generarDocx(); }
      catch (e) { console.warn('No se pudo pre-generar el Word:', e); }
      finally { generando = false; }
    }, 400);
  }

  // ---------- Log ----------
  function renderLog() {
    contador.textContent = eventos.length;
    listaEventos.innerHTML = '';
    eventos.forEach((ev) => {
      const li = document.createElement('li');
      const hora = document.createElement('span');
      hora.className = 'hora';
      hora.textContent = horaCorta(ev.timestamp);
      li.appendChild(hora);

      if (ev.tipo === 'foto') {
        const img = document.createElement('img');
        img.className = 'thumb';
        img.src = ev.url;
        img.alt = 'Foto capturada';
        li.appendChild(img);
      } else if (ev.id === editandoId) {
        li.appendChild(crearEditor(ev));
      } else {
        const span = document.createElement('span');
        span.className = 'texto editable';
        span.textContent = '✏️ ' + ev.texto;
        span.title = 'Tocar para editar';
        span.addEventListener('click', () => { editandoId = ev.id; renderLog(); });
        li.appendChild(span);
      }
      listaEventos.appendChild(li);
    });
    if (editandoId === null) listaEventos.scrollTop = listaEventos.scrollHeight;
  }

  function crearEditor(ev) {
    const cont = document.createElement('div');
    cont.className = 'edit-area';

    const ta = document.createElement('textarea');
    ta.value = ev.texto;
    ta.rows = 3;

    const botones = document.createElement('div');
    botones.className = 'edit-buttons';

    const btnOk = document.createElement('button');
    btnOk.type = 'button';
    btnOk.className = 'btn-edit btn-edit-ok';
    btnOk.textContent = 'Guardar';
    btnOk.addEventListener('click', () => {
      const nuevo = ta.value.trim();
      if (nuevo) {
        ev.texto = nuevo;
        idbGuardarEvento(ev);
        invalidarDocx();
      } else if (confirm('El texto está vacío. ¿Borrar esta nota?')) {
        const idx = eventos.indexOf(ev);
        if (idx !== -1) eventos.splice(idx, 1);
        idbBorrarEvento(ev.id);
        invalidarDocx();
      }
      editandoId = null;
      renderLog();
    });

    const btnNo = document.createElement('button');
    btnNo.type = 'button';
    btnNo.className = 'btn-edit';
    btnNo.textContent = 'Cancelar';
    btnNo.addEventListener('click', () => { editandoId = null; renderLog(); });

    botones.appendChild(btnOk);
    botones.appendChild(btnNo);
    cont.appendChild(ta);
    cont.appendChild(botones);
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
    return cont;
  }

  // ---------- Exportar a Word (.docx) ----------
  async function generarDocx() {
    const { Document, Packer, Paragraph, TextRun, ImageRun, HeadingLevel } = window.docx;

    const cliente = $('cliente').value.trim();
    const titulo = $('titulo').value.trim() || 'Observación Gemba';
    const ahora = new Date();

    const children = [
      new Paragraph({ text: titulo, heading: HeadingLevel.TITLE }),
      new Paragraph({ children: [new TextRun({ text: cliente ? `Cliente: ${cliente}` : '', bold: true })] }),
      new Paragraph({ text: `Fecha: ${fechaLarga(ahora)}` }),
      new Paragraph({ text: '' })
    ];

    for (const ev of eventos) {
      if (ev.tipo === 'foto') {
        const buffer = await ev.blob.arrayBuffer();
        const maxW = 440;
        const ratio = ev.width > maxW ? maxW / ev.width : 1;
        children.push(
          new Paragraph({ children: [new TextRun({ text: `📷 ${horaCorta(ev.timestamp)}`, bold: true, size: 20 })] }),
          new Paragraph({ children: [new ImageRun({
            data: buffer,
            transformation: { width: Math.round(ev.width * ratio), height: Math.round(ev.height * ratio) }
          })] }),
          new Paragraph({ text: '' })
        );
      } else {
        children.push(
          new Paragraph({ children: [
            new TextRun({ text: `✏️ ${horaCorta(ev.timestamp)} — `, bold: true }),
            new TextRun({ text: ev.texto })
          ] }),
          new Paragraph({ text: '' })
        );
      }
    }

    const doc = new Document({ sections: [{ children }] });
    return Packer.toBlob(doc);
  }

  function nombreArchivo() {
    const cliente = $('cliente').value.trim();
    const fecha = new Date().toISOString().slice(0, 10);
    const base = cliente ? `informe-gemba-${cliente}` : 'informe-gemba';
    return `${base.toLowerCase().replace(/\s+/g, '-')}-${fecha}.docx`;
  }

  /** Devuelve el Blob cacheado o lo genera si hiciera falta. */
  async function obtenerDocx() {
    if (docxCache) return docxCache;
    docxCache = await generarDocx();
    return docxCache;
  }

  async function exportarWord() {
    if (!eventos.length) { avisar('No hay capturas que exportar.'); return; }
    try {
      avisar('Generando Word…', 1500);
      const blob = await obtenerDocx();
      saveAs(blob, nombreArchivo());
    } catch (err) {
      console.error(err);
      avisar('Error al generar el documento Word.');
    }
  }

  // ---------- Compartir ----------
  /*
   * Android exige que navigator.share() se invoque DURANTE el gesto del usuario.
   * Si generamos el Word con await justo antes, el gesto caduca y Chrome lanza
   * NotAllowedError. Estrategia:
   *   - El Word ya se va pre-generando en segundo plano (docxCache).
   *   - Si está listo: construimos el File y llamamos a navigator.share()
   *     SIN ningún await previo → el gesto sigue vivo.
   *   - Si NO está listo aún: lo generamos y pedimos un segundo toque.
   */
  function compartir() {
    if (!eventos.length) { avisar('No hay capturas que compartir.'); return; }

    // ¿Soporta compartir archivos? Probamos con un fichero de muestra.
    let soportaArchivos = false;
    try {
      const test = new File(['x'], 'test.docx', { type: 'application/octet-stream' });
      soportaArchivos = !!(navigator.canShare && navigator.canShare({ files: [test] }));
    } catch (e) { soportaArchivos = false; }

    if (!docxCache) {
      // Aún no está listo: generar y avisar para reintentar (sin romper gesto)
      avisar('Preparando el Word… vuelve a pulsar Compartir en 1 segundo.', 4000);
      obtenerDocx().catch((e) => { console.error(e); avisar('Error al generar el Word.'); });
      return;
    }

    const file = new File([docxCache], nombreArchivo(), {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });

    if (soportaArchivos) {
      // Llamada SÍNCRONA dentro del gesto → no await antes de share()
      navigator.share({ files: [file], title: $('titulo').value.trim() || 'Informe Gemba' })
        .catch((err) => {
          if (err && err.name === 'AbortError') return; // cancelado por el usuario
          console.error(err);
          avisar('No se pudo compartir: ' + (err && err.message ? err.message : err) + '. Se descargará el archivo.', 6000);
          saveAs(docxCache, nombreArchivo());
        });
    } else {
      // Navegador sin Web Share de archivos (p. ej. escritorio): descarga
      saveAs(docxCache, nombreArchivo());
      avisar('Este navegador no permite compartir archivos. Se ha descargado el .docx; adjúntalo a mano en WhatsApp.', 6000);
    }
  }

  // ---------- Reiniciar sesión ----------
  function reiniciar() {
    if (!eventos.length) { avisar('La sesión ya está vacía.'); return; }
    if (!confirm(`Vas a borrar ${eventos.length} capturas de esta sesión. ¿Continuar?`)) return;
    eventos.forEach((ev) => { if (ev.url) URL.revokeObjectURL(ev.url); });
    eventos.length = 0;
    idEvento = 0;
    idbLimpiarEventos();
    docxCache = null;
    editandoId = null;
    renderLog();
    avisar('Sesión reiniciada.');
  }

  // ---------- Liberación de recursos ----------
  window.addEventListener('pagehide', () => {
    if (streamCamara) streamCamara.getTracks().forEach((t) => t.stop());
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && streamCamara) {
      const track = streamCamara.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') iniciarCamara();
    }
  });

  // ---------- Eventos UI ----------
  btnFoto.addEventListener('click', tomarFoto);
  btnNota.addEventListener('click', anadirNota);
  // Enter en el campo de nota (sin Shift) añade la nota
  inputNota.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); anadirNota(); }
  });
  btnWord.addEventListener('click', exportarWord);
  btnCompartir.addEventListener('click', compartir);
  btnReset.addEventListener('click', reiniciar);
  btnToggleLog.addEventListener('click', () => {
    logPanel.classList.toggle('collapsed');
    btnToggleLog.textContent = logPanel.classList.contains('collapsed') ? '▴' : '▾';
  });

  ['cliente', 'titulo'].forEach((campo) => {
    $(campo).addEventListener('input', () => { idbGuardarCampo(campo, $(campo).value); invalidarDocx(); });
  });

  // ---------- Arranque ----------
  restaurarSesion();
  iniciarCamara();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('service-worker.js').catch((err) => {
      console.warn('Service worker no registrado:', err);
    });
  }
})();
