// Recetario PR 2 · «Ver conteos → Consumo»: lo que se gastó de cada producto entre dos conteos y cuánta plata es
// (mig 291, `inv_consumo_real`; ancla por producto, D-RC-5 a). Solo gerencia (owner, contador, manager de su local): la
// base rechaza al resto con 42501 y la pantalla lo dice. PR 10 (mig 322): cuánto debió gastarse según lo vendido y las fichas, y la
// diferencia, siempre con su cobertura (debioLogica); un toque en el producto abre de dónde sale (DetalleConsumo).
// Nunca un cero inventado: lo que no se puede calcular es «—» con su motivo. En el celular (≤ 760 px, useAngosto), una
// tarjeta por producto en vez de la tabla (§2.8): se dibuja UNA sola vista.
import { Fragment, useCallback, useEffect, useState } from 'react'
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
import { FueraGerencia } from './FueraGerencia'
import { cuanto } from './fueraLogica'
import {
  SIN_COMPARADOS, colonesConSigno, conSigno, franja, marcaBorrador, marcaGrupo, montoSeccion, queFalta, repartirFaltan, rotuloDiferencia, secciones, textoCortesias, textoCostoArea, textoDebio, textoFaltan, textoReparto,
  type Debio, type Renglon, type Seccion,
} from './debioLogica'

/** 326: al pie, las cortesías y la comida del personal de todo el local. Anotar o anular algo cambia la diferencia: se vuelve a leer. */
export function ConsumoArea({ local, area }: { local: string; area: Area }) {
  const [vuelta, setVuelta] = useState(0)
  const cambio = useCallback(() => setVuelta(v => v + 1), [])
  return <><Consumido local={local} area={area} vuelta={vuelta} /><FueraGerencia local={local} area={area} onCambio={cambio} /></>
}

