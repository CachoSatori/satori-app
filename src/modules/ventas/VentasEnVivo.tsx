// ╔══════════════════════════════════════════════════════════════════════════════════════╗
// ║ Ventas · pestaña EN VIVO, leída de `pos_ndf`                                           ║
// ╚══════════════════════════════════════════════════════════════════════════════════════╝
//
// Es la pantalla que se usa durante el servicio. Desde el rediseño de usabilidad (dic-2026, PR 7): arriba y abiertos, «Ahora» y
// «Contra la misma hora»; las mesas abiertas, en una sección que abre abierta; el resto, en secciones con titular. Todas salen
// de la misma lectura: abrir una no consulta nada.
//
// No escribe nada. Las cuentas están en `cuentasEnVivo.ts` y son las de siempre; la lectura, en `ventasEnVivoDatos.ts`.
//
// Un refresco (cada 30 s) no cierra secciones, no corre lo que se está leyendo y, si falla, no borra lo que ya se ve: lo dice
// con las mismas reglas y textos que la tarjeta «Hoy, en vivo» de «Resumen» (`ResumenHoy.tsx`).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Aviso, Boton, Cifra, ErrorLectura, Pildora } from '../../shared/ui/estandar'
import { todayCR } from '../../shared/utils'
import { localPorDefecto, ordenarLocales } from '../../shared/utils/ordenLocales'
import type { Meta } from '../../shared/types/ventas'
import { dayOfWeek, fi } from './ventasUtils'
import {
  avisoSinVentas, estadoComparacion, getSnapshotEnVivo, horaCorteCR, horaCRHHMM, jornadaActualCR, jornadaDesplazada, REFRESH_MS,
} from './ventasEnVivoDatos'
import { LOCALES, type LocalId, type SnapshotEnVivo } from './ventasEnVivoTypes'
import { diaSemana, fechasCortas } from './periodos'
import { DATO_VIEJO_MS, TOPE_PEDIDO_MS } from './ResumenHoy'
import { hace } from './haceCuanto'
import { cuentasDelDia, META_VACIA, type DiaEnVivo } from './cuentasEnVivo'
import { EnVivoCalidad, EnVivoCanales, EnVivoTurnos, EnVivoVendido, type VerVendido } from './EnVivoBloques'
import Delta from './EnVivoDelta'
import EnVivoMesas from './EnVivoMesas'
import EnVivoSaloneros from './EnVivoSaloneros'
import { ORDEN_LABEL, type OrdenRanking, type VistaSaloneros } from './opcionesSaloneros'
import PildoraLocal from './PildoraLocal'
import SeccionVentas from './SeccionVentas'
import { sinCorrer } from './sinCorrer'
import { useAncho } from './useAncho'
import { useBloques } from './useBloques'
import VentasEnVivoRitmo from './VentasEnVivoRitmo'
import './ventasEnVivo.css'

// D16: el orden lo pone la regla única (Santa Teresa primero), no la posición en `LOCALES`.
// Se ordena acá y no en ventasEnVivoTypes.ts: ese archivo entra en el paquete de las Edge de correo.
const LOCALES_ORDEN = ordenarLocales(LOCALES, l => ({ id: l.id, nombre: l.label })).map(l => ({ id: l.id as string, nombre: l.label }))

const DIAS_SEMANA = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados']
const DIAS_CORTOS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']
/** «vie 25 dic» */
const diaCorto = (f: string) => `${DIAS_CORTOS[diaSemana(f)]} ${fechasCortas({ desde: f, hasta: f }, Number(todayCR().slice(0, 4)))}`

type Bloque = 'mesas' | 'turnos' | 'ritmo' | 'saloneros' | 'vendido' | 'canales' | 'calidad'

/**
 * `metas` es OPCIONAL a propósito: sin metas cargadas la pantalla se ve igual pero sin semáforo.
 */
interface Props {
  metas?: Meta
  /** El local con que abre, si se llega con uno elegido. */
  localInicial?: string | null
  /** Se eligió otro local: queda en la dirección, como en las demás pestañas. */
  onLocal?: (local: string) => void
}

