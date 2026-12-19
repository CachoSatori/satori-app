/**
 * InvCuentaCorriente — «Proveedores que nos deben» (PR 2 de SPEC-cuenta-corriente-proveedores; base: mig 235, solo lectura).
 *
 * Va en «🔗 Cruce de compras», en el lugar de la tarjeta vieja «Saldos a favor» (retirada en #472, hallazgo 372).
 *  · Owner y contador (spec §2.4, I-6). Manager, cajero y el resto NO ven ni la entrada: el componente no dibuja nada
 *    (y la base además responde 42501).
 *  · La entrada se abre con un toque y recién ahí lee la base (el cruce no paga la cuenta en cada carga).
 *  · Arriba, tres contadores: Confiables · A revisar · Sin cuenta. Debajo, una fila por proveedor (solo confiables y a
 *    revisar: «al día» y «le debemos» no se listan, spec §2.2). Tocar una fila abre el estado de cuenta por mes con cada
 *    movimiento y su fecha.
 *  · Motivos en palabras con qué hacer (nunca la clave cruda). «Caja ya tiene anotado» con su rótulo: es lo que Caja
 *    cargó a mano y no se suma ni se resta (hallazgo 376).
 *  · B-1 (spec §1.6, D-11): un pago que sale porque la foto dice que paga una factura de antes del corte se avisa en el
 *    estado de cuenta y en su fila de movimiento.
 *  · Multi-local: selector con la regla única de `ordenLocales.ts` (Santa Teresa por defecto, nada fijo).
 *  · Sin botones que muevan plata. «Créditos pedidos» (G-029, PR 5) tiene su lugar previsto, vacío hasta que exista.
 *  · (276, fase 2) Sección «Servicios»: los proveedores con la marca de la 272 (cuenta desde la primera marca), con los
 *    cuatro contadores de la spec §4, los marcados que todavía no tienen cuenta (hallazgo 2) y los servicios por banco
 *    sin marca. En el estado de cuenta, columna «En Caja» (el par de Caja de cada factura, §2.5) y lo anterior a la marca
 *    en gris («Anterior a la marca: no se cuenta»).
 */
import { useCallback, useEffect, useState } from 'react'
import { getEstadoDeCuenta, getMontosCaja, getSaldosProveedores, getServicios } from '../../shared/api/cuentaCorriente'
import { getLocalesCorreo } from '../../shared/api/locales'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { monto } from '../../shared/fe/cruce'
import { fmtDate, dateCR } from '../../shared/utils'
import {
  avisosEstadoDeCuenta, contadoresServicios, esFilaDeCaja, necesitaMontoCaja, textoMontoMovimiento, type MontoCaja, diaCR, diaMes, ESTADO_SERVICIO, filaPorBanco, filaServicio, nombreMes, parDe,
  resumenServicio, servicioComoCuenta, textoCajaAnotado, textoClase, textoFuera, textoMotivo, textosPar, textoSinCuenta, titularCuenta,
  veCuentaCorriente, type CuentaFila, type EstadoDeCuenta, type EstadoServicio, type MovimientoCuenta, type ResumenServicio, type Saldos,
  type ServicioFila, type Servicios,
} from '../../shared/fe/cuentaCorriente'

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const GRIS = { fontSize: '0.78rem', color: 'var(--c-gris)' }

export default function InvCuentaCorriente({ rol }: { rol: string }) {
  // §2.4: manager, cajero y el resto no ven ni la entrada
  if (!veCuentaCorriente(rol)) return null
  return <CuentaCorriente />
}

/** PR 5 (G-029, propuesta para firma): «créditos pedidos» al lado del saldo. Hoy no hay datos: un lugar vacío y oculto,
 *  sin texto (nada que parezca un dato). */
function LugarCreditosPedidos({ supplierId, local }: { supplierId: string; local: string }) {
  return <span data-lugar="creditos-pedidos" data-proveedor={supplierId} data-local={local} hidden />
}

