/**
 * Excepciones del puente (manager, owner). Lista por tipo y fecha, detalle con la factura del
 * puente y «resolver con nota». Resolver no toca el libro: para corregir saldos se usa un ajuste.
 * SIN_CRUCE (registro con pedido que no encontró su factura: posible cuenta dividida o refactura):
 * el manager elige la factura de la lista de facturas sin pedido de ese día; queda anotado quién.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  getExcepciones, resolverExcepcion, aClubError, fmtCreditos, getCandidatasSinCruce, elegirFacturaSinCruce, describirFactura,
  getAlertasPrioritarias, revisarAlerta,
  type Excepcion, type TipoExcepcion, type FacturaCandidata, type AlertaPrioritaria,
} from '../../shared/api/club'
import { Aviso, Btn, Card, Chip } from './ui'
import { C, inputStyle, labelStyle, fmtFechaHora } from './estilos'
import { useAuth } from '../../shared/hooks/useAuth'
import { ResumenCumpleTarjeta } from './CumpleConfig'

/** 306 (dueño, 22-dic): los controles por artículo del PoS se retiraron; quedan en la lista solo las ya resueltas. */
const RETIRADA = 'Era un control por artículo del PoS. Desde el 22-dic se compara el descuento de la factura con el registro en la app. Se ve solo como historia.'
const RETIRADAS: ReadonlySet<TipoExcepcion> = new Set(['PROMO_SIN_CUPON', 'CUPON_SIN_PROMO', 'LC_SIN_REGISTRO', 'REGISTRO_LC_SIN_856', 'SOCIO_ALTA_SIN_CONFIRMAR'])
const TIPO_EXC: Record<TipoExcepcion, { titulo: string; que: string }> = {
  SIN_CRUCE:            { titulo: 'Sin cruce: posible cuenta dividida', que: 'Registro con pedido que no encontró la factura de su pedido (anulada, refacturada o cobrada solo en facturas sin pedido). Elegí la factura de la lista o buscala por los últimos dígitos del tiquete.' },
  AMBIGUA:              { titulo: 'Factura ambigua', que: 'Factura sin pedido de una mesa que cae en la ventana de dos pedidos de esa misma mesa: no se asignó a ninguno. Revisá a cuál corresponde y resolvé con nota.' },
  VISITA_REPETIDA:      { titulo: 'Visita repetida', que: 'El mismo referente tiene más de una tarjeta en la misma visita (misma factura). Solo vale una por visita.' },
  PERSONAS_SOBRE_PAX:   { titulo: 'Personas sobre el pax', que: 'Las personas registradas en el Club para esa visita (todos los referentes) superan el pax de sus facturas.' },
  REGISTRO_SIN_FACTURA: { titulo: 'Registro sin factura', que: 'Cupón, tarjeta o canje con un número de factura que no está en el PoS.' },
  CREDITOS_SIN_CANJE:   { titulo: 'Créditos sin canje',   que: 'Factura pagada «a crédito» por un múltiplo de medio crédito, sin canje en el Club.' },
  CANJE_MONTO_DISTINTO: { titulo: 'Canje con monto distinto', que: 'El valor del canje no coincide con lo cobrado «a crédito» en la factura.' },
  PROMO_SIN_CUPON: { titulo: 'Promo sin cupón (retirada)', que: RETIRADA },
  TARJETA_MANUAL:       { titulo: 'Tarjeta vieja',        que: 'Tarjeta de papel de un anfitrión (sin QR) cargada a mano. Se revisa solo si tiene algo raro: sin factura cerrada, factura anulada, sin descuento o con uno que no es del 10 %, más personas que la mesa o un dato que falta. Las demás las da por buenas la app. No la resuelve quien la cargó.' },
  CANJE_SIN_CODIGO:     { titulo: 'Canje sin código',     que: 'Canje sin celular aprobado por owner o manager. Siempre se revisa; no lo resuelve quien lo aprobó.' },
  CUPON_SIN_PROMO: { titulo: 'Cupón sin promo (retirada)', que: RETIRADA },
  // LC-A5 · Local Club
  LC_SIN_REGISTRO: { titulo: 'Local Club sin registro (retirada)', que: RETIRADA },
  REGISTRO_LC_SIN_856: { titulo: 'Visita de socio sin el artículo (retirada)', que: RETIRADA },
  CANJE_CON_DESCUENTO:      { titulo: 'Canje con descuento', que: 'Factura pagada con créditos que además tiene un descuento, un marcador de descuento o una cortesía. Regla fija: con créditos, sin descuento.' },
  // 221: el descuento sale del PoS (descuento registrado en la factura); las líneas por debajo de su precio habitual solo dicen dónde
  DESCUENTO_SIN_RESPALDO:   { titulo: 'Descuento sin respaldo', que: 'Factura con un descuento en el PoS que nadie registró en la app: ni visita de socio, ni cupón, ni tarjeta vieja, ni descuento de empleado, ni otro marcador que lo respalde. El monto es el del PoS; las líneas por debajo de su precio habitual (moda de los 30 días anteriores) muestran dónde se aplicó. Si era un descuento autorizado (tarjeta de hotel, personal…), cargá su artículo en Club → Promociones → Descuentos y deja de salir.' },
  SOCIO_USO_ANOMALO:        { titulo: 'Uso raro del QR de socio', que: 'El mismo socio en dos mesas en la misma comida (almuerzo o cena), o más días con visita en la semana que el máximo configurado.' },
  CUPON_AUTOREFERIDO:       { titulo: 'Cupón autorreferido', que: 'Cupón de un anfitrión usado en una visita donde él mismo es socio: no debió sumar.' },
  CORTESIA_DISTINTA:        { titulo: 'Cortesía distinta', que: 'En la factura de la visita se cobró otra cortesía de «CORTESÍA CLUB» que la sorteada, o más de las sorteadas.' },
  CORTESIA_SIN_SOCIO:       { titulo: 'Cortesía sin socio', que: 'Un artículo de «CORTESÍA CLUB» en una factura sin visita de socio.' },
  CORTESIA_NO_CONFIGURADA:  { titulo: 'Línea a ₡0 fuera de cortesías', que: 'Una línea a ₡0 que no es de «CORTESÍA CLUB», ni PAX, ni el Local Club, ni la promo.' },
  ANFITRION_SOBRE_TOPE:     { titulo: 'Anfitrión sobre el tope', que: 'Un anfitrión ganó en el mes más que el tope configurado del mes. Si es nuevo, lo que pasó quedó pendiente de aprobación.' },
  SOCIO_ALTA_SIN_CONFIRMAR: { titulo: 'Alta de socio sin confirmar (retirada)', que: 'Desde el 22-dic el alta no necesita que la confirme otra persona. Se ve solo como historia.' },
}
/** 331 (dueño, 28-dic): por qué hay que revisar una tarjeta vieja (`detalle.motivos`, los códigos de `_club_tarjeta_vieja_estado`). */
const MOTIVO_TARJETA: Record<string, string> = {
  sin_factura: 'No hay una factura cerrada de esa mesa',
  falta_cierre: 'La factura todavía no está cerrada (falta cobrar o el cierre de caja). Si cierra bien, sale sola de la lista',
  factura_anulada: 'La factura está anulada en el PoS',
  sin_descuento: 'La factura no tiene descuento',
  descuento_no_es_10: 'El descuento no es del 10 %',
  descuento_sin_dato: 'El PoS no dice si la factura tuvo descuento',
  personas_de_mas: 'Hay más personas registradas que en la mesa',
  mesa_sin_dato: 'El PoS no dice cuántas personas había en la mesa',
  no_se_pudo_leer: 'No se pudieron leer los datos de la factura',
}
/** Un código que esta versión de la app no conoce también se muestra: nunca se calla un motivo. Sin la 331 en la base, vacío. */
const motivosTarjeta = (e: Pick<Excepcion, 'tipo' | 'detalle'>): string[] =>
  e.tipo === 'TARJETA_MANUAL' && Array.isArray(e.detalle.motivos)
    ? (e.detalle.motivos as unknown[]).map(m => MOTIVO_TARJETA[String(m)] ?? 'Algo no se pudo comprobar') : []
