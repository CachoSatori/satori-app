// Recetario PR 2 · «Ver conteos → Consumo»: lo que se gastó de cada producto entre dos conteos y cuánta plata es
// (mig 291, `inv_consumo_real`; ancla por producto, D-RC-5 a). Solo gerencia (owner, contador, manager de su local): la
// base rechaza al resto con 42501 y la pantalla lo dice. «Debió gastarse» es «—» hasta las recetas (PR 10).
// Nunca un cero inventado: lo que no se puede calcular es «—» con su motivo. En el celular (≤ 760 px, useAngosto), una
// tarjeta por producto en vez de la tabla (§2.8): se dibuja UNA sola vista.
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { consumoLeer } from '../../../shared/api/invConsumo'
import { sincronizarLlegadas } from '../../../shared/api/invLlegadas'
import { useAngosto } from '../useAngosto'
import { NOMBRE_AREA, fechaLarga, type Area } from './conteoLogica'
import { celda } from './revisionLogica'
import {
  colonesTexto, faltaContar, faltaLaOtra, fechaMasNueva, fechasDistintas, marcasFila, textoCobertura, textoFaltaContar, textoLlegada, textoMotivo, textosDuda,
  type Consumo, type FechaConteo, type FilaConsumo,
} from './consumoLogica'
import { otraArea } from './compartidosLogica'
import { ConsumoAparte } from './ConsumoAparte'

