/**
 * Club → Resultados (rediseño del 24-dic, mejora 2): lo primero que ven owner y manager. Contesta «¿el Club trae gente y deja
 * plata?» en una frase, con lo que ya calculan `club_tablero_mes` (mig 315) y `club_reporte_mes`. Qué es cada número: resultadosFormato.ts.
 *  · Cada una de esas dos lecturas deja rastro: se hacen UNA vez y las comparten «Detalle para el contador» y «Reporte del mes»
 *    (resultadosMemoria.ts).
 *  · El contador no entra acá: `club_reporte_mes` trae nombres. Él sigue con el Tablero (totales).
 *  · Estados: leyendo · mes vacío · mes en curso · PoS atrasado · sin señal · error (y si falla solo la plata, la gente se ve igual).
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { aClubError, getExcepcionesAbiertas, type ClubError, type MesasClub, type ReporteMes, type TableroMes } from '../../shared/api/club'
import { getDescuentosResumen, type ResumenBanda } from '../../shared/api/descuentos'
import { getLatidoVentas } from '../../shared/api/posNdf'
import { rangoMes } from '../cash/descuentosFormato'
import { Aviso, Btn, SinLectura } from './ui'
import { mesActualCR } from './estilos'
import { DetalleTablero } from './Tablero'
import { SOCIOS_PARA_MAS, llegoAlUmbral, type SubVista, type Vista } from './clubPestanas'
import type { MemoriaClub } from './resultadosMemoria'
import { crcTxt } from './tableroFormato'
import {
  avisoCanjes, contraAnterior, costoPor100, descuentosSinRegistrar, faltaContar, frase, gente, horaCR, lineaSocios, mesPalabra, mesVacio, mesesParaElegir,
  numeroTxt, origenes, posAtrasado, salud, type Falta, type Salud,
} from './resultadosFormato'
import './resultados.css'

interface Leido { clave: string; rep: ReporteMes | null; tab: TableroMes | null; errRep: ClubError | null; errTab: ClubError | null }
interface Aparte { clave: string; bandas: ResumenBanda[] | null; abiertas: number | null }

export interface Activos { socios: number | null; anfitriones: number | null }
interface Props {
  local: string; mes: string; onMes: (mes: string) => void; memoria: MemoriaClub; esOwner: boolean
  activos: Activos; mas: SubVista[]
  /** `?vista=tablero`: abre con «Detalle para el contador» desplegado. */
  detalleAbierto: boolean
  onIr: (v: Vista) => void
  /** Cuántas excepciones hay sin resolver: el número de la pestaña «Revisar». */
  onAbiertas: (n: number) => void
}