/** La dio por buena la app, no una persona. */
const porLaApp = (e: Pick<Excepcion, 'resuelta' | 'detalle'>) => e.resuelta && e.detalle.revisada_por_app === true
const esClasificado = (e: Excepcion) => e.tipo === 'DESCUENTO_SIN_RESPALDO' && typeof e.detalle.clasificacion === 'string'
const crc = (n: unknown) => (typeof n === 'number' || typeof n === 'string') && n !== '' ? `₡${Number(n).toLocaleString('de-DE', { maximumFractionDigits: 0 })}` : '—'
/**
 * «Qué es» del detalle. ANFITRION_SOBRE_TOPE dice el tope que trae la excepción (`detalle.tope_crc`, el
 * `anfitrion_tope_mes_crc` de la configuración del local): el tope es configuración, no un monto fijo.
 */
/**
 * 221: DESCUENTO_SIN_RESPALDO con el descuento del PoS (`detalle.descuento_fuente === 'pos'`). El monto es el registrado en la
 * factura; las líneas por debajo de su precio habitual (moda) son una estimación de dónde se aplicó. «A la cuenta» = todas
 * esas líneas bajan el mismo % que la factura.
 */
function filasDescuentoPos(d: Excepcion['detalle']): Array<[string, string]> {
  const pct = (v: unknown) => `${String(v).replace('.', ',')} %`
  const lineas = Array.isArray(d.lineas_sin_respaldo) ? (d.lineas_sin_respaldo as unknown[]).length : 0
  return [
    ['Descuento de la factura (PoS)', `${crc(d.descuento_crc)}${d.descuento_pct != null ? ` · ${pct(d.descuento_pct)}` : ''}`],
    ...(d.descuento_a_la_cuenta === true ? [['Descuento a la cuenta', 'Sí: todas las líneas bajan el mismo %'] as [string, string]] : []),
    ...(d.articulo != null ? [['Línea con más descuento', `${d.nombre ? `${String(d.nombre)} · ` : ''}${pct(d.linea_pct)} (precio ${crc(d.precio)} · habitual ${crc(d.referencia)})`] as [string, string]] : []),
    [lineas > 0 ? 'Líneas bajo su precio habitual' : 'Líneas', lineas > 0
      ? `${lineas} ${lineas === 1 ? 'línea' : 'líneas'} · ${crc(d.descuento_crc_lineas)} estimado`
      : 'Sin precio habitual para comparar: se toma el % de la factura'],
  ]
}