export default function VentasEnVivo({ metas = META_VACIA, localInicial, onLocal }: Props) {
  const deEntrada = localPorDefecto(LOCALES_ORDEN, localInicial) ?? LOCALES_ORDEN[0].id
  const [local, setLocal] = useState(deEntrada)
  // La dirección cambió de local con la pantalla abierta («Atrás»): manda ella.
  const [entrada, setEntrada] = useState(deEntrada)
  if (entrada !== deEntrada) { setEntrada(deEntrada); setLocal(deEntrada) }
  // La jornada que se está mirando. Vacío = la de hoy, que es lo que prende el refresco.
  const [fecha, setFecha] = useState('')

  const [leido, setLeido] = useState<{ clave: string; snap: SnapshotEnVivo } | null>(null)
  const [fallo, setFallo] = useState<{ clave: string; msg: string } | null>(null)
  const [releyendo, setReleyendo] = useState(false)
  const [ahora, setAhora] = useState(() => Date.now())
  const clave = `${local}|${fecha}`
  const turno = useRef({ pedido: 0, aplicado: 0, clave })
  const caja = useRef<HTMLDivElement>(null)

  // El paso del tiempo también puede hacer aparecer un aviso arriba («Esto es de las…»).
  const avanzarReloj = useCallback(() => sinCorrer(caja.current, () => setAhora(Date.now())), [])

  const cargar = useCallback((l: string, f: string) => {
    const t = turno.current, k = `${l}|${f}`, este = ++t.pedido
    t.clave = k
    // Lo que llega tarde (de otro local u otro día, o de un pedido más viejo que lo ya pintado) no pisa nada.
    const vale = () => t.clave === k && este > t.aplicado
    const fallar = (msg: string) => sinCorrer(caja.current, () => setFallo({ clave: k, msg }))
    // Con la red colgada un pedido no falla: no vuelve nunca. Pasado el tope se avisa.
    const tope = setTimeout(() => { if (vale()) { fallar('La base no contestó.'); setReleyendo(false) } }, TOPE_PEDIDO_MS)
    getSnapshotEnVivo(l as LocalId, f || undefined)
      .then(snap => {
        if (!vale()) return
        t.aplicado = este
        sinCorrer(caja.current, () => { setLeido({ clave: k, snap }); setFallo(null) })
      })
      .catch(e => { if (vale()) fallar(e instanceof Error ? e.message : '') })
      .finally(() => { clearTimeout(tope); if (t.clave === k) setReleyendo(false) })
  }, [])

  useEffect(() => {
    const t = turno.current
    cargar(local, fecha)
    return () => { t.clave = '' }
  }, [cargar, local, fecha])

  // «Siempre actualizado»: se vuelve a pedir cada 30 s. Mirando un día cerrado no hay nada que refrescar.
  useEffect(() => {
    if (fecha) return
    const id = setInterval(() => { avanzarReloj(); cargar(local, fecha) }, REFRESH_MS)
    return () => clearInterval(id)
  }, [avanzarReloj, cargar, local, fecha])

  // El sello corre más fino que el refresco, o el texto quedaría clavado en «hace 30 s».
  useEffect(() => {
    const id = setInterval(avanzarReloj, 5_000)
    return () => clearInterval(id)
  }, [avanzarReloj])

  // Lo que la persona abrió o eligió vive acá: ni un refresco ni otro día lo cambian.
  const bloques = useBloques<Bloque>(['mesas'])
  const [detalle, setDetalle] = useState(false)
  const [vistaSal, setVistaSal] = useState<VistaSaloneros>('ranking')
  const [orden, setOrden] = useState<OrdenRanking>('promPax')
  const [vendido, setVendido] = useState<VerVendido>({ por: 'monto', tipo: 'general', quien: '' })
  const ancho = useAncho()

  /** Mientras llega otro día u otro local, la página conserva el alto: no salta para arriba. */
  const [alto, setAlto] = useState(0)
  const guardarAlto = () => setAlto(caja.current?.offsetHeight ?? 0)
  const irA = (f: string) => {
    guardarAlto()
    // Volver a hoy deja el día VACÍO: es lo que vuelve a prender el refresco. Con la fecha puesta quedaría congelada.
    setFecha(!f || f >= jornadaActualCR() ? '' : f)
  }
  const elegirLocal = (l: string | null) => {
    if (!l || l === local) return
    guardarAlto()
    setLocal(l)
    setVendido(v => ({ ...v, quien: '' }))
    onLocal?.(l)
  }
  const reintentar = () => { setReleyendo(true); cargar(local, fecha) }

  const snap = leido?.clave === clave ? leido.snap : null
  const error = fallo?.clave === clave ? fallo : null
  const hoyJornada = jornadaActualCR()
  const mirada = snap?.fecha ?? (fecha || hoyJornada)
  const enUltima = mirada >= hoyJornada

  return (
    <div className="vt-section">
      <PildoraLocal estado={{ tipo: 'hoy', comparar: 'ambos', local }} locales={LOCALES_ORDEN} onCambio={e => elegirLocal(e.local)} />
      <div className="est vt-periodo dia" role="group" aria-label="Jornada">
        <div className="vt-rango">
          <button type="button" className="vt-flecha" aria-label="Jornada anterior" onClick={() => irA(jornadaDesplazada(mirada, -1))}>‹</button>
          <div className="vt-rango-txt">
            {/* De medianoche a las 7:00 la jornada en curso es la de ayer. */}
            <strong>{enUltima ? (mirada < todayCR() ? 'Jornada de ayer · ' : 'Hoy · ') : ''}{diaCorto(mirada)}</strong>
            {/* N7: el campo muestra SIEMPRE la fecha de lo que se ve. Elegir la de hoy (o borrarlo) vuelve al vivo. */}
            <label>Jornada <input type="date" value={mirada} max={hoyJornada} onChange={e => irA(e.target.value)} /></label>
          </div>
          <button type="button" className="vt-flecha" aria-label="Jornada siguiente" disabled={enUltima} onClick={() => irA(jornadaDesplazada(mirada, 1))}>›</button>
        </div>
        {fecha && <Boton variante="texto" onClick={() => irA('')}>Volver a hoy</Boton>}
      </div>

      <div className="est apos vt-envivo" ref={caja} aria-busy={!snap && !error}>
        {snap ? (
          <Jornada {...{ snap, metas, ahora, ancho, bloques, detalle, vistaSal, orden, vendido, releyendo }}
            fallada={error !== null} onDetalle={() => setDetalle(v => !v)} onVistaSal={setVistaSal} onOrden={setOrden}
            onVendido={setVendido} onReintentar={reintentar} />
        ) : error ? (
          <ErrorLectura titulo={fecha ? 'No se pudieron leer las ventas de esa jornada.' : 'No se pudo leer lo de hoy.'} reintentando={releyendo} onReintentar={reintentar}>
            {error.msg}
          </ErrorLectura>
        ) : (
          <div style={{ minHeight: alto }}><div className="apos-cargando"><span className="loading-mark">売</span></div></div>
        )}
      </div>
    </div>
  )
}

