# GEMBA NOTES — PWA de observación de campo

App web instalable en Android para capturar observaciones Gemba intercalando **fotos** y **notas de voz transcritas**, en el orden exacto en que ocurren, y exportarlo todo a un **Word (.docx)** o enviarlo por **WhatsApp**. Sin backend: todo funciona en el navegador.

## Archivos

| Archivo | Función |
|---|---|
| `index.html` | Vista única de la app |
| `app.js` | Cámara, voz, log, export Word, compartir |
| `styles.css` | Estilos (móvil vertical) |
| `manifest.json` | Manifiesto PWA (rutas relativas) |
| `service-worker.js` | Caché del app shell (instalable / offline) |
| `icons/icon-192.png`, `icons/icon-512.png` | Iconos PWA |

## Despliegue

La app necesita **HTTPS** (requisito de cámara, micro y service worker). La opción más simple es GitHub Pages:

1. Crea un repositorio y sube todos los archivos a la raíz (o a una subcarpeta — las rutas son relativas, funciona igual).
2. Activa GitHub Pages: *Settings → Pages → Deploy from branch*.
3. Abre la URL resultante en **Chrome de Android** (p. ej. `https://usuario.github.io/app-gemba/`).

También vale cualquier hosting estático (Netlify, Vercel, servidor propio con HTTPS).

> Para probar en local: `python3 -m http.server` y abrir `http://localhost:8000` (localhost se considera contexto seguro). Desde el móvil necesitarás HTTPS.

## Instalación en el móvil

1. Abre la URL en Chrome (Android).
2. Concede permisos de **cámara** y, al grabar por primera vez, de **micrófono**.
3. Menú ⋮ → **Añadir a pantalla de inicio** (o el banner de instalación si aparece).
4. La app se abre a pantalla completa como una app nativa.

## Uso

1. (Opcional) Rellena **Cliente** y **Título/sesión** arriba — se usan en el Word.
2. **📷 Foto**: captura el frame actual de la cámara trasera.
3. **🎙️ Grabar / Parar**: transcribe la voz en vivo (es-ES). Al parar, el texto final se añade al log. Puedes alternar fotos y notas en cualquier orden; el informe respeta el orden de llegada.
4. **⬇️ Word**: genera y descarga el `.docx` con fotos embebidas y transcripciones, cada una con su hora.
5. **📤 WhatsApp**: genera el `.docx` y abre el menú de compartir de Android con el archivo adjunto. Si el navegador no soporta compartir archivos, se descarga el documento.
6. **🗑️ Reiniciar**: borra la sesión (pide confirmación).

## Limitaciones conocidas

- **Transcripción**: la Web Speech API solo funciona en Chrome/Edge Android (no en Firefox ni en muchos WebView). Requiere conexión a internet, ya que Google procesa el audio en sus servidores. El código reinicia automáticamente el reconocimiento cuando el navegador lo corta (ocurre cada pocos segundos).
- **Persistencia**: cada foto y transcripción se guarda al instante en IndexedDB. Si Android mata la app o cierras la pestaña, al volver a abrir se restaura la sesión completa (capturas + campos Cliente/Título). La sesión solo se borra con el botón Reiniciar o si borras los datos del sitio en Chrome (Ajustes → Privacidad → Borrar datos de navegación).
- **Compartir archivos**: `navigator.share` con archivos requiere Chrome Android relativamente reciente. Hay fallback a descarga.
- La exportación a Word funciona offline **si** la librería `docx` ya quedó cacheada por el service worker en una visita con conexión.

## Privacidad

Las fotos y textos no salen del dispositivo, con una excepción: el audio de las grabaciones lo procesa el servicio de reconocimiento de voz de Google (es como funciona la Web Speech API en Chrome). Si la sesión incluye información sensible del cliente, tenlo en cuenta.