export function MotivosEnPalabras({ claves }: { claves: string[] }) {
  if (!claves.length) return null
  return (
    <ul data-bloque="motivos" style={{ margin: '0.4rem 0 0', paddingLeft: '1.1rem', fontSize: '0.8rem' }}>
      {claves.map(k => {
        const t = textoMotivo(k)
        return (
          <li key={k} data-motivo={k} style={{ ...ENVUELVE, marginBottom: '0.25rem' }}>
            <strong>{t.texto}.</strong> <span style={{ color: 'var(--c-gris)' }}>{t.queHacer}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function CajaAnotado({ v, moneda }: { v: number | null; moneda: string }) {
  const t = textoCajaAnotado(v, moneda)
  if (!t) return null
  return <p data-bloque="caja-anotado" style={{ ...GRIS, ...ENVUELVE, margin: '0.4rem 0 0' }}>💳 {t}</p>
}

const pideServicios = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('cc') === 'servicios'

function CuentaCorriente() {
  const [abierto, setAbierto] = useState(pideServicios)
  const [locales, setLocales] = useState<{ id: string; name: string }[] | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const [saldos, setSaldos] = useState<Saldos | null>(null)
  const [servicios, setServicios] = useState<{ ok: true; data: Servicios } | { ok: false; error: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [elegida, setElegida] = useState<CuentaFila | null>(null)

  // Todo se lee desde los toques (abrir, cambiar de local, «Reintentar»): nada se pide hasta abrir la entrada. Saldos y
  // servicios en paralelo; si fallan los servicios, la lista de saldos se muestra igual (con su error en la sección).
  const leer = useCallback(async (loc: string) => {
    setCargando(true); setError(null)
    const [r, sv] = await Promise.all([getSaldosProveedores(loc), getServicios(loc)])
    setCargando(false)
    setServicios(sv)
    if (r.ok) setSaldos(r.data)
    else { setSaldos(null); setError(r.error) }
  }, [])
  // Locales: owner y contador ven todos; activos, en el orden único de la app (D16: Santa Teresa por defecto)
  const leerLocales = useCallback(async () => {
    setCargando(true); setError(null)
    let ls: Awaited<ReturnType<typeof getLocalesCorreo>>
    try { ls = await getLocalesCorreo() } catch {
      setCargando(false); setError('No se pudieron leer los locales. Revisá la conexión y tocá «Reintentar».'); return
    }
    const activos = ls.filter(l => l.is_active !== false)
    const id = localPorDefecto(activos, null, l => ({ id: l.id, nombre: l.name, activo: l.is_active }))
    setLocales(activos.map(l => ({ id: l.id, name: l.name }))); setLocal(id)
    if (id) await leer(id)
    else setCargando(false)
  }, [leer])

  // (§3.2) la ficha de /proveedores enlaza acá con `?cc=servicios`: la entrada se abre sola y baja a la sección
  useEffect(() => {
    if (!pideServicios()) return
    const t = setTimeout(() => { void leerLocales() }, 0)
    return () => clearTimeout(t)
  }, [leerLocales])
  useEffect(() => {
    if (!abierto || !saldos || !pideServicios()) return
    document.querySelector('[data-bloque="servicios"]')?.scrollIntoView?.({ block: 'start' })
  }, [abierto, saldos, servicios])

  const alternar = () => {
    const abre = !abierto
    setAbierto(abre); setElegida(null)
    if (abre && !locales) void leerLocales()
  }
  const cambiarLocal = (id: string) => { setLocal(id); setElegida(null); void leer(id) }
  const reintentar = () => {
    if (!locales) void leerLocales()
    else if (local) void leer(local)
  }

  return (
    <div data-bloque="cuenta-corriente" className="cd-prov-card" style={{ padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
      <button type="button" data-entrada="cuenta-corriente" className="vt-range-btn" aria-expanded={abierto}
        onClick={alternar}
        style={{ width: '100%', textAlign: 'left', display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
        <span>💰 Proveedores que nos deben</span><span aria-hidden>{abierto ? '▲' : '▼'}</span>
      </button>
      {!abierto && (
        <p style={{ ...GRIS, margin: '0.4rem 0 0' }}>
          Por proveedor y local: lo facturado contra lo pagado, con sus notas de crédito. Solo lectura.
        </p>
      )}

      {abierto && (
        <div style={{ marginTop: '0.75rem' }}>
          {locales && locales.length > 1 && (
            <label style={{ ...GRIS, display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              Local
              <select data-selector="local" value={local ?? ''} onChange={e => cambiarLocal(e.target.value)}>
                {locales.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          )}

          {error && (
            <div className="tips-error" role="alert" data-bloque="error-cuenta" style={{ margin: '0.5rem 0' }}>
              <span>{error}</span>
              <button type="button" onClick={reintentar}>Reintentar</button>
            </div>
          )}
          {locales && locales.length === 0 && !error && (
            <p style={GRIS}>No hay locales activos para mostrar.</p>
          )}
          {cargando && <p style={{ ...GRIS, opacity: 0.7 }}>Cargando…</p>}

          {!cargando && !error && saldos && local && (
            elegida
              ? <EstadoCuentaVista key={`${elegida.supplier_id}|${elegida.location_id}|${elegida.moneda}`} cuenta={elegida} local={local} volver={() => setElegida(null)} />
              : <ListaSaldos saldos={saldos} servicios={servicios} local={local} abrir={setElegida} reintentar={reintentar} />
          )}
        </div>
      )}
    </div>
  )
}

function ListaSaldos({ saldos, servicios, local, abrir, reintentar }: {
  saldos: Saldos; servicios: { ok: true; data: Servicios } | { ok: false; error: string } | null; local: string
  abrir: (c: CuentaFila) => void; reintentar: () => void
}) {
  const c = saldos.contadores
  const corte = saldos.corte && dateCR(saldos.corte) ? fmtDate(dateCR(saldos.corte)) : null
  const noListadas = c.al_dia + c.le_debemos
  return (
    <div data-vista="lista">
      <div className="vt-kpi-grid" style={{ margin: '0 0 0.75rem' }}>
        <div className={`vt-kpi${c.confiables ? ' green' : ''}`} data-contador="confiables">
          <div className="vt-kpi-label">Confiables</div><div className="vt-kpi-val">{c.confiables}</div>
        </div>
        <div className={`vt-kpi${c.a_revisar ? ' red' : ''}`} data-contador="a_revisar">
          <div className="vt-kpi-label">A revisar</div><div className="vt-kpi-val">{c.a_revisar}</div>
        </div>
        <div className="vt-kpi" data-contador="sin_cuenta">
          <div className="vt-kpi-label">Sin cuenta</div><div className="vt-kpi-val">{c.sin_cuenta}</div>
        </div>
      </div>
      <p style={{ ...GRIS, margin: '0 0 0.75rem' }}>
        <strong>Confiable</strong>: todo lo facturado está pagado y además hay notas de crédito del proveedor. <strong>A revisar</strong>: puede
        que nos deba, pero hay algo que mirar antes de reclamar.
        {noListadas > 0 && ` Al día o le debemos: ${noListadas} (no se listan).`}
        {corte && ` Cuenta desde el ${corte}.`}
      </p>

      {saldos.cuentas.length === 0 ? (
        <p data-bloque="vacio" style={{ fontSize: '0.85rem', margin: '0 0 0.75rem' }}>
          Ningún proveedor nos debe en este local: todas las cuentas están al día o les debemos nosotros.
        </p>
      ) : (
        <div data-bloque="cuentas">
          {saldos.cuentas.map(cu => (
            <div role="button" tabIndex={0} key={`${cu.supplier_id}|${cu.location_id}|${cu.moneda}`} data-cuenta={cu.supplier_id} data-estado={cu.estado}
              onClick={() => abrir(cu)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(cu) } }}
              style={{ border: '1px solid var(--c-linea)', borderRadius: 8, padding: '0.6rem 0.75rem', marginBottom: '0.5rem', cursor: 'pointer' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span style={{ ...ENVUELVE, fontWeight: 600 }}>{titularCuenta(cu)}</span>
                <span style={{ fontSize: '0.75rem', color: cu.estado === 'confiable' ? 'var(--c-teal)' : 'var(--c-laca)', fontWeight: 600 }}>
                  {cu.estado === 'confiable' ? '✓ Confiable' : '⚠ A revisar'}
                </span>
              </div>
              {cu.estado === 'confiable' && (
                <div style={GRIS}>Por {cu.n_nc_firme === 1 ? '1 nota de crédito' : `${cu.n_nc_firme} notas de crédito`}.</div>
              )}
              <MotivosEnPalabras claves={cu.motivos} />
              <CajaAnotado v={cu.caja_anotado} moneda={cu.moneda} />
              <LugarCreditosPedidos supplierId={cu.supplier_id} local={local} />
              <div style={{ ...GRIS, marginTop: '0.3rem' }}>Ver estado de cuenta →</div>
            </div>
          ))}
        </div>
      )}

      {servicios && (servicios.ok
        ? <SeccionServicios sv={servicios.data} abrir={abrir} />
        : (
          <div className="tips-error" role="alert" data-bloque="error-servicios" style={{ margin: '0.75rem 0' }}>
            <span>{servicios.error}</span><button type="button" onClick={reintentar}>Reintentar</button>
          </div>
        ))}

      {saldos.sin_cuenta.length > 0 && (
        <div data-bloque="sin-cuenta" style={{ marginTop: '0.75rem' }}>
          <div className="vt-sl" style={{ marginTop: 0 }}>Sin cuenta</div>
          {saldos.sin_cuenta.map(s => {
            const t = textoSinCuenta(s.motivo)
            return (
              <div key={s.motivo} data-sin-cuenta={s.motivo} style={{ ...ENVUELVE, fontSize: '0.8rem', marginBottom: '0.35rem' }}>
                <strong>{t.texto}</strong>: {s.cuentas}{s.motivo === 'servicio_banco' ? '' : ` · ${s.pagos === 1 ? '1 pago' : `${s.pagos} pagos`}`}. <span style={{ color: 'var(--c-gris)' }}>{t.queHacer}</span>
              </div>
            )
          })}
        </div>
      )}

      {saldos.avisos.credito_desde_corte_sin_cedula > 0 && (
        <p data-aviso="credito_desde_corte_sin_cedula" style={{ ...GRIS, ...ENVUELVE }}>
          ⚠ {saldos.avisos.credito_desde_corte_sin_cedula === 1 ? 'Se usó 1 saldo a favor de Caja' : `Se usaron ${saldos.avisos.credito_desde_corte_sin_cedula} saldos a favor de Caja`} desde
          el corte en proveedores sin cédula: no entran en ninguna cuenta.
        </p>
      )}
      <p style={{ ...GRIS, marginTop: '0.75rem' }}>Nada de esta pantalla mueve plata: sirve para saber a quién reclamar.</p>
    </div>
  )
}

const fechaLarga = (d: string | null): string => (d ? fmtDate(d) : '—')

/** Etiqueta y explicación del estado de un servicio (spec §4), en palabras. */
export function EstadoServicioTexto({ e }: { e: EstadoServicio }) {
  const t = ESTADO_SERVICIO[e]
  return (
    <div data-estado-servicio={e} style={{ fontSize: '0.8rem', margin: '0.2rem 0 0' }}>
      <strong style={{ color: t.alerta ? 'var(--c-laca)' : 'var(--c-teal)' }}>{t.etiqueta}</strong>{' '}
      <span style={{ color: 'var(--c-gris)' }}>{t.explicacion}</span>
    </div>
  )
}

/** (276, fase 2) Sección «Servicios» de «Proveedores que nos deben» (spec §3.1; owner y contador: el padre ya filtró el rol). */
function SeccionServicios({ sv, abrir }: { sv: Servicios; abrir: (c: CuentaFila) => void }) {
  const c = contadoresServicios(sv.marcados)
  const vacio = sv.marcados.length === 0 && sv.sin_cuenta.length === 0
  return (
    <div data-bloque="servicios" style={{ marginTop: '1rem' }}>
      <div className="vt-sl" style={{ marginTop: 0 }}>Servicios (agua, internet, alquileres)</div>
      <div className="vt-kpi-grid" style={{ margin: '0 0 0.5rem' }}>
        <div className={`vt-kpi${c.al_dia ? ' green' : ''}`} data-contador-servicio="al_dia">
          <div className="vt-kpi-label">Al día</div><div className="vt-kpi-val">{c.al_dia}</div>
        </div>
        <div className="vt-kpi" data-contador-servicio="por_pagar">
          <div className="vt-kpi-label">Por pagar</div><div className="vt-kpi-val">{c.por_pagar}</div>
        </div>
        <div className={`vt-kpi${c.vencido ? ' red' : ''}`} data-contador-servicio="vencido">
          <div className="vt-kpi-label">Vencidos</div><div className="vt-kpi-val">{c.vencido}</div>
        </div>
        <div className={`vt-kpi${c.factura_sin_pago ? ' red' : ''}`} data-contador-servicio="factura_sin_pago">
          <div className="vt-kpi-label">Facturas sin pago</div><div className="vt-kpi-val">{c.factura_sin_pago}</div>
        </div>
      </div>

      {vacio
        ? <p data-bloque="servicios-vacio" style={{ fontSize: '0.85rem', margin: '0 0 0.5rem' }}>No hay servicios marcados.</p>
        : sv.marcados.map(s => <ServicioFilaVista key={`${s.supplier_id}|${s.location_id}|${s.moneda}`} s={s} abrir={abrir} />)}

      {/* hallazgo 2 del verificador de la 276 (no está en §3.1): marcados que todavía no tienen cuenta en este local */}
      {sv.sin_cuenta.map(s => (
        <div key={s.supplier_id} data-servicio-sin-cuenta={s.supplier_id} style={{ ...ENVUELVE, fontSize: '0.8rem', margin: '0.25rem 0 0.5rem' }}>
          {s.proveedor}{s.arranque ? ` · marcado desde el ${diaMes(s.arranque)}` : ''} ·{' '}
          {s.sin_cedula
            ? 'sin cédula no hay cuenta: cargale la cédula en Proveedores.'
            : 'todavía no hay facturas desde la marca en este local.'}
          {!s.marcado_hoy && ' Ya no está marcado.'}
        </div>
      ))}

      {sv.por_banco_sin_marca.map((b, i) => (
        <div key={`${b.location_id}|${b.supplier_id ?? b.emisor ?? i}`} data-servicio-banco={b.supplier_id ?? ''}
          style={{ ...ENVUELVE, fontSize: '0.8rem', margin: '0.25rem 0 0.5rem', color: 'var(--c-gris)' }}>
          {filaPorBanco(b, sv.corte)}
        </div>
      ))}
    </div>
  )
}

function ServicioFilaVista({ s, abrir }: { s: ServicioFila; abrir: (c: CuentaFila) => void }) {
  // los montos y fechas de la fila (§3.1) salen del par de Caja de cada factura: se lee el estado de cuenta del servicio
  const [r, setR] = useState<ResumenServicio | null>(null)
  const necesita = s.estado_servicio !== 'a_revisar' && s.estado_servicio !== 'confiable'
  useEffect(() => {
    if (!necesita) return
    let vivo = true
    void getEstadoDeCuenta(s.supplier_id, s.location_id, s.moneda).then(x => { if (vivo && x.ok) setR(resumenServicio(x.data)) })
    return () => { vivo = false }
  }, [s.supplier_id, s.location_id, s.moneda, necesita])
  const ir = () => abrir(servicioComoCuenta(s))
  const rojo = s.estado_servicio === 'vencido'
  return (
    <div role="button" tabIndex={0} data-servicio={s.supplier_id} data-estado-servicio-fila={s.estado_servicio}
      onClick={ir} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ir() } }}
      style={{ border: '1px solid var(--c-linea)', borderRadius: 8, padding: '0.6rem 0.75rem', marginBottom: '0.5rem', cursor: 'pointer' }}>
      <div data-fila-texto style={{ ...ENVUELVE, fontWeight: 600, color: rojo ? 'var(--c-laca)' : undefined }}>{filaServicio(s, r)}</div>
      {!necesita && <MotivosEnPalabras claves={s.motivos} />}
      {!s.marcado_hoy && <div style={GRIS}>Ya no está marcado: sus facturas nuevas no generan pendiente.</div>}
    </div>
  )
}

/** Columna «En Caja» (spec §2.5): el par de Caja de una factura de servicio. Se muestra; NO suma. */
function EnCaja({ m }: { m: MovimientoCuenta }) {
  const p = parDe(m)
  // una factura que no cuenta (p. ej. anterior a la marca) sin pendiente no dice «Sin pago en la app»: ya dice por qué no cuenta
  if (!p || (!m.dentro && p.estado === 'sin_pago')) return null
  const t = textosPar(p)
  return (
    <div data-en-caja={p.estado} style={{ color: t.alerta ? 'var(--c-laca)' : undefined }}>
      {t.lineas.map(l => <div key={l}>{l}</div>)}
    </div>
  )
}

function MovimientoFila({ m, moneda, conCaja, caja }: { m: MovimientoCuenta; moneda: string; conCaja: boolean; caja?: MontoCaja | null }) {
  const signo = m.lado === 'haber' ? '−' : '+'
  const descripcion = typeof m.extra.descripcion === 'string' ? m.extra.descripcion : null
  return (
    <tr data-movimiento={m.id} data-dentro={m.dentro ? 'si' : 'no'} data-motivo-fuera={m.dentro ? undefined : (m.motivo ?? '')}
      style={m.dentro ? undefined : { color: 'var(--c-gris)' }}>
      <td style={{ whiteSpace: 'nowrap' }}>{diaCR(m.fecha)}</td>
      <td style={ENVUELVE}>
        {textoClase(m)}{m.ref ? ` ${m.ref}` : ''}{descripcion ? ` · ${descripcion}` : ''}
        {!m.dentro && m.motivo && <div style={{ fontSize: '0.72rem' }}>{textoFuera(m.motivo)}</div>}
        {m.dentro && m.duda && <div style={{ fontSize: '0.72rem', color: 'var(--c-laca)' }}>{textoMotivo(m.duda).texto}</div>}
      </td>
      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', textDecoration: m.dentro ? undefined : 'line-through' }}>
        {textoMontoMovimiento(m, moneda, caja)}
      </td>
      <td aria-label={m.lado === 'haber' ? 'baja lo que le debemos' : 'sube lo que le debemos'} style={{ width: 16 }}>{m.dentro ? signo : ''}</td>
      {conCaja && <td style={{ ...ENVUELVE, fontSize: '0.72rem' }}><EnCaja m={m} /></td>}
    </tr>
  )
}

/** (Proveedores PR 5) La usa también la ficha de /proveedores: mismo estado de cuenta, misma lectura. */
export function EstadoCuentaVista({ cuenta, local, volver }: { cuenta: CuentaFila; local: string; volver: () => void }) {
  const [ec, setEc] = useState<EstadoDeCuenta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    void getEstadoDeCuenta(cuenta.supplier_id, cuenta.location_id || local, cuenta.moneda).then(r => {
      if (!vivo) return
      if (r.ok) setEc(r.data)
      else setError(r.error)
    })
    return () => { vivo = false }
  }, [cuenta, local, vuelta])

  const moneda = cuenta.moneda
  // hallazgo 435: lo que no cuenta de Caja en una cuenta en dólares trae solo sus colones; se leen los montos guardados
  const [montosCaja, setMontosCaja] = useState<Record<string, MontoCaja>>({})
  useEffect(() => {
    const ids = ec ? ec.movimientos.filter(m => necesitaMontoCaja(m, moneda)).map(m => m.id) : []
    if (!ids.length) return
    let vivo = true
    void getMontosCaja(ids).then(r => { if (vivo) setMontosCaja(r) })
    return () => { vivo = false }
  }, [ec, moneda])
  // la columna «En Caja» solo aparece si alguna factura trae su par (servicios): las demás cuentas, igual que antes
  const conCaja = !!ec && ec.movimientos.some(m => parDe(m) !== null)
  const estadoServicio = ec?.cuenta?.estado_servicio ?? cuenta.estado_servicio ?? null
  return (
    <div data-vista="estado-de-cuenta">
      <button type="button" className="vt-range-btn" onClick={volver} style={{ marginBottom: '0.5rem' }}>← Proveedores</button>
      <div style={{ ...ENVUELVE, fontWeight: 600 }}>{titularCuenta(cuenta)}</div>
      {error && (
        <div className="tips-error" role="alert" data-bloque="error-estado" style={{ margin: '0.5rem 0' }}>
          <span>{error}</span><button type="button" onClick={() => { setError(null); setVuelta(n => n + 1) }}>Reintentar</button>
        </div>
      )}
      {!ec && !error && <p style={{ ...GRIS, opacity: 0.7 }}>Cargando…</p>}
      {ec && (
        <>
          {ec.es_servicio && (
            <div data-bloque="servicio-cabecera" style={{ margin: '0.3rem 0 0' }}>
              <div style={GRIS}>Servicio{ec.arranque ? ` · su cuenta arranca el ${fechaLarga(ec.arranque)} (primera marca)` : ''}.</div>
              {estadoServicio && <EstadoServicioTexto e={estadoServicio} />}
            </div>
          )}
          {ec.cuenta && (
            <div className="vt-kpi-grid" style={{ margin: '0.75rem 0' }}>
              <div className="vt-kpi"><div className="vt-kpi-label">Facturado</div><div className="vt-kpi-val">{monto(ec.cuenta.debe, moneda)}</div></div>
              <div className="vt-kpi"><div className="vt-kpi-label">Pagado</div><div className="vt-kpi-val">{monto(ec.cuenta.pagado, moneda)}</div></div>
              <div className="vt-kpi"><div className="vt-kpi-label">Notas de crédito</div><div className="vt-kpi-val">{monto(ec.cuenta.nc_firme + ec.cuenta.nc_duda, moneda)}</div></div>
            </div>
          )}
          <MotivosEnPalabras claves={ec.cuenta?.motivos ?? []} />

          {avisosEstadoDeCuenta(ec.avisos, ec.corte, ec.arranque).map(a => (
            <p key={a.clave} data-aviso={a.clave} style={{ ...ENVUELVE, fontSize: '0.8rem', color: 'var(--c-laca)', margin: '0.4rem 0' }}>⚠ {a.texto}</p>
          ))}
          <CajaAnotado v={moneda === 'CRC' ? ec.caja_anotado : null} moneda={moneda} />
          <LugarCreditosPedidos supplierId={cuenta.supplier_id} local={local} />

          <div className="vt-sl">Por mes</div>
          {ec.meses.length === 0 ? <p style={GRIS}>Sin movimientos desde el corte.</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table data-bloque="meses" style={{ width: '100%', fontSize: '0.78rem', borderCollapse: 'collapse' }}>
                <thead><tr style={{ textAlign: 'right' }}>
                  <th style={{ textAlign: 'left' }}>Mes</th><th>Facturado</th><th>Notas de crédito</th><th>Pagado</th><th>Devoluciones</th>
                  <th>Saldo del mes</th><th>Acumulado</th>
                </tr></thead>
                <tbody>
                  {ec.meses.map(m => (
                    <tr key={m.mes} data-mes={m.mes} style={{ textAlign: 'right' }}>
                      <td style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>{nombreMes(m.mes)}</td>
                      <td>{monto(m.facturado, moneda)}</td><td>{monto(m.nc_firme + m.nc_duda, moneda)}</td><td>{monto(m.pagado, moneda)}</td>
                      <td>{monto(m.devoluciones, moneda)}</td><td>{monto(m.saldo_mes, moneda)}</td><td>{monto(m.neto, moneda)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p style={{ ...GRIS, margin: '0.3rem 0 0' }}>
                Saldo del mes = pagado − facturado − devoluciones. Acumulado = desde el corte, con las notas de crédito. Positivo: el proveedor nos debe.
              </p>
            </div>
          )}

          <div className="vt-sl">Movimientos</div>
          {ec.movimientos.length === 0 ? <p style={GRIS}>Sin movimientos.</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table data-bloque="movimientos" style={{ width: '100%', fontSize: '0.78rem', borderCollapse: 'collapse' }}>
                <thead><tr><th style={{ textAlign: 'left' }}>Fecha</th><th style={{ textAlign: 'left' }}>Qué</th><th style={{ textAlign: 'right' }}>Monto</th><th />
                  {conCaja && <th style={{ textAlign: 'left' }}>En Caja</th>}</tr></thead>
                <tbody>{ec.movimientos.map(m => <MovimientoFila key={`${m.hecho}|${m.id}`} m={m} moneda={moneda} conCaja={conCaja} caja={esFilaDeCaja(m) ? montosCaja[m.id] : null} />)}</tbody>
              </table>
              <p style={{ ...GRIS, margin: '0.3rem 0 0' }}>
                + sube lo que le debemos (facturas) · − lo baja (pagos y notas de crédito). Lo tachado no cuenta y dice por qué.
                {conCaja && ' «En Caja»: qué pasó con el pago de cada factura en Caja → Pendientes. Se muestra; no suma.'}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