function queEs(e: Pick<Excepcion, 'tipo' | 'detalle'>): string {
  const base = TIPO_EXC[e.tipo].que
  const tope = e.detalle?.tope_crc
  if (e.tipo !== 'ANFITRION_SOBRE_TOPE' || tope == null || tope === '' || !Number.isFinite(Number(tope))) return base
  return base.replace('el tope configurado del mes', `el tope configurado del mes (${crc(tope)})`)
}
const hoyCR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' })
const haceDias = (d: number) => { const t = new Date(); t.setDate(t.getDate() - d); return t.toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' }) }

/** `tipoInicial` (164): llega desde un aviso del Inicio (p. ej. CANJE_SIN_CODIGO) y deja la lista filtrada por ese tipo. */
export default function Excepciones({ tipoInicial = null }: { tipoInicial?: string | null } = {}) {
  const [desde, setDesde] = useState(haceDias(30))
  const [hasta, setHasta] = useState(hoyCR())
  const [tipo, setTipo] = useState<'' | TipoExcepcion>(() => (tipoInicial && tipoInicial in TIPO_EXC ? tipoInicial as TipoExcepcion : ''))
  const [verResueltas, setVerResueltas] = useState(false)
  const [verClasificados, setVerClasificados] = useState(false)
  const [lista, setLista] = useState<Excepcion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setError(null)
    try { setLista(await getExcepciones(desde, hasta)) }
    catch (e) { setError(aClubError(e).message); setLista([]) }
  }, [desde, hasta])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])

  const filtradas = useMemo(() => (lista ?? [])
    .filter(e => !tipo || e.tipo === tipo)
    .filter(e => verResueltas || !e.resuelta)
    // (08-nov) un descuento de un tipo conocido no es alarma: se ve aparte («sin clasificar» es la alarma real)
    .filter(e => verClasificados || !esClasificado(e))
    .sort((a, b) => Number(esClasificado(a)) - Number(esClasificado(b))), [lista, tipo, verResueltas, verClasificados])
  const conteo = useMemo(() => {
    const c: Record<string, number> = {}
    for (const e of lista ?? []) if (!e.resuelta && !esClasificado(e)) c[e.tipo] = (c[e.tipo] ?? 0) + 1
    return c
  }, [lista])
  const clasificados = useMemo(() => {
    const c: Record<string, number> = {}
    for (const e of lista ?? []) if (!e.resuelta && esClasificado(e)) c[String(e.detalle.clasificacion)] = (c[String(e.detalle.clasificacion)] ?? 0) + 1
    return Object.entries(c)
  }, [lista])
  const buenasPorApp = useMemo(() => (lista ?? []).filter(porLaApp).length, [lista])

  return (
    <div className="tips-body" style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      <AlertasPrioritarias />
      {desde && hasta && desde <= hasta && <ResumenCumpleTarjeta desde={desde} hasta={hasta} />}{/* mig 175 */}
      <Card style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        <label><span style={labelStyle}>Desde</span><input type="date" value={desde} onChange={e => setDesde(e.target.value)} style={inputStyle} /></label>
        <label><span style={labelStyle}>Hasta</span><input type="date" value={hasta} onChange={e => setHasta(e.target.value)} style={inputStyle} /></label>
        <label><span style={labelStyle}>Tipo</span>
          <select value={tipo} onChange={e => setTipo(e.target.value as '' | TipoExcepcion)} style={inputStyle}>
            <option value="">Todos</option>
            {(Object.keys(TIPO_EXC) as TipoExcepcion[]).filter(k => !RETIRADAS.has(k) || k === tipo || (verResueltas && (lista ?? []).some(e => e.tipo === k))).map(k => <option key={k} value={k}>{TIPO_EXC[k].titulo} ({conteo[k] ?? 0})</option>)}
          </select>
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', alignSelf: 'end', minHeight: 44 }}>
          <input type="checkbox" checked={verResueltas} onChange={e => setVerResueltas(e.target.checked)} /> Ver resueltas
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', alignSelf: 'end', minHeight: 44 }}>
          <input type="checkbox" checked={verClasificados} onChange={e => setVerClasificados(e.target.checked)} /> Ver descuentos clasificados
        </label>
      </Card>
      {clasificados.length > 0 && (
        <div style={{ fontSize: '0.85rem', color: C.muted }}>
          Descuentos de un tipo conocido (no son alarma): {clasificados.map(([n, k]) => `${n}: ${k}`).join(' · ')}.
          {!verClasificados && ' Marcá «Ver descuentos clasificados» para verlos.'}
        </div>
      )}
      {buenasPorApp > 0 && (
        <div style={{ fontSize: '0.85rem', color: C.muted }}>
          Tarjetas viejas que la app dio por buenas sola (factura cerrada, con descuento del 10 % y sin nada raro): {buenasPorApp}. No las revisó una persona.
          {!verResueltas && ' Marcá «Ver resueltas» para verlas.'}
        </div>
      )}
      <div style={{ fontSize: '0.8rem', color: C.muted }}>
        «Probable»: el PoS no trae el nombre «CREDITOS NUEVO», así que se infiere por el monto «a crédito» (múltiplo de medio crédito).
      </div>

      {lista === null ? <div style={{ textAlign: 'center', color: C.muted, padding: '2rem' }}>Cargando…</div> :
        filtradas.length === 0 ? <div style={{ textAlign: 'center', color: C.muted, padding: '2rem' }}>Sin excepciones abiertas en el período.</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {filtradas.map(e => {
              const id = `${e.tipo}|${e.ref}`
              return (
                <div key={id} style={{ background: '#fff', border: `1px solid ${C.border}`, borderRadius: 8 }}>
                  <button onClick={() => setAbierta(abierta === id ? null : id)} aria-expanded={abierta === id}
                    style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '0.7rem 0.8rem', cursor: 'pointer' }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <strong>{TIPO_EXC[e.tipo].titulo}</strong>
                      <Chip color={e.certeza === 'probable' ? C.gold : e.certeza === 'manual' ? C.teal : e.certeza === 'pendiente_configuracion' ? C.red : C.ink}>{e.certeza === 'pendiente_configuracion' ? 'pendiente de configuración' : e.certeza}</Chip>
                      {e.resuelta && <Chip color={porLaApp(e) ? C.muted : C.teal}>{porLaApp(e) ? 'la dio por buena la app' : 'resuelta'}</Chip>}
                      {e.detalle.fuera_del_periodo === true && <Chip color={C.gold}>de otra fecha, sin revisar</Chip>}
                      {e.tipo === 'DESCUENTO_SIN_RESPALDO' && (esClasificado(e)
                        ? <Chip color={C.teal}>{String(e.detalle.clasificacion)}</Chip>
                        : <Chip color={C.red}>sin clasificar</Chip>)}
                      {e.tipo === 'DESCUENTO_SIN_RESPALDO' && e.detalle.descuento_a_la_cuenta === true && <Chip color={C.ink}>a la cuenta</Chip>}
                      <span style={{ marginLeft: 'auto', color: C.muted, fontSize: '0.85rem' }}>{fmtFechaHora(e.fecha)}</span>
                    </div>
                    <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 2 }}>
                      {e.tipo === 'SIN_CRUCE' ? '' : 'Factura '}{e.factura ?? '—'}{typeof e.detalle.miembro === 'string' ? ` · ${e.detalle.miembro}` : ''}
                      {e.detalle.descuento_pct != null ? ` · ${String(e.detalle.descuento_pct).replace('.', ',')} %` : ''}{e.detalle.turno ? ` · turno ${String(e.detalle.turno)}` : ''}
                    </div>
                    {!e.resuelta && motivosTarjeta(e).map(m => <div key={m} style={{ fontSize: '0.88rem', color: C.red, marginTop: 2 }}>{m}</div>)}
                  </button>
                  {abierta === id && <Detalle e={e} onResuelta={cargar} />}
                </div>
              )
            })}
          </div>
        )}
    </div>
  )
}

