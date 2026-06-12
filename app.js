/* ============================================================
   GEMBA NOTES — lógica principal
   Cámara + fotos + transcripción de voz (Web Speech API) +
   exportación a Word (.docx) + compartir por WhatsApp.
   Sin backend. Todo en cliente.
   ============================================================ */

(() => {
  'use strict';

  // ---------- Estado ----------
  /**
   * Array ÚNICO de eventos en orden de llegada.
   * { tipo: 'foto', timestamp: Date, blob: Blob, url: string, width: n, height: n }
   * { tipo: 'transcripcion', timestamp: Date, texto: string }
   */
  const eventos = [];

  let grabando = false;          // flag de sesión de grabación activa
  let recognition = null;        // instancia de webkitSpeechRecognition
  let textoConfirmado = '';      // texto FINAL consolidado de rondas anteriores del reconocedor
  let textoRonda = '';           // texto FINAL de la ronda actual (entre start y end)
  let ultimoInterim = '';        // último interim visto (fallback al parar a mano en Android)
  let timestampSegmento = null;  // hora de inicio del segmento de voz
  let streamCamara = null;       // MediaStream de la cámara

  // ---------- Persistencia (IndexedDB) ----------
  // CRÍTICO: las capturas se guardan en IndexedDB en el momento de crearse,
  // de modo que sobreviven a que Android mate la pestaña o se cierre la app.
  // Al volver a abrir, la sesión se restaura automáticamente.
  const DB_NAME = 'gemba-db';
  const DB_VERSION = 1;
  let db = null;        // conexión a IndexedDB (null si no disponible)
  let idEvento = 0;     // clave incremental → preserva el orden de llegada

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

  /** Guarda un evento (los Blob de las fotos se almacenan tal cual). */
  function idbGuardarEvento(ev) {
    if (!db) return;
    try {
      const registro = {
        id: ev.id,
        tipo: ev.tipo,
        timestamp: ev.timestamp.getTime()
      };
      if (ev.tipo === 'foto') {
        registro.blob = ev.blob;
        registro.width = ev.width;
        registro.height = ev.height;
      } else {
        registro.texto = ev.texto;
      }
      db.transaction('eventos', 'readwrite').objectStore('eventos').put(registro);
    } catch (e) {
      console.warn('No se pudo persistir el evento:', e);
    }
  }

  function idbLimpiarEventos() {
    if (!db) return;
    try {
      db.transaction('eventos', 'readwrite').objectStore('eventos').clear();
    } catch (e) {
      console.warn('No se pudo limpiar IndexedDB:', e);
    }
  }

  function idbBorrarEvento(id) {
    if (!db) return;
    try {
      db.transaction('eventos', 'readwrite').objectStore('eventos').delete(id);
    } catch (e) {
      console.warn('No se pudo borrar el evento:', e);
    }
  }

  // ---------- Edición y caché del Word ----------
  let editandoId = null;   // id del evento de transcripción en edición (null = ninguno)
  let docxCache = null;    // Blob del último .docx generado (se invalida al cambiar datos)

  /** Invalida el Word cacheado: llamar tras CUALQUIER cambio en los eventos. */
  function invalidarDocx() { docxCache = null; }

  function idbGuardarCampo(campo, valor) {
    if (!db) return;
    try {
      db.transaction('sesion', 'readwrite').objectStore('sesion').put({ campo, valor });
    } catch (e) { /* no crítico */ }
  }

  function idbLeerTodo(store) {
    return new Promise((resolve) => {
      if (!db) { resolve([]); return; }
      try {
        const req = db.transaction(store, 'readonly').objectStore(store).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      } catch (e) {
        resolve([]);
      }
    });
  }

  /** Restaura sesión previa (eventos + campos) al arrancar la app. */
  async function restaurarSesion() {
    try {
      db = await idbAbrir();
    } catch (e) {
      console.warn('Sin persistencia (IndexedDB no disponible):', e);
      avisar('Aviso: sin almacenamiento persistente. Exporta el Word antes de cerrar.', 5000);
      return;
    }

    // Campos de sesión
    const campos = await idbLeerTodo('sesion');
    campos.forEach((c) => {
      const input = document.getElementById(c.campo);
      if (input) input.value = c.valor;
    });

    // Eventos, ordenados por id (orden de llegada)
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
      avisar(`Sesión anterior restaurada (${eventos.length} capturas).`, 4000);
    }
  }

  // ---------- Referencias DOM ----------
  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const canvas = $('canvas');
  const btnFoto = $('btn-foto');
  const btnGrabar = $('btn-grabar');
  const btnWord = $('btn-word');
  const btnCompartir = $('btn-compartir');
  const btnReset = $('btn-reset');
  const btnToggleLog = $('btn-toggle-log');
  const listaEventos = $('lista-eventos');
  const contador = $('contador');
  const indicadorRec = $('indicador-rec');
  const interimText = $('interim-text');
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
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  // ---------- Cámara ----------
  async function iniciarCamara() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      avisar('Este navegador no soporta acceso a cámara (getUserMedia).');
      return;
    }
    try {
      // Cámara TRASERA, resolución alta si está disponible
      streamCamara = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false // el micro lo gestiona la Web Speech API, no aquí
      });
      video.srcObject = streamCamara;
    } catch (err) {
      console.error('Error de cámara:', err);
      avisar('No se pudo acceder a la cámara. Revisa los permisos del navegador.');
    }
  }

  // ---------- Foto ----------
  function tomarFoto() {
    if (!video.videoWidth) {
      avisar('La cámara aún no está lista.');
      return;
    }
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
        url: URL.createObjectURL(blob), // para la miniatura del log
        width: canvas.width,
        height: canvas.height
      };
      eventos.push(evento); // siempre al FINAL → orden de llegada
      idbGuardarEvento(evento); // persistencia inmediata
      invalidarDocx();
      renderLog();
      // Feedback visual breve (flash)
      video.style.filter = 'brightness(2)';
      setTimeout(() => { video.style.filter = ''; }, 120);
    }, 'image/jpeg', 0.85);
  }

  // ---------- Voz + transcripción (Web Speech API) ----------
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  /*
   * NOTA ANDROID (importante):
   * En Chrome de Android la Web Speech API se comporta distinto al escritorio:
   *  1. `event.resultIndex` no es fiable → si acumulas desde resultIndex se
   *     DUPLICA el texto. Solución: en cada onresult se RECONSTRUYE el texto
   *     de la ronda recorriendo TODOS los resultados desde 0.
   *  2. El reconocedor se corta solo cada pocos segundos (onend) → se reinicia
   *     en una nueva "ronda". El texto final de cada ronda se consolida en
   *     `textoConfirmado` ANTES de reiniciar.
   *  3. Al parar a mano, muchas veces el último trozo se queda en estado
   *     interim y nunca llega a final → al parar usamos el último interim
   *     como fallback si la ronda no produjo ningún final.
   */

  function crearReconocimiento() {
    const rec = new SpeechRec();
    rec.lang = 'es-ES';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      // Reconstruir SIEMPRE desde 0 (evita duplicados en Android)
      let finalesRonda = '';
      let interim = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          finalesRonda += res[0].transcript + ' ';
        } else {
          interim += res[0].transcript + ' ';
        }
      }
      textoRonda = finalesRonda;       // sustituye, NO concatena → sin duplicados
      ultimoInterim = interim.trim();  // fallback por si nunca llega a final

      // Vista en vivo: lo confirmado + lo de esta ronda + lo provisional
      const vivo = (textoConfirmado + textoRonda + ultimoInterim).trim();
      interimText.textContent = vivo ? '…' + vivo.slice(-60) : '';
    };

    rec.onerror = (event) => {
      // 'no-speech' y 'aborted' son habituales y no críticos; el onend reinicia
      console.warn('SpeechRecognition error:', event.error);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        avisar('Permiso de micrófono denegado. Actívalo en los ajustes del navegador.');
        grabando = false;
        actualizarUIGrabacion();
      } else if (event.error === 'network') {
        avisar('Sin conexión: la transcripción necesita internet (la procesa Google).');
      }
    };

    // Fin de ronda: consolidar el texto y, si seguimos grabando, reiniciar
    rec.onend = () => {
      consolidarRonda();
      if (grabando) {
        try {
          rec.start();
        } catch (e) {
          // Si falla el restart inmediato, reintentamos con un pequeño retraso
          setTimeout(() => {
            if (grabando) { try { rec.start(); } catch (_) { /* sin más reintentos */ } }
          }, 250);
        }
      }
    };

    return rec;
  }

  /** Pasa el texto de la ronda actual al acumulado consolidado. */
  function consolidarRonda() {
    if (textoRonda.trim()) {
      textoConfirmado += textoRonda.trim() + ' ';
    } else if (ultimoInterim) {
      // La ronda terminó sin finales: rescatamos el interim (caso Android al parar)
      textoConfirmado += ultimoInterim + ' ';
    }
    textoRonda = '';
    ultimoInterim = '';
  }

  function toggleGrabacion() {
    if (!SpeechRec) {
      avisar('Este navegador no soporta reconocimiento de voz (Web Speech API). Usa Chrome en Android.');
      return;
    }

    if (!grabando) {
      // --- Empezar segmento ---
      textoConfirmado = '';
      textoRonda = '';
      ultimoInterim = '';
      timestampSegmento = new Date();
      recognition = crearReconocimiento();
      try {
        recognition.start();
        grabando = true;
      } catch (err) {
        console.error(err);
        avisar('No se pudo iniciar el reconocimiento de voz.');
        return;
      }
    } else {
      // --- Parar segmento ---
      grabando = false; // primero el flag, para que onend NO reinicie
      try { recognition.abort(); } catch (_) { /* ya parado */ }

      // Consolidar de forma síncrona lo pendiente (no esperar al onend)
      consolidarRonda();

      const texto = textoConfirmado.trim();
      if (texto) {
        const evento = {
          id: ++idEvento,
          tipo: 'transcripcion',
          timestamp: timestampSegmento,
          texto
        };
        eventos.push(evento);
        idbGuardarEvento(evento); // persistencia inmediata
        invalidarDocx();
        renderLog();
      } else {
        avisar('No se ha reconocido ningún texto en esta grabación.');
      }
      textoConfirmado = '';
      interimText.textContent = '';
    }
    actualizarUIGrabacion();
  }

  function actualizarUIGrabacion() {
    btnGrabar.classList.toggle('grabando', grabando);
    btnGrabar.querySelector('span').textContent = grabando ? 'Parar' : 'Grabar';
    indicadorRec.hidden = !grabando;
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
        // --- Modo edición de la transcripción ---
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
            idbGuardarEvento(ev); // put() sobrescribe el registro con el mismo id
            invalidarDocx();
          } else if (confirm('El texto está vacío. ¿Borrar esta transcripción?')) {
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
        btnNo.addEventListener('click', () => {
          editandoId = null;
          renderLog();
        });

        botones.appendChild(btnOk);
        botones.appendChild(btnNo);
        cont.appendChild(ta);
        cont.appendChild(botones);
        li.appendChild(cont);

        // Foco al textarea cuando esté en el DOM
        setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
      } else {
        // --- Transcripción normal: tocar para editar ---
        const span = document.createElement('span');
        span.className = 'texto editable';
        span.textContent = '🎙️ ' + ev.texto;
        span.title = 'Tocar para editar';
        span.addEventListener('click', () => {
          editandoId = ev.id;
          renderLog();
        });
        li.appendChild(span);
      }
      listaEventos.appendChild(li);
    });
    // Auto-scroll al último evento (salvo en edición, para no mover el textarea)
    if (editandoId === null) listaEventos.scrollTop = listaEventos.scrollHeight;
  }

  // ---------- Exportar a Word (.docx) ----------
  async function generarDocx() {
    const { Document, Packer, Paragraph, TextRun, ImageRun, HeadingLevel } = window.docx;

    const cliente = $('cliente').value.trim();
    const titulo = $('titulo').value.trim() || 'Observación Gemba';
    const ahora = new Date();

    const children = [
      new Paragraph({ text: titulo, heading: HeadingLevel.TITLE }),
      new Paragraph({
        children: [new TextRun({ text: cliente ? `Cliente: ${cliente}` : '', bold: true })]
      }),
      new Paragraph({ text: `Fecha: ${fechaLarga(ahora)}` }),
      new Paragraph({ text: '' })
    ];

    // Recorremos los eventos EN ORDEN de llegada
    for (const ev of eventos) {
      if (ev.tipo === 'foto') {
        const buffer = await ev.blob.arrayBuffer();
        // Escalado: ancho máx. 440 px en el documento, alto proporcional
        const maxW = 440;
        const ratio = ev.width > maxW ? maxW / ev.width : 1;
        children.push(
          new Paragraph({
            children: [new TextRun({ text: `📷 ${horaCorta(ev.timestamp)}`, bold: true, size: 20 })]
          }),
          new Paragraph({
            children: [new ImageRun({
              data: buffer,
              transformation: {
                width: Math.round(ev.width * ratio),
                height: Math.round(ev.height * ratio)
              }
            })]
          }),
          new Paragraph({ text: '' })
        );
      } else {
        children.push(
          new Paragraph({
            children: [
              new TextRun({ text: `🎙️ ${horaCorta(ev.timestamp)} — `, bold: true }),
              new TextRun({ text: ev.texto })
            ]
          }),
          new Paragraph({ text: '' })
        );
      }
    }

    const doc = new Document({ sections: [{ children }] });
    return Packer.toBlob(doc); // Blob del .docx
  }

  function nombreArchivo() {
    const cliente = $('cliente').value.trim();
    const fecha = new Date().toISOString().slice(0, 10);
    const base = cliente ? `informe-gemba-${cliente}` : 'informe-gemba';
    return `${base.toLowerCase().replace(/\s+/g, '-')}-${fecha}.docx`;
  }

  /** Genera el .docx (o devuelve el cacheado si los datos no han cambiado). */
  async function obtenerDocx() {
    if (docxCache) return docxCache;
    avisar('Generando Word…', 2000);
    docxCache = await generarDocx();
    return docxCache;
  }

  async function exportarWord() {
    if (!eventos.length) { avisar('No hay capturas que exportar.'); return; }
    if (grabando) { avisar('Para la grabación antes de exportar.'); return; }
    try {
      const blob = await obtenerDocx();
      saveAs(blob, nombreArchivo()); // FileSaver
    } catch (err) {
      console.error(err);
      avisar('Error al generar el documento Word.');
    }
  }

  // ---------- Compartir (WhatsApp / menú de Android) ----------
  /*
   * NOTA: navigator.share() exige un "gesto de usuario" reciente. Si generar
   * el Word tarda más de unos segundos (sesiones con muchas fotos), el gesto
   * caduca y Chrome rechaza el share con NotAllowedError AUNQUE todo esté bien.
   * Solución: el Word generado queda cacheado; si el primer toque caduca, se
   * pide un segundo toque, que comparte al instante porque ya no hay que
   * generar nada.
   */
  async function compartir() {
    if (!eventos.length) { avisar('No hay capturas que compartir.'); return; }
    if (grabando) { avisar('Para la grabación antes de compartir.'); return; }
    try {
      const blob = await obtenerDocx();
      const file = new File([blob], nombreArchivo(), {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: $('titulo').value.trim() || 'Informe Gemba'
        });
      } else {
        // Fallback: descarga normal
        saveAs(blob, nombreArchivo());
        avisar('Este navegador no permite compartir archivos. Se ha descargado el .docx; adjúntalo a mano en WhatsApp.', 6000);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return; // el usuario canceló el share
      if (err && err.name === 'NotAllowedError') {
        // El gesto caducó mientras se generaba el Word: ya está cacheado
        avisar('Documento listo ✅ — pulsa Compartir OTRA VEZ para enviarlo.', 6000);
        return;
      }
      console.error(err);
      avisar('Error al compartir: ' + (err && err.message ? err.message : err));
    }
  }

  // ---------- Reiniciar sesión ----------
  function reiniciar() {
    if (!eventos.length) { avisar('La sesión ya está vacía.'); return; }
    if (!confirm(`Vas a borrar ${eventos.length} capturas de esta sesión. ¿Continuar?`)) return;
    if (grabando) toggleGrabacion(); // detener si estaba grabando
    eventos.forEach((ev) => { if (ev.url) URL.revokeObjectURL(ev.url); }); // liberar memoria
    eventos.length = 0;
    idEvento = 0;
    idbLimpiarEventos(); // borrar también la copia persistida
    invalidarDocx();
    editandoId = null;
    renderLog();
    avisar('Sesión reiniciada.');
  }

  // ---------- Liberación de recursos ----------
  window.addEventListener('pagehide', () => {
    if (streamCamara) streamCamara.getTracks().forEach((t) => t.stop());
    if (recognition && grabando) { grabando = false; try { recognition.stop(); } catch (_) {} }
  });

  // Al volver a la app (Android suspende la cámara en segundo plano)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && streamCamara) {
      const track = streamCamara.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') iniciarCamara();
    }
  });

  // ---------- Eventos UI ----------
  btnFoto.addEventListener('click', tomarFoto);
  btnGrabar.addEventListener('click', toggleGrabacion);
  btnWord.addEventListener('click', exportarWord);
  btnCompartir.addEventListener('click', compartir);
  btnReset.addEventListener('click', reiniciar);
  btnToggleLog.addEventListener('click', () => {
    logPanel.classList.toggle('collapsed');
    btnToggleLog.textContent = logPanel.classList.contains('collapsed') ? '▴' : '▾';
  });

  // Persistir los campos de sesión al editarlos
  ['cliente', 'titulo'].forEach((campo) => {
    $(campo).addEventListener('input', () => { idbGuardarCampo(campo, $(campo).value); invalidarDocx(); });
  });

  // ---------- Arranque ----------
  if (!SpeechRec) {
    avisar('Aviso: este navegador no soporta transcripción de voz. Usa Chrome en Android.', 6000);
  }
  restaurarSesion(); // recupera capturas de una sesión anterior (IndexedDB)
  iniciarCamara();

  // Registro del service worker (ruta relativa)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('service-worker.js').catch((err) => {
      console.warn('Service worker no registrado:', err);
    });
  }
})();