function Consumido({ local, area, vuelta }: { local: string; area: Area; vuelta: number }) {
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
  }, [local, area, desde, hasta, clave, vuelta])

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
  const aviso = d && franja(d.teorico)
  const costo = d && textoCostoArea(d.teorico, NOMBRE_AREA[area], colonesTexto)
  const { desde: del, hasta: al } = consumo
  const lista = (renglones: Renglon[]) => (
    <Lista renglones={renglones} angosto={angosto} debio={!!d} sueltos={d?.teorico.anotado?.sueltos} abierto={abierto} onAbrir={id => setAbierto(x => (x === id ? null : id))}
      motivo={f => textoMotivo(f, fechaLarga, del, al)}
      detalle={x => del && al ? <DetalleConsumo local={local} area={area} desde={del} hasta={al} producto={x.id} grupo={x.grupo} /> : null} />
  )
  const otrasFechas = mirarOtra && otra?.clave === `${local}:${area}` ? fechasDistintas(consumo, area, otra.fechas, fechaLarga) : null
  return (
    <div className="cnt-paso" data-testid="consumo-area">
      <div className="cons-periodo">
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
      {hasta === null && masNueva && (
        <p className="cnt-nota" role="note" data-testid="consumo-mas-nueva">
          Hay un conteo más nuevo, del {fechaLarga(masNueva)}, aprobado solo a medias. Para verlo, elegilo en «Hasta».
        </p>
      )}
      {aviso && <p className="cons-franja" role="status" data-testid="consumo-franja"><strong>{aviso.titulo}</strong> {aviso.texto}{aviso.ligar && <> <a href={LIGAR}>Ligar ›</a></>}</p>}
      {!d && c.parcial && (
        <Aviso tipo="atencion" titulo={`PARCIAL: ${c.productos - c.conConsumo} de ${c.productos} productos todavía no tienen consumo.`}>Cada fila dice qué le falta.</Aviso>
      )}
      {d && <Resumen d={d} total={hayColones ? consumo.seGastoCrc : 0} />}
      <p className="cnt-nota" data-testid="consumo-totales">
        <strong>Se gastó {hayColones ? colonesTexto(consumo.seGastoCrc) : '—'}</strong>
        {' · '}<span data-testid="consumo-periodo">{NOMBRE_AREA[area]}, {consumo.desde ? <>{consumo.dias} {consumo.dias === 1 ? 'día' : 'días'}</> : 'primer conteo: falta el anterior'}</span>
        {!d && <> · debió gastarse — <small>{consumo.desde ? '(todavía no está en la base)' : '(sale con el segundo conteo)'}</small></>}
        {c.parcial && d && <> · {c.productos - c.conConsumo} de {c.productos} productos sin los dos conteos</>}
        {negativos > 0 && <> · {negativos} {negativos === 1 ? 'producto negativo queda' : 'productos negativos quedan'} fuera del total</>}
        {sinCosto > 0 && <> · {sinCosto} sin costo (no suman)</>}
        {costo && <><br /><span data-testid="consumo-costo-area"><strong>{costo.monto}</strong>{costo.falta && <> · {costo.falta}</>}{costo.sabidos && <> · {costo.sabidos}</>} {c.conConsumo} de {c.productos} productos con número.</span></>}
      </p>

      {d ? <Secciones d={d} consumo={consumo} lista={lista} /> : lista(consumo.productos.map(f => ({ id: f.producto_id, seccion: 'sin_ficha', filas: [f], grupo: null, junto: false })))}

      {(['desde', 'hasta'] as const).map(x => {
        const faltan = consumo[x] ? faltaContar(consumo, x, area) : []
        return faltan.length > 0 && (
          <p key={x} className="cnt-nota" data-testid={`consumo-falta-contar-${x}`}>
            <strong>Sin contar el {fechaLarga(consumo[x] ?? '')}:</strong> {textoFaltaContar(faltan, area)}
          </p>
        )
      })}
      {k.productos > 0 && (
        <p className="cnt-nota" data-testid="consumo-compartidos">
          <strong>Compartidos (Barra y Cocina): se gastó {colonesTexto(k.seGastoCrc)}</strong> · fuera del total de {NOMBRE_AREA[area]} · {k.conConsumo} de {k.productos} con consumo
          {k.negativos > 0 && <> · {k.negativos} {k.negativos === 1 ? 'negativo' : 'negativos'} sin sumar</>}
          {k.sinCosto > 0 && <> · {k.sinCosto} sin costo (no suman)</>}
          {d && d.teorico.compartidos.grupos > 0 && <> · diferencia {d.teorico.compartidos.parcial ? 'hasta ' : ''}{colonesConSigno(d.teorico.compartidos.diferencia)}</>}
          . Con las mismas fechas, es la misma línea en Barra y en Cocina: se suma una sola vez.
        </p>
      )}
      {otrasFechas && <p className="cnt-nota" role="note" data-testid="consumo-otras-fechas">{otrasFechas}</p>}
      {consumo.compradoSinLugar.productos > 0 && (
        <p className="cnt-nota" data-testid="consumo-sin-lugar">
          Comprado en el período y sin lugar de conteo: {consumo.compradoSinLugar.productos} productos ·{' '}
          {colonesTexto(consumo.compradoSinLugar.compradoCrc)}. De eso no hay consumo real: se ubican en «Lugares».
        </p>
      )}
      <details className="cons-plegado cons-como" data-testid="consumo-como">
        <summary><span>Cómo se calcula</span></summary>
        <ul>
          <li data-testid="consumo-cobertura">{textoCobertura(c, k.productos)}. Un producto entra cuando tiene número en todos sus lugares, aprobados, en las dos fechas.</li>
          <li><strong>Se gastó</strong> = había + entró − quedó.</li>
          {d && (
            <>
              <li><strong>Debió gastarse</strong> = lo vendido × lo que lleva cada ficha ese día, más las cortesías{d.teorico.anotado && ' y la comida del personal'}. {textoDebio(d.teorico, colonesTexto)}</li>
              <li><strong>De más:</strong> se fue producto que ninguna venta{d.teorico.anotado && ' ni anotación'} explica. <strong>De menos:</strong> porciones chicas, una ficha que pide de más o una compra sin cargar.</li>
              <li><strong>Parcial:</strong> si falta venta o le faltan fichas, «debió gastarse» es lo mínimo que se sabe. Por eso lo que sale de más va en «Todavía no se sabe», y lo que sale de menos sí se puede mirar.</li>
              {textoCortesias(d.teorico, colonesTexto) && <li>{textoCortesias(d.teorico, colonesTexto)}</li>}
            </>
          )}
          <li data-testid="consumo-costo-al">Colones: cantidad × el costo al {fechaLarga(consumo.hasta)} (promedio de las compras de los 90 días anteriores, sin IVA).</li>
        </ul>
      </details>
    </div>
  )
}

