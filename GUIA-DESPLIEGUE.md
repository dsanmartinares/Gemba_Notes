# GEMBA NOTES — Guía de despliegue e instalación

De cero a tener la app instalada en el móvil. Tiempo estimado: 10 minutos.

---

## Parte 1 — Subir a GitHub desde el portátil

### Opción A: por la web de GitHub (sin instalar nada — recomendada)

1. **Cuenta**: entra en [github.com](https://github.com) y crea una cuenta si no tienes (gratis).
2. **Crear repositorio**: botón **+** (arriba a la derecha) → **New repository**.
   - Repository name: `gemba-notes`
   - Visibilidad: **Public** (necesario para GitHub Pages gratuito)
   - No marques ninguna casilla más → **Create repository**.
3. **Subir los archivos**: en la pantalla del repo recién creado, pulsa el enlace **"uploading an existing file"**.
   - Descomprime `app-gemba.zip` en el portátil.
   - Arrastra a la ventana del navegador **el contenido** de la carpeta (no la carpeta entera): `index.html`, `app.js`, `styles.css`, `manifest.json`, `service-worker.js`, `README.md` y la carpeta `icons` con sus dos PNG. Chrome permite arrastrar la carpeta `icons` directamente.
   - Verifica en la lista que aparece `icons/icon-192.png` e `icons/icon-512.png` (con la ruta `icons/`, no sueltos).
   - Abajo, pulsa **Commit changes**.
4. **Activar GitHub Pages**: en el repo → **Settings** → menú lateral **Pages**.
   - En *Build and deployment* → Source: **Deploy from a branch**.
   - Branch: **main**, carpeta **/ (root)** → **Save**.
5. **Espera 1–2 minutos** y recarga la página de Pages: aparecerá la URL del tipo:
   `https://TU-USUARIO.github.io/gemba-notes/`
6. Abre esa URL en el portátil para comprobar que carga (la cámara puede no funcionar en el portátil; es normal, está pensada para móvil).

### Opción B: con Git por línea de comandos

Si tienes Git instalado:

```bash
cd carpeta-donde-descomprimiste-el-zip
git init
git add .
git commit -m "GEMBA NOTES v1"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/gemba-notes.git
git push -u origin main
```

Después, activa Pages igual que en el paso 4 de la Opción A.

---

## Parte 2 — Instalar en el móvil (Android)

1. Abre **Chrome** en el móvil y entra en la URL:
   `https://TU-USUARIO.github.io/gemba-notes/`
   (Truco: mándatela por WhatsApp o email para no teclearla.)
2. Chrome pedirá permiso de **cámara** → **Permitir**.
3. Pulsa el menú **⋮** (arriba a la derecha) → **Añadir a pantalla de inicio** (en versiones recientes: **Instalar aplicación**) → **Instalar**.
4. Aparece el icono **GEMBA NOTES** en la pantalla de inicio. Ábrelo desde ahí: se ejecuta a pantalla completa, sin barra del navegador.
5. La primera vez que pulses **🎙️ Grabar**, Chrome pedirá permiso de **micrófono** → **Permitir**.

Listo. A partir de aquí funciona como una app normal.

---

## Actualizar la app más adelante

Cuando cambies algo en el código:

1. Sube los archivos modificados al repo (en la web: entra al archivo → icono del lápiz → editar → Commit. O arrastra de nuevo los archivos en **Add file → Upload files**, que sobrescribe).
2. **Importante**: edita `service-worker.js` y sube el número de versión de la caché:
   `const CACHE_NAME = 'gemba-notes-v1';` → `'gemba-notes-v2'`
   Sin esto, los móviles seguirán usando la versión antigua cacheada.
3. En el móvil, cierra y vuelve a abrir la app un par de veces (el service worker se actualiza en segundo plano).

---

## Problemas frecuentes

| Síntoma | Causa / solución |
|---|---|
| 404 al abrir la URL | Pages tarda 1–2 min en publicar; espera y recarga. Verifica que `index.html` está en la raíz del repo. |
| No aparecen los iconos al instalar | La carpeta `icons/` no se subió con su ruta. Debe verse `icons/icon-192.png` en el repo. |
| No sale "Añadir a pantalla de inicio" | Solo en Chrome (no en el navegador de WhatsApp/Instagram). Abre la URL en Chrome directamente. |
| La cámara no se activa | Permisos: en Chrome → ⋮ → Configuración del sitio → Cámara → Permitir. La URL debe ser https (Pages lo es siempre). |
| La transcripción no funciona | Requiere conexión a internet (la Web Speech API procesa el audio en servidores de Google) y Chrome. |
| Tras actualizar el código no se ven los cambios | No subiste la versión de `CACHE_NAME` en el service worker (ver sección anterior). |
