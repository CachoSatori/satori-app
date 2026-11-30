// ── Pulso · el set fijo de fotos de fondo (decisión del dueño, 30-nov: NO Drive en vivo) ──────────────────────────────
//
// Las fotos viven en ESTA carpeta y entran con el build (sin red, sin secretos, sin Edge). El índice se arma solo con
// `import.meta.glob`: para sumar fotos alcanza con copiar acá los JPG (≤ 1080 px de ancho, ≤ 200.000 bytes, sin EXIF,
// platos y cócteles, sin personas ni marcas ajenas: repo público). Lo cuida `pulsoFotos.test.ts`. El índice va en orden
// de nombre; el orden en que se MUESTRAN es la baraja de `pulsoFotos.ts` (`fotoEnSecuencia`).
//
// Hoy: 51 fotos curadas (30-nov).

const archivos = import.meta.glob('./*.{jpg,jpeg,webp,png,svg}', { eager: true, import: 'default', query: '?url' }) as Record<string, string>

/** Los archivos del set, por nombre (estable). */
export const NOMBRES_FOTOS: readonly string[] = Object.keys(archivos).sort()
/** Las URL del set, en el mismo orden (Vite puede incrustar las muy chicas como `data:`). */
export const FOTOS: readonly string[] = NOMBRES_FOTOS.map(k => archivos[k])
