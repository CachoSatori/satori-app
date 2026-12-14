// «Ver conteos» → «Descargar para el contador»: un conteo (fecha + área) o un rango de fechas, a Excel (.xlsx) o CSV.
// Solo owner, manager (su local, lo decide la base) y contador. Solo lee: no cambia nada. Reglas en exportConteos.ts.
import { useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { conteosExportLeer } from '../../../shared/api/invConteoExport'
import { fechaLarga, type Area } from './conteoLogica'
import { NOMBRE_AREA_EXPORT, aCsv, armarFilas, hojasXlsx, nombreArchivo, puedeExportar, rangoValido, type FilaExport } from './exportConteos'

type Modo = 'uno' | 'rango'
type Formato = 'xlsx' | 'csv'

function bajar(datos: BlobPart, tipo: string, nombre: string) {
  const url = URL.createObjectURL(new Blob([datos], { type: tipo }))
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function xlsxBytes(filas: readonly FilaExport[]): Promise<ArrayBuffer> {
  const XLSX = await import('xlsx')
  const libro = XLSX.utils.book_new()
  for (const h of hojasXlsx(filas)) {
    const hoja = XLSX.utils.aoa_to_sheet(h.filas)
    for (let r = 1; r < h.filas.length; r++) {
      const c = hoja[XLSX.utils.encode_cell({ r, c: h.columnaFecha })]
      if (c && c.t === 'n') c.z = 'dd/mm/yyyy'
    }
    hoja['!cols'] = h.filas[0].map(t => ({ wch: Math.max(10, String(t).length + 2) }))
    XLSX.utils.book_append_sheet(libro, hoja, h.nombre)
  }
  return XLSX.write(libro, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

export function DescargarConteos({ local, area, fecha, rol }: { local: string; area: Area; fecha: string; rol: string }) {
  const [modo, setModo] = useState<Modo>('uno')
  const [desde, setDesde] = useState(fecha)
  const [hasta, setHasta] = useState(fecha)
  const [soloArea, setSoloArea] = useState(true)
  const [historial, setHistorial] = useState(false)
  const [bajando, setBajando] = useState<Formato | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'hecho' | 'error' | 'info'; texto: string } | null>(null)
  if (!puedeExportar(rol)) return null

  const rango = modo === 'uno' ? { desde: fecha, hasta: fecha, area } : { desde, hasta, area: soloArea ? area : null }
  const errorRango = modo === 'rango' ? rangoValido(desde, hasta) : null

  const descargar = async (formato: Formato) => {
    if (errorRango || bajando) return
    setBajando(formato); setAviso(null)
    try {
      const r = await conteosExportLeer({ local, ...rango, incluirHistorial: historial })
      if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
      const filas = armarFilas(r.data.envios, r.data.lineas, r.data.productos, historial)
      if (filas.length === 0) { setAviso({ tipo: 'info', texto: 'No hay conteos para descargar en esas fechas.' }); return }
      const nombre = nombreArchivo(rango, formato)
      if (formato === 'csv') bajar(aCsv(filas), 'text/csv;charset=utf-8', nombre)
      else bajar(await xlsxBytes(filas), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', nombre)
      setAviso({ tipo: 'hecho', texto: `Listo: ${nombre} (${filas.length} filas).` })
    } catch {
      setAviso({ tipo: 'error', texto: 'No se pudo armar el archivo. Probá de nuevo.' })
    } finally { setBajando(null) }
  }

  return (
    <section className="cnt-bloque cnt-descarga" data-testid="descargar-conteos" aria-label="Descargar conteos">
      <p className="cnt-etq">Descargar para el contador</p>
      <div className="cnt-desc-opciones" role="radiogroup" aria-label="Qué descargar">
        <label><input type="radio" name="cnt-desc-modo" checked={modo === 'uno'} onChange={() => setModo('uno')} />{' '}
          Este conteo ({NOMBRE_AREA_EXPORT[area]}, {fechaLarga(fecha)})</label>
        <label><input type="radio" name="cnt-desc-modo" checked={modo === 'rango'} onChange={() => setModo('rango')} /> Rango de fechas</label>
      </div>
      {modo === 'rango' && (
        <div className="cnt-desc-opciones cnt-desc-rango">
          <label className="cnt-local">Desde <input type="date" value={desde} onChange={e => setDesde(e.target.value)} /></label>
          <label className="cnt-local">Hasta <input type="date" value={hasta} onChange={e => setHasta(e.target.value)} /></label>
          <label><input type="checkbox" checked={!soloArea} onChange={e => setSoloArea(!e.target.checked)} /> Barra y Cocina juntas</label>
        </div>
      )}
      <label className="cnt-nota cnt-desc-casilla"><input type="checkbox" checked={historial} onChange={e => setHistorial(e.target.checked)} />{' '}
        Incluir historial importado (planillas y envíos reemplazados)</label>
      {errorRango && <p className="cnt-nota" role="note">{errorRango}</p>}
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" disabled={!!errorRango || bajando !== null}
          onClick={() => void descargar('xlsx')}>{bajando === 'xlsx' ? 'Armando…' : 'Descargar Excel (.xlsx)'}</button>
        <button type="button" className="cnt-accion" disabled={!!errorRango || bajando !== null}
          onClick={() => void descargar('csv')}>{bajando === 'csv' ? 'Armando…' : 'Descargar CSV'}</button>
      </div>
      <p className="cnt-nota">El CSV usa «;» y coma decimal: se abre bien con doble clic en Excel en español.</p>
      {aviso && <Aviso tipo={aviso.tipo} titulo={aviso.texto} />}
    </section>
  )
}
