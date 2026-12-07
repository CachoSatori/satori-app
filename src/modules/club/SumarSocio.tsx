/**
 * Mig 236: «Sumar como socio» a una persona que ya está en el Club como anfitrión (referente, concierge o equipo).
 * Se usa desde Escanear (QR del anfitrión), desde la ficha en Miembros y desde «Solicitudes para atender en caja».
 * Las mismas garantías del alta en caja: «verifiqué que es local» (sin número de documento) y «es mayor de 18»;
 * queda ACTIVO PROVISIONAL y lo confirma otra persona en «Altas por confirmar». No toca el otro rol, sus créditos ni el
 * portal. La base (club_socio_sumar_rol) es la que manda: solo owner, o el manager de la ficha y de la caja.
 */
import { useState } from 'react'
import { aClubError, socioSumarRol } from '../../shared/api/club'
import { textoSumarSocio } from './sumarSocioTexto'
import { Aviso, Btn, Card } from './ui'
import { C } from './estilos'

export function SumarSocio({ miembro, nombre, onHecho, enLinea = false }: {
  miembro: string; nombre: string; onHecho: (texto: string) => void | Promise<void>; enLinea?: boolean
}) {
  const [abierto, setAbierto] = useState(false)
  const [verifico, setVerifico] = useState(false)
  const [mayor, setMayor] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!abierto) {
    return <Btn variant="secondary" onClick={() => setAbierto(true)} style={enLinea ? undefined : { width: '100%' }}>＋ Sumar como socio</Btn>
  }
  async function sumar() {
    setEnviando(true); setErr(null)
    try {
      const r = await socioSumarRol(miembro, verifico, mayor)
      setAbierto(false); setVerifico(false); setMayor(false)
      await onHecho(textoSumarSocio(nombre, r))
    } catch (e) { setErr(aClubError(e).message) }
    finally { setEnviando(false) }
  }
  const cuerpo = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <strong>Sumar a {nombre} como socio del Local Club</strong>
      <div style={{ fontSize: '0.82rem', color: C.muted }}>
        Sigue siendo anfitrión: su rol, sus créditos y su link del portal no cambian. Queda activo provisional y lo confirma
        otra persona (no vos) en «Altas por confirmar».
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
        <input type="checkbox" checked={verifico} onChange={e => setVerifico(e.target.checked)} />
        <span>Verifiqué que es local (no anotes ningún número de documento)</span>
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
        <input type="checkbox" checked={mayor} onChange={e => setMayor(e.target.checked)} />
        <span>Es mayor de 18 años (preguntale; el Local Club es solo para mayores)</span>
      </label>
      <div style={{ fontSize: '0.8rem', color: C.muted }}>
        Contale el aviso de privacidad: usamos su nombre y WhatsApp también para el Local Club y se puede dar de baja desde su portal.
      </div>
      {err && <Aviso tono="error">{err}</Aviso>}
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn onClick={sumar} disabled={!verifico || !mayor || enviando}>{enviando ? 'Sumando…' : 'Sumar como socio'}</Btn>
        <Btn variant="ghost" onClick={() => { setAbierto(false); setErr(null) }} disabled={enviando}>Cancelar</Btn>
      </div>
    </div>
  )
  return enLinea ? cuerpo : <Card>{cuerpo}</Card>
}