export default function Resultados({ local, mes, onMes, memoria, esOwner, activos, mas, detalleAbierto, onIr, onAbiertas }: Props) {
  const navigate = useNavigate()
  const mesHoy = mesActualCR()
  const parcial = mes === mesHoy
  const enLinea = useEnLinea()
  const claveMes = JSON.stringify([local, mes])
  const [pedido, setPedido] = useState(0)   // +1 con «Reintentar» o «Actualizar»
  const clavePedido = `${claveMes}#${pedido}`
  const [hecho, setHecho] = useState<string | null>(null)
  const [leido, setLeido] = useState<Leido | null>(null)
  const [aparte, setAparte] = useState<Aparte | null>(null)
  const [latido, setLatido] = useState<{ clave: string; en: string | null } | null>(null)

  useEffect(() => {
    let vivo = true
    void Promise.allSettled([memoria.reporte(mes, local), memoria.tablero(mes, local)]).then(([r, t]) => {
      if (!vivo) return
      // Si «Actualizar» falla, queda a la vista lo que ya se había leído de ESE mes y local (con su hora).
      setLeido(antes => {
        const previo = antes?.clave === claveMes ? antes : null
        return {
          clave: claveMes,
          rep: r.status === 'fulfilled' ? r.value : previo?.rep ?? null, errRep: r.status === 'rejected' ? aClubError(r.reason) : null,
          tab: t.status === 'fulfilled' ? t.value : previo?.tab ?? null, errTab: t.status === 'rejected' ? aClubError(t.reason) : null,
        }
      })
      setHecho(clavePedido)
    })
    return () => { vivo = false }
  }, [memoria, mes, local, claveMes, clavePedido])

  // Hasta cuándo mandó datos el PoS: solo importa en el mes en curso. Si no se puede saber, no se inventa un atraso.
  useEffect(() => {
    if (!parcial) return
    let vivo = true
    getLatidoVentas(local).then(l => { if (vivo) setLatido({ clave: clavePedido, en: l.ultimoPollAt }) }).catch(() => { /* sin dato */ })
    return () => { vivo = false }
  }, [parcial, local, clavePedido])

  // Lo demás (no deja rastro) va después de la frase: no compite con lo que el dueño vino a ver.
  const conGente = leido?.clave === claveMes && leido.rep !== null && hecho === clavePedido
  useEffect(() => {
    if (!conGente) return
    let vivo = true
    const { desde, hasta } = rangoMes(mes)
    void Promise.allSettled([getDescuentosResumen(local, desde, hasta), getExcepcionesAbiertas(30, local)]).then(([d, e]) => {
      if (!vivo) return
      setAparte({ clave: claveMes, bandas: d.status === 'fulfilled' ? d.value : null, abiertas: e.status === 'fulfilled' ? e.value : null })
      if (e.status === 'fulfilled') onAbiertas(e.value)
    })
    return () => { vivo = false }
  }, [conGente, mes, local, claveMes, clavePedido, onAbiertas])

  const l = leido?.clave === claveMes ? leido : null
  const leyendo = hecho !== clavePedido
  const reintentar = () => setPedido(n => n + 1)
  const actualizar = () => { memoria.olvidar(mes, local); reintentar() }
  // Sin `mesas` la base todavía no tiene la 315: la plata de antes dejaba afuera las tarjetas, así que no se muestra.
  const rep = l?.rep ?? null, tab = l?.tab?.mesas ? l.tab : null
  const error = leyendo ? null : l?.errRep ?? l?.errTab ?? null
  // Un «timeout» que contestó la base (trae código) no es falta de señal: es un error de lectura.
  const sinSenal = !enLinea || (!!error?.esRed && error.pg === null)
  const atraso = parcial && latido?.clave === clavePedido && tab && !tab.pos_sin_datos ? posAtrasado(latido.en, new Date()) : null
  const leidoA = tab ? horaCR(tab.generado_en) : null
  const otro = aparte?.clave === claveMes ? aparte : null

  return (
    <div className="tips-body club-res">
      <div className="club-res-filtros">
        <label>
          <span className="club-res-sr">Mes</span>
          <select aria-label="Mes" value={mes} onChange={e => onMes(e.target.value)}>
            {mesesParaElegir(mesHoy).map(m => <option key={m.mes} value={m.mes}>{m.etiqueta}</option>)}
          </select>
        </label>
        {rep && (
          <span className="club-res-leido">
            {leyendo ? 'Leyendo…' : <>{leidoA && `Leído ${leidoA} · `}<button type="button" onClick={actualizar} disabled={!enLinea}>Actualizar</button></>}
          </span>
        )}
      </div>

      {!rep && leyendo && <div className="club-res-vacio" role="status">Armando el resumen…</div>}
      {!rep && !leyendo && <SinLectura sinSenal={sinSenal} detalle={error?.message ?? null} onReintentar={reintentar} />}

      {rep && (
        <>
          <div className="club-res-avisos">
            {sinSenal && <Aviso tono="error">Sin señal.{leidoA ? ` Lo que ves es de las ${leidoA}.` : ''} Cuando vuelva el internet, tocá «Actualizar».</Aviso>}
            {!sinSenal && error && tab && <Aviso tono="error">No se pudo actualizar: lo que ves es de las {leidoA}.</Aviso>}
            {atraso && <Aviso tono="error">{atraso}</Aviso>}
          </div>
          {mesVacio(rep, tab) && tab ? (
            <div className="club-res-vacio">
              <strong>{parcial ? `Todavía no hay movimiento del Club en ${mesPalabra(mes, mesHoy)}` : `No hubo movimiento del Club en ${mesPalabra(mes, mesHoy)}`}</strong>
              {parcial && 'Cuando la caja registre la primera mesa, acá vas a ver cuánta gente trajo y cuánta plata dejó.'}
            </div>
          ) : (
            <>
              <h3 className="club-res-frase" data-testid="frase">
                {frase(rep, tab, mesHoy).map((x, i) => (x.fuerte ? <strong key={i}>{x.t}</strong> : <span key={i}>{x.t}</span>))}
              </h3>
              {lineaSocios(tab) && <p className="club-res-socios" data-testid="linea-socios">{lineaSocios(tab)}</p>}
              <LoQueFalta filas={faltaContar(tab, otro ? otro.bandas : undefined)} onRevisar={() => navigate('/caja?vista=descuentos')}
                boton={parcial ? 'Ver en Caja' : `Ver en Caja (elegí ${mesPalabra(mes, mesHoy)})`} />
              {parcial && <p className="club-res-nota">Mes en curso: cambia cada día.</p>}
            </>
          )}
          {!tab && !leyendo && (
            <div className="club-res-sin-plata">
              <Aviso tono="error">{sinSenal ? 'Sin señal: la plata no se pudo leer.' : 'La plata no se pudo leer. La gente sí está al día.'}</Aviso>
              <Btn variant="secondary" onClick={reintentar}>Reintentar</Btn>
            </div>
          )}

          <div className="club-res-grid">
            {!(mesVacio(rep, tab) && tab) && (
              <>
                <TarjetaGente rep={rep} parcial={parcial} mesHoy={mesHoy} />
                {tab && <TarjetaPlata rep={rep} tab={tab} />}
                {tab?.mesas && <TarjetaOrigenes m={tab.mesas} />}
                <TarjetaQuien rep={rep} parcial={parcial} anfitriones={activos.anfitriones} onIr={onIr} />
                <TarjetaSalud filas={salud(rep, otro ? otro.bandas : undefined, activos.anfitriones)} />
              </>
            )}
            <section className="club-res-card c5" aria-label="Para revisar">
              <h4>Para revisar</h4>
              <p className="de">Lo que necesita una persona</p>
              {!otro ? <p className="de">Contando…</p> : (
                <>
                  <Fila n={otro.abiertas} que="Excepciones sin resolver (últimos 30 días)" onIr={() => onIr('excepciones')} />
                  <Fila n={otro.bandas ? descuentosSinRegistrar(otro.bandas) : null} que={`Descuentos del PoS de 10, 15 y 30 % sin registrar en ${mesPalabra(mes, mesHoy)}`}
                    onIr={() => navigate('/caja?vista=descuentos')} />
                </>
              )}
            </section>
            <Mas {...{ tab, esOwner, memoria, mas, detalleAbierto, onIr }} socios={activos.socios}
              onPctGuardado={() => { memoria.olvidar(mes, local, 'tablero'); reintentar() }} />
          </div>
        </>
      )}
    </div>
  )
}

