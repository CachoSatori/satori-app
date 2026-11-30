// ── Pulso · el set fijo de fotos de fondo (decisión del dueño, 30-nov: NO Drive en vivo) ──────────────────────────────
//
// Las fotos viven en ESTA carpeta y entran con el build (sin red, sin secretos, sin Edge). El índice se arma solo con
// `import.meta.glob`: para cargar el set curado alcanza con copiar acá los JPG (≈ 1080 px, ≤ 200 KB cada uno, platos y
// cócteles, SIN PERSONAS: repo público) y borrar las `prueba-*.svg`. El orden es el del nombre del archivo, así la
// elección «al azar» de cada tarjeta (`elegirFoto`) no cambia al volver a abrir mientras el set sea el mismo.
//
// Hoy: 20 fotos curadas de platos y cócteles (30-nov), sin personas, ≈1080 px y ≤ 200 KB, sin metadatos EXIF.

const archivos = import.meta.glob('./*.{jpg,jpeg,webp,png,svg}', { eager: true, import: 'default', query: '?url' }) as Record<string, string>

/** Los archivos del set, por nombre (estable). */
export const NOMBRES_FOTOS: readonly string[] = Object.keys(archivos).sort()
/** Las URL del set, en el mismo orden (Vite puede incrustar las muy chicas como `data:`). */
export const FOTOS: readonly string[] = NOMBRES_FOTOS.map(k => archivos[k])
