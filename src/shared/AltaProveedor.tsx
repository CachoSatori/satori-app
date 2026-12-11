// Proveedores PR 3 (SPEC-modulo-proveedores §4.3 y §4.7): EL alta de proveedor. Un solo componente para los cuatro
// caminos que antes creaban proveedores con un nombre suelto: Caja → Proveedores «+ Nuevo», el alta rápida de Caja
// Diaria, «➕ Agregar factura / movimiento» y la Bandeja. Todo va por `proveedor_alta` (mig 245): la base exige la
// identidad (cédula, o «No emite FE» con motivo), devuelve el existente por cédula y valida el rol.
//
// Paso 1 «¿Quién es?»: un cuadro «Cédula o nombre» → «Ya es proveedor · Usar este» · «De las facturas que ya recibimos ·
// Elegir» · (desactivado: «lo reactiva el dueño») · con una cédula completa, «Seguir con esta cédula». Abajo, «No emite
// factura electrónica». Paso 2 «Confirmá los datos». Paso «En Hacienda» (PR 2): con una cédula completa de 9 a 12 dígitos que
// nadie tiene, consulta la Edge `proveedor-consulta-cedula`; detrás de HACIENDA_ACTIVO (apagado hasta que la Edge esté en prod).
// Pagar a un proveedor que ya existe nunca pasa por acá: el selector de cada pantalla no cambia.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Supplier } from './types/database'
import { altaProveedor, buscarProveedor, consultarCedula, getProveedor } from './api/proveedores'
import {
  HACIENDA_ACTIVO, MOTIVOS_SIN_FE, agruparBusqueda, cedulaCompleta, cedulaNorm, cedulaParaHacienda, motivoSinFe, pareceCedula,
  sinFeQuedaPorConfirmar, textoCedula, textoFacturas, type ConsultaCedula, type MotivoSinFe, type ResultadoBusqueda,
} from './utils/altaProveedor'
import { CATEGORIAS_PROV, METODOS_PAGO_PROVEEDOR } from '../modules/cash/cashUtils'
import { puedeCambiarDatosPago } from './utils/proveedorDatosPago'

export interface ProveedorListo {
  supplierId: string
  nombre: string
  accion: 'creado' | 'existente'
  supplier: Supplier | null
  /** Aviso corto para mostrar al lado del selector (p. ej. «Ya existía…»). */
  aviso: string | null
}

interface Props {
  rol: string | null | undefined
  /** Cédula de la foto (o lo escrito): el cuadro llega precargado y la búsqueda ya hecha. */
  textoInicial?: string
  /** Nombre comercial leído (foto) o escrito: precarga el nombre de fantasía en el paso 2. */
  nombreSugerido?: string
  /** La foto ya guardada como documento (Bandeja): la base corrige la cédula con la FE enlazada. */
  documentoId?: string | null
  valoresIniciales?: { categoria?: string; metodoPago?: string; moneda?: string; cicloPago?: string }
  /** Muestra cuenta, correo, WhatsApp y aviso (solo el dueño los carga; 215). */
  conDatosPago?: boolean
  onListo: (p: ProveedorListo) => void
  onCancelar: () => void
  /** Paso «En Hacienda». Por defecto, HACIENDA_ACTIVO (las pruebas lo prenden acá). */
  haciendaActivo?: boolean
}

type Paso = 'buscar' | 'confirmar' | 'sinfe'
interface Elegido { cedula: string; razonSocial: string | null; nombre: string }

const chico: React.CSSProperties = { fontSize: '0.7rem', color: 'var(--c-gris)' }
const titulo: React.CSSProperties = { fontSize: '0.7rem', fontWeight: 700, color: 'var(--c-tinta)', margin: '0.6rem 0 0.25rem' }
const fila: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '0.4rem 0.5rem',
  border: '1px solid var(--c-linea)', borderRadius: 4, marginBottom: 4,
}

