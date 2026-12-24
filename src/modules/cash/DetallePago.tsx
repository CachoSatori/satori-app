/**
 * Caja → Pendientes: «¿qué es este pago?». Se abre al tocar la referencia o «Ver factura». SOLO LECTURA: no paga, no une, no
 * pone el proveedor. La foto y la lectura se piden al abrir (nunca al cargar la lista). La factura electrónica sale del cruce
 * que Pendientes ya leyó (owner, manager y contador). Todo lo que falta o falla se dice, con «Reintentar» si sirve.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { CashMovement, Supplier } from '../../shared/types/database'
import type { DocumentRow } from '../../shared/api/documents'
import { monto, type Conciliacion, type ParExacto } from '../../shared/fe/cruce'
import { cedulaDeFoto } from '../../shared/utils/altaProveedor'
import { dateCR, horaCR } from '../../shared/utils'
import { permisosProveedores } from '../proveedores/datosProveedores'
import { fi, fd } from './cashUtils'
import { ROLES_CRUCE, type EstadoCruceFe } from './useCruceFe'
import { esSinProveedor, facturaDelPago, lecturaParaVer, sugerirProveedor, TITULO_SIN_PROVEEDOR } from './detallePendiente'

// La API se carga recién al abrir (como el cruce en useCruceFe): la lista no suma nada, y si la carga falla se dice igual.
const buscarDocs = async (id: string) => (await import('../../shared/api/documents')).listDocsForMovements([id])
const firmarDocumento = async (p: string) => (await import('../../shared/api/documents')).signedUrl(p)
const firmarAdjunta = async (p: string) => (await import('../../shared/api/facturas')).getFacturaUrl(p)
const leerQuien = async (id: string) => (await import('../../shared/api/perfiles')).nombreDePerfil(id)

/** Con señal a medias un pedido puede no volver nunca: pasado esto se dice que falló. */
export const TOPE_ESPERA_MS = 20_000
const sinSenal = () => typeof navigator !== 'undefined' && navigator.onLine === false
const conTope = <T,>(p: Promise<T>): Promise<T> => {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error('tope')), TOPE_ESPERA_MS) })]).finally(() => clearTimeout(t))
}

