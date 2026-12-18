/**
 * Aviso en Caja: «Hay N descuentos del PoS sin registrar» (mig 284, decisión del dueño 18-dic).
 *
 * Es un aviso APARTE: no frena el cierre, no lo lee ni lo escribe y no cambia ninguno de sus números. Solo lee
 * `pos_descuentos_cruce` (tickets con descuento de la jornada ↔ registros del Club o del descuento de empleado) y, desde
 * acá, el cajero registra cada uno contra ESE pedido:
 *  · 30 % (empleado): escanea el QR del empleado o, sin QR, lo elige de la lista con una nota.
 *  · 10 % / 15 % (Club): escanea el QR del socio, del referente o del cupón, o busca al referente, y queda anotado quién
 *    fue. No da créditos ni cambia el saldo: para sumar personas está Club → Escanear (hasta 2 h después de cobrar).
 * El invitado del socio que paga aparte ya cuenta como registrado si el socio se escaneó en la misma mesa (lo hace la base).
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  getDescuentosCruce, sinRegistrar, otrosSinRegistrar, jornadaDe, registrarDescuentoEmpleado, anotarDescuentoClub, nuevoOp,
  leerQrEmpleado, tokenQrEmpleado, colonesDesc, horaDesc, mesaDesc, textoAviso, TIPO_BANDA, type DescuentoPos,
} from '../../shared/api/descuentos'
import { resolverQR, buscar, aClubError, consultaBusquedaValida, type BusquedaFila } from '../../shared/api/club'
import { getAllEmployees } from '../../shared/api/admin'
import type { Employee } from '../../shared/types/database'

const LectorQR = lazy(() => import('../club/LectorQR'))

export const MSG_NO_CAMBIA_CIERRE = 'Esto no frena el cierre ni cambia sus números.'
export const MSG_CLUB_SIN_CREDITOS =
  'Queda anotado quién fue. No suma personas ni créditos: para eso, Club → Escanear (hasta 2 h después de cobrar).'

type Paso = { fila: DescuentoPos; modo: 'menu' | 'qr' | 'lista' | 'club' }

const caja: React.CSSProperties = {
  margin: '0.75rem 1.5rem', padding: '0.9rem 1rem', borderRadius: 10, border: '1px solid var(--t-gold, #c8a96e)',
  background: 'rgba(200,169,110,0.10)',
}
const btn: React.CSSProperties = {
  minHeight: 44, padding: '0.55rem 0.9rem', borderRadius: 8, border: '1px solid var(--t-border, #d4cfc4)', background: '#fff',
  fontWeight: 700, cursor: 'pointer',
}
const input: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '0.65rem 0.75rem', borderRadius: 6, border: '1px solid var(--t-border, #d4cfc4)',
  fontSize: '1rem',
}

export function lineaDescuento(f: DescuentoPos) {
  return [horaDesc(f.hora), mesaDesc(f.area, f.mesa), f.pct == null ? null : `${Math.round(f.pct)} %`, TIPO_BANDA[f.banda],
          colonesDesc(f.descuento_crc)].filter(Boolean).join(' · ')
}

export default function AvisoDescuentos({ local }: { local: string }) {
  const [filas, setFilas] = useState<DescuentoPos[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierto, setAbierto] = useState(false)
  const [paso, setPaso] = useState<Paso | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  const cargar = useCallback(() => {
    const j = jornadaDe()
    getDescuentosCruce(local, j, j)
      .then(f => { setFilas(f); setError(null) })
      .catch(e => { setError(aClubError(e).message); setFilas([]) })
  }, [local])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])

  if (filas === null) return null
  const pendientes = sinRegistrar(filas)
  const otros = otrosSinRegistrar(filas)
  if (error) return <div style={caja} role="status">No se pudo revisar los descuentos del PoS: {error}</div>
  if (pendientes.length === 0 && otros.length === 0) {
    if (filas.length === 0 && !ok) return null
    return <div style={{ ...caja, borderColor: 'var(--t-teal, #2a7a6a)', background: 'rgba(42,122,106,0.08)' }} role="status">
      ✓ {ok ? `${ok} · ` : ''}Descuentos del PoS de hoy: todos registrados.
    </div>
  }

  const listo = (texto: string) => { setOk(texto); setPaso(null); cargar() }

  return (
    <section style={caja} aria-label="Descuentos del PoS sin registrar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: '1.05rem' }}>⚠ {textoAviso(pendientes.length)}</strong>
        <button style={{ ...btn, marginLeft: 'auto' }} onClick={() => setAbierto(a => !a)} aria-expanded={abierto}>
          {abierto ? 'Ocultar' : 'Ver y registrar'}
        </button>
      </div>
      <div style={{ fontSize: '0.85rem', opacity: 0.8, marginTop: 4 }}>
        {MSG_NO_CAMBIA_CIERRE} Registralos para saber a quién se le dio cada descuento.
      </div>
      {ok && <div role="status" style={{ marginTop: 6, color: 'var(--t-teal, #2a7a6a)', fontWeight: 600 }}>✓ {ok}</div>}
      {abierto && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
          {pendientes.map(f => (
            <div key={f.ticket_id} style={{ background: '#fff', borderRadius: 8, padding: '0.6rem 0.75rem', border: '1px solid var(--t-border, #d4cfc4)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600 }}>{lineaDescuento(f)}</span>
                {paso?.fila.ticket_id !== f.ticket_id && (
                  <button style={{ ...btn, marginLeft: 'auto' }} onClick={() => { setOk(null); setPaso({ fila: f, modo: f.banda === '30' ? 'menu' : 'club' }) }}>
                    Registrar
                  </button>
                )}
              </div>
              {paso?.fila.ticket_id === f.ticket_id && (
                <Registrar local={local} paso={paso} setPaso={setPaso} onListo={listo} />
              )}
            </div>
          ))}
          {otros.length > 0 && (
            <details>
              <summary style={{ cursor: 'pointer' }}>Otros descuentos ({otros.length}): no son de 10, 15 ni 30 %. Avisale al manager.</summary>
              <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
                {otros.map(f => <li key={f.ticket_id}>{lineaDescuento(f)}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  )
}

function Registrar({ local, paso, setPaso, onListo }: {
  local: string; paso: Paso; setPaso: (p: Paso | null) => void; onListo: (t: string) => void
}) {
  const { fila, modo } = paso
  const op = useRef(nuevoOp())
  const [camara, setCamara] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  // empleado
  const [qr, setQr] = useState<{ token: string; nombre: string } | null>(null)
  const [empleados, setEmpleados] = useState<Employee[] | null>(null)
  const [empleado, setEmpleado] = useState('')
  const [nota, setNota] = useState('')
  // club
  const [miembro, setMiembro] = useState<{ id: string; nombre: string } | null>(null)
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<BusquedaFila[] | null>(null)

  useEffect(() => {
    if (modo !== 'lista' || empleados) return
    getAllEmployees()
      .then(e => setEmpleados(e.filter(x => x.is_active && (x.location_id ?? local) === local)))
      .catch(() => setEmpleados([]))
  }, [modo, empleados, local])

  async function leido(texto: string) {
    setCamara(false); setErr(null)
    try {
      if (modo === 'qr') {
        const token = tokenQrEmpleado(texto)
        if (!token) { setErr('Ese no es el QR de un empleado: pedile que abra «Mi QR» en la app.'); return }
        const r = await leerQrEmpleado(token, local)
        setQr({ token, nombre: r.nombre })
      } else {
        const r = await resolverQR(texto)
        if (r.tipo === 'socio' || r.tipo === 'referente' || r.tipo === 'canje') setMiembro({ id: r.datos.id, nombre: r.datos.nombre })
        else if (r.tipo === 'cupon') setMiembro({ id: r.datos.referente_id, nombre: r.datos.referente })
        else setErr('Código no reconocido. Probá de nuevo o buscá al referente por nombre.')
      }
    } catch (e) { setErr(aClubError(e).message) }
  }

  async function guardar() {
    setEnviando(true); setErr(null)
    try {
      if (modo === 'club' && miembro) {
        await anotarDescuentoClub(local, fila.ticket_id, miembro.id, op.current)
        onListo(`Anotado: ${miembro.nombre}`)
      } else if (modo === 'qr' && qr) {
        await registrarDescuentoEmpleado({ local, ticket: fila.ticket_id, token: qr.token, op: op.current })
        onListo(`Descuento de empleado registrado: ${qr.nombre}`)
      } else if (modo === 'lista' && empleado) {
        const r = await registrarDescuentoEmpleado({ local, ticket: fila.ticket_id, empleado, nota: nota.trim(), op: op.current })
        onListo(`Descuento de empleado registrado: ${r.nombre ?? ''}`.trim())
      }
    } catch (e) {
      const ce = aClubError(e)
      if (!ce.esRed) op.current = nuevoOp()   // error de la base: el próximo intento es otra operación
      setErr(ce.message)
    } finally { setEnviando(false) }
  }

  async function buscarAhora() {
    if (!consultaBusquedaValida(q)) return
    setErr(null)
    try { setResultados(await buscar(q)) } catch (e) { setErr(aClubError(e).message) }
  }

  const camaraUI = camara && (
    <Suspense fallback={<div>Abriendo la cámara…</div>}>
      <LectorQR onCerrar={() => setCamara(false)} onDetectar={t => { void leido(t) }} />
    </Suspense>
  )

  return (
    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {modo === 'menu' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={btn} onClick={() => { setPaso({ fila, modo: 'qr' }); setCamara(true) }}>📷 Escanear QR del empleado</button>
          <button style={btn} onClick={() => setPaso({ fila, modo: 'lista' })}>Sin QR: elegir de la lista</button>
          <button style={btn} onClick={() => setPaso({ fila, modo: 'club' })}>Es del Club</button>
          <button style={{ ...btn, border: 'none', background: 'transparent' }} onClick={() => setPaso(null)}>Cancelar</button>
        </div>
      )}

      {modo === 'qr' && (
        <>
          {!qr && !camara && <button style={btn} onClick={() => setCamara(true)}>📷 Escanear QR del empleado</button>}
          {camaraUI}
          {qr && <div>Empleado: <strong>{qr.nombre}</strong></div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btn} disabled={!qr || enviando} onClick={() => void guardar()}>Registrar descuento de empleado</button>
            <button style={{ ...btn, border: 'none', background: 'transparent' }} onClick={() => setPaso(null)}>Cancelar</button>
          </div>
        </>
      )}

      {modo === 'lista' && (
        <>
          <label>Empleado
            <select style={input} value={empleado} onChange={e => setEmpleado(e.target.value)} aria-label="Empleado">
              <option value="">{empleados === null ? 'Cargando…' : 'Elegí al empleado'}</option>
              {(empleados ?? []).map(e => <option key={e.id} value={e.id}>{e.full_name}</option>)}
            </select>
          </label>
          <label>¿Por qué sin QR? (obligatorio)
            <input style={input} value={nota} onChange={e => setNota(e.target.value)} placeholder="Ej.: se le apagó el celular" />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btn} disabled={!empleado || nota.trim().length < 5 || enviando} onClick={() => void guardar()}>Registrar descuento de empleado</button>
            <button style={{ ...btn, border: 'none', background: 'transparent' }} onClick={() => setPaso(null)}>Cancelar</button>
          </div>
        </>
      )}

      {modo === 'club' && (
        <>
          <div style={{ fontSize: '0.85rem', opacity: 0.8 }}>{MSG_CLUB_SIN_CREDITOS}</div>
          {!miembro && (
            <>
              {!camara && <button style={btn} onClick={() => setCamara(true)}>📷 Escanear QR del socio, referente o cupón</button>}
              {camaraUI}
              <div style={{ display: 'flex', gap: 6 }}>
                <input style={input} value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar referente (nombre o últimos 4 del teléfono)"
                  onKeyDown={e => { if (e.key === 'Enter') void buscarAhora() }} />
                <button style={btn} onClick={() => void buscarAhora()} disabled={!consultaBusquedaValida(q)}>Buscar</button>
              </div>
              {resultados?.length === 0 && <div>Sin resultados.</div>}
              {resultados?.map(r => (
                <button key={r.id} style={{ ...btn, textAlign: 'left' }} disabled={r.estado !== 'activo'}
                  onClick={() => setMiembro({ id: r.id, nombre: r.nombre })}>
                  {r.nombre}{r.negocio ? ` · ${r.negocio}` : ''}{r.estado !== 'activo' ? ' (de baja)' : ''}
                </button>
              ))}
            </>
          )}
          {miembro && <div>Del Club: <strong>{miembro.nombre}</strong></div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btn} disabled={!miembro || enviando} onClick={() => void guardar()}>Anotar</button>
            <button style={{ ...btn, border: 'none', background: 'transparent' }} onClick={() => setPaso(null)}>Cancelar</button>
          </div>
        </>
      )}
      {err && <div role="alert" style={{ color: 'var(--t-red, #c23b22)' }}>{err}</div>}
    </div>
  )
}