interface PropsJornada {
  snap: SnapshotEnVivo
  metas: Meta
  ahora: number
  ancho: boolean
  bloques: ReturnType<typeof useBloques<Bloque>>
  detalle: boolean
  vistaSal: VistaSaloneros
  orden: OrdenRanking
  vendido: VerVendido
  releyendo: boolean
  /** La última lectura no llegó: lo que se ve es de la anterior. */
  fallada: boolean
  onDetalle: () => void
  onVistaSal: (v: VistaSaloneros) => void
  onOrden: (o: OrdenRanking) => void
  onVendido: (v: VerVendido) => void
  onReintentar: () => void
}

function Jornada({ snap, metas, ahora, ancho, bloques, detalle, vistaSal, orden, vendido, releyendo, fallada, onDetalle, onVistaSal, onOrden, onVendido, onReintentar }: PropsJornada) {
  const d = cuentasDelDia(snap)
  const { cobrado, tickets } = d
  const enServicio = snap.servicioEnCurso
  const nombreLocal = LOCALES_ORDEN.find(l => l.id === snap.local)?.nombre ?? snap.local

  // ── ¿Se puede creer que esto es «ahora»? Las reglas de «Hoy, en vivo» (`ResumenHoy.tsx`) ──
  const hayVentas = cobrado.total > 0 || snap.porHora.length > 0
  const poll = snap.frescura?.ultimoPollAt ?? null
  // Sin dato de frescura no se puede afirmar que el PoS esté al día: cuenta como viejo.
  const feedViejo = snap.frescura === undefined || snap.frescura.desactualizado
  const mesas = snap.mesasAbiertas ?? 0
  const atrasada = enServicio && (fallada || ahora - Date.parse(snap.generadoEn) > DATO_VIEJO_MS)
  const horaDato = horaCRHHMM(snap.generadoEn)
  // Vieja por el reloj pero sin que haya fallado nada (se vuelve a la pantalla): el pedido nuevo está por salir o en camino.
  const enCamino = atrasada && !fallada
  const atraso = atrasada && (enCamino ? <p className="est-nota">Esto es de las {horaDato}.</p> : (
    <div className="est vt-envivo-aviso">
      <Aviso tipo="error" titulo={`No se actualiza desde las ${horaDato}.`}>Lo que se ve es de esa hora.</Aviso>
      <Boton onClick={onReintentar} disabled={releyendo}>{releyendo ? 'Leyendo…' : 'Reintentar'}</Boton>
    </div>
  ))

  if (enServicio && poll === null && !hayVentas && mesas === 0) {
    return (
      <>
        {atraso}
        <div className="est vt-envivo-aviso">
          <Aviso titulo={`${nombreLocal} todavía no tiene el PoS conectado.`}>No hay ventas de hoy para mostrar.</Aviso>
        </div>
      </>
    )
  }

  const posViejo = enServicio && feedViejo
  const sinVentas = tickets === 0 && cobrado.total === 0
  const aviso = avisoSinVentas({ servicioEnCurso: enServicio, feedViejo })
  const pildora = !enServicio ? <Pildora estado="neutro">servicio cerrado</Pildora>
    : enCamino ? <Pildora estado="neutro">actualizando…</Pildora>
    : posViejo ? <Pildora estado="rechazado">PoS sin conexión</Pildora>
    : atrasada ? <Pildora estado="rechazado">sin actualizar</Pildora>
    : !hayVentas && mesas === 0 ? <Pildora estado="neutro">sin ventas todavía</Pildora>
    : <Pildora estado="pagado"><i className="vt-pulso" aria-hidden="true" />en servicio · {hace(snap.generadoEn, ahora)}</Pildora>

  const abierto = snap.abiertoEstimado
  const horaPoll = poll === null || snap.frescura?.error ? null : horaCRHHMM(poll)
  const comparacion = estadoComparacion({ servicioEnCurso: enServicio, cobrado: cobrado.total, feedViejo })

  const ranking = [...d.salAggs].sort((a, b) => {
    if (orden === 'promPax') return b.promPax - a.promPax
    if (orden === 'total')   return b.total   - a.total
    if (orden === 'ticket')  return b.promTicket - a.promTicket
    return b.pax - a.pax
  })
  const pico = snap.porHora.reduce<{ hora: number; monto: number } | null>((a, h) => (h.monto > (a?.monto ?? 0) ? h : a), null)
  const cuadra = d.netoTurnos === d.stats.ventaNeta

  const seccion = (id: Bloque, nombre: string, titular: string, cuerpo: () => ReactNode) => (
    <SeccionVentas id={id} nombre={nombre} titular={titular} abierta={bloques.abierta(id)} onAlternar={() => bloques.alternar(id)}>
      {cuerpo()}
    </SeccionVentas>
  )

  return (
    <>
      {posViejo && (
        <div className="est vt-envivo-aviso">
          <Aviso tipo="error" titulo={snap.frescura?.error ? 'La última lectura del PoS falló.' : poll === null || atrasada ? 'Sin lecturas del PoS.' : `Sin lecturas del PoS ${hace(poll, ahora)}.`}>
            {hayVentas ? 'Lo de hoy puede estar atrasado.' : 'No se sabe si hubo ventas hoy.'}
            {' '}<span data-testid={sinVentas ? 'aviso-sin-ventas' : undefined}>Revisá que el agente del PoS esté corriendo.</span>
            {' '}Los tiempos de las mesas quedan en «—» hasta que vuelva a leer.
            {snap.frescura?.error && <span className="apos-mono-sm"> {snap.frescura.error}</span>}
          </Aviso>
        </div>
      )}
      {atraso}
      {/* Guarda de huérfanas (Fase B, punto 7): cuentas cobradas de una jornada ya cerrada. */}
      {d.huerfanas && (
        <div className="est vt-envivo-aviso">
          <Aviso tipo="atencion" titulo="Falta un cierre de caja."><span data-testid="aviso-huerfanas">{d.huerfanas}</span></Aviso>
        </div>
      )}

      <section className={`est vt-tarjeta${enServicio ? ' hoy' : ''}`} data-bloque="ahora" aria-label={enServicio ? 'Ahora' : 'La jornada'}>
        <div className="vt-tarjeta-cab"><h2 className="est-titulo-bloque">{enServicio ? 'Ahora' : 'La jornada'}</h2>{pildora}</div>
        <Ahora {...{ snap, d, detalle, posViejo, horaPoll, abierto, mesas }} sinDato={posViejo && !hayVentas} />
        {/* Sin ventas: se dice, no se rellena. El PoS viejo ya lo dice el aviso de arriba. */}
        {sinVentas && aviso !== 'agente' && (
          <p className="est-nota" data-testid="aviso-sin-ventas">
            {aviso === 'esperando-cobros'
              ? 'Todavía no hay cuentas cobradas en esta jornada. Cada cuenta aparece acá unos 2 minutos después de cobrarse; mientras tanto mirá lo abierto.'
              : 'Sin ventas en esta jornada. Ninguna cuenta cerrada.'}
          </p>
        )}
        {d.rotuloCaja && <p className="est-nota" data-testid="rotulo-caja-abierta">{d.rotuloCaja}</p>}
        <div className="vt-ahora-pie">
          <span className="est-nota">{[!detalle && d.turnoEnCurso, enServicio && horaDato && `a las ${horaDato} CR`].filter(Boolean).join(' · ')}</span>
          <button type="button" className="vt-abrir-texto" aria-expanded={detalle} onClick={onDetalle}>Cómo se calcula</button>
        </div>
      </section>

      <ContraLaMismaHora {...{ snap, d, comparacion, horaDato }} />

      <div className="vt-secciones adentro">
        {/* Es de AHORA: mirando un día cerrado no significa nada. */}
        {snap.mesasAbiertas !== undefined && seccion('mesas', 'Mesas abiertas',
          mesas === 0 ? (feedViejo ? 'Sin dato del PoS' : 'Ninguna en este momento')
            : `${mesas} ${mesas === 1 ? 'mesa' : 'mesas'}${abierto && abierto.mesasConTotal > 0 ? ` · ≈ ${fi(abierto.monto)}` : ''}`,
          () => <EnVivoMesas snap={snap} ahora={ahora} ancho={ancho} />)}
        {hayVentas && (
          <>
            {snap.turnos && seccion('turnos', 'Por turno',
              `${d.filasTurno.map(t => `${t.etiqueta.split(' · ')[0]} ${fi(t.neto)}`).join(' · ')}${cuadra ? '' : ' · ⚠ no cuadra con el neto del día'}`,
              () => <EnVivoTurnos snap={snap} d={d} ancho={ancho} />)}
            {seccion('ritmo', 'Ritmo por hora', pico ? `La hora más fuerte: ${pico.hora}:00` : 'Sin movimiento todavía', () => (
              <>
                <p className="est-nota">lo cobrado en cada hora{cobrado.cuentasCajaAbierta > 0 ? ' (incluye las cuentas con la caja abierta)' : ''} · hora de Costa Rica</p>
                <VentasEnVivoRitmo datos={snap.porHora} horaActual={horaCorteCR()} />
              </>
            ))}
            {seccion('saloneros', 'Saloneros', ranking.length > 0 ? `Va primero en ${ORDEN_LABEL[orden]}: ${ranking[0].nombre}` : 'Nadie todavía',
              () => <EnVivoSaloneros {...{ d, metas, ancho, orden, onOrden, ranking }} vista={vistaSal} onVista={onVistaSal} />)}
            {seccion('vendido', enServicio ? 'Qué se vendió hoy' : 'Qué se vendió', 'Por categoría y lo más vendido', () => <EnVivoVendido snap={snap} d={d} ver={vendido} onVer={onVendido} />)}
            {seccion('canales', 'Canales y caja', 'Salón, delivery, caja y sistema · bruta, IVA y servicio', () => <EnVivoCanales snap={snap} d={d} />)}
            {seccion('calidad', 'Calidad del pax', 'Si se puede confiar en el Prom/PAX', () => <EnVivoCalidad calidadPax={snap.calidadPax} />)}
          </>
        )}
      </div>
    </>
  )
}

