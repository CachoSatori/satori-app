// Cierres FICTICIOS para las pruebas y la captura del correo (no se despliega con la función: index.ts no lo importa).
import type { Cierre } from './correo.ts'

const L = { salen: [], quedan: [], distintos: [], faltan: [], reconteo_motivo: null }
export const ejemploCompleto: Cierre = {
  id: '00000000-0000-4000-8000-000000000001', area: 'cocina', fecha: '2026-12-28', n: 1, tipo: 'completo', tardio: false, cerrado_en: '2026-12-28T16:05:00Z',
  resumen: { total: 40, contados: 40, lugares_total: 2, lugares_contados: 2, quien: 'Jefa F.', local: 'Local Ficticio', area_anclada: true, motivo_reabierto: null,
    lugares: [{ ...L, nombre: 'Heladera ficticia', estado: 'listo', total: 25, contados: 25 }, { ...L, nombre: 'Estante ficticio', estado: 'listo', total: 15, contados: 15 }] },
}
export const ejemploAMedias: Cierre = {
  id: '00000000-0000-4000-8000-000000000002', area: 'cocina', fecha: '2026-12-28', n: 2, tipo: 'a_medias', tardio: true, cerrado_en: '2026-12-29T15:40:00Z',
  resumen: { total: 46, contados: 31, lugares_total: 4, lugares_contados: 3, quien: 'Jefa F.', local: 'Local Ficticio', area_anclada: false, motivo_reabierto: 'Falta la cámara',
    lugares: [
      { ...L, nombre: 'Heladera ficticia', estado: 'a_medias', total: 20, contados: 18, faltan: ['Salsa ficticia', 'Queso ficticio'], quedan: [{ nombre: 'Queso ficticio', antes: 7 }] },
      { ...L, nombre: 'Estante ficticio', estado: 'listo', total: 8, contados: 8, salen: [{ nombre: 'Harina ficticia' }],
        distintos: [{ nombre: 'Arroz ficticio', unidad: 'bolsa', cantidad: 2.5, confirmado: true, fecha: '2026-12-21', vez_pasada: 12 }] },
      { ...L, nombre: 'Congelador ficticio', estado: 'a_confirmar', total: 5, contados: 5,
        distintos: [{ nombre: 'Atún ficticio', unidad: 'kg', cantidad: 100, confirmado: false, fecha: '2026-12-21', vez_pasada: 10 }] },
      { ...L, nombre: 'Cámara ficticia', estado: 'sin_contar', total: 13, contados: 0, faltan: Array.from({ length: 13 }, (_, i) => `Producto ficticio ${i + 1}`) },
    ] },
}
