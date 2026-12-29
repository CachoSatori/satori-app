// «Se compra y no se cuenta», arriba de «Consumo»: cuánta plata se compró de productos que nadie cuenta, y cuáles son. Es del local
// entero (Barra y Cocina juntas): un producto «general» saldría dos veces si se partiera por área. Solo lectura; un error se dice.
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { todayCR } from '../../../shared/utils'
import { sinContarLeer } from '../../../shared/api/invSinContar'
import { AREAS, NOMBRE_AREA, fechaLarga } from './conteoLogica'
import { colonesTexto } from './consumoLogica'
import { armarSinContar, desdeHace, porcentaje, textoSinContar, type DatosSinContar, type EstadoSinContar } from './sinContarLogica'

const DIAS = [30, 60, 90] as const
const TEXTO_FILTRO: Readonly<Record<EstadoSinContar, string>> = { sin_lugar: 'Sin lugar', con_lugar: 'Con lugar, sin contar' }

export function SinContar({ local, irALugares, irACostos }: {
  local: string
  /** A «Ubicar productos», si quien mira la tiene; si no, se dice dónde se hace. */
  irALugares?: () => void
  /** A «Líneas y costos» (la ficha del producto), para quien la puede editar. */
  irACostos?: () => void
}) {
  const [dias, setDias] = useState<number>(30)
  const [vuelta, setVuelta] = useState(0)
  const [abierta, setAbierta] = useState(false)
  const [filtro, setFiltro] = useState<EstadoSinContar | null>(null)
  const clave = `${local}:${dias}:${vuelta}`
  const [leido, setLeido] = useState<{ clave: string; desde: string; hoy: string; datos: DatosSinContar | null; error: string | null } | null>(null)
  useEffect(() => {
    let vivo = true
    const hoy = todayCR()
    const desde = desdeHace(hoy, dias)
    void sinContarLeer(local, desde).then(r => { if (vivo) setLeido({ clave, desde, hoy, datos: r.ok ? r.data : null, error: r.ok ? null : r.error }) })
    return () => { vivo = false }
  }, [local, dias, clave])

  const actual = leido?.clave === clave ? leido : null
  const datos = actual?.datos ?? null
  const r = actual && datos ? armarSinContar(datos, actual.desde, actual.hoy) : null
  const filas = r ? r.filas.filter(f => !filtro || f.estado === filtro) : []
  const pct = r ? porcentaje(r.gasto, r.comprado) : null
  return (
    <section className="cnt-bloque sinc" data-testid="sin-contar" aria-label="Se compra y no se cuenta">
      <div className="sinc-cab">
        <h3 className="cnt-etq">Se compra y no se cuenta</h3>
        <label className="cnt-local">Compras de los últimos{' '}
          <select aria-label="Período de compras" value={dias} onChange={e => setDias(Number(e.target.value))}>{DIAS.map(d => <option key={d} value={d}>{d} días</option>)}</select>
        </label>
      </div>
      {!actual ? <p className="cnt-nota" role="status">Cargando…</p>
        : !r || !datos ? (
          <Aviso tipo="error" titulo={actual.error ?? 'No se pudo leer.'}><button type="button" className="cnt-link" onClick={() => setVuelta(n => n + 1)}>Probar de nuevo</button></Aviso>
        ) : r.productosComprados === 0 ? <p className="cnt-nota">No hay compras de productos que se cuenten en esos días.</p>
        : r.filas.length === 0 ? <Aviso tipo="hecho" titulo={r.noSeCuentan + r.noTocaban > 0 ? 'Todo lo que tocaba contar de lo que se compró en esos días se contó en el último conteo.' : 'Todo lo que se compró en esos días se contó en el último conteo.'} />
        : (
          <>
            <p data-testid="sin-contar-total"><strong>{r.filas.length} {r.filas.length === 1 ? 'producto' : 'productos'} · {r.filas.every(f => f.gasto === null) ? '—' : colonesTexto(r.gasto)}</strong>
              {pct && <> · {pct} de lo comprado</>}</p>
            <button type="button" className="cnt-accion" aria-expanded={abierta} onClick={() => setAbierta(x => !x)}>{abierta ? 'Ocultar la lista' : 'Ver la lista'}</button>
            {abierta && (
              <>
                <div className="cnt-subnav sinc-filtros" role="group" aria-label="Filtrar">
                  <button type="button" aria-pressed={filtro === null} className={`cnt-subtab${filtro === null ? ' activa' : ''}`} onClick={() => setFiltro(null)}>Todos · {r.filas.length}</button>
                  {(['sin_lugar', 'con_lugar'] as const).map(e => (
                    <button key={e} type="button" aria-pressed={filtro === e} className={`cnt-subtab${filtro === e ? ' activa' : ''}`} onClick={() => setFiltro(e)}>
                      {TEXTO_FILTRO[e]} · {r.filas.filter(f => f.estado === e).length}</button>
                  ))}
                </div>
                <div className="cnt-nota" data-testid="sin-contar-arreglo">
                  <p><strong>Sin lugar:</strong> {irALugares ? <button type="button" className="cnt-link" onClick={irALugares}>Ubicar productos</button>
                    : 'se ubican en la tablet al contar («+ Agregar a <lugar>») o en «Stock y conteos» → «Lugares», que está en pausa'}.</p>
                  <p><strong>Con lugar, sin contar:</strong> falta su número en el próximo conteo.</p>
                  <p><strong>No hace falta contarlo:</strong> {irACostos ? <>en <button type="button" className="cnt-link" onClick={irACostos}>Líneas y costos</button> → «Productos», columna «Se cuenta», el owner o el contador lo pone en «No se cuenta»</>
                    : 'el owner o el contador lo pone en «No se cuenta»'}.</p>
                </div>
                <ul className="cons-tarjetas" data-testid="sin-contar-lista">
                  {filas.map(f => (
                    <li key={f.id} className="cons-tarjeta" data-testid={`sin-contar-${f.id}`}>
                      <div className="cons-tarjeta-cab"><span>{f.nombre} <small className="cnt-nota">{f.unidad}</small></span><strong>{colonesTexto(f.gasto)}</strong></div>
                      <p className="cnt-nota">{textoSinContar(f)} · {f.compras} {f.compras === 1 ? 'compra' : 'compras'}</p>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      {r && datos && (
        <p className="cnt-nota" data-testid="sin-contar-pie">
          Barra y Cocina juntas · último conteo aprobado: {AREAS.map(a => `${NOMBRE_AREA[a]}, ${datos.ultimo[a] ? fechaLarga(datos.ultimo[a]) : 'todavía ninguno'}`).join(' · ')} · colones sin IVA.
          {r.noSeCuentan > 0 && <> {r.noSeCuentan === 1 ? '1 no se cuenta a propósito: está' : `${r.noSeCuentan} no se cuentan a propósito: están`} abajo, en «Se gasta al comprar».</>}
          {r.noTocaban > 0 && <> {r.noTocaban === 1 ? '1 se cuenta solo el día 1 y no tocaba.' : `${r.noTocaban} se cuentan solo el día 1 y no tocaban.`}</>}
          {r.aConfirmar > 0 && <> {r.aConfirmar === 1 ? 'Hay 1 compra a confirmar: no suma.' : `Hay ${r.aConfirmar} compras a confirmar: no suman.`}</>}
          {r.sinCosto > 0 && <> {r.sinCosto === 1 ? 'Hay 1 compra sin costo: no suma.' : `Hay ${r.sinCosto} compras sin costo: no suman.`}</>}
        </p>
      )}
    </section>
  )
}