/**
 * Dos cifras de plata, cada una con su nombre y NUNCA sumadas entre sí:
 *   · Cobrado   = en servicio, la venta oficial (cuentas con la caja cerrada, C) + las cobradas con la caja todavía abierta
 *                 (R de la jornada; Fase B). Jornada cerrada: solo C.
 *   · Abierto ≈ = estimado por catálogo de las mesas abiertas. No es venta.
 * Con «Cómo se calcula» cada cifra muestra de dónde sale.
 */
function Ahora({ snap, d, detalle, posViejo, sinDato, horaPoll, abierto, mesas }: {
  snap: SnapshotEnVivo; d: DiaEnVivo; detalle: boolean
  posViejo: boolean
  /** PoS caído y nada leído: no se sabe si hubo ventas, así que no se dice ₡0. */
  sinDato: boolean
  horaPoll: string | null
  abierto: SnapshotEnVivo['abiertoEstimado']; mesas: number
}) {
  const { cobrado, stats, tickets, ticketProm } = d
  const enServicio = snap.servicioEnCurso
  const gris = (v: string) => (posViejo ? <span className="vt-gris">{v}</span> : v)
  const pax = snap.paxAbierto ?? 0
  // Lo que queda fuera de la suma se dice siempre.
  const afuera = `${abierto && abierto.mesasSinTotal > 0 ? ` · ${abierto.mesasSinTotal} sin total` : ''}${
    abierto && abierto.deJornadaAnterior > 0 ? ` · ${abierto.deJornadaAnterior} de otra jornada, fuera de la suma` : ''}`
  return (
    <>
      <div className="vt-hoy-cifras">
        <div data-hoy="cobrado" data-testid="kpi-cobrado">
          <Cifra principal etiqueta={!posViejo ? 'Cobrado' : horaPoll ? `Cobrado hasta las ${horaPoll}` : 'Cobrado hasta la última lectura'}
            valor={gris(sinDato ? '—' : fi(cobrado.total))}
            nota={!detalle ? undefined : cobrado.cuentasCajaAbierta > 0
              ? <>venta oficial {fi(cobrado.oficial)} + {fi(cobrado.cajaAbierta)} con la caja abierta · jornada en curso</>
              : <>cuentas cobradas · {enServicio ? 'jornada en curso' : 'jornada completa, venta oficial'}</>} />
        </div>
        {enServicio && (
          <div data-hoy="abierto" data-testid="kpi-abierto">
            <Cifra etiqueta="Abierto ≈" valor={gris(abierto && abierto.mesasConTotal > 0 ? `≈ ${fi(abierto.monto)}` : '—')}
              nota={detalle
                ? <>{mesas} {mesas === 1 ? 'mesa abierta' : 'mesas abiertas'} · ≈ estimado en neto (sin IVA ni servicio), no es venta{afuera}</>
                : mesas === 0 && posViejo ? 'sin dato del PoS'
                : <>{mesas} {mesas === 1 ? 'mesa' : 'mesas'}{pax > 0 && ` · ${pax} ${pax === 1 ? 'persona' : 'personas'}`}{afuera} · no es venta</>} />
          </div>
        )}
      </div>
      <div className="vt-tres">
        <Cifra etiqueta="Tickets" valor={gris(sinDato ? '—' : tickets.toLocaleString('es-CR'))} nota={detalle ? 'cuentas cobradas' : undefined} />
        <Cifra etiqueta="Ticket promedio" valor={gris(ticketProm > 0 ? fi(ticketProm) : '—')} nota={detalle ? 'restaurante · cobrado ÷ cuentas' : undefined} />
        <Cifra etiqueta="Promedio por pax" valor={gris(stats.promPax > 0 ? fi(Math.round(stats.promPax)) : '—')}
          nota={detalle ? <>venta oficial ÷ pax · {stats.pax.toLocaleString('es-CR')} pax (artículo PAX del PoS)</> : undefined} />
      </div>
      {detalle && enServicio && (
        <p className="est-nota">
          {mesas > 0 ? `${mesas} ${mesas === 1 ? 'mesa abierta' : 'mesas abiertas'}` : 'sin mesas abiertas'}
          {pax > 0 ? ` · ${pax} pax sentados` : ''}
          {ticketProm > 0 ? ` · ticket prom. ${fi(ticketProm)}` : ''}
          {d.turnoEnCurso ? ` · ${d.turnoEnCurso}` : ''}
        </p>
      )}
    </>
  )
}