function Detalle({ e, onResuelta }: { e: Excepcion; onResuelta: () => Promise<void> }) {
  const { profile } = useAuth()
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const d = e.detalle
  // CLUB-AUD-25: quien registró el movimiento no resuelve su excepción (la resuelve el owner); TARJETA_MANUAL y
  // CANJE_SIN_CODIGO no las resuelve quien las cargó o aprobó, ni siendo owner. La base lo controla igual.
  const mia = Array.isArray(d.registradores) && !!profile?.id && (d.registradores as unknown[]).includes(profile.id)
  const bloqueo = e.certeza === 'pendiente_configuracion'
    ? 'Pendiente de configuración: se resuelve cuando se cargue lo que falta (la sección «CORTESÍA CLUB»). No se resuelve con nota.'
    // 331: la base tampoco deja; si se resolviera antes del cierre, una anulación posterior quedaría tapada
    : e.tipo === 'TARJETA_MANUAL' && Array.isArray(d.motivos) && (d.motivos as unknown[]).includes('falta_cierre')
      ? 'Todavía no se puede resolver: se revisa después del cierre de caja. Si cierra bien, sale sola de la lista.'
    : !mia ? null
    : e.tipo === 'TARJETA_MANUAL' || e.tipo === 'CANJE_SIN_CODIGO' ? 'Es un registro tuyo: la resuelve otra persona.'
    : profile?.role !== 'owner' ? 'Es un registro tuyo: la resuelve el owner.' : null
  const filas: Array<[string, string]> = [
    ['Qué es', queEs(e)],
    [e.tipo === 'SIN_CRUCE' ? 'Pedido (PoS)' : 'Factura (PoS)', e.factura ?? '—'],
    // (08-nov) las que salen del PoS: turno (corte del local) y login; los fijos de caja se identifican por fecha y turno
    ...(d.turno ? [['Turno', String(d.turno)] as [string, string]] : []),
    // Club compartido: SOCIO_USO_ANOMALO dice en qué locales estuvo el socio
    ...(Array.isArray(d.locales) && d.locales.length > 0 ? [['Locales', (d.locales as string[]).join(' · ')] as [string, string]] : []),
    ...(e.tipo === 'DESCUENTO_SIN_RESPALDO' ? [['Clasificación', d.clasificacion ? String(d.clasificacion) : 'sin clasificar (ningún tipo ni marcador)'] as [string, string]] : []),
    ...(e.tipo === 'DESCUENTO_SIN_RESPALDO' && d.descuento_fuente === 'pos' ? filasDescuentoPos(d) : [
      ...(d.descuento_pct != null ? [['Descuento', `${String(d.descuento_pct).replace('.', ',')} % (precio ${crc(d.precio)} · habitual ${crc(d.referencia)})`] as [string, string]] : []),
      ...(d.descuento_crc != null ? [[e.tipo === 'CANJE_CON_DESCUENTO' ? 'Descuento de la factura (PoS)' : Array.isArray(d.lineas_sin_respaldo) ? 'Monto estimado (esta línea)' : 'Monto estimado', crc(d.descuento_crc)] as [string, string]] : []),
      // 184: todas las líneas sin respaldo de la factura (lo que suma el reporte de descuentos de Marcadores)
      ...(e.tipo === 'DESCUENTO_SIN_RESPALDO' && Array.isArray(d.lineas_sin_respaldo) && d.descuento_crc_lineas != null
        ? [['Sin respaldo en la factura', `${crc(d.descuento_crc_lineas)} en ${(d.lineas_sin_respaldo as unknown[]).length} ${(d.lineas_sin_respaldo as unknown[]).length === 1 ? 'línea' : 'líneas'}`] as [string, string]] : []),
    ]),
    ...(Array.isArray(d.pos_logins) && d.pos_logins.length > 0
      ? [['Login del PoS', (d.pos_logins as string[]).map(l => Array.isArray(d.logins_fijos) && (d.logins_fijos as string[]).includes(l)
          ? `${l} (login fijo de caja)` : l).join(' · ')] as [string, string]] : []),
    ...(d.hora_escaneo ? [['Hora del escaneo', fmtFechaHora(String(d.hora_escaneo))] as [string, string]] : []),
    ...(d.cupon ? [['Cupón', String(d.cupon)] as [string, string]] : []),
    ...(d.cargada_por ? [['Cargada por', String(d.cargada_por)] as [string, string]] : []),
    ...(d.aprobado_por ? [['Aprobado por', String(d.aprobado_por)] as [string, string]] : []),
    ...(d.motivo && e.tipo === 'CANJE_SIN_CODIGO' ? [['Motivo', String(d.motivo)] as [string, string]] : []),
    ...(d.movimiento ? [['Registro en el Club', String(d.movimiento).replace('_', ' ')] as [string, string]] : []),
    ...(d.personas != null ? [['Personas', String(d.personas)] as [string, string]] : []),
    // 331: con qué se comparó
    ...(e.tipo === 'TARJETA_MANUAL' && Array.isArray(d.motivos) && d.visita_personas != null
      ? [['Personas en la mesa (PoS)', d.mesa_personas != null ? String(d.mesa_personas) : 'sin dato'] as [string, string],
         ...(d.visita_personas !== d.personas ? [['Personas del Club en esa mesa', String(d.visita_personas)] as [string, string]] : [])] : []),
    ...(d.creditos != null ? [['Créditos', fmtCreditos(Number(d.creditos))] as [string, string]] : []),
    ...(d.creditos_estimados != null ? [['Créditos estimados', fmtCreditos(Number(d.creditos_estimados))] as [string, string]] : []),
    ...(d.cxc_crc != null ? [['Cobrado «a crédito»', crc(d.cxc_crc)] as [string, string]] : []),
    ...(d.canje_crc != null ? [['Valor del canje', crc(d.canje_crc)] as [string, string]] : []),
    ...(d.diferencia_crc != null ? [['Diferencia', crc(d.diferencia_crc)] as [string, string]] : []),
    ...(d.total_crc != null ? [[e.tipo === 'SIN_CRUCE' ? 'Total del pedido' : 'Total de la factura', crc(d.total_crc)] as [string, string]] : []),
  ]
  async function resolver() {
    setEnviando(true); setError(null)
    try { await resolverExcepcion(e.tipo, e.ref, nota); await onResuelta() }
    catch (err) { setError(aClubError(err).message) }
    finally { setEnviando(false) }
  }
  return (
    <div style={{ borderTop: `1px solid ${C.panel}`, padding: '0.7rem 0.8rem', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, max-content) 1fr', gap: '4px 12px', margin: 0, fontSize: '0.88rem' }}>
        {filas.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt style={{ color: C.muted }}>{k}</dt><dd style={{ margin: 0 }}>{v}</dd></div>)}
      </dl>
      {porLaApp(e) ? (
        <Aviso tono="info">{e.nota} Si la factura se anula o cambia, vuelve a aparecer para revisar.</Aviso>
      ) : e.resuelta ? (
        <Aviso tono="ok">
          Resuelta el {fmtFechaHora(e.resuelta_en)}{typeof d.resuelta_por === 'string' ? ` por ${d.resuelta_por}` : ''}: {e.nota}
        </Aviso>
      ) : bloqueo ? (
        <Aviso tono="info">{bloqueo}</Aviso>
      ) : (
        <>
          {e.tipo === 'SIN_CRUCE' && (
            <>
              <ElegirFactura e={e} onElegida={onResuelta} />
              <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 6 }}>
                Si ninguna factura corresponde (pedido anulado, registro equivocado), resolvela con una nota; si hay que
                corregir el saldo, se hace con un ajuste.
              </div>
            </>
          )}
          {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
          <label><span style={labelStyle}>Nota para resolver</span>
            <textarea value={nota} onChange={ev => setNota(ev.target.value)} rows={2} maxLength={500}
              placeholder="Qué pasó y qué se hizo (si hay que corregir saldo, se hace con un ajuste)" style={{ ...inputStyle, resize: 'vertical' }} />
          </label>
          <Btn onClick={resolver} disabled={enviando || !nota.trim()}>{enviando ? 'Guardando…' : 'Resolver con nota'}</Btn>
        </>
      )}
    </div>
  )
}