const GRIS = { fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.25rem 0' }
const PARTE = { minWidth: 0, overflowWrap: 'anywhere' as const, textAlign: 'right' as const }

function Dato({ k, children }: { k: string; children: ReactNode }) {
  return <div className="cd-prov-stat" style={{ gap: '1rem' }}><span>{k}</span><span style={PARTE}>{children}</span></div>
}
function Seccion({ titulo, id, children }: { titulo: string; id: string; children: ReactNode }) {
  return (
    <section data-seccion={id} aria-label={titulo} style={{ marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--c-linea)' }}>
      <div className="cd-saldo-label" style={{ marginBottom: '0.35rem' }}>{titulo}</div>
      {children}
    </section>
  )
}
function Falla({ texto, reintentar }: { texto: string; reintentar: () => void }) {
  return (
    <div role="alert" style={{ fontSize: '0.8rem', color: 'var(--c-laca)', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
      <span>{texto}</span>
      <button type="button" className="tips-btn-ghost" style={{ minHeight: 44 }} onClick={reintentar}>Reintentar</button>
    </div>
  )
}

/** Una foto: la firma y la imagen se cargan acá. Tocarla la abre a pantalla completa; tocarla otra vez la acerca. */
function Foto({ path, firmar, n }: { path: string; firmar: (p: string) => Promise<string | null>; n: number }) {
  const [intento, setIntento] = useState(0)
  return <FotoIntento key={intento} path={path} firmar={firmar} n={n} reintentar={() => setIntento(i => i + 1)} />
}
function FotoIntento({ path, firmar, n, reintentar }: { path: string; firmar: (p: string) => Promise<string | null>; n: number; reintentar: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [estado, setEstado] = useState<'cargando' | 'lista' | 'falla'>('cargando')
  const [zoom, setZoom] = useState<'no' | 'entera' | 'cerca'>('no')
  const [fallaZoom, setFallaZoom] = useState(false)
  const miniatura = useRef<HTMLButtonElement | null>(null)
  const cerrarZoom = useCallback(() => { setZoom('no'); setFallaZoom(false); miniatura.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    let vivo = true
    const falla = () => { if (vivo) setEstado(e => (e === 'cargando' ? 'falla' : e)) }
    const t = setTimeout(falla, TOPE_ESPERA_MS)   // cubre la firma y la descarga de la imagen
    firmar(path).then(u => { if (!vivo) return; if (u) setUrl(u); else falla() }).catch(falla)
    return () => { vivo = false; clearTimeout(t) }
  }, [path, firmar])
  useEffect(() => {
    if (zoom === 'no') return
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); cerrarZoom() } }
    window.addEventListener('keydown', tecla, true)   // antes que el Escape del detalle: primero se cierra la foto
    return () => window.removeEventListener('keydown', tecla, true)
  }, [zoom, cerrarZoom])

  if (estado === 'falla') {
    return <Falla reintentar={reintentar}
      texto={sinSenal() ? 'Sin señal: la foto no se puede ver ahora.' : 'La foto está guardada, pero no se pudo cargar.'} />
  }
  return (
    <>
      {estado === 'cargando' && <p role="status" style={GRIS}>Cargando la foto…</p>}
      {url && (
        <button ref={miniatura} type="button" className="cd-foto-pago" aria-label={`Ampliar la foto${n > 1 ? ` ${n}` : ''}`} hidden={estado !== 'lista'} onClick={() => setZoom('entera')}>
          <img src={url} alt="Foto de la factura" onLoad={() => setEstado('lista')} onError={() => setEstado('falla')} />
        </button>
      )}
      {url && zoom !== 'no' && (
        <div className="cd-foto-zoom" role="dialog" aria-modal="true" aria-label="Foto ampliada">
          {fallaZoom ? <p role="alert" className="cd-foto-zoom-falla">{sinSenal() ? 'Sin señal: la foto ampliada no se puede ver ahora.' : 'La foto ampliada no se pudo cargar.'} Cerrala y volvé a tocarla.</p> : (
          <button type="button" className={`cd-foto-zoom-img${zoom === 'cerca' ? ' cerca' : ''}`}
            aria-label={zoom === 'cerca' ? 'Ver la foto entera' : 'Acercar la foto'} onClick={() => setZoom(z => (z === 'cerca' ? 'entera' : 'cerca'))}>
            <img src={url} alt="Foto de la factura ampliada" onError={() => setFallaZoom(true)} />
          </button>
          )}
          <button type="button" className="cd-foto-zoom-cerrar" autoFocus onClick={cerrarZoom}>✕ Cerrar foto</button>
        </div>
      )}
    </>
  )
}

function Lectura({ doc }: { doc: DocumentRow }) {
  const l = lecturaParaVer(doc.raw_json)
  if (!l) return <p style={GRIS}>De esta foto no se leyó ningún dato: mirá la foto.</p>
  return (
    <>
      {l.aviso && <p role="note" style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--c-laca)', margin: '0 0 0.35rem' }}>⚠ {l.aviso}</p>}
      <Dato k="Proveedor en la foto">{l.proveedor ?? 'No se leyó'}</Dato>
      <Dato k="Número">{l.numero ?? 'No se leyó'}</Dato>
      <Dato k="Fecha">{l.fecha ?? 'No se leyó'}</Dato>
      <Dato k="Total">{l.total === null ? 'No se leyó' : monto(l.total, l.moneda)}</Dato>
      {l.items.length === 0 ? <p style={GRIS}>No se leyeron artículos.</p> : (
        <ul aria-label="Artículos" style={{ listStyle: 'none', margin: '0.35rem 0 0', padding: 0 }}>
          {l.items.map((i, k) => (
            <li key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', fontSize: '0.78rem', padding: '0.3rem 0', borderTop: '1px solid var(--c-linea)' }}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{i.descripcion}{i.cantidad && <span style={{ color: 'var(--c-gris)' }}> · {i.cantidad}</span>}</span>
              <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{monto(i.total, l.moneda)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

type Docs = { estado: 'cargando' } | { estado: 'falla' } | { estado: 'ok'; docs: DocumentRow[] }

export default function DetallePago({ pago, fecha, turno, falta, suppliers, conc, exactas, estadoCruce, releerCruce, avisosFe, rol, onClose }: {
  pago: CashMovement
  fecha: string          // el día del movimiento, como en la fila
  turno: string
  falta: number          // lo que falta pagar en ₡ (con saldo a favor aplicado)
  suppliers: Supplier[]
  conc: Conciliacion | null
  exactas: Map<string, ParExacto> | null
  estadoCruce: EstadoCruceFe
  releerCruce: () => void
  avisosFe: string[]     // lo que la fila ya dice de la factura electrónica fuera del cruce
  rol?: string
  onClose: () => void
}) {
  const [docs, setDocs] = useState<Docs>({ estado: 'cargando' })
  const [vuelta, setVuelta] = useState(0)
  const [quien, setQuien] = useState<string | null>(null)
  const sinSubir = pago._pending === true
  useEffect(() => {
    if (sinSubir) return
    let vivo = true
    const pedido = sinSenal() ? Promise.reject(new Error('sin señal')) : conTope(buscarDocs(pago.id))
    pedido.then(d => { if (vivo) setDocs({ estado: 'ok', docs: d }) }).catch(() => { if (vivo) setDocs({ estado: 'falla' }) })
    return () => { vivo = false }
  }, [pago.id, sinSubir, vuelta])
  useEffect(() => {
    let vivo = true
    leerQuien(pago.created_by).then(n => { if (vivo) setQuien(n) }).catch(() => {})   // sin nombre queda solo la fecha
    return () => { vivo = false }
  }, [pago.created_by, vuelta])
  const reintentar = useCallback(() => { setDocs({ estado: 'cargando' }); setVuelta(v => v + 1) }, [])

  // Teclado: el foco entra al detalle y, al cerrar, vuelve a la fila. Escape cierra.
  const cerrar = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null
    cerrar.current?.focus()
    return () => antes?.focus?.({ preventScroll: true })
  }, [])
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [onClose])

  const veFe = !!rol && ROLES_CRUCE.includes(rol)
  const sinProv = esSinProveedor(pago)
  const ficha = pago.supplier_id ? suppliers.find(s => s.id === pago.supplier_id) ?? null : null
  const nombre = ficha?.name || pago.supplier_name?.trim() || pago.employee_name?.trim() || null
  // Sin saber qué dice la foto no se sugiere: puede ser de otro proveedor.
  const cedulasFoto = docs.estado === 'ok' ? docs.docs.map(d => cedulaDeFoto(d.raw_json)) : []
  const sugerencia = veFe && docs.estado === 'ok' ? sugerirProveedor(pago, conc, suppliers, fecha, exactas, cedulasFoto) : null
  const fe = veFe && conc ? facturaDelPago(pago, conc, exactas, fecha, cedulasFoto) : null
  const enlace = (id: string, texto: string) => permisosProveedores(rol).entra && (
    // la lista de Pendientes es larga: sin subir, la ficha se abre por la mitad
    <Link to={`/proveedores?p=${encodeURIComponent(id)}`} onClick={() => window.scrollTo(0, 0)} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, color: 'var(--c-teal)', fontWeight: 600, fontSize: '0.8rem' }}>{texto} →</Link>
  )
  const adjuntas = (Array.isArray(pago.attachments) ? pago.attachments : []).filter(p => typeof p === 'string')
  const crc = Number(pago.amount_crc) || 0, usd = Number(pago.amount_usd) || 0

  return (
    <div className="cd-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="cd-modal" role="dialog" aria-modal="true" aria-label="Detalle del pago">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'flex-start' }}>
          <div className="cd-modal-title" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{sinProv ? TITULO_SIN_PROVEEDOR : nombre ?? 'Pago pendiente'}</div>
          <button ref={cerrar} type="button" className="tips-btn-ghost" style={{ minHeight: 44, flexShrink: 0 }} onClick={onClose}>Cerrar</button>
        </div>
        <Dato k="Referencia">{pago.description || 'Sin referencia'}</Dato>
        <Dato k="Monto">{[crc ? fi(crc) : '', usd ? fd(usd) : ''].filter(Boolean).join(' · ') || '—'}</Dato>
        {crc - falta > 0 && <Dato k="Falta pagar">{fi(falta)}</Dato>}
        <Dato k="Día">{[fecha, turno].filter(Boolean).join(' · ')}</Dato>
        <Dato k="Cargado">{[`${dateCR(pago.created_at)} ${horaCR(pago.created_at)}`, quien].filter(Boolean).join(' · ')}</Dato>

        <Seccion titulo="Proveedor" id="proveedor">
          {sinProv ? (
            <>
              <p style={{ ...GRIS, color: 'var(--c-tinta)' }}>Este pago se cargó sin proveedor.</p>
              {sugerencia && (
                <div data-sugerencia-proveedor={sugerencia.proveedor.id} style={{ fontSize: '0.82rem' }}>
                  Parece de <strong>{sugerencia.proveedor.name}</strong>: su factura electrónica coincide en monto y fecha. Es solo una sugerencia, no cambia el pago.
                  <div>{enlace(sugerencia.proveedor.id, `Ver ficha de ${sugerencia.proveedor.name}`)}</div>
                </div>
              )}
            </>
          ) : pago.supplier_id ? (
            <>
              <p style={{ ...GRIS, color: 'var(--c-tinta)' }}>{nombre ?? 'Tiene proveedor, pero su nombre no está en la lista de activos.'}</p>
              {enlace(pago.supplier_id, 'Ver ficha del proveedor')}
            </>
          ) : <p style={GRIS}>{nombre ? `«${nombre}» no está unido a una ficha de proveedor.` : 'Este pago no es de un proveedor.'}</p>}
        </Seccion>

        <Seccion titulo="Foto de la factura" id="foto">
          {adjuntas.map((p, i) => <Foto key={p} path={p} firmar={firmarAdjunta} n={i + 1} />)}
          {sinSubir ? <p style={GRIS}>Este pago todavía no se subió: la foto se ve cuando vuelva la señal y se sincronice.</p>
            : docs.estado === 'cargando' ? <p role="status" style={GRIS}>Buscando la foto…</p>
            : docs.estado === 'falla' ? <Falla reintentar={reintentar}
                texto={sinSenal() ? 'Sin señal: no se puede buscar la foto ahora.' : 'No se pudo buscar la foto de este pago.'} />
            : docs.docs.length ? docs.docs.map((d, i) => <Foto key={d.id} path={d.image_path} firmar={firmarDocumento} n={adjuntas.length + i + 1} />)
            : adjuntas.length === 0 && <p style={GRIS}>Este pago no tiene foto de la factura.</p>}
        </Seccion>

        {docs.estado === 'ok' && docs.docs.length > 0 && (
          <Seccion titulo="Lo que se leyó de la foto" id="lectura">
            {docs.docs.map(d => <Lectura key={d.id} doc={d} />)}
          </Seccion>
        )}

        {veFe && (
          <Seccion titulo="Factura electrónica" id="fe">
            {avisosFe.map(a => <p key={a} style={{ ...GRIS, color: 'var(--c-tinta)' }}>{a}</p>)}
            {!fe ? (estadoCruce === 'falla'
              ? <Falla reintentar={releerCruce} texto={sinSenal() ? 'Sin señal: no se pueden leer las facturas electrónicas ahora.' : 'No se pudieron leer las facturas electrónicas.'} />
              : <p role="status" style={GRIS}>Buscando la factura electrónica…</p>) : (
              <div data-fe={fe.tipo}>
                {fe.tipo === 'ninguna' && avisosFe.length === 0 && <p style={GRIS}>Ninguna factura electrónica unida ni que coincida con este pago.</p>}
                {fe.tipo !== 'ninguna' && (
                  <p style={{ fontSize: '0.8rem', fontWeight: 600, margin: '0 0 0.25rem', color: fe.tipo === 'unida' ? 'var(--c-teal)' : 'var(--c-azul)' }}>
                    {fe.tipo === 'unida' ? 'Unida a este pago' : 'Coincide, pero no está unida a este pago'}
                  </p>
                )}
                {fe.facturas.map(f => (
                  <div key={f.id} style={{ marginBottom: '0.5rem' }}>
                    <Dato k="Emisor">{f.emisor ?? '—'}</Dato>
                    <Dato k="Número">{f.consecutivo ?? '—'}</Dato>
                    <Dato k="Fecha">{f.fecha?.slice(0, 10) ?? '—'}</Dato>
                    <Dato k="Total">{monto(f.total, f.moneda)}</Dato>
                  </div>
                ))}
                {fe.notas.map(n => <p key={n} style={GRIS}>{n}</p>)}
              </div>
            )}
          </Seccion>
        )}
      </div>
    </div>
  )
}
