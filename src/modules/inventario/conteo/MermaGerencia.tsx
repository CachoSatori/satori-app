// 316 · «Ver conteos» → «Merma»: qué se tiró, por producto y por qué, en cantidades. Solo lectura (anular, los colones y las señales van en el PR 2).
// Por producto, nunca por persona: quién la anotó se ve solo al abrir el producto.
import { useCallback, useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { dateCR, horaCR, todayCR } from '../../../shared/utils'
import { mermasLeer } from '../../../shared/api/invMermas'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import { diaCorto } from './dudasLogica'
import { cantidadTexto, motivoTexto, porProducto, TEXTO_ANULAR, vivas, type MermaGerencia as Merma } from './mermaLogica'

const menosDias = (iso: string, d: number) => new Date(Date.parse(`${iso}T12:00:00Z`) - d * 86_400_000).toISOString().slice(0, 10)

export function MermaGerencia({ local, area }: { local: string; area: Area }) {
  const [hasta, setHasta] = useState(todayCR)
  const [desde, setDesde] = useState(() => menosDias(todayCR(), 6))
  const clave = `${local}:${area}:${desde}:${hasta}`
  const [leido, setLeido] = useState<{ clave: string; mermas: Merma[]; error: string | null } | null>(null)
  const cargar = useCallback(async () => {
    if (!desde || !hasta) return
    const r = await mermasLeer(local, area, desde, hasta)
    setLeido({ clave, mermas: r.ok ? r.data : [], error: r.ok ? null : r.error })
  }, [local, area, desde, hasta, clave])
  useEffect(() => { void Promise.resolve().then(cargar) }, [cargar])

  const dato = leido?.clave === clave ? leido : null
  const filas = dato ? porProducto(dato.mermas) : []
  const n = dato ? vivas(dato.mermas) : 0
  const anuladas = dato ? dato.mermas.length - n : 0
  const conAlgo = filas.filter(p => vivas(p.filas) > 0).length
  return (
    <div className="cnt-paso" data-testid="merma-gerencia">
      <div className="mer-fechas">
        <label className="cnt-local">Desde <input type="date" value={desde} max={hasta} onChange={e => setDesde(e.target.value)} /></label>
        <label className="cnt-local">Hasta <input type="date" value={hasta} min={desde} max={todayCR()} onChange={e => setHasta(e.target.value)} /></label>
      </div>
      {!dato ? <p className="cnt-nota" role="status">Cargando…</p> : dato.error ? (
        <><Aviso tipo="error" titulo={dato.error} /><div className="cnt-pie"><button type="button" className="cnt-accion" onClick={() => void cargar()}>Probar de nuevo</button></div></>
      ) : <>
        <p className="mer-resumen" data-testid="merma-resumen">{NOMBRE_AREA[area]} · del {diaCorto(desde)} al {diaCorto(hasta)} · {n} {n === 1 ? 'anotación' : 'anotaciones'} · {conAlgo} {conAlgo === 1 ? 'producto' : 'productos'}{anuladas > 0 && ` · Anuladas: ${anuladas}`}</p>
        <p className="cnt-nota">Lo que se anotó en la tablet. No cambia ningún conteo, ni el stock, ni «se gastó». Tocá un producto para ver cada anotación.</p>
        {filas.length === 0 ? <Aviso tipo="info" titulo="No se anotó merma en estas fechas." /> : (
          <ul className="mer-tarjetas">
            {filas.map(p => (
              <li key={p.clave}>
                <details className="cons-tarjeta">
                  <summary>
                    <span className="cons-tarjeta-cab"><span>{p.nombre}</span><strong>{p.motivos.length > 0 ? cantidadTexto(p.total, p.unidad) : 'anulada'}</strong></span>
                    <span className="cnt-nota">{p.motivos.map(m => (p.motivos.length > 1 ? `${motivoTexto(m.motivo, null)} ${cantidadTexto(m.cantidad, p.unidad)}` : motivoTexto(m.motivo, null))).join(' · ')}</span>
                    {p.cambioUnidad && <span className="rev-marca cons-marca">Falta un dato: hoy se cuenta en otra unidad</span>}
                  </summary>
                  <ul className="mer-filas">
                    {p.filas.map(m => (
                      <li key={m.id} data-testid={`merma-g-${m.id}`} className={m.anulada ? 'anulada' : undefined}>
                        <span>{m.anulada ? <s>{linea(m)}</s> : linea(m)}
                          <small>Anotó {m.quien ?? '?'} · desde {m.aparato ?? '?'}{Date.parse(m.recibida_en) - Date.parse(m.momento) > 3_600_000 && ` · llegó ${dateCR(m.recibida_en) === dateCR(m.momento) ? '' : `el ${diaCorto(dateCR(m.recibida_en))} `}a las ${horaCR(m.recibida_en)}`}</small>
                          {m.anulada && <small>Anuló {m.anulada.quien ?? '?'} · {diaCorto(dateCR(m.anulada.en))}, {horaCR(m.anulada.en)} · «{TEXTO_ANULAR[m.anulada.motivo]}»</small>}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </>}
    </div>
  )
}
const linea = (m: Merma) => `${diaCorto(dateCR(m.momento))}, ${horaCR(m.momento)} · ${cantidadTexto(m.cantidad, m.unidad)}${m.kilos !== null && m.unidad !== 'g' ? ` (${cantidadTexto(0, 'g', m.kilos)})` : ''} · ${motivoTexto(m.motivo, m.nota)}`