/**
 * SIN_CRUCE: lista de facturas sin pedido de ese día (la misma mesa primero) o búsqueda por los
 * últimos dígitos del consecutivo del tiquete; un toque elige, después «Elegir esta factura».
 */
function ElegirFactura({ e, onElegida }: { e: Excepcion; onElegida: () => Promise<void> }) {
  const [lista, setLista] = useState<FacturaCandidata[] | null>(null)
  const [buscar, setBuscar] = useState('')
  const [buscado, setBuscado] = useState('')
  const [elegida, setElegida] = useState<string | null>(null)
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    getCandidatasSinCruce(e.ref, buscado || undefined).then(setLista).catch(err => { setError(aClubError(err).message); setLista([]) })
  }, [e.ref, buscado])
  async function elegir() {
    if (!elegida) return
    setEnviando(true); setError(null)
    try { await elegirFacturaSinCruce(e.ref, elegida, nota); await onElegida() }
    catch (err) { setError(aClubError(err).message) }
    finally { setEnviando(false) }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      <form onSubmit={ev => { ev.preventDefault(); setLista(null); setElegida(null); setBuscado(buscar.replace(/\D/g, '')) }}
        style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <label style={{ flex: 1 }}><span style={labelStyle}>Últimos dígitos del tiquete (opcional)</span>
          <input value={buscar} onChange={ev => setBuscar(ev.target.value.replace(/\D/g, '').slice(0, 20))} inputMode="numeric"
            placeholder="Ej. 6197" style={{ ...inputStyle, letterSpacing: '0.15em' }} />
        </label>
        <Btn type="submit" variant="secondary" disabled={buscar.length > 0 && buscar.length < 3}>{buscar ? 'Buscar' : 'Ver las del día'}</Btn>
      </form>
      <span style={labelStyle}>{buscado ? `Facturas con el tiquete terminado en …${buscado}` : 'Facturas sin pedido de ese día (la misma mesa primero)'}</span>
      {lista === null && <div style={{ color: C.muted }}>Cargando…</div>}
      {lista?.length === 0 && <div style={{ color: C.muted, fontSize: '0.88rem' }}>{buscado ? 'No hay facturas con ese tiquete.' : 'No hay facturas sin pedido ese día.'}</div>}
      {lista?.map(f => {
        const sel = elegida === f.numero_factura
        return (
          <button key={f.numero_factura} onClick={() => setElegida(f.numero_factura)} aria-pressed={sel}
            style={{ textAlign: 'left', minHeight: 44, borderRadius: 8, cursor: 'pointer', padding: '0.5rem 0.8rem',
                     border: `2px solid ${sel ? C.ink : C.border}`, background: sel ? C.paper : '#fff' }}>
            <strong>{describirFactura(f)}</strong>
            <span style={{ color: C.muted, fontSize: '0.8rem' }}> · factura {f.numero_factura}{f.misma_mesa ? ' · misma mesa' : ''}{f.asignada_a_otro ? ' · ya elegida para otro registro' : ''}</span>
          </button>
        )
      })}
      {(lista?.length ?? 0) > 0 && (
        <>
          <label><span style={labelStyle}>Nota (opcional)</span>
            <input value={nota} onChange={ev => setNota(ev.target.value)} maxLength={400} placeholder="Ej. cuenta dividida en 2" style={inputStyle} />
          </label>
          <Btn onClick={elegir} disabled={enviando || !elegida}>{enviando ? 'Guardando…' : 'Elegir esta factura'}</Btn>
        </>
      )}
    </div>
  )
}