export default function AltaProveedor({
  rol, textoInicial = '', nombreSugerido = '', documentoId = null, valoresIniciales, conDatosPago = false, onListo, onCancelar,
  haciendaActivo = HACIENDA_ACTIVO,
}: Props) {
  const [paso, setPaso] = useState<Paso>('buscar')
  const [texto, setTexto] = useState(textoInicial)
  const [filas, setFilas] = useState<ResultadoBusqueda[]>([])
  const [buscando, setBuscando] = useState(false)
  const [errBusqueda, setErrBusqueda] = useState<string | null>(null)
  // Texto cuya búsqueda ya volvió: «En Hacienda» espera a que la base diga que nadie tiene la cédula.
  const [buscadoPara, setBuscadoPara] = useState<string | null>(null)
  const [elegido, setElegido] = useState<Elegido | null>(null)
  const [desactivado, setDesactivado] = useState<string | null>(null)

  // datos del paso 2 / «no emite FE»
  const [nombre, setNombre] = useState('')
  const [razonManual, setRazonManual] = useState('')
  const [categoria, setCategoria] = useState(valoresIniciales?.categoria ?? 'Otros')
  const [moneda, setMoneda] = useState(valoresIniciales?.moneda ?? 'CRC')
  const [ciclo, setCiclo] = useState(valoresIniciales?.cicloPago ?? 'Semanal')
  const [metodo, setMetodo] = useState(valoresIniciales?.metodoPago ?? 'Efectivo')
  const [iban, setIban] = useState('')
  const [email, setEmail] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [notificar, setNotificar] = useState('no')
  const [motivo, setMotivo] = useState<MotivoSinFe | ''>('')
  const [nota, setNota] = useState('')
  const [cedulaOpcional, setCedulaOpcional] = useState('')

  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const datosPago = conDatosPago && puedeCambiarDatosPago(rol)

  // Búsqueda en vivo (al dejar de escribir). La última respuesta gana. Con menos de 2 letras (o 3 dígitos) no se busca.
  const pedido = useRef(0)
  const tBusqueda = texto.trim()
  const corto = pareceCedula(tBusqueda) ? cedulaNorm(tBusqueda).length < 3 : tBusqueda.length < 2
  useEffect(() => {
    if (paso !== 'buscar' || corto) { pedido.current++; return }
    const n = ++pedido.current
    const h = setTimeout(() => {
      setBuscando(true)
      buscarProveedor(tBusqueda)
        .then(r => { if (n === pedido.current) { setFilas(r); setErrBusqueda(null); setBuscadoPara(tBusqueda) } })
        .catch(e => { if (n === pedido.current) { setFilas([]); setErrBusqueda(e instanceof Error ? e.message : 'No se pudo buscar.') } })
        .finally(() => { if (n === pedido.current) setBuscando(false) })
    }, textoInicial && tBusqueda === textoInicial.trim() ? 0 : 300)
    return () => clearTimeout(h)
  }, [tBusqueda, corto, paso, textoInicial])

  const g = useMemo(() => agruparBusqueda(corto ? [] : filas, haciendaActivo), [filas, corto, haciendaActivo])
  const esCedula = pareceCedula(texto)
  const cedTexto = cedulaNorm(texto)
  // Con una cédula completa que nadie tiene (ni proveedor activo ni emisor), se puede seguir con ella.
  const cedulaLibre = esCedula && cedulaCompleta(texto)
    && !g.proveedores.some(f => cedulaNorm(f.cedula) === cedTexto) && !g.emisores.some(f => cedulaNorm(f.cedula) === cedTexto)
    && !g.desactivados.some(f => cedulaNorm(f.cedula) === cedTexto)

  // «En Hacienda»: solo con la búsqueda terminada, cédula de 9 a 12 dígitos que nadie tiene y sin fila de la caché.
  // Una consulta por cédula (la Edge tiene su tope y su caché); la última cédula gana.
  const [hacRes, setHacRes] = useState<Record<string, ConsultaCedula>>({})
  const hacPedidas = useRef(new Set<string>())
  const consultar = haciendaActivo && paso === 'buscar' && cedulaLibre && !buscando && !errBusqueda && buscadoPara === tBusqueda
    && cedulaParaHacienda(texto) && !g.hacienda.some(f => cedulaNorm(f.cedula) === cedTexto)
  useEffect(() => {
    if (!consultar || hacPedidas.current.has(cedTexto)) return
    const ced = cedTexto
    hacPedidas.current.add(ced)
    void consultarCedula(ced).then(r => setHacRes(m => ({ ...m, [ced]: r })))
  }, [consultar, cedTexto])
  const hacAhora = consultar ? { cedula: cedTexto, r: hacRes[cedTexto] ?? null } : null
  const hacOk = hacAhora?.r?.estado === 'ok' && hacAhora.r.nombre ? hacAhora.r : null
  const esPropia = hacAhora?.r?.estado === 'propia'

  const terminar = async (supplierId: string, nombreFinal: string, accion: 'creado' | 'existente', aviso: string | null) => {
    const supplier = await getProveedor(supplierId).catch(() => null)
    onListo({ supplierId, nombre: supplier?.name ?? nombreFinal, accion, supplier, aviso })
  }

  const usarExistente = (f: ResultadoBusqueda) => {
    if (!f.supplier_id) return
    void terminar(f.supplier_id, f.nombre, 'existente', null)
  }

  const irAConfirmar = (e: Elegido) => {
    setElegido(e); setNombre(e.nombre || (!pareceCedula(nombreSugerido) ? nombreSugerido : '')); setRazonManual('')
    setErr(null); setDesactivado(null); setPaso('confirmar')
  }

  const irASinFe = () => {
    setNombre(!esCedula && texto.trim() ? texto.trim() : nombreSugerido)
    setCedulaOpcional(esCedula ? cedTexto : '')
    setErr(null); setDesactivado(null); setPaso('sinfe')
  }

  const crear = async () => {
    if (guardando) return
    setErr(null); setDesactivado(null)
    const sinFe = paso === 'sinfe'
    const motivoFinal = sinFe ? motivoSinFe(motivo, nota) : null
    if (sinFe && !nombre.trim()) { setErr('Escribí el nombre del proveedor.'); return }
    if (sinFe && !motivoFinal) { setErr(motivo === 'Otro' ? 'Escribí una nota corta para «Otro».' : 'Elegí el motivo.'); return }
    if (sinFe && cedulaOpcional.trim() && !cedulaCompleta(cedulaOpcional)) { setErr('La cédula lleva de 9 a 20 letras o números (o dejala vacía).'); return }
    if (!sinFe && !elegido) return
    if (!sinFe && !elegido!.razonSocial && !nombre.trim() && !razonManual.trim()) { setErr('Escribí el nombre del proveedor.'); return }
    setGuardando(true)
    try {
      const r = await altaProveedor({
        cedula: sinFe ? (cedulaNorm(cedulaOpcional) || null) : elegido!.cedula,
        emiteFe: sinFe ? 'no' : 'si',
        nombre: nombre.trim(),
        razonSocial: sinFe ? null : (elegido!.razonSocial ? null : razonManual.trim() || null),
        categoria, moneda, cicloPago: ciclo, metodoPago: metodo,
        sinFeMotivo: motivoFinal,
        ...(datosPago ? { cuentaIban: iban, email, whatsapp, notificarPago: email.trim() ? notificar : 'no' } : {}),
        documentoId,
      })
      if (r.accion === 'ya_existe_desactivado') {
        setDesactivado(r.nombre)
        return
      }
      const avisos: string[] = []
      if (r.accion === 'existente') avisos.push(`Ya existía: se usa «${r.nombre}».`)
      if (r.cedula_corregida_por_fe) avisos.push('La cédula se tomó de la factura electrónica.')
      if (r.sin_fe_por_confirmar) avisos.push('«No emite FE» queda por confirmar por el dueño.')
      await terminar(r.supplier_id, r.nombre, r.accion, avisos.length ? avisos.join(' ') : null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo crear el proveedor.')
    } finally {
      setGuardando(false)
    }
  }

  const datos = (
    <div className="cash-form-grid">
      <div className="tips-field">
        <div className="tips-field-label">Categoría</div>
        <select className="tips-input-dark" aria-label="Categoría" value={categoria} onChange={e => setCategoria(e.target.value)}>
          {CATEGORIAS_PROV.map(c => <option key={c}>{c}</option>)}
        </select>
      </div>
      <div className="tips-field">
        <div className="tips-field-label">Moneda</div>
        <select className="tips-input-dark" aria-label="Moneda" value={moneda} onChange={e => setMoneda(e.target.value)}>
          <option value="CRC">₡ Colones (CRC)</option>
          <option value="USD">$ Dólares (USD)</option>
          <option value="Ambas">Ambas</option>
        </select>
      </div>
      <div className="tips-field">
        <div className="tips-field-label">Ciclo de compra</div>
        <select className="tips-input-dark" aria-label="Ciclo de compra" value={ciclo} onChange={e => setCiclo(e.target.value)}>
          {['Diario', 'Semanal', 'Quincenal', 'Mensual', 'Puntual'].map(c => <option key={c}>{c}</option>)}
        </select>
      </div>
      <div className="tips-field">
        <div className="tips-field-label">Método de pago</div>
        <select className="tips-input-dark" aria-label="Método de pago" value={metodo} onChange={e => setMetodo(e.target.value)}>
          {[...METODOS_PAGO_PROVEEDOR, 'Ambos'].map(m => <option key={m}>{m}</option>)}
        </select>
      </div>
      {datosPago && (
        <>
          <div className="tips-field">
            <div className="tips-field-label">IBAN / Cuenta (opcional)</div>
            <input className="tips-input-dark" aria-label="IBAN" value={iban} onChange={e => setIban(e.target.value)} placeholder="CR00..." />
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Email (para comprobante)</div>
            <input className="tips-input-dark" aria-label="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} />
          </div>
          <div className="tips-field">
            <div className="tips-field-label">WhatsApp (opcional)</div>
            <input className="tips-input-dark" aria-label="WhatsApp" inputMode="tel" value={whatsapp} onChange={e => setWhatsapp(e.target.value)} placeholder="8 dígitos (sin 506)" />
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Notificar pagos</div>
            <select className="tips-input-dark" aria-label="Notificar pagos" value={notificar} onChange={e => setNotificar(e.target.value)}>
              <option value="no">No</option>
              <option value="email" disabled={!email.trim()}>Email</option>
            </select>
          </div>
        </>
      )}
    </div>
  )

  const avisos = (
    <>
      {err && <div className="tips-error" role="alert" style={{ margin: '0.5rem 0' }}><span>{err}</span></div>}
      {desactivado && (
        <div className="tips-error" role="alert" style={{ margin: '0.5rem 0' }}>
          <span>«{desactivado}» ya existe desactivado: lo reactiva el dueño.</span>
        </div>
      )}
    </>
  )

  return (
    <div data-testid="alta-proveedor" style={{ border: '1px solid var(--c-linea)', borderRadius: 4, padding: '0.625rem' }}>
      {paso === 'buscar' && (
        <>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, marginBottom: 6 }}>Nuevo proveedor · ¿Quién es?</div>
          <div className="tips-field">
            <div className="tips-field-label">Cédula o nombre</div>
            <input className="tips-input-dark" style={{ width: '100%' }} aria-label="Cédula o nombre" autoFocus
              value={texto} onChange={e => setTexto(e.target.value)} placeholder="Cédula jurídica o física, o el nombre" />
          </div>
          {buscando && !corto && <div style={chico}>Buscando…</div>}
          {errBusqueda && !corto && <div role="alert" style={{ ...chico, color: 'var(--c-laca)' }}>{errBusqueda}</div>}

          {g.proveedores.length > 0 && <div style={titulo}>Ya es proveedor</div>}
          {g.proveedores.map(f => (
            <div key={`p-${f.supplier_id}`} style={fila}>
              <span><strong>{f.nombre}</strong> <span style={chico}>· {textoCedula(f.cedula)}</span></span>
              <button type="button" className="tips-btn-teal" style={{ padding: '2px 10px', fontSize: '0.72rem' }}
                onClick={() => usarExistente(f)}>Usar este</button>
            </div>
          ))}

          {g.emisores.length > 0 && <div style={titulo}>De las facturas que ya recibimos</div>}
          {g.emisores.map(f => (
            <div key={`e-${f.cedula}`} style={fila}>
              <span>
                <strong>{f.razon_social || f.nombre}</strong> <span style={chico}>· {textoCedula(f.cedula)} · {textoFacturas(f.n_fe, f.ultima)}</span>
                {f.nombre && f.razon_social && f.nombre !== f.razon_social && <div style={chico}>Nombre comercial: {f.nombre}</div>}
              </span>
              <button type="button" className="tips-btn-ghost" style={{ padding: '2px 10px', fontSize: '0.72rem' }}
                onClick={() => irAConfirmar({ cedula: cedulaNorm(f.cedula), razonSocial: f.razon_social ?? null, nombre: f.nombre })}>Elegir</button>
            </div>
          ))}

          {g.hacienda.length > 0 && <div style={titulo}>En Hacienda</div>}
          {g.hacienda.map(f => (
            <div key={`h-${f.cedula}`} style={fila}>
              <span><strong>{f.nombre}</strong> <span style={chico}>· {textoCedula(f.cedula)}</span></span>
              <button type="button" className="tips-btn-ghost" style={{ padding: '2px 10px', fontSize: '0.72rem' }}
                onClick={() => irAConfirmar({ cedula: cedulaNorm(f.cedula), razonSocial: f.razon_social ?? f.nombre, nombre: '' })}>Elegir</button>
            </div>
          ))}

          {g.desactivados.map(f => (
            <div key={`d-${f.supplier_id}`} role="status" style={{ ...fila, color: 'var(--c-oro-texto)' }}>
              <span>«{f.nombre}» ({textoCedula(f.cedula)}) está desactivado. Lo reactiva el dueño.</span>
            </div>
          ))}

          {hacAhora && !hacAhora.r && <div style={chico}>Consultando Hacienda…</div>}
          {hacOk && (
            <>
              <div style={titulo}>En Hacienda</div>
              <div style={fila}>
                <span>
                  <strong>{hacOk.nombre}</strong> <span style={chico}>· {cedTexto}</span>
                  {hacOk.regimen && <div style={chico}>{hacOk.regimen}</div>}
                  {hacOk.inscripcion === 'no_inscrito' && <div style={{ ...chico, color: 'var(--c-laca)' }}>No inscrito en Hacienda</div>}
                </span>
                <button type="button" className="tips-btn-ghost" style={{ padding: '2px 10px', fontSize: '0.72rem' }}
                  onClick={() => irAConfirmar({ cedula: cedTexto, razonSocial: hacOk.nombre ?? null, nombre: '' })}>Elegir</button>
              </div>
            </>
          )}
          {hacAhora?.r?.estado === 'no_existe' && (
            <div role="status" style={{ ...chico, marginTop: 4 }}>Hacienda no tiene esa cédula. Revisala con la factura.</div>
          )}
          {(hacAhora?.r?.estado === 'sin_dato' || hacAhora?.r?.estado === 'limite') && (
            <div role="status" style={{ ...chico, marginTop: 4 }}>Hacienda no respondió. Podés seguir y escribir la razón social.</div>
          )}
          {esPropia && (
            <div role="status" style={{ ...chico, marginTop: 4, color: 'var(--c-laca)' }}>Esa es la cédula de nuestra sociedad: no es un proveedor.</div>
          )}

          {cedulaLibre && !buscando && !hacOk && !esPropia && (
            <div style={fila}>
              <span>Cédula {cedTexto}: no la tenemos todavía. <span style={chico}>Podés seguir y escribir la razón social.</span></span>
              <button type="button" className="tips-btn-ghost" style={{ padding: '2px 10px', fontSize: '0.72rem' }}
                onClick={() => irAConfirmar({ cedula: cedTexto, razonSocial: null, nombre: '' })}>Seguir con esta cédula</button>
            </div>
          )}
          {!buscando && !errBusqueda && !corto && filas.length === 0 && !cedulaLibre && (
            <div style={{ ...chico, marginTop: 4 }}>
              {esCedula ? 'Completá la cédula (9 a 12 dígitos).' : 'No aparece por nombre. Escribí la cédula de la factura o tocá «No emite factura electrónica».'}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.6rem', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={irASinFe}
              style={{ background: 'none', border: 'none', padding: 0, color: 'var(--c-teal)', textDecoration: 'underline', fontSize: '0.74rem', cursor: 'pointer' }}>
              No emite factura electrónica
            </button>
            <button type="button" className="tips-btn-ghost" onClick={onCancelar}>Cancelar</button>
          </div>
        </>
      )}

      {paso === 'confirmar' && elegido && (
        <>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, marginBottom: 6 }}>Confirmá los datos</div>
          <div style={{ fontSize: '0.75rem', marginBottom: 6 }}>Cédula: <strong>{elegido.cedula}</strong></div>
          {elegido.razonSocial
            ? <div style={{ fontSize: '0.75rem', marginBottom: 6 }}>Razón social: <strong>{elegido.razonSocial}</strong> <span style={chico}>(de la factura)</span></div>
            : (
              <div className="tips-field">
                <div className="tips-field-label">Razón social (a mano)</div>
                <input className="tips-input-dark" style={{ width: '100%' }} aria-label="Razón social" value={razonManual} onChange={e => setRazonManual(e.target.value)} />
              </div>
            )}
          <div className="tips-field">
            <div className="tips-field-label">Nombre (el que se ve en Caja)</div>
            <input className="tips-input-dark" style={{ width: '100%' }} aria-label="Nombre del proveedor" value={nombre} onChange={e => setNombre(e.target.value)} />
          </div>
          {datos}
          {avisos}
          <div className="cd-modal-actions" style={{ marginTop: '0.6rem' }}>
            <button type="button" className="tips-btn-ghost" onClick={() => { setPaso('buscar'); setErr(null); setDesactivado(null) }}>← Volver</button>
            <button type="button" className="tips-btn-teal" onClick={() => void crear()} disabled={guardando}>
              {guardando ? 'Creando…' : 'Crear proveedor'}
            </button>
          </div>
        </>
      )}

      {paso === 'sinfe' && (
        <>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, marginBottom: 6 }}>No emite factura electrónica</div>
          <div className="tips-field">
            <div className="tips-field-label">Nombre *</div>
            <input className="tips-input-dark" style={{ width: '100%' }} aria-label="Nombre del proveedor" value={nombre} onChange={e => setNombre(e.target.value)} />
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Motivo *</div>
            <select className="tips-input-dark" style={{ width: '100%' }} aria-label="Motivo" value={motivo} onChange={e => setMotivo(e.target.value as MotivoSinFe | '')}>
              <option value="">— elegí el motivo —</option>
              {MOTIVOS_SIN_FE.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          {motivo === 'Otro' && (
            <div className="tips-field">
              <div className="tips-field-label">Nota</div>
              <input className="tips-input-dark" style={{ width: '100%' }} aria-label="Nota del motivo" value={nota} onChange={e => setNota(e.target.value)} />
            </div>
          )}
          <div className="tips-field">
            <div className="tips-field-label">Cédula (si la tiene)</div>
            <input className="tips-input-dark" style={{ width: '100%' }} aria-label="Cédula (opcional)" value={cedulaOpcional} onChange={e => setCedulaOpcional(e.target.value)} />
          </div>
          {datos}
          {sinFeQuedaPorConfirmar(rol) && (
            <div role="note" style={{ ...chico, marginTop: 6 }}>Lo podés usar ya. El dueño lo confirma después.</div>
          )}
          {avisos}
          <div className="cd-modal-actions" style={{ marginTop: '0.6rem' }}>
            <button type="button" className="tips-btn-ghost" onClick={() => { setPaso('buscar'); setErr(null); setDesactivado(null) }}>← Volver</button>
            <button type="button" className="tips-btn-teal" onClick={() => void crear()} disabled={guardando}>
              {guardando ? 'Creando…' : 'Crear proveedor'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
