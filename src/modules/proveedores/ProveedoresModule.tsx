/**
 * ProveedoresModule — `/proveedores` (Proveedores PR 5, SPEC-modulo-proveedores §4 y §8 fila 5).
 *
 * Una lista (búsqueda por nombre o cédula; filtros «Solo activos», «No emite FE», «Sin cédula») y una ficha por proveedor
 * con sus secciones: datos, datos de pago, por pagar, cuenta corriente, facturas, cruce e historial. Todo reutiliza lo que
 * ya existe: la cuenta corriente es la de «Proveedores que nos deben» (235, la misma lectura y el mismo saldo), el cruce es
 * `fe_conciliacion` (207), el alta es <AltaProveedor> (245), la edición es la de Caja, la foto y el reenvío del comprobante
 * son los de Caja. Nada de esta pantalla mueve plata: pagar sigue siendo Caja → «Pendientes».
 *
 * Lo primero, «Qué pedir hoy» (310; owner, contador y manager): el cajero, que entra por Caja, no lo ve ni lo carga.
 *
 * Quién ve qué: `datosProveedores.ts` (permisos por rol y recorte de lo de plata a los locales del usuario). El saldo a
 * favor se registra y se aplica con los mismos modales de Caja → «Pendientes» (053: owner y manager).
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import PagosRepetidos from '../cash/PagosRepetidos'
import type { CashMovement, Supplier } from '../../shared/types/database'
import AltaProveedor from '../../shared/AltaProveedor'
import EditarProveedor from './EditarProveedor'
import MarcaFacturaElectronica from './MarcaFacturaElectronica'
import MarcaSinFacturaFisica from './MarcaSinFacturaFisica'
import CuentasReceptor from './CuentasReceptor'
import DiasDePedido from './DiasDePedido'
import { vePedidos } from '../inventario/conteo/quePedirLogica'
import BotonesReenvio from './BotonesReenvio'
import BotonCorreoPago from './BotonCorreoPago'
import { PagoFoto } from '../cash/CashProveedores'
import { deactivateSupplier } from '../../shared/api/cash'
import { listLinkedDocs, type DocumentRow } from '../../shared/api/documents'
import {
  leerAplicaciones, leerBitacoraProveedor, leerCreditos, leerFechasTurnos, leerMisLocales, leerPagosProveedores, leerProveedores,
  type FilaBitacora,
} from '../../shared/api/proveedoresModulo'
import { getSaldosProveedores, getServicios } from '../../shared/api/cuentaCorriente'
import { getConciliacion } from '../../shared/api/feCruce'
import { getLocalesCorreo } from '../../shared/api/locales'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import {
  lineaFichaServicio, titularCuenta, type CuentaFila, type Saldos,
} from '../../shared/fe/cuentaCorriente'
import { ESTADOS, monto, type Conciliacion } from '../../shared/fe/cruce'
import { CajaAnotado, EstadoCuentaVista, MotivosEnPalabras } from '../inventario/InvCuentaCorriente'
import { diaDelMovimiento, saldoCredito } from '../cash/supplierCredits'
import { AplicarCreditoModal, RegistrarCreditoModal } from '../cash/CreditoModals'
import { comprobanteFacturaPagada } from '../cash/comprobanteProveedor'
import { puedeCompartirArchivos } from '../cash/comprobante'
import { fi, todayStr } from '../cash/cashUtils'
import { dateCR } from '../../shared/utils'
import {
  agendaDe, cargarDatosModulo, localDeLectura, pagosDe, permisosProveedores, porPagarDe, porPagarFactura, proveedoresVisibles,
  hayMonto, notaUsdFuera, textoEmiteFe, textoMontoPago, textoPorPagarFila, textoTotalMonedas, totalPagadoMonedas, totalPorPagarMonedas,
  usdFueraDelTotal, type DatosModulo, type FiltrosLista, type PermisosProveedores,
} from './datosProveedores'

const QuePedirHoy = lazy(() => import('./QuePedirHoy'))

const GRIS = { fontSize: '0.78rem', color: 'var(--c-gris)' }
const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }

const fuente = {
  proveedores: leerProveedores, pagos: leerPagosProveedores, creditos: leerCreditos, aplicaciones: leerAplicaciones,
  misLocales: leerMisLocales,
}

export default function ProveedoresModule() {
  const { profile } = useAuth()
  const rol = profile?.role ?? ''
  const permisos = useMemo(() => permisosProveedores(rol), [rol])
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const elegido = params.get('p')

  const [datos, setDatos] = useState<DatosModulo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    cargarDatosModulo(rol, fuente)
      .then(d => { if (vivo) { setDatos(d); setError(null) } })
      .catch(e => { if (vivo) setError(e instanceof Error ? e.message : 'No se pudieron leer los proveedores.') })
    return () => { vivo = false }
  }, [rol, vuelta])
  const recargar = useCallback(() => { setError(null); setVuelta(n => n + 1) }, [])

  const abrir = (id: string | null) => {
    const p = new URLSearchParams(params)
    if (id) p.set('p', id); else p.delete('p')
    setParams(p)
  }

  // «Qué pedir hoy»: `?pedir=` abre el pedido de un proveedor (ocupa la pantalla) y `?local=` dice de qué local
  const pedidos = vePedidos(rol) && !elegido
  const pedir = pedidos ? params.get('pedir') : null
  const irAPedir = useCallback((local: string | null, proveedor: string | null) => {
    setParams(prev => {
      const p = new URLSearchParams(prev)
      if (local) p.set('local', local); else p.delete('local')
      if (proveedor) p.set('pedir', proveedor); else p.delete('pedir')
      return p
    })
    if (proveedor) window.scrollTo?.(0, 0)
  }, [setParams])

  if (!permisos.entra) return null
  return (
    <div className="vt-module" data-modulo="proveedores">
      <div className="vt-module-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.5rem', color: 'var(--c-oro-texto)' }}>商</span>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 600, color: 'var(--c-oro-texto)' }}>Proveedores</div>
            <div style={{ fontSize: '0.6rem', color: 'var(--c-gris-claro)' }}>Satori · datos, pagos y facturas</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          {rol === 'cajero' && (
            <button type="button" className="cash-back-btn" onClick={() => navigate('/caja?vista=proveedores')}>← Caja</button>
          )}
          <button type="button" className="cash-back-btn" onClick={() => navigate('/')}>← Inicio</button>
        </div>
      </div>
      <div className="vt-content" style={{ padding: '1rem 1.5rem' }}>
        {error && (
          <div className="tips-error" role="alert"><span>{error}</span><button type="button" onClick={recargar}>Reintentar</button></div>
        )}
        {pedidos && (
          <Suspense fallback={<section className="qp-hoy"><p style={GRIS}>Cargando…</p></section>}>
            <QuePedirHoy usuario={profile?.id ?? ''} local={params.get('local')} proveedor={pedir} ir={irAPedir} />
          </Suspense>
        )}
        {!datos && !error && !pedir && <p style={{ ...GRIS, opacity: 0.7 }}>Cargando…</p>}
        {pedidos && !pedir && <h2 className="qp-todos">Todos los proveedores</h2>}
        {datos && !pedir && (elegido
          ? <Ficha key={elegido} datos={datos} id={elegido} permisos={permisos} rol={rol} usuario={profile?.id ?? ''}
              volver={() => abrir(null)} recargar={recargar} />
          : <Lista datos={datos} permisos={permisos} rol={rol} abrir={abrir} recargar={recargar} />)}
      </div>
    </div>
  )
}

// ── Lista ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
function Lista({ datos, permisos, rol, abrir, recargar }: {
  datos: DatosModulo; permisos: PermisosProveedores; rol: string; abrir: (id: string) => void; recargar: () => void
}) {
  const [f, setF] = useState<FiltrosLista>({ texto: '', soloActivos: true, noEmiteFe: false, sinCedula: false })
  const [alta, setAlta] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const lista = useMemo(() => proveedoresVisibles(datos, f), [datos, f])
  const hoy = todayStr()
  const chk = (k: 'soloActivos' | 'noEmiteFe' | 'sinCedula', texto: string) => (
    <label style={{ ...GRIS, display: 'inline-flex', gap: 4, alignItems: 'center' }}>
      <input type="checkbox" checked={f[k]} onChange={e => setF(p => ({ ...p, [k]: e.target.checked }))} /> {texto}
    </label>
  )
  return (
    <div data-vista="lista">
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.75rem' }}>
        <input className="cd-filter-input" style={{ flex: '1 1 220px', maxWidth: 360 }} value={f.texto}
          placeholder="Buscar por nombre o cédula…" aria-label="Buscar proveedor"
          onChange={e => setF(p => ({ ...p, texto: e.target.value }))} />
        {chk('soloActivos', 'Solo activos')}
        {permisos.listaIdentidad && chk('noEmiteFe', '«No emite FE»')}
        {permisos.listaIdentidad && chk('sinCedula', 'Sin cédula')}
        {permisos.alta && (
          <button type="button" className="tips-btn-teal" onClick={() => { setAviso(null); setAlta(true) }}>+ Nuevo Proveedor</button>
        )}
      </div>
      {aviso && <div role="status" style={{ fontSize: '0.75rem', color: 'var(--c-musgo)', marginBottom: '0.75rem' }}>✓ {aviso}</div>}
      {alta && (
        <div className="cd-modal-overlay" onClick={() => setAlta(false)}>
          <div className="cd-modal" onClick={e => e.stopPropagation()}>
            <AltaProveedor rol={rol} conDatosPago
              valoresIniciales={{ categoria: 'Pescados y Mariscos', metodoPago: 'Efectivo', moneda: 'CRC', cicloPago: 'Semanal' }}
              onCancelar={() => setAlta(false)}
              onListo={p => { setAlta(false); setAviso(p.aviso ?? `Proveedor listo: ${p.nombre}.`); recargar() }} />
          </div>
        </div>
      )}
      {datos.locales !== '*' && datos.locales.length === 0 && (
        <p style={GRIS}>Tu usuario no tiene local asignado: vas a ver los proveedores, pero no sus pagos ni lo pendiente. Pedile al dueño que te lo asigne.</p>
      )}
      <p style={{ ...GRIS, margin: '0 0 0.5rem' }}>{lista.length === 1 ? '1 proveedor' : `${lista.length} proveedores`}</p>
      {lista.length === 0 ? <p className="tips-empty-text">Sin coincidencias</p> : (
        <div data-bloque="lista-proveedores">
          {lista.map(s => (
            <div key={s.id} role="button" tabIndex={0} data-proveedor={s.id}
              onClick={() => abrir(s.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(s.id) } }}
              style={{ border: '1px solid var(--c-linea)', borderRadius: 8, padding: '0.6rem 0.75rem', marginBottom: '0.5rem', cursor: 'pointer' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span style={{ ...ENVUELVE, fontWeight: 600 }}>{s.name}{!s.is_active && <span style={GRIS}> · desactivado</span>}</span>
                <span style={GRIS}>{s.category ?? '—'}</span>
              </div>
              {permisos.listaIdentidad && (
                <div style={GRIS}>
                  {s.cedula ? `Cédula ${s.cedula}` : 'Sin cédula'} · {textoEmiteFe(s)}
                </div>
              )}
              {permisos.listaPorPagar && (() => {
                // ₡ y $ por separado (decisión del dueño, 19-dic), como Caja → «Pendientes»; sin tipo de cambio
                const t = totalPorPagarMonedas(datos, s.id)
                return <div data-por-pagar={t.crc} data-por-pagar-usd={t.usd}
                  style={{ ...GRIS, color: hayMonto(t) ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>
                  {hayMonto(t) ? `Por pagar ${textoTotalMonedas(t, '')}` : 'Nada por pagar'}
                  {(() => { const n = notaUsdFuera(usdFueraDelTotal(datos, s.id)); return n && <div data-usd-fuera>{n}</div> })()}
                </div>
              })()}
              {(() => {
                const a = agendaDe(datos, s, hoy)
                return a?.nextDue ? <div><ProximoPago a={a} /></div> : null
              })()}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Ficha ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
function Ficha({ datos, id, permisos, rol, usuario, volver, recargar }: {
  datos: DatosModulo; id: string; permisos: PermisosProveedores; rol: string; usuario: string; volver: () => void; recargar: () => void
}) {
  const s = datos.proveedores.find(x => x.id === id) ?? null
  const [editar, setEditar] = useState(false)

  // Local de lectura de saldos, facturas y cruce: owner y contador eligen (Santa Teresa por defecto); manager, el suyo.
  const [locales, setLocales] = useState<{ id: string; name: string }[]>([])
  const [local, setLocal] = useState<string | null>(null)
  const necesitaLocal = permisos.cuentaCorriente || permisos.facturas
  useEffect(() => {
    if (!necesitaLocal) return
    let vivo = true
    getLocalesCorreo().then(ls => {
      if (!vivo) return
      const activos = ls.filter(l => l.is_active !== false && (datos.locales === '*' || datos.locales.includes(l.id)))
      setLocales(activos.map(l => ({ id: l.id, name: l.name })))
      setLocal(localDeLectura(datos, localPorDefecto(activos, null, l => ({ id: l.id, nombre: l.name, activo: l.is_active }))))
    }).catch(() => { if (vivo) setLocal(localDeLectura(datos, null)) })
    return () => { vivo = false }
  }, [necesitaLocal, datos])

  if (!s) return (
    <div data-vista="ficha-no-encontrada">
      <button type="button" className="vt-range-btn" onClick={volver} style={{ marginBottom: '0.5rem' }}>← Proveedores</button>
      <p role="alert" style={{ fontSize: '0.85rem' }}>No se encontró ese proveedor.</p>
    </div>
  )

  const desactivar = async () => {
    if (!window.confirm('¿Desactivar este proveedor? Sus pagos y facturas quedan igual.')) return
    try { await deactivateSupplier(s.id); recargar() } catch (e) { window.alert(e instanceof Error ? e.message : 'No se pudo desactivar') }
  }

  return (
    <div data-vista="ficha" data-proveedor={s.id}>
      <button type="button" className="vt-range-btn" onClick={volver} style={{ marginBottom: '0.5rem' }}>← Proveedores</button>
      <h2 style={{ ...ENVUELVE, margin: '0.25rem 0' }}>{s.name}{!s.is_active && <span style={GRIS}> · desactivado</span>}</h2>
      {/* (14-dic) Posible pago repetido de este proveedor (mig 266); «Es otro pago» lo saca de la lista. */}
      <PagosRepetidos rol={rol} supplierId={s.id} />
      {locales.length > 1 && (
        <label style={{ ...GRIS, display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0.5rem 0' }}>
          Local
          <select data-selector="local" value={local ?? ''} onChange={e => setLocal(e.target.value)}>
            {locales.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}

      <Seccion titulo="Datos" id="datos">
        {(s.aliases ?? []).length > 0 && <Dato k="Alias" v={(s.aliases ?? []).join(', ')} />}
        <Dato k="Categoría" v={s.category ?? '—'} />
        <Dato k="Contacto / notas" v={s.contact || '—'} />
        <div data-bloque="identidad" style={permisos.editarIdentidad ? undefined : { color: 'var(--c-gris)' }}>
          <Dato k="Cédula" v={s.cedula ?? 'Sin cédula'} />
          {s.razon_social && <Dato k="Razón social" v={s.razon_social} />}
        </div>
        {permisos.emiteFe && <Dato k="Factura electrónica" v={textoEmiteFe(s)} />}
        {permisos.emiteFe && s.emite_fe === 'no' && s.sin_fe_motivo && <Dato k="Motivo" v={s.sin_fe_motivo} />}
        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
          {permisos.editar && <button type="button" className="tips-btn-ghost" onClick={() => setEditar(true)}>✏ Editar</button>}
          {permisos.desactivar && s.is_active && (
            <button type="button" className="tips-btn-ghost" style={{ color: 'var(--c-laca)' }} onClick={() => void desactivar()}>Desactivar</button>
          )}
        </div>
      </Seccion>
      {editar && (
        <EditarProveedor proveedor={s} rol={rol}
          onCerrar={() => setEditar(false)} onGuardado={() => { setEditar(false); recargar() }} />
      )}

      <Seccion titulo="Datos de pago" id="datos-pago">
        <div data-solo-lectura={!permisos.editarPago} style={permisos.editarPago ? undefined : { color: 'var(--c-gris)' }}>
          <Dato k="Método de pago" v={s.metodo_pago ?? '—'} />
          <Dato k="Moneda" v={s.moneda ?? '—'} />
          <Dato k="Ciclo de compra" v={s.ciclo_pago ?? '—'} />
          <Dato k="Cuenta IBAN" v={s.cuenta_iban || '—'} />
          <Dato k="Correo (comprobante)" v={s.email || '—'} />
          <Dato k="WhatsApp" v={s.whatsapp || '—'} />
          <Dato k="Avisar pagos" v={s.notificar_pago === 'email' ? 'Por correo' : 'No'} />
        </div>
        {!permisos.editarPago && <p style={GRIS}>🔒 Los datos de pago, la cédula y la razón social los cambian el dueño o el contador.</p>}
        {/* (16-dic, mig 272) servicios sin factura física: la FE genera su pendiente en Caja */}
        <MarcaFacturaElectronica key={s.id} supplierId={s.id} rol={rol} />
        {/* (22-dic, mig 308) proveedor sin factura en papel: Facturas sueltas espera el pago, no la foto */}
        <MarcaSinFacturaFisica key={`sp-${s.id}`} supplierId={s.id} rol={rol} />
        {permisos.cuentaCorriente && local && <CuentaDelServicio key={`cs-${s.id}-${local}`} supplierId={s.id} local={local} />}
        {/* (mig 275) proveedor que factura a varias cuentas del receptor: pendiente / otra empresa / normal por cuenta */}
        <CuentasReceptor key={`cr-${s.id}`} supplierId={s.id} rol={rol} />
      </Seccion>

      {/* (mig 310) días de pedido y demora: con días, el proveedor sale en «Qué pedir». Owner, contador y manager de su local */}
      {permisos.facturas && local && s.is_active && (
        <Seccion titulo="Pedidos" id="pedidos"><DiasDePedido key={`dp-${s.id}-${local}`} supplierId={s.id} local={local} /></Seccion>
      )}
      {permisos.historialPagos && <Agenda datos={datos} s={s} />}
      {permisos.porPagar && <PorPagar datos={datos} s={s} permisos={permisos} recargar={recargar} />}
      {permisos.cuentaCorriente && local && <CuentaCorrienteFicha key={`cc-${local}`} s={s} local={local} />}
      {(permisos.facturas || permisos.cruce) && local && <FacturasYCruce key={`fe-${local}`} s={s} local={local} permisos={permisos} />}
      {permisos.historialPagos && <HistorialPagos datos={datos} s={s} usuario={usuario} recargar={recargar} />}
      {permisos.bitacora && <Bitacora s={s} />}
    </div>
  )
}

// ── Agenda (la de la lista vieja de Caja → Proveedores): último pago, próximo pago según el ciclo, total pagado ─────────
function ProximoPago({ a, titulo = true }: { a: NonNullable<ReturnType<typeof agendaDe>>; titulo?: boolean }) {
  const avisa = a.isOverdue || a.isDueSoon
  return (
    <span data-proximo-pago={a.nextDue} style={{ ...GRIS, fontWeight: 600, color: avisa ? 'var(--c-oro-texto)' : 'var(--c-teal)' }}>
      {titulo ? `Próximo pago ${a.nextDue}` : a.nextDue}
      {a.isOverdue && ` (hace ${Math.abs(a.daysUntil!)}d)`}
      {a.isDueSoon && !a.isOverdue && a.daysUntil === 0 && ' (hoy)'}
      {a.isDueSoon && !a.isOverdue && a.daysUntil! > 0 && ` (en ${a.daysUntil}d)`}
    </span>
  )
}
function Agenda({ datos, s }: { datos: DatosModulo; s: Supplier }) {
  const a = agendaDe(datos, s, todayStr())
  const pagado = totalPagadoMonedas(datos, s.id)   // ₡ = a.totalPaid; $ aparte (decisión del dueño, 19-dic)
  if (!a) return null
  return (
    <Seccion titulo="Agenda de pagos" id="agenda">
      <Dato k="Último pago" v={a.lastPay ?? 'Sin registros'} />
      {a.nextDue
        ? <div className="cd-prov-stat"><span>Próximo pago</span><ProximoPago a={a} titulo={false} /></div>
        : <Dato k="Próximo pago" v={a.esPuntual ? 'Compra puntual, sin ciclo' : '—'} />}
      {hayMonto(pagado) && <Dato k="Total pagado" v={textoTotalMonedas(pagado, '')} />}
    </Seccion>
  )
}

function Seccion({ titulo, id, children }: { titulo: string; id: string; children: React.ReactNode }) {
  return (
    <section data-seccion={id} className="cd-prov-card" style={{ padding: '0.75rem 1rem', margin: '0.75rem 0' }}>
      <div className="vt-sl" style={{ marginTop: 0 }}>{titulo}</div>
      {children}
    </section>
  )
}
function Dato({ k, v }: { k: string; v: string }) {
  return <div className="cd-prov-stat"><span>{k}</span><span style={ENVUELVE}>{v}</span></div>
}

// ── Por pagar y saldo a favor (todos los que entran; manager y cajero, de sus locales) ─────────────────────────────────
function PorPagar({ datos, s, permisos, recargar }: { datos: DatosModulo; s: Supplier; permisos: PermisosProveedores; recargar: () => void }) {
  const pend = porPagarDe(datos, s.id)
  const notaFuera = notaUsdFuera(usdFueraDelTotal(datos, s.id))   // dólares de facturas con saldo a favor aplicado
  const total = totalPorPagarMonedas(datos, s.id)   // ₡ = residuales (= Caja → «Pendientes»); $ aparte, lo que se ve en las filas
  const favor = permisos.saldoAFavor
    ? datos.creditos.filter(c => c.supplier_id === s.id).reduce((a, c) => a + saldoCredito(c, datos.aplicaciones), 0)
    : 0
  const [modal, setModal] = useState<'registrar' | 'aplicar' | null>(null)
  const [turnos, setTurnos] = useState<Map<string, { session_date: string }>>(new Map())
  useEffect(() => {
    if (!permisos.saldoAFavorEscribe) return
    let vivo = true
    void leerFechasTurnos().then(t => { if (vivo) setTurnos(new Map(t.map(x => [x.id, { session_date: x.session_date }]))) })
    return () => { vivo = false }
  }, [permisos.saldoAFavorEscribe])
  const fechaMov = useCallback((m: CashMovement) => diaDelMovimiento(m, turnos), [turnos])
  const cerrar = () => setModal(null)
  const listo = () => { setModal(null); recargar() }
  return (
    <Seccion titulo="Por pagar" id="por-pagar">
      {pend.length === 0 ? <p style={GRIS}>Nada pendiente de pago.</p> : (
        <>
          {pend.map(m => {
            const falta = porPagarFactura(datos, m)
            const aplicado = (Number(m.amount_crc) || 0) - falta
            return (
              <div key={m.id} className="cd-prov-stat" data-pendiente={m.id} data-residual={falta}>
                <span>
                  {dateCR(m.created_at)} · {m.description || 'Factura'}
                  {aplicado > 0 && <span data-nota-aplicado style={GRIS}> · factura {textoMontoPago(m.amount_usd, m.amount_crc)}, saldo a favor aplicado {fi(aplicado)}</span>}
                </span>
                {/* hallazgo 435: un pendiente en dólares se veía «₡0»; con saldo a favor aplicado, solo lo que falta. La suma no cambia */}
                <span data-monto-fila>{textoPorPagarFila(m.amount_usd, m.amount_crc, falta)}</span>
              </div>
            )
          })}
          <div className="cd-prov-deuda" data-total-por-pagar={total.crc} data-total-por-pagar-usd={total.usd}><div className="cd-prov-deuda-label">Pendiente de pago</div><div className="cd-prov-deuda-val">{textoTotalMonedas(total, fi(0))}</div></div>
          {notaFuera && <p data-usd-fuera style={{ ...GRIS, margin: '0.25rem 0 0' }}>{notaFuera}</p>}
        </>
      )}
      {permisos.saldoAFavor && (
        <div data-bloque="saldo-a-favor" style={{ marginTop: '0.5rem' }}>
          <p data-saldo-favor={favor} style={{ ...GRIS, color: favor > 0 ? 'var(--c-teal)' : 'var(--c-gris)', margin: 0 }}>
            💳 Saldo a favor anotado en Caja: {fi(favor)}
          </p>
          {permisos.saldoAFavorEscribe && (
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
              <button type="button" className="tips-btn-ghost" onClick={() => setModal('registrar')}>+ Registrar saldo a favor</button>
              {favor > 0 && pend.length > 0 && (
                <button type="button" className="tips-btn-ghost" onClick={() => setModal('aplicar')}>Aplicar saldo a favor</button>
              )}
            </div>
          )}
        </div>
      )}
      {modal === 'registrar' && <RegistrarCreditoModal supplier={s} movements={datos.pagos} onDone={listo} onClose={cerrar} />}
      {modal === 'aplicar' && (
        <AplicarCreditoModal supplier={s} credits={datos.creditos} applications={datos.aplicaciones} pendientes={pend}
          fechaMovimiento={fechaMov} onDone={listo} onClose={cerrar} />
      )}
      <p style={GRIS}>Se paga desde Caja → «Pendientes», como siempre.</p>
    </Seccion>
  )
}

// ── (276, fase 2; spec §3.2) Debajo de la marca: «Cuenta del servicio: …» con enlace a la sección (owner y contador) ──
export function CuentaDelServicio({ supplierId, local }: { supplierId: string; local: string }) {
  const [lineas, setLineas] = useState<string[] | null>(null)
  useEffect(() => {
    let vivo = true
    void (async () => {
      const r = await getServicios(local)
      if (!vivo || !r.ok) return
      // todas sus cuentas de servicio en el local (₡ y $ por separado), no solo la primera
      const filas = r.data.marcados.filter(x => x.supplier_id === supplierId)
      const sin = r.data.sin_cuenta.some(x => x.supplier_id === supplierId)
      if (filas.length === 0 && !sin) return   // no es servicio: nada
      if (filas.length === 0) { setLineas([lineaFichaServicio(null, null)]); return }
      // (286) montos y fechas con las facturas que trae cc_servicios: ninguna lectura más por cuenta
      if (vivo) setLineas(filas.map(f => lineaFichaServicio(f, f.estado_servicio === 'a_revisar' || f.estado_servicio === 'confiable' ? null : f.resumen,
                                                            filas.length > 1)))
    })()
    return () => { vivo = false }
  }, [supplierId, local])
  if (!lineas) return null
  return (
    <div data-bloque="cuenta-del-servicio" style={{ ...ENVUELVE, fontSize: '0.85rem', margin: '0.5rem 0 0' }}>
      {lineas.map(l => <div key={l} data-linea-servicio>{l}</div>)}
      <Link to="/inventario?vista=cruce&cc=servicios">Ver en «Proveedores que nos deben» →</Link>
    </div>
  )
}

// ── Cuenta corriente (owner y contador): la MISMA lectura que «Proveedores que nos deben» ─────────────────────────────
export function CuentaCorrienteFicha({ s, local }: { s: Supplier; local: string }) {
  const [saldos, setSaldos] = useState<Saldos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ver, setVer] = useState(false)
  useEffect(() => {
    let vivo = true
    void getSaldosProveedores(local).then(r => { if (!vivo) return; if (r.ok) setSaldos(r.data); else setError(r.error) })
    return () => { vivo = false }
  }, [local])
  const filas: CuentaFila[] = (saldos?.cuentas ?? []).filter(c => c.supplier_id === s.id)
  return (
    <Seccion titulo="Cuenta corriente" id="cuenta-corriente">
      {error && <div className="tips-error" role="alert"><span>{error}</span></div>}
      {!saldos && !error && <p style={{ ...GRIS, opacity: 0.7 }}>Cargando…</p>}
      {saldos && (s.cedula ? (
        filas.length === 0
          ? <p data-saldo="ninguno" style={GRIS}>No nos debe en este local: la cuenta está al día o le debemos nosotros.</p>
          : filas.map(c => (
              <div key={`${c.location_id}|${c.moneda}`} data-cuenta={c.supplier_id} data-estado={c.estado}>
                <div data-saldo={c.saldo} style={{ ...ENVUELVE, fontWeight: 600 }}>{titularCuenta(c)}</div>
                <MotivosEnPalabras claves={c.motivos} />
                <CajaAnotado v={c.caja_anotado} moneda={c.moneda} />
                {!ver && <button type="button" className="vt-range-btn" onClick={() => setVer(true)} style={{ marginTop: '0.4rem' }}>Ver estado de cuenta</button>}
                {ver && <EstadoCuentaVista cuenta={c} local={local} volver={() => setVer(false)} />}
              </div>
            ))
      ) : <p style={GRIS}>Sin cédula no hay cuenta corriente: cargá la cédula para que sus facturas cuenten.</p>)}
    </Seccion>
  )
}

// ── Facturas y cruce (owner, contador, manager de su local) ───────────────────────────────────────────────────────────
function FacturasYCruce({ s, local, permisos }: { s: Supplier; local: string; permisos: PermisosProveedores }) {
  const [c, setC] = useState<Conciliacion | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void getConciliacion(local, 120).then(r => { if (!vivo) return; if (r.ok) setC(r.data); else setError(r.error) })
    return () => { vivo = false }
  }, [local])
  const esDe = (supplierId: string | null, cedula: string | null) => supplierId === s.id || (!!s.cedula && cedula === s.cedula)
  const fes = (c?.comprobantes ?? []).filter(x => esDe(x.supplier_id, x.emisor_cedula))
    .sort((a, b) => (b.fecha_emision ?? '').localeCompare(a.fecha_emision ?? ''))
  // Una recepción con proveedor del pago es de ESE proveedor (dueño 12-dic): la cédula leída en la foto no la cambia de dueño
  const recs = (c?.recepciones ?? []).filter(x => (x.supplier_id ? x.supplier_id === s.id : esDe(null, x.cedula)))
    .sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? ''))
  const cargando = !c && !error && <p style={{ ...GRIS, opacity: 0.7 }}>Cargando…</p>
  const err = error && <div className="tips-error" role="alert"><span>{error}</span></div>
  return (
    <>
      {permisos.facturas && (
        <Seccion titulo="Facturas electrónicas (últimos 120 días)" id="facturas">
          {err}{cargando}
          {c && (fes.length === 0 ? <p style={GRIS}>Sin facturas electrónicas en este local.</p> : fes.map(x => (
            <div key={x.id} className="cd-prov-stat" data-fe={x.id}>
              <span style={ENVUELVE}>{x.fecha_emision ? dateCR(x.fecha_emision) : '—'} · {x.tipo}{x.consecutivo ? ` ${x.consecutivo}` : ''}</span>
              <span>{monto(x.total, x.moneda)}</span>
            </div>
          )))}
        </Seccion>
      )}
      {permisos.cruce && (
        <Seccion titulo="Cruce (foto ↔ factura)" id="cruce">
          {err}{cargando}
          {c && (recs.length === 0 ? <p style={GRIS}>Sin fotos de facturas en este local.</p> : recs.map(r => (
            <div key={`${r.document_id}|${r.indice}`} className="cd-prov-stat" data-recepcion={r.document_id}>
              <span style={ENVUELVE}>{r.fecha ?? '—'}{r.numero ? ` · N.º ${r.numero}` : ''} · {ESTADOS[r.estado]?.texto ?? 'Para revisar'}</span>
              <span>{monto(r.total, r.moneda)}</span>
            </div>
          )))}
          <p style={GRIS}>Para resolver un cruce: Inventario → «🔗 Cruce de compras».</p>
        </Seccion>
      )}
    </>
  )
}