/** Va a Caja → Descuentos, que cuenta igual y abre en el mes en curso. «Revisar» (Excepciones) deja afuera las de marcador y las de antes del
 *  inicio de los controles. Lo que la frase no cuenta. Sin nada que decir no aparece: nunca afirma que «está todo». */
function LoQueFalta({ filas, boton, onRevisar }: { filas: Falta[]; boton: string; onRevisar: () => void }) {
  if (filas.length === 0) return null
  return (
    <ul className="club-res-falta" aria-label="Lo que la frase no cuenta">
      {filas.map(f => (
        <li key={f.clave} data-testid={`falta-${f.clave}`}>
          {f.texto}{f.revisar && <> <button type="button" onClick={onRevisar}>{boton}</button></>}
        </li>
      ))}
    </ul>
  )
}

function TarjetaGente({ rep, parcial, mesHoy }: { rep: ReporteMes; parcial: boolean; mesHoy: string }) {
  const antes = contraAnterior(rep, parcial, mesHoy)
  const n = gente(rep)
  return (
    <section className="club-res-card c5" aria-label="Gente con tarjeta o cupón">
      <h4>Gente con tarjeta o cupón</h4>
      <div className="heroe">
        <span className="v" data-testid="gente">{numeroTxt(n)}</span>
        <span className="e">{n === 1 ? 'persona' : 'personas'}<br />con {numeroTxt(rep.kpis.tarjetas)} {rep.kpis.tarjetas === 1 ? 'tarjeta o cupón' : 'tarjetas o cupones'}</span>
      </div>
      {antes && <span className={`delta ${antes.tono}`}>{antes.texto}</span>}
      <p className="de pie">
        Todas las que la caja anotó a quien las mandó. La frase de arriba cuenta solo las mesas con factura cerrada, con la gente que dice
        el PoS: por eso puede dar otro número. Ninguno dice que sin el Club no habrían venido.
      </p>
    </section>
  )
}