/**
 * El MISMO día de semana. Fase B: en servicio, % de «Cobrado» contra las comparables cortadas a la hora actual
 * (`historico.aLaHora`), salvo con la lectura del PoS vieja; jornada cerrada, día completo. El cierre entero va en su renglón,
 * sin %.
 */
function ContraLaMismaHora({ snap, d, comparacion, horaDato }: {
  snap: SnapshotEnVivo; d: DiaEnVivo; comparacion: ReturnType<typeof estadoComparacion>; horaDato: string | null
}) {
  const { historico, servicioEnCurso } = snap
  const { cobrado, rotuloCaja } = d
  const dias = DIAS_SEMANA[dayOfWeek(snap.fecha)]
  const hasta = historico.aLaHora ? ` · hasta las ${historico.aLaHora}` : ''
  return (
    <section className="est vt-contra" data-testid="panel-comparativa">
      <h2 className="est-titulo-bloque">{servicioEnCurso ? 'Contra la misma hora' : `Contra los ${dias} anteriores`}</h2>
      <p className="est-nota">
        {comparacion !== 'comparable'
          ? `los ${dias} anteriores, como referencia`
          : historico.aLaHora
            ? `cobrado contra lo cobrado los ${dias} anteriores hasta las ${historico.aLaHora}`
            : `jornada completa contra los ${dias} anteriores completos`}
      </p>
      <p className="est-nota" data-testid="comp-hoy">
        {comparacion === 'sin-ventas'
          ? 'Todavía sin ventas para comparar'
          : comparacion === 'feed-viejo'
            ? <>Cobrado {fi(cobrado.total)} · Abierto ≈ {fi(snap.abiertoEstimado?.monto ?? 0)} · Sin comparación mientras la lectura del PoS esté vieja</>
            : servicioEnCurso
              ? <>Cobrado {fi(cobrado.total)} hasta las {historico.aLaHora ?? horaDato}</>
              : <>Cobrado {fi(cobrado.total)} · jornada completa</>}
      </p>
      {comparacion === 'comparable' && rotuloCaja && <p className="est-nota" data-testid="comp-rotulo">{rotuloCaja}</p>}
      {comparacion === 'comparable' && (
        <>
          <div className="apos-comp-fila" data-testid="comp-semana-pasada">
            <span className="apos-comp-lbl">Mismo día, semana pasada{hasta}</span>
            <span className="apos-comp-val">{fi(historico.mismoDiaSemanaPasada)}</span>
            <Delta actual={cobrado.total} referencia={historico.mismoDiaSemanaPasada} />
          </div>
          <div className="apos-comp-fila" data-testid="comp-promedio">
            <span className="apos-comp-lbl">Promedio de 4 semanas{hasta}</span>
            <span className="apos-comp-val">{fi(historico.promedio4Semanas)}</span>
            <Delta actual={cobrado.total} referencia={historico.promedio4Semanas} />
          </div>
        </>
      )}
      {historico.aLaHora && historico.cierreSemanaPasada !== undefined && (
        <div className="apos-comp-fila" data-testid="comp-cierre">
          <span className="apos-comp-lbl">Cierre de ese día</span>
          <span className="apos-comp-val">
            semana pasada {fi(historico.cierreSemanaPasada)}
            {' · '}promedio {fi(historico.cierrePromedio4Semanas ?? 0)}
          </span>
          <span className="apos-delta is-nulo">referencia</span>
        </div>
      )}
    </section>
  )
}
