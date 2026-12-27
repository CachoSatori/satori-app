// Recetario PR 2 · «Ver conteos → Consumo»: lo que se gastó de cada producto entre dos conteos y cuánta plata es
// (mig 291, `inv_consumo_real`; ancla por producto, D-RC-5 a). Solo gerencia (owner, contador, manager de su local): la
// base rechaza al resto con 42501 y la pantalla lo dice. PR 10 (mig 322): cuánto debió gastarse según lo vendido y las fichas, y la
// diferencia, siempre con su cobertura (debioLogica); un toque en el producto abre de dónde sale (DetalleConsumo).
// Nunca un cero inventado: lo que no se puede calcular es «—» con su motivo. En el celular (≤ 760 px, useAngosto), una
// tarjeta por producto en vez de la tabla (§2.8): se dibuja UNA sola vista.
import { Fragment, useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { consumoLeer, consumoProductoLeer } from '../../../shared/api/invConsumo'
import { useAngosto } from '../useAngosto'
import { NOMBRE_AREA, fechaLarga, type Area } from './conteoLogica'
import { celda } from './revisionLogica'
import {
  colonesTexto, faltaContar, faltaLaOtra, fechaMasNueva, fechasDistintas, marcasFila, textoCobertura, textoFaltaContar, textoMotivo,
  type Consumo, type FechaConteo, type FilaConsumo,
} from './consumoLogica'
import { otraArea } from './compartidosLogica'
import { DetalleConsumo, LIGAR } from './DetalleConsumo'
import {
  avisoParcial, colonesConSigno, conSigno, filaDebio, gruposJuntos, marcaGrupo, ordenar, textoCoberturaFichas, textoComparados, textoCortesias, textoDebio,
  type Debio, type FilaDebio, type Grupo,
} from './debioLogica'

export function ConsumoArea({ local, area }: { local: string; area: Area }) {
  const angosto = useAngosto()
  // null = el período por defecto (del conteo anterior al último). Elegir «hasta» deja «desde» en su anterior.
  const [desde, setDesde] = useState<string | null>(null)
  const [hasta, setHasta] = useState<string | null>(null)
  const clave = `${local}:${area}:${desde ?? ''}:${hasta ?? ''}`
  const [leido, setLeido] = useState<{ clave: string; consumo: Consumo | null; error: string | null } | null>(null)
  const consumo = leido?.clave === clave ? leido.consumo : null
  const error = leido?.clave === clave ? leido.error : null
  const [abierto, setAbierto] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    void consumoProductoLeer(local, area, desde, hasta).then(r => {
      if (!vivo) return
      setLeido(r.ok ? { clave, consumo: r.data, error: null } : { clave, consumo: null, error: r.error })
    })
    return () => { vivo = false }
  }, [local, area, desde, hasta, clave])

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
  const d = consumo.debio
  const filas = d ? ordenar(consumo.productos, d) : consumo.productos
  const aviso = d ? avisoParcial(d.teorico) : null
  const detalle = (f: FilaConsumo) => abierto === f.producto_id && consumo.desde && consumo.hasta
    ? <DetalleConsumo local={local} area={area} desde={consumo.desde} hasta={consumo.hasta} producto={f.producto_id} grupo={d?.grupos.find(g => g.productos.includes(f.producto_id)) ?? null} /> : null
  const abrir = (id: string) => setAbierto(x => (x === id ? null : id))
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

      <p className="cnt-nota" data-testid="consumo-cobertura">{textoCobertura(c, k.productos)}{d && ` · ${textoCoberturaFichas(d.teorico)}`}
        {d && consumo.dias !== null && d.teorico.diasConVenta < consumo.dias && ` · hay ventas cargadas en ${d.teorico.diasConVenta} de los ${consumo.dias} días`}</p>
      {c.parcial && (
        <Aviso tipo="atencion" titulo={`PARCIAL: ${c.productos - c.conConsumo} de ${c.productos} productos todavía no tienen consumo.`}>
          Un producto entra cuando tiene número en todos sus lugares, aprobados, en las dos fechas. Cada fila dice qué le falta.
        </Aviso>
      )}
      {aviso && <Aviso tipo="atencion" titulo={aviso.titulo}>{aviso.texto} <a href={LIGAR}>Ligar ›</a></Aviso>}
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
        <strong>Se gastó {hayColones ? colonesTexto(consumo.seGastoCrc) : '—'}</strong>{!d && <> · debió gastarse — <small>(todavía no está en la base)</small></>}
        {negativos > 0 && <> · {negativos} {negativos === 1 ? 'producto negativo queda' : 'productos negativos quedan'} fuera del total</>}
        {sinCosto > 0 && <> · {sinCosto} sin costo (no suman)</>}
      </p>
      {d && <Comparacion d={d} />}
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
          {filas.map(f => <TarjetaConsumo key={f.producto_id} f={f} x={d && filaDebio(f, d)} abierto={abierto === f.producto_id} onAbrir={() => abrir(f.producto_id)} detalle={detalle(f)}
            motivo={textoMotivo(f, fechaLarga, consumo.desde, consumo.hasta)} />)}
        </ul>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="rev-tabla">
            <thead><tr><th>Producto</th><th>Había</th><th>Entró</th><th>Quedó</th><th>Se gastó</th><th>₡</th><th>Debió gastarse{aviso && '*'}</th>{d && <><th>Diferencia{aviso && '*'}</th><th>₡ de diferencia</th></>}</tr></thead>
            <tbody>
              {filas.map(f => {
                const x = d && filaDebio(f, d)
                const motivo = textoMotivo(f, fechaLarga, consumo.desde, consumo.hasta)
                return (
                  <Fragment key={f.producto_id}>
                  <tr data-testid={`consumo-${f.producto_id}`} className={f.negativo ? 'rev-negativo' : undefined}>
                    <td>
                      <NombreConsumo f={f} puede={!!d} abierto={abierto === f.producto_id} onAbrir={() => abrir(f.producto_id)} />
                      {motivo && <><br /><span className={`rev-marca${f.negativo ? ' rev-st-negativo' : ''}`} data-testid="consumo-motivo">{motivo}</span></>}
                      {x?.marca && <span className="rev-marca" data-testid="consumo-marca">{x.marca}</span>}
                      {marcasFila(f).map(m => <span key={m} className="rev-marca">{m}</span>)}
                    </td>
                    <td>{celda(f.habia)}</td>
                    <td>{celda(f.entro)}</td>
                    <td>{celda(f.quedo)}</td>
                    <td data-testid="consumo-se-gasto" className={f.negativo ? 'rev-rojo' : undefined}>{celda(f.seGasto)}</td>
                    <td data-testid="consumo-colones">{colonesTexto(f.colones)}</td>
                    <td data-testid="consumo-debio">{celda(x?.debio)}</td>
                    {x && <><td data-testid="consumo-diferencia">{conSigno(x.diferencia)}</td><td data-testid="consumo-diferencia-crc">{colonesConSigno(x.diferenciaCrc)}</td></>}
                  </tr>
                  {abierto === f.producto_id && <tr><td colSpan={9}>{detalle(f)}</td></tr>}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {aviso && <p className="cnt-nota" data-testid="consumo-asterisco">* «Debió gastarse» es lo mínimo que se sabe y la diferencia, lo máximo: con más fichas ligadas, una diferencia en más solo puede bajar.</p>}
      {d && <AlPie d={d} />}
      {consumo.compradoSinLugar.productos > 0 && (
        <p className="cnt-nota" data-testid="consumo-sin-lugar">
          Comprado en el período y sin lugar de conteo: {consumo.compradoSinLugar.productos} productos ·{' '}
          {colonesTexto(consumo.compradoSinLugar.compradoCrc)}. De eso no hay consumo real: se ubican en «Lugares».
        </p>
      )}
    </div>
  )
}

// Lo que se gastó contra lo que debió gastarse, solo donde se puede comparar (lo mismo de los dos lados), y los que van juntos.
function Comparacion({ d }: { d: Debio }) {
  const t = d.teorico
  const debio = textoDebio(t, colonesTexto)
  const juntos = gruposJuntos(d)
  return (
    <div data-testid="consumo-comparacion">
      <p className="cnt-nota"><strong>{textoComparados(t, colonesTexto)}</strong>
        {t.comparados.mirar > 0 && <> · {t.comparados.mirar} para mirar</>}
        {t.sinComparar > 0 && <> · {t.sinComparar} con ficha y sin poder comparar (cada fila dice qué le falta)</>}</p>
      {debio && <p className="cnt-nota">{debio}</p>}
      {t.compartidos.grupos > 0 && <p className="cnt-nota">Aparte, lo que se cuenta entre las dos áreas: diferencia {t.compartidos.parcial ? 'hasta ' : ''}{colonesConSigno(t.compartidos.diferencia)}.</p>}
      {juntos.length > 0 && (
        <ul className="cons-juntos" aria-label="Se comparan juntos">
          {juntos.map(g => <li key={g.id} data-testid={`grupo-${g.id}`}><strong>«{g.ingredientes.join('» y «')}»</strong> sale de {g.productos.length} productos: {textoJuntos(g)}</li>)}
        </ul>
      )}
    </div>
  )
}
function textoJuntos(g: Grupo): string {
  if (g.diferencia === null) {
    return g.estado === 'negativo' ? 'uno da negativo: falta una compra o un conteo' : g.sinNumero.length > 0 ? `falta el número de ${g.sinNumero.map(n => `«${n}»`).join(' y ')}` : 'falta un dato para compararlos'
  }
  const n = (x: number | null) => (g.tipo === 'colones' ? colonesTexto(x) : `${celda(x)} ${g.unidad ?? ''}`.trim())
  const enColones = g.tipo === 'colones' || g.diferenciaCrc === null ? '' : ` (${colonesConSigno(g.diferenciaCrc)})`
  const marca = marcaGrupo(g)
  return `se gastó ${n(g.seGasto)} · debió gastarse ${g.parcial ? 'al menos ' : ''}${n(g.debio)} · diferencia ${g.parcial ? 'hasta ' : ''}${g.tipo === 'colones' ? colonesConSigno(g.diferencia) : conSigno(g.diferencia)}${enColones}${marca ? ` · ${marca}` : ''}`
}
function AlPie({ d: { teorico: t } }: { d: Debio }) {
  const cortesias = textoCortesias(t, colonesTexto)
  return (
    <div data-testid="consumo-al-pie">
      {t.sinFicha.productos > 0 && (
        <p className="cnt-nota">Se gastó y ninguna ficha dice cuánto lleva: {t.sinFicha.productos} {t.sinFicha.productos === 1 ? 'producto' : 'productos'} · {colonesTexto(t.sinFicha.seGasto)}
          {t.sinFicha.sinCosto > 0 && ` (${t.sinFicha.sinCosto} sin costo, no suman)`}. No es una diferencia: falta ligar un ingrediente, o el producto no va en recetas (se marca en «Productos»). <a href={LIGAR}>Ligar ›</a></p>
      )}
      {cortesias && <p className="cnt-nota">{cortesias}</p>}
    </div>
  )
}
function NombreConsumo({ f, puede, abierto, onAbrir }: { f: FilaConsumo; puede: boolean; abierto: boolean; onAbrir: () => void }) {
  return puede
    ? <button type="button" className="cnt-link" aria-expanded={abierto} title="De dónde sale" onClick={onAbrir}>{f.nombre} <small>{f.unidad}</small> {abierto ? '▾' : '›'}</button>
    : <>{f.nombre} <small>{f.unidad}</small></>
}

// Celular: una tarjeta por producto (nombre y motivo arriba, los cinco números en dos renglones, colones a la derecha).
function TarjetaConsumo({ f, x, motivo, abierto, onAbrir, detalle }: { f: FilaConsumo; x: FilaDebio | null; motivo: string | null; abierto: boolean; onAbrir: () => void; detalle: React.ReactNode }) {
  return (
    <li className={`cons-tarjeta${f.negativo ? ' rev-negativo' : ''}`} data-testid={`consumo-${f.producto_id}`}>
      <div className="cons-tarjeta-cab">
        <span><NombreConsumo f={f} puede={!!x} abierto={abierto} onAbrir={onAbrir} /></span>
        <strong data-testid="consumo-colones">{colonesTexto(f.colones)}</strong>
      </div>
      {motivo && <span className={`rev-marca cons-marca${f.negativo ? ' rev-st-negativo' : ''}`} data-testid="consumo-motivo">{motivo}</span>}
      {x?.marca && <span className="rev-marca cons-marca" data-testid="consumo-marca">{x.marca}</span>}
      {marcasFila(f).map(m => <span key={m} className="rev-marca cons-marca">{m}</span>)}
      <dl className="cons-numeros">
        <div><dt>Había</dt><dd>{celda(f.habia)}</dd></div>
        <div><dt>Entró</dt><dd>{celda(f.entro)}</dd></div>
        <div><dt>Quedó</dt><dd>{celda(f.quedo)}</dd></div>
        <div><dt>Se gastó</dt><dd data-testid="consumo-se-gasto" className={f.negativo ? 'rev-rojo' : undefined}>{celda(f.seGasto)}</dd></div>
        <div><dt>Debió gastarse{x?.parcial && x.debio !== null && ', al menos'}</dt><dd data-testid="consumo-debio">{celda(x?.debio)}</dd></div>
        {x && <div><dt>Diferencia{x.parcial && x.diferencia !== null && ', hasta'}</dt><dd><span data-testid="consumo-diferencia">{conSigno(x.diferencia)}</span>{x.diferenciaCrc !== null && <small data-testid="consumo-diferencia-crc"> {colonesConSigno(x.diferenciaCrc)}</small>}</dd></div>}
      </dl>
      {detalle}
    </li>
  )
}