function TarjetaPlata({ rep, tab }: { rep: ReporteMes; tab: TableroMes }) {
  const costo = costoPor100(tab)
  const sinMesas = tab.pos_sin_datos || tab.plata.facturas_club === 0
  const s = rep.socios
  const canjes = avisoCanjes(tab)
  return (
    <section className="club-res-card c7" aria-label="Plata">
      <h4>Plata</h4>
      <p className="de" data-testid="plata-de">
        De todo el Club: anfitriones, equipo y socios.{costo.alUsarse ? ' El costo de los anfitriones solos es más alto, porque ganan créditos.' : ''}
      </p>
      <div className="tiles">
        <Dato l="Lo cobrado" v={sinMesas ? '—' : crcTxt(tab.plata.venta_respaldada_crc)}
          a={sinMesas ? 'todavía no se mide' : `en ${numeroTxt(tab.plata.facturas_club)} ${tab.plata.facturas_club === 1 ? 'factura' : 'facturas'}${tab.mesas?.por_origen.socios.facturas ? ', con los socios' : ''}`} id="dejo" />
        <Dato l="Lo que costó" v={costo.valor ?? '—'}
          a={costo.motivo ?? `por cada ₡100 cobrados${costo.alUsarse ? ', con los créditos ganados' : ''}`} id="costo" />
        <Dato l="Créditos ganados" v={crcTxt(tab.pasivo.emitidos.crc)} a="por los anfitriones en el mes; se pagan si los usan" id="creditos" />
        {s && <Dato l="Socios del Local Club" v={numeroTxt(s.visitas)}
          a={`${s.visitas === 1 ? 'visita' : 'visitas'} de ${numeroTxt(s.socios)} ${s.socios === 1 ? 'socio' : 'socios'}`} id="socios" />}
      </div>
      <p className="de pie">
        Lo cobrado es la venta neta, sin IVA ni servicio, ya con los descuentos, las cortesías y los créditos usados afuera: no le restes el
        costo otra vez.{costo.alUsarse ? ` Si los créditos se cuentan recién cuando se usan, costó ${costo.alUsarse}.` : ''}{canjes ? ` ${canjes}` : ''}
      </p>
    </section>
  )
}

function Dato({ l, v, a, id }: { l: string; v: string; a: string; id: string }) {
  return <div className="tile" data-testid={`dato-${id}`}><div className="l">{l}</div><div className="v">{v}</div><div className="a">{a}</div></div>
}

