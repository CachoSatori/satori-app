// Lote FICTICIO para las pruebas de la pantalla «Importar fichas» (nombres, ids e insumos inventados).
import type { FichaLote, Lote } from './tipos'

const cab = { rinde_cantidad: null, rinde_unidad: null, porcion_texto: null, presentacion: null, decoracion: null,
  notas: null, pasos: [], pcc: [], alergenos: null }

function ficha(id: string, extra: Partial<FichaLote>): FichaLote {
  return {
    id_origen: id, area: 'cocina', tipo: 'plato', nombre: `Plato ficticio ${id}`, categoria: null, referida: false,
    reemplaza: [], carpeta: 'incompletas', estado_fuente: null, alergenos_revisados: false, cabecera: { ...cab },
    lineas: [{ orden: 0, texto: 'Insumo ficticio', insumo: 'Insumo ficticio', sub: null, cantidad: 10, unidad: 'g', valida: true, fuente: 'ficha' }],
    dudas: [], estado: 'por_completar', ...extra,
  }
}

export function loteFicticio(): Lote {
  return {
    formato: 'satori-fichas-2027/v1',
    glosario: [{ nombre: 'Insumo ficticio', unidad_base: 'g' }, { nombre: 'Líquido ficticio', unidad_base: 'ml' }],
    fichas: [
      ficha('prueba-ui:a', { carpeta: 'completas', estado_fuente: 'Completa', alergenos_revisados: true, estado: 'completa',
        cabecera: { ...cab, alergenos: [] } }),
      ficha('prueba-ui:b', { area: 'barra', lineas: [{ orden: 0, texto: 'Líquido ficticio', insumo: 'Líquido ficticio', sub: null, cantidad: 30, unidad: 'ml', valida: true, fuente: 'ficha' }] }),
      ficha('prueba-ui:c', { area: 'sushi', dudas: [{ tipo: 'unidad_desconocida', linea: 0, detalle: 'unidad «xx»' }],
        lineas: [{ orden: 0, texto: 'Insumo ficticio', insumo: 'Insumo ficticio', sub: null, cantidad: 1, unidad: null, valida: false, fuente: 'ficha' }] }),
      ficha('prueba-ui:d', { area: 'cocina', dudas: [{ tipo: 'insumo_fuera_glosario', linea: 0, detalle: 'fuera' }, { tipo: 'subreceta_sin_ficha', linea: 1, detalle: 'sin ficha' }] }),
      ficha('ref:cocina:salsa ficticia', { tipo: 'preparacion', nombre: 'Salsa ficticia', referida: true, carpeta: null, lineas: [] }),
    ],
    dudas_glosario: [],
    conteo: { archivos: 4, tablero: 4, fichas: 4, referidas: 1 },
  }
}
