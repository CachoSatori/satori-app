// Recetario PR 2 · «Ver conteos → Consumo»: lo que se gastó de cada producto entre dos conteos y cuánta plata es
// (mig 291, `inv_consumo_real`; ancla por producto, D-RC-5 a). Solo gerencia (owner, contador, manager de su local): la
// base rechaza al resto con 42501 y la pantalla lo dice. «Debió gastarse» es «—» hasta las recetas (PR 10).
// Nunca un cero inventado: lo que no se puede calcular es «—» con su motivo. En el celular (≤ 760 px, useAngosto), una
// tarjeta por producto en vez de la tabla (§2.8): se dibuja UNA sola vista.
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { consumoLeer } from '../../../shared/api/invConsumo'
import { useAngosto } from '../useAngosto'
import { NOMBRE_AREA, fechaLarga, type Area } from './conteoLogica'
import { celda } from './revisionLogica'
import { colonesTexto, faltaContar, fechaMasNueva, marcasFila, textoCobertura, textoMotivo, type Consumo, type FilaConsumo } from './consumoLogica'

export function ConsumoArea({ local, area }: { local: string; area: Area }) {
  const angosto = useAngosto()
  // null = el período por defecto (del conteo anterior al último). Elegir «hasta» deja «desde» en su anterior.
  const [desde, setDesde] = useState<string | null>(null)
  const [hasta, setHasta] = useState<string | null>(null)
  const clave = `${local}:${area}:${desde ?? ''}:${hasta ?? ''}`
  const [leido, setLeido] = useState<{ clave: string; consumo: Consumo | null; error: string | null } | null>(null)
  const consumo = leido?.clave === clave ? leido.consumo : null
  const error = leido?.clave === clave ? leido.error : null

  useEffect(() => {
    let vivo = true
    void consumoLeer(local, area, desde, hasta).then(r => {
      if (!vivo) return
      setLeido(r.ok ? { clave, consumo: r.data, error: null } : { clave, consumo: null, error: r.error })
    })
    return () => { vivo = false }
  }, [local, area, desde, hasta, clave])

  if (error) return <Aviso tipo="error" titulo={error}>Si es tu local, avisá al owner.</Aviso>
  if (consumo === null) return <p className="cnt-nota">Cargando…</p>
  if (!consumo.hasta) {
    return (
      <Aviso tipo="info" titulo={`${NOMBRE_AREA[area]} todavía no tiene conteos aprobados.`}>
        El consumo aparece cuando se aprueban los lugares: cada producto entra apenas tenga número en todos sus lugares, aprobados.
      </Aviso>
    )
  }
  const c = consumo.cobertura
  const masNueva = fechaMasNueva(consumo)
  const fechasHasta = consumo.fechas.filter(f => f.sirven > 0)
  const fechasDesde = fechasHasta.filter(f => f.fecha < (consumo.hasta ?? ''))
  // Nunca un cero inventado (RC-5): si ningún producto con consumo tiene costo, el total es «—», no «₡ 0».
  const hayColones = consumo.productos.some(f => f.colones !== null && !f.negativo)
  return (
    <div className="cnt-paso" data-testid="consumo-area">
      <p className="cnt-nota" data-testid="consumo-periodo">
        <strong>{NOMBRE_AREA[area]}</strong>
        {consumo.desde
          ? <> · del {fechaLarga(consumo.desde)} al {fechaLarga(consumo.hasta)} ({consumo.dias} {consumo.dias === 1 ? 'día' : 'días'})</>
          : <> · conteo del {fechaLarga(consumo.hasta)} (primer conteo: falta el anterior)</>}
      </p>
      <div className="cnt-subnav" style={{ flexWrap: 'wrap' }}>
        <label className="cnt-local">Desde{' '}
          <select aria-label="Desde" value={consumo.desde ?? ''} onChange={e => setDesde(e.target.value || null)}>
            {!consumo.desde && <option value="">—</option>}
            {fechasDesde.map(f => <option key={f.fecha} value={f.fecha}>{fechaLarga(f.fecha)}</option>)}
          </select>
        </label>
        <label className="cnt-local">Hasta{' '}
          <select aria-label="Hasta" value={consumo.hasta} onChange={e => { setHasta(e.target.value); setDesde(null) }}>
            {fechasHasta.map(f => <option key={f.fecha} value={f.fecha}>{fechaLarga(f.fecha)}{f.sirven < f.lugares ? ` (${f.sirven} de ${f.lugares} lugares)` : ''}</option>)}
          </select>
        </label>
      </div>

      <p className="cnt-nota" data-testid="consumo-cobertura">{textoCobertura(c)}</p>
      {c.parcial && (
        <Aviso tipo="atencion" titulo={`PARCIAL: ${c.productos - c.conConsumo} de ${c.productos} productos todavía no tienen consumo.`}>
          Un producto entra cuando tiene número en todos sus lugares, aprobados, en las dos fechas. Cada fila dice qué le falta.
        </Aviso>
      )}
      {(['desde', 'hasta'] as const).map(k => {
        const faltan = consumo[k] ? faltaContar(consumo, k) : []
        return faltan.length > 0 && (
          <p key={k} className="cnt-nota" data-testid={`consumo-falta-contar-${k}`}>
            <strong>Sin contar el {fechaLarga(consumo[k] ?? '')}:</strong> {faltan.map(f => `«${f.lugar}» (${f.productos})`).join(' · ')}
          </p>
        )
      })}
      {hasta === null && masNueva && (
        <p className="cnt-nota" role="note" data-testid="consumo-mas-nueva">
          Hay un conteo más nuevo, del {fechaLarga(masNueva)}, aprobado solo a medias. Para verlo, elegilo en «Hasta».
        </p>
      )}
      <p className="cnt-nota" data-testid="consumo-totales">
        <strong>Se gastó {hayColones ? colonesTexto(consumo.seGastoCrc) : '—'}</strong> · debió gastarse — <small>(llega con las recetas)</small>
        {c.negativos > 0 && <> · {c.negativos} {c.negativos === 1 ? 'producto negativo queda' : 'productos negativos quedan'} fuera del total</>}
        {c.sinCosto > 0 && <> · {c.sinCosto} sin costo (no suman)</>}
      </p>
      <p className="cnt-nota" data-testid="consumo-costo-al">
        Colones: lo que se gastó × el costo al {fechaLarga(consumo.hasta)} (promedio de las compras de los 90 días anteriores, sin IVA).
      </p>

      {angosto ? (
        <ul className="cons-tarjetas" data-testid="consumo-tarjetas">
          {consumo.productos.map(f => <TarjetaConsumo key={f.producto_id} f={f} motivo={textoMotivo(f, fechaLarga, consumo.desde, consumo.hasta)} />)}
        </ul>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="rev-tabla">
            <thead><tr><th>Producto</th><th>Había</th><th>Entró</th><th>Quedó</th><th>Se gastó</th><th>Debió gastarse</th><th>₡</th></tr></thead>
            <tbody>
              {consumo.productos.map(f => {
                const motivo = textoMotivo(f, fechaLarga, consumo.desde, consumo.hasta)
                return (
                  <tr key={f.producto_id} data-testid={`consumo-${f.producto_id}`} className={f.negativo ? 'rev-negativo' : undefined}>
                    <td>
                      {f.nombre} <small>{f.unidad}</small>
                      {motivo && <><br /><span className={`rev-marca${f.negativo ? ' rev-st-negativo' : ''}`} data-testid="consumo-motivo">{motivo}</span></>}
                      {marcasFila(f).map(m => <span key={m} className="rev-marca">{m}</span>)}
                    </td>
                    <td>{celda(f.habia)}</td>
                    <td>{celda(f.entro)}</td>
                    <td>{celda(f.quedo)}</td>
                    <td data-testid="consumo-se-gasto" className={f.negativo ? 'rev-rojo' : undefined}>{celda(f.seGasto)}</td>
                    <td data-testid="consumo-debio">—</td>
                    <td data-testid="consumo-colones">{colonesTexto(f.colones)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {consumo.compradoSinLugar.productos > 0 && (
        <p className="cnt-nota" data-testid="consumo-sin-lugar">
          Comprado en el período y sin lugar de conteo: {consumo.compradoSinLugar.productos} productos ·{' '}
          {colonesTexto(consumo.compradoSinLugar.compradoCrc)}. De eso no hay consumo real: se ubican en «Lugares».
        </p>
      )}
    </div>
  )
}

// Celular: una tarjeta por producto (nombre y motivo arriba, los cinco números en dos renglones, colones a la derecha).
function TarjetaConsumo({ f, motivo }: { f: FilaConsumo; motivo: string | null }) {
  return (
    <li className={`cons-tarjeta${f.negativo ? ' rev-negativo' : ''}`} data-testid={`consumo-${f.producto_id}`}>
      <div className="cons-tarjeta-cab">
        <span>{f.nombre} <small>{f.unidad}</small></span>
        <strong data-testid="consumo-colones">{colonesTexto(f.colones)}</strong>
      </div>
      {motivo && <span className={`rev-marca cons-marca${f.negativo ? ' rev-st-negativo' : ''}`} data-testid="consumo-motivo">{motivo}</span>}
      {marcasFila(f).map(m => <span key={m} className="rev-marca cons-marca">{m}</span>)}
      <dl className="cons-numeros">
        <div><dt>Había</dt><dd>{celda(f.habia)}</dd></div>
        <div><dt>Entró</dt><dd>{celda(f.entro)}</dd></div>
        <div><dt>Quedó</dt><dd>{celda(f.quedo)}</dd></div>
        <div><dt>Se gastó</dt><dd data-testid="consumo-se-gasto" className={f.negativo ? 'rev-rojo' : undefined}>{celda(f.seGasto)}</dd></div>
        <div><dt>Debió gastarse</dt><dd data-testid="consumo-debio">—</dd></div>
      </dl>
    </li>
  )
}