// Lo primero que se lee: cuánto se gastó de más y de menos (por separado: juntos se tapan), y sobre qué parte de lo gastado se sabe.
function Resumen({ d, total }: { d: Debio; total: number }) {
  const t = d.teorico; const k = t.comparados
  if (k.grupos === 0) return <p className="cnt-nota" data-testid="consumo-comparacion"><strong>{SIN_COMPARADOS}</strong></p>
  const r = textoReparto(t, total, x => colonesTexto(x).replace(' ', '\u00a0'))      // que el ₡ no quede solo en un renglón
  return (
    <div data-testid="consumo-comparacion">
      <dl className="cons-resumen">
        <div className={k.parcial ? 'dudoso' : undefined}><dt>De más{k.parcial && ' sin confirmar, hasta'}</dt><dd>{colonesConSigno(k.deMas)}</dd></div>
        <div><dt>De menos{k.parcial && !!k.deMenos && ', al menos'}</dt><dd>{colonesConSigno(k.deMenos)}</dd></div>
      </dl>
      <p className="cnt-nota"><strong>{r.comparado}</strong>{r.afuera && <> {r.afuera}</>}</p>
    </div>
  )
}

const TITULO: Readonly<Record<Seccion, string>> = {
  mirar: 'Para mirar', negativo: '⚠ Dan negativo: falta una compra o un conteo', faltan: 'Todavía no se sabe', bien: 'Bien: lo que puede errar el conteo',
  sin_comparar: 'Con ficha y sin poder comparar', sin_ficha: 'Sin ficha', no_van: 'No van en recetas',
}
// «Para mirar» abierta; de «Todavía no se sabe», los primeros a la vista; el resto, juntos y plegados, con su plata a la vista.
function Secciones({ d, consumo, lista }: { d: Debio; consumo: Consumo; lista: (x: Renglon[]) => React.ReactNode }) {
  const s = secciones(consumo.productos, d)
  const falta = queFalta(d.teorico)
  const { vista, resto } = repartirFaltan(s.faltan)
  const sinLigar = d.teorico.borradoresSinLigar
  const nota: Partial<Record<Seccion, React.ReactNode>> = {
    sin_comparar: 'Cada uno dice qué le falta: un conteo, el costo o un dato para convertir.',
    sin_ficha: <>Ninguna ficha dice cuánto llevan, o no van en recetas (se marca en «Productos»). No es una diferencia. <a href={LIGAR}>Ligar ›</a></>,
  }
  return (
    <>
      <section data-testid="seccion-mirar" className="cons-seccion">
        <h3>{TITULO.mirar} ({s.mirar.length})</h3>
        {s.mirar.length > 0 ? lista(s.mirar)
          : <p className="cnt-nota">{s.faltan.length > 0 ? `Nada seguro para mirar: ${d.teorico.parcial ? falta : 'faltan datos'}.` : d.teorico.comparados.grupos > 0 ? 'Nada: todo lo que se compara da dentro de lo que puede errar el conteo.' : 'Nada todavía.'}</p>}
      </section>
      {vista.length > 0 && (
        <section data-testid="seccion-faltan" className="cons-seccion">
          <h3>{TITULO.faltan}{d.teorico.parcial && `: ${falta}`} ({s.faltan.length}) <small>{montoSeccion('faltan', s.faltan, d.teorico, colonesTexto)}</small></h3>
          <p className="cnt-nota">{textoFaltan(d.teorico)}{sinLigar > 0 && vista.some(x => x.grupo?.enBorrador === false) &&
            ` En los borradores hay ${sinLigar === 1 ? '1 ingrediente' : `${sinLigar} ingredientes`} sin ligar a un producto: alguno podría ser de estos.`}</p>
          {lista(vista)}
          {resto.length > 0 && (
            <details className="cons-plegado" data-testid="seccion-faltan-resto">
              <summary><span>{resto.length === 1 ? 'El otro, sin confirmar' : `Los otros ${resto.length}, sin confirmar`}</span><strong>{montoSeccion('faltan', resto, d.teorico, colonesTexto)}</strong></summary>
              {lista(resto)}
            </details>
          )}
        </section>
      )}
      {(['negativo', 'bien', 'sin_comparar', 'sin_ficha', 'no_van'] as const).map(k => s[k].length > 0 && (
        <details key={k} className={`cons-plegado${k === 'negativo' ? ' rev-rojo' : ''}`} data-testid={`seccion-${k}`}>
          <summary><span>{TITULO[k]} ({s[k].length})</span><strong>{montoSeccion(k, s[k], d.teorico, colonesTexto)}</strong></summary>
          {nota[k] && <p className="cnt-nota">{nota[k]}</p>}
          {lista(s[k])}
        </details>
      ))}
    </>
  )
}