/**
 * Grok 160 (10-nov): alertas PRIORITARIAS, arriba de todo, para la revisión diaria. Hoy: una factura R (cobrada, sin cierre
 * de caja) que respaldaba un crédito del Club (cupón, tarjeta o pendiente aprobado) pasó a X (anulada) y no quedó otra
 * factura de ese pedido. El crédito NO se revirtió: se revisa a mano (¿se rehízo la factura?, ¿hay que ajustar?) y se marca
 * «Revisado» con una nota. Las revisadas se ven 7 días, con quién las revisó. Grok 162: no la revisa quien registró el
 * movimiento ni quien aprobó su pendiente (la base lo rechaza con el motivo); la revisa otro manager o el owner.
 */
function AlertasPrioritarias() {
  const [lista, setLista] = useState<AlertaPrioritaria[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notas, setNotas] = useState<Record<number, string>>({})
  const [ocupada, setOcupada] = useState<number | null>(null)
  const cargar = useCallback(async () => {
    try { setLista(await getAlertasPrioritarias()) } catch (e) { setError(aClubError(e).message); setLista([]) }
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])
  if (lista === null || (lista.length === 0 && !error)) return null
  const abiertas = lista.filter(a => !a.revisada_en)
  const revisar = async (a: AlertaPrioritaria) => {
    setOcupada(a.id); setError(null)
    try { await revisarAlerta(a.id, notas[a.id] ?? ''); await cargar() } catch (e) { setError(aClubError(e).message) } finally { setOcupada(null) }
  }
  return (
    <Card style={{ border: `2px solid ${C.red}` }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>Alertas prioritarias · revisión diaria</strong>
        <Chip color={abiertas.length ? C.red : C.muted}>{abiertas.length} sin revisar</Chip>
      </div>
      <div style={{ fontSize: '0.85rem', color: C.muted, margin: '0.3rem 0 0.6rem' }}>
        Una factura cobrada (R) que respaldaba un crédito del Club se anuló (X) y no quedó otra factura de ese pedido. El crédito
        no se revirtió: revisá si la factura se rehízo o si hay que hacer un ajuste, y marcá «Revisado» con una nota.
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {lista.map(a => (
          <div key={a.id} style={{ background: '#fff', border: `1px solid ${C.border}`, borderRadius: 8, padding: '0.6rem 0.7rem' }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
              <strong>Factura {a.detalle.numero_factura ?? '—'} anulada</strong>
              {a.detalle.pedido && <span style={{ color: C.muted }}>pedido {a.detalle.pedido}</span>}
              <span>{a.miembro ?? '—'} · {a.detalle.personas ?? '—'} personas{a.detalle.cupon_id ? ' · con cupón' : ''}</span>
              <span style={{ color: C.muted, fontSize: '0.85rem' }}>{fmtFechaHora(a.creado_en)}</span>
            </div>
            {a.revisada_en ? (
              <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 4 }}>Revisada {fmtFechaHora(a.revisada_en)}{a.revisada_por ? ` por ${a.revisada_por}` : ''}: {a.revisada_nota}</div>
            ) : (
              <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                <input value={notas[a.id] ?? ''} onChange={e => setNotas(n => ({ ...n, [a.id]: e.target.value }))}
                  placeholder="Qué se revisó (p. ej. «se rehízo en la factura …»)" maxLength={500}
                  style={{ ...inputStyle, flex: '1 1 240px' }} aria-label={`Nota de revisión de la factura ${a.detalle.numero_factura ?? ''}`} />
                <Btn onClick={() => revisar(a)} disabled={ocupada === a.id || (notas[a.id] ?? '').trim().length < 3}>Revisado</Btn>
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}

