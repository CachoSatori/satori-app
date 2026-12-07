/**
 * «Sumar como socio» (mig 236; decisión del dueño, 7-dic): una persona que ya está en el Club como referente, concierge
 * o del equipo suma el rol de socio del Local Club SIN una ficha nueva. Antes la caja no tenía botón: «Validar socio»
 * exige el rol pendiente y «Nuevo socio» obliga a tipear de nuevo nombre y WhatsApp (con otro número, otra ficha).
 *
 * Mismas garantías que el alta en caja: «Verifiqué que es local» y «Es mayor de 18» obligatorios (la base los exige),
 * queda activo provisional y lo confirma otro manager u owner, la solicitud abierta queda atendida y todo queda en la
 * auditoría. No toca sus otros roles, créditos ni movimientos. El link del portal NO cambia: se dice en la pantalla.
 *
 * Aparece en la caja (Escanear, ficha del anfitrión), en la ficha de Miembros y en «Solicitudes para atender en caja».
 */
import { useEffect, useState } from 'react'
import { socioSumarRol, getEdadSocio, aClubError, type EdadSocio } from '../../shared/api/club'
import { Aviso, Btn, Card } from './ui'
import { C, fmtFechaHora } from './estilos'

/** Roles que pueden sumar (los mismos que validan o dan de alta un socio en caja). La base lo exige igual. */
export const puedeSumarSocio = (rol: string | null | undefined): boolean => rol === 'owner' || rol === 'manager' || rol === 'cajero'

/** ¿Se le ofrece «Sumar como socio»? Solo si no es socio, o si su rol de socio está de baja. undefined = no se pudo leer. */
export const ofreceSumarSocio = (edad: EdadSocio | null | undefined): boolean => edad === null || edad?.estado === 'baja'

/** Texto del resultado: dice el plazo, quién confirma y que el link del portal es el mismo. */
export function textoSumado(nombre: string, provisionalHasta: string): string {
  return `${nombre} ahora también es socio del Local Club (activo provisional hasta el ${fmtFechaHora(provisionalHasta)}): ` +
    'ya tiene el beneficio; un manager confirma el alta. Sus créditos y su rol de anfitrión siguen igual. ' +
    'El link de su portal no cambia: es el mismo de siempre y ahora también muestra «Mi Club».'
}

export const MSG_SUMAR_AYUDA = 'Ya está en el Club con otro rol. Sumale el rol de socio sin crear otra ficha: ' +
  'no toca sus créditos ni su portal (el link sigue igual). Queda provisional hasta que lo confirme otro manager u owner.'

/** El formulario: dos casillas y el botón. `onHecho` recibe el texto para el aviso verde. */
export function FormSumarSocio({ miembro, nombre, onHecho, onCancelar }: {
  miembro: string; nombre: string; onHecho: (texto: string) => void | Promise<void>; onCancelar?: () => void
}) {
  const [verifico, setVerifico] = useState(false)
  const [mayor, setMayor] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function sumar() {
    setEnviando(true); setErr(null)
    try {
      const r = await socioSumarRol(miembro, verifico, mayor)
      await onHecho(textoSumado(nombre, r.provisional_hasta))
    } catch (e) { setErr(aClubError(e).message) }
    finally { setEnviando(false) }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: '0.82rem', color: C.muted }}>{MSG_SUMAR_AYUDA}</div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
        <input type="checkbox" checked={verifico} onChange={e => setVerifico(e.target.checked)} />
        <span>Verifiqué que es local (no anotes ningún número de documento)</span>
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
        <input type="checkbox" checked={mayor} onChange={e => setMayor(e.target.checked)} />
        <span>Es mayor de 18 años (preguntale; el Local Club es solo para mayores)</span>
      </label>
      {err && <Aviso tono="error">{err}</Aviso>}
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn onClick={sumar} disabled={!verifico || !mayor || enviando} style={{ flex: 1 }}>
          {enviando ? 'Sumando…' : 'Sumar como socio'}
        </Btn>
        {onCancelar && <Btn variant="ghost" onClick={onCancelar} disabled={enviando}>Cancelar</Btn>}
      </div>
    </div>
  )
}

/**
 * Tarjeta para una ficha (caja o Miembros): lee el rol de socio (club_socio_edad, con control de local) y, si no es
 * socio o lo tiene de baja, ofrece el botón. Si la lectura falla no muestra nada (la caja sigue con lo suyo).
 */
export function SumarSocioFicha({ miembro, nombre, rol, onHecho }: {
  miembro: string; nombre: string; rol: string | null | undefined; onHecho: (texto: string) => void | Promise<void>
}) {
  const [edad, setEdad] = useState<EdadSocio | null | undefined | 'cargando'>('cargando')
  const [abierto, setAbierto] = useState(false)
  const permitido = puedeSumarSocio(rol)
  useEffect(() => {
    if (!permitido) return
    let vivo = true
    getEdadSocio(miembro).then(r => { if (vivo) setEdad(r) }).catch(() => { if (vivo) setEdad(undefined) })
    return () => { vivo = false }
  }, [miembro, permitido])
  if (!permitido || edad === 'cargando' || !ofreceSumarSocio(edad)) return null
  return (
    <Card>
      {abierto ? (
        <>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Sumar como socio del Local Club</div>
          <FormSumarSocio miembro={miembro} nombre={nombre} onCancelar={() => setAbierto(false)}
            onHecho={async t => { setAbierto(false); setEdad('cargando'); await onHecho(t) }} />
        </>
      ) : (
        <Btn variant="secondary" onClick={() => setAbierto(true)} style={{ width: '100%' }}>＋ Sumar como socio del Local Club</Btn>
      )}
    </Card>
  )
}

/** En «Solicitudes para atender en caja»: «socio: sin rol de socio» o «socio: baja» (la base dice si tiene otro rol). */
export const ofreceSumarDesdeSolicitud = (estadoSocio: string): boolean => estadoSocio === 'sin rol de socio' || estadoSocio === 'baja'