function TarjetaOrigenes({ m }: { m: MesasClub }) {
  return (
    <section className="club-res-card c6" aria-label="De dónde vino la gente y cuánto dejó">
      <h4>De dónde vino la gente y cuánto dejó</h4>
      <p className="de">Todas las mesas del Club: personas y lo cobrado. La frase cuenta anfitriones y equipo.</p>
      <ul className="barras">
        {origenes(m).map(o => (
          <li key={o.clave}>
            <span className="nb">{o.etiqueta}</span>
            <span className="pista" aria-hidden="true"><span style={{ width: `${m.personas > 0 ? (100 * o.personas) / m.personas : 0}%` }} /></span>
            <span className="vb"><span data-testid={`origen-${o.clave}`}>{numeroTxt(o.personas)}</span> · <span data-testid={`venta-${o.clave}`}>{crcTxt(o.venta_crc)}</span></span>
          </li>
        ))}
        <li className="total"><span className="nb">Total</span><span className="vb">{numeroTxt(m.personas)} · {crcTxt(m.venta_crc)}</span></li>
      </ul>
      <p className="de pie">
        Cada mesa cuenta una sola vez: si la trajo un anfitrión, es suya aunque también haya un socio. Los socios van aparte porque muchos ya
        venían antes de anotarse.
        {m.facturas_sin_pax > 0 && ` En ${numeroTxt(m.facturas_sin_pax)} ${m.facturas_sin_pax === 1 ? 'factura' : 'facturas'} el PoS no trae cuántos eran: valen los que anotó la caja (un socio, al menos él).`}
      </p>
    </section>
  )
}

function TarjetaQuien({ rep, parcial, anfitriones, onIr }: { rep: ReporteMes; parcial: boolean; anfitriones: number | null; onIr: (v: Vista) => void }) {
  const sinTraer = anfitriones === null ? 0 : Math.max(0, anfitriones - rep.kpis.referentes_con_visitas)
  return (
    <section className="club-res-card c6" aria-label="Quién trajo más gente">
      <h4>Quién trajo más gente</h4>
      <p className="de">Anfitriones, en el mes (sin contar al equipo)</p>
      {rep.ranking.length === 0 ? <p className="de">Ningún anfitrión trajo gente en el mes.</p> : (
        <ol className="lista">
          {rep.ranking.slice(0, 5).map((f, i) => (
            <li key={JSON.stringify([i, f.nombre, f.negocio])}>
              <span>{i + 1} · {f.nombre}{f.negocio ? <span className="neg"> · {f.negocio}</span> : null}</span>
              <span className="vb">{numeroTxt(f.personas ?? 0)}</span>
            </li>
          ))}
        </ol>
      )}
      <Btn variant="secondary" onClick={() => onIr('miembros')} style={{ width: '100%', marginTop: 8 }}>
        {parcial && sinTraer > 0 ? `${numeroTxt(sinTraer)} anfitriones no trajeron a nadie: ver la lista` : 'Ver anfitriones'}
      </Btn>
    </section>
  )
}