export function ConsumoArea({ local, area }: { local: string; area: Area }) {
  const angosto = useAngosto()
  // null = el período por defecto (del conteo anterior al último). Elegir «hasta» deja «desde» en su anterior.
  const [desde, setDesde] = useState<string | null>(null)
  const [hasta, setHasta] = useState<string | null>(null)
  const clave = `${local}:${area}:${desde ?? ''}:${hasta ?? ''}`
  const [leido, setLeido] = useState<{ clave: string; consumo: Consumo | null; error: string | null } | null>(null)
  const consumo = leido?.clave === clave ? leido.consumo : null
  const error = leido?.clave === clave ? leido.error : null

  const [faltaLlegada, setFaltaLlegada] = useState<{ local: string; texto: string } | null>(null)   // 336: no se pudo revisar; se dice
  const [llegadas, setLlegadas] = useState(0)   // 336: sube cuando cambió la hora de alguna llegada
  useEffect(() => {
    let vivo = true
    void consumoLeer(local, area, desde, hasta).then(r => {
      if (!vivo) return
      setLeido(r.ok ? { clave, consumo: r.data, error: null } : { clave, consumo: null, error: r.error })
    })
    return () => { vivo = false }
  }, [local, area, desde, hasta, clave, llegadas])

  // 336: una vez por local, la hora de las fotos nuevas. No frena la lectura: si algo cambió, se lee de nuevo. Si falla, vale lo guardado y se avisa.
  useEffect(() => {
    let vivo = true
    void sincronizarLlegadas(local).then(r => {
      if (!vivo) return
      setFaltaLlegada(r.ok ? null : { local, texto: r.error })
      if (r.ok && r.data.cambios > 0) setLlegadas(n => n + 1)
    })
    return () => { vivo = false }
  }, [local])

  // 304: solo si a un compartido le falta un lugar de la otra área, se miran las fechas en que esa área contó.
  const mirarOtra = !!consumo && faltaLaOtra(consumo, area)
  const [otra, setOtra] = useState<{ clave: string; fechas: FechaConteo[] } | null>(null)
  useEffect(() => {
    if (!mirarOtra) return
    let vivo = true
    void consumoLeer(local, otraArea(area), null, null).then(r => { if (vivo && r.ok) setOtra({ clave: `${local}:${area}`, fechas: r.data.fechas }) })
    return () => { vivo = false }
  }, [mirarOtra, local, area])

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
  // Un compartido no cuenta: su plata no está en este total (304).
  const hayColones = consumo.productos.some(f => f.colones !== null && !f.negativo && !f.compartido)
  const k = consumo.compartidos
  const [negativos, sinCosto] = [c.negativos - k.negativos, c.sinCosto - k.sinCosto]
  const conRegla = consumo.seGasta !== null || consumo.noTocaba !== null   // 337
  const duda = (f: FilaConsumo) => textosDuda(f, celda, fechaLarga, consumo.desde, consumo.hasta)
  const otrasFechas = mirarOtra && otra?.clave === `${local}:${area}` ? fechasDistintas(consumo, area, otra.fechas, fechaLarga) : null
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

      {faltaLlegada?.local === local && <p className="cnt-nota" role="note" data-testid="consumo-falta-llegada">{faltaLlegada.texto}</p>}
      <p className="cnt-nota" data-testid="consumo-cobertura">{textoCobertura(c, k.productos, conRegla)}</p>
      {c.parcial && (
        <Aviso tipo="atencion" titulo={`PARCIAL: ${c.productos - c.conConsumo} de ${c.productos} productos todavía no tienen consumo.`}>
          Un producto entra cuando tiene número en todos sus lugares, aprobados, en las dos fechas. Cada fila dice qué le falta.
        </Aviso>
      )}
      {(['desde', 'hasta'] as const).map(x => {
        const faltan = consumo[x] ? faltaContar(consumo, x, area) : []
        return faltan.length > 0 && (
          <p key={x} className="cnt-nota" data-testid={`consumo-falta-contar-${x}`}>
            <strong>Sin contar el {fechaLarga(consumo[x] ?? '')}:</strong> {textoFaltaContar(faltan, area)}
          </p>
        )
      })}
      {otrasFechas && <p className="cnt-nota" role="note" data-testid="consumo-otras-fechas">{otrasFechas}</p>}
      {hasta === null && masNueva && (
        <p className="cnt-nota" role="note" data-testid="consumo-mas-nueva">
          Hay un conteo más nuevo, del {fechaLarga(masNueva)}, aprobado solo a medias. Para verlo, elegilo en «Hasta».
        </p>
      )}
      <p className="cnt-nota" data-testid="consumo-totales">
        <strong>Se gastó{conRegla && ' (contado)'} {hayColones ? colonesTexto(consumo.seGastoCrc) : '—'}</strong> · debió gastarse — <small>(llega con las recetas)</small>
        {negativos > 0 && <> · {negativos} {negativos === 1 ? 'producto negativo queda' : 'productos negativos quedan'} fuera del total</>}
        {sinCosto > 0 && <> · {sinCosto} sin costo (no suman)</>}
      </p>
      <ConsumoAparte consumo={consumo} verPeriodo={(d, h) => { setDesde(d); setHasta(h) }} />
      {k.productos > 0 && (
        <p className="cnt-nota" data-testid="consumo-compartidos">
          <strong>Compartidos (Barra y Cocina): se gastó {colonesTexto(k.seGastoCrc)}</strong> · fuera del total de {NOMBRE_AREA[area]} · {k.conConsumo} de {k.productos} con consumo
          {k.negativos > 0 && <> · {k.negativos} {k.negativos === 1 ? 'negativo' : 'negativos'} sin sumar</>}
          {k.sinCosto > 0 && <> · {k.sinCosto} sin costo (no suman)</>}
          . Con las mismas fechas, es la misma línea en Barra y en Cocina: se suma una sola vez.
        </p>
      )}
      <p className="cnt-nota" data-testid="consumo-costo-al">
        Colones: lo que se gastó × el costo al {fechaLarga(consumo.hasta)} (promedio de las compras de los 90 días anteriores, sin IVA).
      </p>

      {angosto ? (
        <ul className="cons-tarjetas" data-testid="consumo-tarjetas">
          {consumo.productos.map(f => <TarjetaConsumo key={f.producto_id} f={f} marcas={[...marcasFila(f), ...duda(f)]} motivo={textoMotivo(f, fechaLarga, consumo.desde, consumo.hasta)} />)}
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
                      {[...marcasFila(f), ...duda(f)].map(m => <span key={m} className="rev-marca">{m}</span>)}
                    </td>
                    <td>{celda(f.habia)}</td>
                    <td>{celda(f.entro)}{textoLlegada(f) && <><br /><small data-testid="consumo-llegada">{textoLlegada(f)}</small></>}</td>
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
function TarjetaConsumo({ f, motivo, marcas }: { f: FilaConsumo; motivo: string | null; marcas: string[] }) {
  return (
    <li className={`cons-tarjeta${f.negativo ? ' rev-negativo' : ''}`} data-testid={`consumo-${f.producto_id}`}>
      <div className="cons-tarjeta-cab">
        <span>{f.nombre} <small>{f.unidad}</small></span>
        <strong data-testid="consumo-colones">{colonesTexto(f.colones)}</strong>
      </div>
      {motivo && <span className={`rev-marca cons-marca${f.negativo ? ' rev-st-negativo' : ''}`} data-testid="consumo-motivo">{motivo}</span>}
      {marcas.map(m => <span key={m} className="rev-marca cons-marca">{m}</span>)}
      <dl className="cons-numeros">
        <div><dt>Había</dt><dd>{celda(f.habia)}</dd></div>
        <div><dt>Entró</dt><dd>{celda(f.entro)}</dd></div>
        <div><dt>Quedó</dt><dd>{celda(f.quedo)}</dd></div>
        <div><dt>Se gastó</dt><dd data-testid="consumo-se-gasto" className={f.negativo ? 'rev-rojo' : undefined}>{celda(f.seGasto)}</dd></div>
        <div><dt>Debió gastarse</dt><dd data-testid="consumo-debio">—</dd></div>
      </dl>
      {textoLlegada(f) && <small data-testid="consumo-llegada">Entró: {textoLlegada(f)}</small>}
    </li>
  )
}
