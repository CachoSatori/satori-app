/**
 * Aviso en Caja: «Hay N descuentos del PoS sin registrar» (mig 284, decisión del dueño 18-dic).
 *
 * Es un aviso APARTE: no frena el cierre, no lo lee ni lo escribe y no cambia ninguno de sus números. Solo lee
 * `pos_descuentos_cruce` (tickets con descuento de la jornada ↔ registros del Club o del descuento de empleado) y, desde
 * acá, el cajero registra cada uno contra ESE pedido:
 *  · 30 % (empleado): escanea el QR del empleado o, sin QR, lo elige de la lista con una nota.
 *  · 15 % (Local Club, mig 306): busca al socio por nombre o por los últimos 4 del teléfono, o lee su QR, y le asigna la
 *    factura: es su visita de ese día. Un alta pendiente queda activa con eso.
 *  · 10 % (tarjeta de referente): busca al referente o lee un QR y queda anotado quién fue. No da créditos ni cambia el saldo:
 *    para sumar personas está Club → Escanear (hasta 2 h después de cobrar).
 *  «¿Es un referente?» / «¿Es un socio?» cambia de búsqueda, por si el descuento es del otro tipo.
 * El invitado del socio que paga aparte ya cuenta como registrado si pagó en la misma mesa hasta 30 minutos después (lo hace
 * la base). Si pagó más tarde sale acá: al asignarla, la base dice que el socio ya usó su beneficio y se ofrece anotarla.
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  getDescuentosCruce, sinRegistrar, otrosSinRegistrar, jornadaDe, registrarDescuentoEmpleado, anotarDescuentoClub, nuevoOp,
  leerQrEmpleado, tokenQrEmpleado, textoAviso, buscarSocioCaja, asignarFacturaSocio, type DescuentoPos,
} from '../../shared/api/descuentos'
import { lineaDescuento, MSG_NO_CAMBIA_CIERRE, MSG_CLUB_SIN_CREDITOS, MSG_ASIGNAR_SOCIO, MSG_PRIMERA_VEZ, NOTA_MISMA_MESA, MSG_MISMA_MESA, yaUsoSuBeneficio } from './descuentosFormato'
import { resolverQR, buscar, aClubError, consultaBusquedaValida } from '../../shared/api/club'
import { getAllEmployees } from '../../shared/api/admin'
import type { Employee } from '../../shared/types/database'

const LectorQR = lazy(() => import('../club/LectorQR'))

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
  const [aSocio, setASocio] = useState(fila.banda === '15')   // a quién se busca: socio (se le asigna) o referente (se anota)
  const [miembro, setMiembro] = useState<{ id: string; nombre: string; socio: boolean; primera?: boolean } | null>(null)
  const [mismaMesa, setMismaMesa] = useState(false)   // el socio ya usó su beneficio: puede ser su invitado, que pagó más tarde
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<Array<{ id: string; nombre: string; detalle: string; baja: boolean; primera: boolean }> | null>(null)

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
        if (r.tipo === 'socio') setMiembro({ id: r.datos.id, nombre: r.datos.nombre, socio: true, primera: r.datos.estado === 'pendiente' })
        else if (r.tipo === 'referente' || r.tipo === 'canje') setMiembro({ id: r.datos.id, nombre: r.datos.nombre, socio: false })
        else if (r.tipo === 'cupon') setMiembro({ id: r.datos.referente_id, nombre: r.datos.referente, socio: false })
        else setErr('Código no reconocido. Probá de nuevo o buscá por nombre.')
      }
    } catch (e) { setErr(aClubError(e).message) }
  }

  async function guardar(comoInvitado = false) {
    setEnviando(true); setErr(null)
    try {
      if (modo === 'club' && miembro && comoInvitado) {
        await anotarDescuentoClub(local, fila.ticket_id, miembro.id, op.current, NOTA_MISMA_MESA)
        onListo(`Anotado: ${miembro.nombre}`)
      } else if (modo === 'club' && miembro?.socio) {
        const r = await asignarFacturaSocio(local, fila.ticket_id, miembro.id, op.current)
        onListo(`Asignado a ${r.socio}${r.primera_vez ? ': quedó activo' : ''}`)
      } else if (modo === 'club' && miembro) {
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
      if (miembro?.socio && yaUsoSuBeneficio(ce.message)) setMismaMesa(true)
    } finally { setEnviando(false) }
  }

  async function buscarAhora() {
    if (!consultaBusquedaValida(q)) return
    setErr(null)
    try {
      setResultados(aSocio
        ? (await buscarSocioCaja(local, q)).map(r => ({ id: r.id, nombre: r.nombre, detalle: r.ultimos4 ? ` · ···· ${r.ultimos4}` : '', baja: false, primera: r.primera_vez }))
        : (await buscar(q)).map(r => ({ id: r.id, nombre: r.nombre, detalle: r.negocio ? ` · ${r.negocio}` : '', baja: r.estado !== 'activo', primera: false })))
    } catch (e) { setErr(aClubError(e).message) }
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
          {nota.trim().length > 0 && nota.trim().length < 5 && <div style={{ fontSize: '0.8rem', opacity: 0.8 }}>Escribí al menos 5 letras.</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btn} disabled={!empleado || nota.trim().length < 5 || enviando} onClick={() => void guardar()}>Registrar descuento de empleado</button>
            <button style={{ ...btn, border: 'none', background: 'transparent' }} onClick={() => setPaso(null)}>Cancelar</button>
          </div>
        </>
      )}

      {modo === 'club' && (
        <>
          {!miembro && (
            <>
              <div style={{ display: 'flex', gap: 6 }}>
                <input style={input} value={q} onChange={e => setQ(e.target.value)} placeholder="Nombre o últimos 4 del teléfono" aria-label={aSocio ? 'Buscar socio' : 'Buscar referente'}
                  onKeyDown={e => { if (e.key === 'Enter') void buscarAhora() }} />
                <button style={btn} onClick={() => void buscarAhora()} disabled={!consultaBusquedaValida(q)}>Buscar</button>
              </div>
              {resultados?.length === 0 && <div>Sin resultados.</div>}
              {resultados?.map(r => (
                <button key={r.id} style={{ ...btn, textAlign: 'left' }} disabled={r.baja}
                  onClick={() => setMiembro({ id: r.id, nombre: r.nombre, socio: aSocio, primera: r.primera })}>
                  {r.nombre}{r.detalle}{r.baja ? ' (de baja)' : ''}
                </button>
              ))}
              {!camara && <button style={btn} onClick={() => setCamara(true)}>📷 Leer su QR</button>}
              {camaraUI}
              <button style={{ ...btn, border: 'none', background: 'transparent', textAlign: 'left', fontWeight: 400, textDecoration: 'underline' }}
                onClick={() => { setASocio(s => !s); setResultados(null); setQ(''); setErr(null) }}>
                {aSocio ? '¿Es un referente? Buscalo acá' : '¿Es un socio del Local Club? Buscalo acá'}
              </button>
            </>
          )}
          {miembro && (
            <div>
              {miembro.socio ? 'Socio' : 'Referente'}: <strong>{miembro.nombre}</strong>
              <div style={{ fontSize: '0.85rem', opacity: 0.8 }}>
                {mismaMesa ? MSG_MISMA_MESA : miembro.socio ? `${MSG_ASIGNAR_SOCIO}${miembro.primera ? ` ${MSG_PRIMERA_VEZ}` : ''}` : MSG_CLUB_SIN_CREDITOS}
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {mismaMesa
              ? <button style={btn} disabled={enviando} onClick={() => void guardar(true)}>{enviando ? 'Guardando…' : 'Es de su misma mesa: anotar a su nombre'}</button>
              : <button style={btn} disabled={!miembro || enviando} onClick={() => void guardar()}>{enviando ? 'Guardando…' : miembro && !miembro.socio ? 'Anotar' : 'Asignar'}</button>}
            <button style={{ ...btn, border: 'none', background: 'transparent' }} onClick={() => setPaso(null)}>Cancelar</button>
          </div>
        </>
      )}
      {err && <div role="alert" style={{ color: 'var(--t-red, #c23b22)' }}>{err}</div>}
    </div>
  )
}
