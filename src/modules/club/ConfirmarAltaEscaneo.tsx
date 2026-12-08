/**
 * Decisión del dueño (7-dic, opción b): al escanear el QR de un socio con alta PROVISIONAL, si quien escanea es manager
 * u owner y NO es quien cargó (o validó) esa alta, la pantalla le ofrece confirmarla ahí mismo, con la persona enfrente.
 * Cajero, o la misma persona que la cargó: el aviso de siempre, sin botón. La regla de cuatro ojos no cambia (#478):
 * la base manda (`club_socio_confirmar`: solo owner o manager, de su local, distinto de `registrado_por`; si no,
 * «La cargaste vos…»). El cliente solo decide si OFRECE el botón, con `puedo_confirmar` de `club_socios_por_confirmar`.
 * No toca la visita: el recuadro de la visita sigue igual, confirmar o no.
 */
import { useEffect, useState } from 'react'
import { aClubError, getSociosPorConfirmar, socioConfirmar, type SocioPorConfirmar } from '../../shared/api/club'
import { gestionaAltas, NOTA_CONFIRMAR_ESCANEO, ofreceConfirmarEnEscaneo } from './confirmarAltaReglas'
import { Aviso, Btn } from './ui'
import { fmtFechaHora } from './estilos'

type Lectura = { estado: 'cargando' } | { estado: 'listo'; fila: SocioPorConfirmar | null } | { estado: 'error' }

export function AvisoAltaProvisional({ miembro, nombre, provisionalHasta, rol }: {
  miembro: string; nombre: string; provisionalHasta: string; rol: string | null | undefined
}) {
  const gestiona = gestionaAltas(rol)
  const [lectura, setLectura] = useState<Lectura>({ estado: 'cargando' })
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [confirmada, setConfirmada] = useState(false)

  useEffect(() => {
    if (!gestiona) return
    let vivo = true
    getSociosPorConfirmar()
      .then(filas => { if (vivo) setLectura({ estado: 'listo', fila: filas.find(f => f.miembro_id === miembro) ?? null }) })
      .catch(() => { if (vivo) setLectura({ estado: 'error' }) })
    return () => { vivo = false }
  }, [gestiona, miembro])

  async function confirmar() {
    setEnviando(true); setErr(null)
    try { await socioConfirmar(miembro, NOTA_CONFIRMAR_ESCANEO); setConfirmada(true) }
    catch (e) { setErr(aClubError(e).message) }
    finally { setEnviando(false) }
  }

  if (confirmada) return <Aviso tono="ok">Alta de {nombre} confirmada. Ya no es provisional.</Aviso>

  const hasta = fmtFechaHora(provisionalHasta)
  const fila = lectura.estado === 'listo' ? lectura.fila : null
  if (ofreceConfirmarEnEscaneo(rol, fila)) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Aviso tono="info">Alta provisional hasta el {hasta}: confirmala ahora que tenés a la persona enfrente.</Aviso>
        {err && <Aviso tono="error">{err}</Aviso>}
        <Btn onClick={confirmar} disabled={enviando}>{enviando ? 'Confirmando…' : 'Confirmar alta ahora'}</Btn>
      </div>
    )
  }
  if (gestiona && fila && !fila.puedo_confirmar) {
    return <Aviso tono="info">Alta provisional hasta el {hasta}: tiene el beneficio. La cargaste vos: la confirma otro manager u owner.</Aviso>
  }
  return <Aviso tono="info">Alta provisional hasta el {hasta}: tiene el beneficio; falta que la confirme un manager.</Aviso>
}