function TarjetaSalud({ filas }: { filas: Salud[] }) {
  return (
    <section className="club-res-card c7" aria-label="Salud del Club">
      <h4>Salud del Club</h4>
      <p className="de">Cuatro números para mirar cada semana. La raya marca la meta.</p>
      <ul className="salud">
        {filas.map(f => {
          const bien = f.pct !== null && f.pct >= f.meta
          return (
            <li key={f.clave} className={f.pct === null ? '' : bien ? 'bien' : 'falta'} data-testid={`salud-${f.clave}`}>
              <span className="ns">{f.nombre}{f.pct !== null && <span className="est">{bien ? '✓ Bien' : '! Falta'}</span>}</span>
              <span className="vs">{f.pct === null ? '—' : `${f.pct} %`} · meta {f.meta} %</span>
              {f.pct !== null && (
                <span className="med" role="img" aria-label={`${f.pct} por ciento; la meta es ${f.meta} por ciento`}>
                  <i style={{ width: `${f.pct}%` }} /><u style={{ left: `${f.meta}%` }} />
                </span>
              )}
              <span className="ms">{f.texto}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Una cosa para revisar. 0 = al día (sin botón); null = no se pudo contar (nunca un cero inventado). */
function Fila({ n, que, onIr }: { n: number | null; que: string; onIr: () => void }) {
  if (n === 0) return <p className="rev al-dia"><span aria-hidden="true">✓</span> {que}: nada pendiente</p>
  return (
    <button type="button" className="rev" onClick={onIr}>
      <span className="c">{n === null ? '?' : numeroTxt(n)}</span>
      <span className="q">{que}{n === null ? ': no se pudo contar' : ''}</span>
      <span aria-hidden="true">›</span>
    </button>
  )
}

function Mas({ tab, esOwner, memoria, mas, socios, detalleAbierto, onIr, onPctGuardado }: {
  tab: TableroMes | null; esOwner: boolean; memoria: MemoriaClub; mas: SubVista[]; socios: number | null
  detalleAbierto: boolean; onIr: (v: Vista) => void; onPctGuardado: () => void
}) {
  const [detalle, setDetalle] = useState(detalleAbierto)
  const [visto, setVisto] = useState(detalleAbierto)   // abierto una vez, queda montado: volver a abrirlo no lee de nuevo
  const [masAbierto, setMasAbierto] = useState(false)
  const ancla = useRef<HTMLDivElement>(null)
  const listo = tab !== null
  useEffect(() => { if (detalleAbierto && listo) ancla.current?.scrollIntoView?.({ block: 'start' }) }, [detalleAbierto, listo])
  return (
    <section className="club-res-card c12" aria-label="Más detalle" ref={ancla}>
      <button type="button" className="abrir" aria-expanded={detalle} onClick={() => { setDetalle(d => !d); setVisto(true) }}>
        <span>Detalle para el contador</span><span aria-hidden="true">{detalle ? '▾' : '▸'}</span>
      </button>
      {visto && (
        <div className="club-res-detalle" hidden={!detalle}>
          {tab ? <DetalleTablero t={tab} esOwner={esOwner} onPctGuardado={onPctGuardado} leerInvitaciones={memoria.invitaciones} conCsv />
            : <p className="de">La plata no se pudo leer: tocá «Reintentar» arriba.</p>}
        </div>
      )}
      <button type="button" className="abrir" onClick={() => onIr('reportes')}>
        <span>Reporte del mes <span className="neg">· PDF, CSV{esOwner ? ' y cierre' : ''}</span></span><span aria-hidden="true">›</span>
      </button>
      {mas.length > 0 && !llegoAlUmbral(socios) && (
        <>
          <button type="button" className="abrir" aria-expanded={masAbierto} onClick={() => setMasAbierto(m => !m)}>
            <span>Más <span className="neg">· {mas.map(m => m.etiqueta).join(', ')}</span></span><span aria-hidden="true">{masAbierto ? '▾' : '▸'}</span>
          </button>
          {masAbierto && (
            <div className="club-res-mas">
              <p className="de">{socios === null ? 'Con pocos socios' : `Con ${numeroTxt(socios)} ${socios === 1 ? 'socio activo' : 'socios activos'}`} todavía dicen poco. Con {SOCIOS_PARA_MAS} vuelven solas a la vista.</p>
              {mas.map(m => <Btn key={m.vista} variant="secondary" onClick={() => onIr(m.vista)}>{m.etiqueta}</Btn>)}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function useEnLinea(): boolean {
  const [si, setSi] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => {
    const on = () => setSi(true), off = () => setSi(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return si
}
