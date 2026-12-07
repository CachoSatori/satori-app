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
import { C } from './estilos'
import { MSG_SUMAR_AYUDA, ofreceSumarSocio, puedeSumarSocio, textoSumado } from './sumarSocioReglas'

/** El formulario: dos casillas y el botón. `onHecho` recibe el texto para el aviso verde. */
/** `local` (237): la Caja manda el suyo; sin él, el local elegido en el Club (como siempre). */
export function FormSumarSocio({ miembro, nombre, onHecho, onCancelar, local }: {
  miembro: string; nombre: string; onHecho: (texto: string) => void | Promise<void>; onCancelar?: () => void; local?: string | null
}) {
  const [verifico, setVerifico] = useState(false)
  const [mayor, setMayor] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function sumar() {
    setEnviando(true); setErr(null)
    try {
      const r = local ? await socioSumarRol(miembro, verifico, mayor, local) : await socioSumarRol(miembro, verifico, mayor)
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
