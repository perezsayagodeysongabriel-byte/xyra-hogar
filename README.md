# Xyra Hogar | Control quincenal

App web instalable (PWA).

## Archivos
- `index.html`: la app
- `config.js`: datos públicos de conexión a Supabase. Si dejas `url` vacío, la app funciona solo local (sin cuenta ni sincronización).
- `sync.js` y `supabase.js`: inicio de sesión y sincronización
- `manifest.webmanifest`, `sw.js`, `icons/`: instalación como app

## Publicar en GitHub Pages
Sube todo el contenido de esta carpeta al repositorio (rama `main`, carpeta raíz) y activa Settings → Pages.

## Actualizar
Sube los archivos nuevos y cambia `VERSION` en `sw.js` (xyra-hogar-v5, v6…) para que los celulares tomen la versión nueva.