// ── Historial de pagos (todos los roles que entran; manager y cajero, de sus locales): foto y reenvío, igual que en Caja ─
function HistorialPagos({ datos, s, usuario, recargar }: { datos: DatosModulo; s: Supplier; usuario: string; recargar: () => void }) {
  const pagos = useMemo(() => pagosDe(datos, s.id).slice(0, 30), [datos, s.id])
  const [docMap, setDocMap] = useState<Record<string, DocumentRow>>({})
  const [turnos, setTurnos] = useState<Map<string, string>>(new Map())
  const recargarDocs = useCallback(() => {
    listLinkedDocs().then(ds => {
      const m: Record<string, DocumentRow> = {}
      for (const d of ds) if (d.linked_movement_id) m[d.linked_movement_id] = d
      setDocMap(m)
    }).catch(() => {})
  }, [])
  useEffect(() => { recargarDocs() }, [recargarDocs])
  useEffect(() => { void leerFechasTurnos().then(t => setTurnos(new Map(t.map(x => [x.id, x.session_date])))) }, [])
  const compartir = useMemo(() => puedeCompartirArchivos(), [])
  const fecha = (m: { session_id: string | null; created_at: string }) => turnos.get(m.session_id ?? '') ?? dateCR(m.created_at)
  return (
    <Seccion titulo="Historial de pagos" id="historial-pagos">
      {pagos.length === 0 ? <p style={GRIS}>Sin pagos registrados.</p> : pagos.map(m => (
        <div key={m.id} data-pago={m.id} style={{ padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.75rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ color: 'var(--c-gris)' }}>{dateCR(m.created_at)}{m.method && m.method !== 'Efectivo' ? ` · ${m.method}` : ''}</span>
            <span data-monto-fila style={{ fontWeight: 600, color: 'var(--c-teal)' }}>{textoMontoPago(m.amount_usd, m.amount_crc)}</span>
          </div>
          {s.notificar_pago === 'email' && (
            <div style={{ marginTop: 3, fontSize: '0.62rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {m.proveedor_notificado_at
                ? <span style={{ color: 'var(--c-teal)' }}>📧 Comprobante enviado · {m.proveedor_notificado_at.slice(0, 10)}</span>
                : <span style={{ color: 'var(--c-oro-texto)' }}>📧 No enviado</span>}
              <BotonCorreoPago id={m.id} avisado={!!m.proveedor_notificado_at} alTerminar={recargar} />
            </div>
          )}
          <div style={{ marginTop: 3, fontSize: '0.62rem', display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--c-gris)' }}>Comprobante:</span>
            <BotonesReenvio whatsapp={s.whatsapp} puedeCompartir={compartir} etiqueta="el comprobante del pago"
              data={() => comprobanteFacturaPagada(m, fecha(m), s.name, datos.aplicaciones)} />
          </div>
          <div style={{ marginTop: 2 }}>
            <PagoFoto movement={m} doc={docMap[m.id] ?? null} createdBy={usuario}
              onAdded={d => { setDocMap(prev => ({ ...prev, [m.id]: d })); recargarDocs() }} onRefresh={recargar} />
          </div>
        </div>
      ))}
    </Seccion>
  )
}

// ── Historial de cambios (owner y contador; bitácora 215) ─────────────────────────────────────────────────────────────
const COLUMNA: Record<string, string> = {
  name: 'Nombre', aliases: 'Alias', cuenta_iban: 'Cuenta IBAN', metodo_pago: 'Método de pago', moneda: 'Moneda', ciclo_pago: 'Ciclo',
  email: 'Correo', whatsapp: 'WhatsApp', notificar_pago: 'Avisar pagos', is_active: 'Activo', cedula: 'Cédula', razon_social: 'Razón social',
  proveedor: 'Proveedor', emite_fe: 'Factura electrónica', sin_factura_fisica: 'Se paga sin factura física',
}
function Bitacora({ s }: { s: Supplier }) {
  const [filas, setFilas] = useState<FilaBitacora[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    leerBitacoraProveedor(s.id).then(f => { if (vivo) setFilas(f) }).catch(e => { if (vivo) setError(e instanceof Error ? e.message : 'Error') })
    return () => { vivo = false }
  }, [s.id])
  return (
    <Seccion titulo="Historial de cambios" id="historial-cambios">
      {error && <p style={GRIS}>{error}</p>}
      {!filas && !error && <p style={{ ...GRIS, opacity: 0.7 }}>Cargando…</p>}
      {filas && (filas.length === 0 ? <p style={GRIS}>Sin cambios anotados.</p> : filas.map(f => (
        <div key={f.id} style={{ ...ENVUELVE, fontSize: '0.75rem', padding: '0.2rem 0', borderBottom: '1px solid var(--c-linea)' }}>
          <span style={{ color: 'var(--c-gris)' }}>{dateCR(f.en)} · {f.rol ?? '—'}</span>{' '}
          {f.accion === 'alta' ? 'Alta' : f.accion === 'baja' ? 'Baja' : 'Cambio'} · {COLUMNA[f.columna] ?? f.columna}
          {f.accion === 'cambio' && `: ${f.antes ?? '—'} → ${f.despues ?? '—'}`}
        </div>
      )))}
    </Seccion>
  )
}