interface PropsLista {
  renglones: Renglon[]; angosto: boolean; debio: boolean; /** 326: cuánto se anotó, tal cual, de un producto que ninguna ficha lleva. */ sueltos?: ReadonlyMap<string, number>; abierto: string | null; onAbrir: (id: string) => void
  motivo: (f: FilaConsumo) => string | null; detalle: (x: Renglon) => React.ReactNode
}
// En el celular, una tarjeta por renglón; en la compu, la tabla. Los mismos números, con el mismo rótulo.
function Lista(p: PropsLista) {
  const x = p.renglones
  if (p.angosto) return <ul className="cons-tarjetas" data-testid="consumo-tarjetas">{x.map(r => <Tarjeta key={r.id} r={r} p={p} />)}</ul>
  const conDif = p.debio && x.some(r => r.grupo)
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="rev-tabla cons-tabla">
        <thead><tr><th>Producto</th>{conDif && <th>Diferencia</th>}<th>Se gastó</th>{(conDif || !p.debio) && <th>Debió gastarse</th>}<th>Había + entró − quedó</th></tr></thead>
        <tbody>
          {x.map(r => {
            const f = r.filas[0]; const g = r.grupo; const n = numeros(r)
            return (
              <Fragment key={r.id}>
                <tr data-testid={`consumo-${r.id}`} className={f.negativo ? 'rev-negativo' : undefined}>
                  <td><Nombre r={r} p={p} /><Marcas r={r} p={p} /></td>
                  {conDif && <td>{g && g.diferencia !== null ? <Diferencia r={r} /> : '—'}</td>}
                  <td><span data-testid="consumo-se-gasto" className={f.negativo ? 'rev-rojo' : undefined}>{n.gasto}</span>{r.junto && ` ${n.unidad}`}<br /><small data-testid="consumo-colones">{n.colones}</small></td>
                  {(conDif || !p.debio) && <td>{g && (g.parcial || g.parte) && g.debio !== null && <small>al menos </small>}<span data-testid="consumo-debio">{n.debio}</span></td>}
                  <td>{r.junto ? `${r.filas.length} productos` : <Cuenta f={f} />}</td>
                </tr>
                {p.abierto === r.id && <tr><td colSpan={5}><Abierto r={r} p={p} /></td></tr>}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
function numeros(r: Renglon) {
  const f = r.filas[0]; const g = r.grupo
  if (!r.junto || !g) return { gasto: celda(f.seGasto), debio: celda(g?.debio), colones: colonesTexto(f.colones), unidad: f.unidad }
  const n = (x: number | null) => (g.tipo === 'colones' ? colonesTexto(x) : celda(x))
  const plata = r.filas.some(x => x.colones !== null) ? r.filas.reduce((a, x) => a + (x.colones ?? 0), 0) : null
  return { gasto: n(g.seGasto), debio: n(g.debio), colones: g.tipo === 'colones' ? '' : colonesTexto(plata), unidad: g.unidad ?? '' }
}
function Cuenta({ f }: { f: FilaConsumo }) {
  return <span className="cons-cuenta"><span>{celda(f.habia)}</span> + <span>{celda(f.entro)}</span> − <span>{celda(f.quedo)}</span></span>
}
function Nombre({ r, p }: { r: Renglon; p: PropsLista }) {
  const f = r.filas[0]; const abierto = p.abierto === r.id
  const n = r.junto ? <>«{r.grupo?.ingredientes.join('» y «')}» <small>sale de {r.filas.map(x => x.nombre).join(' y ')}</small></> : <>{f.nombre} <small>{f.unidad}</small></>
  return p.debio ? <button type="button" className="cnt-link" aria-expanded={abierto} title="De dónde sale" onClick={() => p.onAbrir(r.id)}>{n} {abierto ? '▾' : '›'}</button> : n
}
function Marcas({ r, p }: { r: Renglon; p: PropsLista }) {
  const marca = r.grupo && marcaGrupo(r.grupo)
  const ficha = r.seccion === 'faltan' ? marcaBorrador(r.grupo) : null
  return (
    <>
      {r.filas.map(f => {
        const m = p.motivo(f); const de = r.junto ? `${f.nombre}: ` : ''
        return (
          <Fragment key={f.producto_id}>
            {m && <span className={`rev-marca cons-marca${f.negativo ? ' rev-st-negativo' : ''}`} data-testid="consumo-motivo">{de}{m}</span>}
            {p.sueltos?.has(f.producto_id) && <span className="rev-marca cons-marca">{de}de eso, anotado aparte (cortesía o comida del personal): {cuanto(p.sueltos.get(f.producto_id) ?? 0, f.unidad)}</span>}
            {marcasFila(f).map(y => <span key={y} className="rev-marca cons-marca">{de}{y}</span>)}
          </Fragment>
        )
      })}
      {marca && <span className="rev-marca cons-marca" data-testid="consumo-marca">{marca}</span>}
      {ficha && <span className="rev-marca cons-marca" data-testid="consumo-borrador">{ficha}</span>}
    </>
  )
}
// El número grande: la diferencia en colones (en cantidad, si no hay costo), siempre con su rótulo.
function Diferencia({ r }: { r: Renglon }) {
  const g = r.grupo
  if (!g || g.diferencia === null) return null
  const enCrc = g.diferenciaCrc !== null
  const cant = g.tipo === 'colones' ? null : <span data-testid="consumo-diferencia">{conSigno(g.diferencia)} {g.unidad}</span>
  return (
    <div className={`cons-dif${r.seccion === 'mirar' ? '' : ' apagado'}`}>
      <small>{r.seccion === 'faltan' ? 'De más, sin confirmar, hasta' : rotuloDiferencia(g)}</small>
      <strong>{enCrc ? <span data-testid="consumo-diferencia-crc">{colonesConSigno(g.diferenciaCrc)}</span> : cant}</strong>
      {enCrc && cant}
    </div>
  )
}
function Abierto({ r, p }: { r: Renglon; p: PropsLista }) {
  return (
    <>
      {r.junto && <ul className="cons-juntos">{r.filas.map(f => <li key={f.producto_id}>{f.nombre}: <Cuenta f={f} /> = {celda(f.seGasto)} {f.unidad} · {colonesTexto(f.colones)}</li>)}</ul>}
      {p.detalle(r)}
    </>
  )
}
function Tarjeta({ r, p }: { r: Renglon; p: PropsLista }) {
  const f = r.filas[0]; const g = r.grupo; const n = numeros(r)
  const conDif = !!g && g.diferencia !== null
  const colones = <span data-testid="consumo-colones">{n.colones}</span>
  return (
    <li className={`cons-tarjeta${f.negativo ? ' rev-negativo' : ''}`} data-testid={`consumo-${r.id}`}>
      <div className="cons-tarjeta-cab">
        <span><Nombre r={r} p={p} /></span>
        {conDif ? <Diferencia r={r} /> : <div className="cons-dif apagado"><small>Se gastó</small><strong>{colones}</strong></div>}
      </div>
      <Marcas r={r} p={p} />
      <dl className="cons-numeros">
        <div><dt>Se gastó</dt><dd><span data-testid="consumo-se-gasto" className={f.negativo ? 'rev-rojo' : undefined}>{n.gasto}</span>{r.junto && ` ${n.unidad}`}{conDif && <small> {colones}</small>}</dd></div>
        {(g || !p.debio) && <div><dt>Debió gastarse{g && (g.parcial || g.parte) && g.debio !== null && ', al menos'}</dt><dd data-testid="consumo-debio">{n.debio}</dd></div>}
        {!r.junto && <div><dt>Había + entró − quedó</dt><dd><Cuenta f={f} /></dd></div>}
      </dl>
      {p.abierto === r.id && <Abierto r={r} p={p} />}
    </li>
  )
}
