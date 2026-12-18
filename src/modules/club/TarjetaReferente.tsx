/**
 * IDEA A-008 (18-dic, el dueño) · Ficha del referente → «Tarjeta para huéspedes».
 *
 *  · «⬇ Tarjeta para imprimir (PDF A5)» y «⬇ Imagen para WhatsApp (PNG)»: la tarjeta del diseño aprobado con el MISMO QR
 *    de la ficha (`urlReferente(codigo)`). El nombre grande es el negocio (o el nombre, si no tiene negocio).
 *  · «Enviar tarjeta por WhatsApp»: wa.me al WhatsApp del referente con el link de SU portal (ahí baja o comparte la
 *    tarjeta). Como «Portal del socio»: owner siempre, manager solo de sus locales (`puedeLinkPortalDe`, la misma regla de
 *    la base en `club_miembro_token`), y «¿Este es su WhatsApp?» antes de abrir (hallazgo 230). Sin WhatsApp cargado, el
 *    botón queda apagado con la explicación. El token se pide recién al tocar (queda en la auditoría como siempre).
 *  · El cajero nunca llega acá (su Miembros es la ficha de solo lectura); igual, sin owner/manager no se muestra el envío.
 * Nada de canje ni de base cambia.
 */
import { useEffect, useState } from 'react'
import { getLocalesClub, tokenPortal, aClubError } from '../../shared/api/club'
import { urlPortal, urlReferente } from './qrFormato'
import { linkTarjetaWhatsApp, puedeLinkPortalDe } from './altaWhatsApp'
import { ConfirmarWhatsApp } from './ConfirmarWhatsApp'
import { archivoTarjeta, bajarArchivo, tarjetaPdf, tarjetaPng, type DatosTarjeta } from './tarjetaReferente'
import { Btn, Card } from './ui'
import { C } from './estilos'

export const SIN_WHATSAPP_TARJETA = 'No tiene WhatsApp cargado: agregalo con «Editar» para mandarle la tarjeta.'

export function TarjetaReferente({ miembro, nombre, negocio, codigo, locationId, tel, rol, misLocales, onEditar, onAviso }: {
  miembro: string; nombre: string; negocio: string | null; codigo: string; locationId: string | null | undefined
  tel: string | null; rol: string | null | undefined; misLocales: string[] | null
  onEditar: () => void; onAviso: (a: { tono: 'ok' | 'error'; t: string }) => void
}) {
  const [lugar, setLugar] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<'pdf' | 'png' | 'wa' | null>(null)
  const [url, setUrl] = useState<string | null>(null)   // con url: mostrando «¿Este es su WhatsApp?»
  // LC-ML: el pie nombra el local solo si hay uno encendido (la misma regla que el portal)
  useEffect(() => {
    let vivo = true
    getLocalesClub().then(l => {
      const on = l.filter(x => x.activo)
      if (vivo) setLugar(on.length === 1 ? on[0].nombre : null)
    }).catch(() => {})
    return () => { vivo = false }
  }, [])

  const puedeEnviar = puedeLinkPortalDe(rol, locationId, misLocales)
  const tieneTel = !!tel?.replace(/\D/g, '')

  async function bajar(formato: 'pdf' | 'png') {
    if (!codigo) return
    setOcupado(formato)
    try {
      const d: DatosTarjeta = { negocio: (negocio ?? '').trim() || nombre, codigo, url: urlReferente(codigo), lugar }
      const b = formato === 'pdf' ? await tarjetaPdf(d, import.meta.env.BASE_URL) : await tarjetaPng(d, import.meta.env.BASE_URL)
      bajarArchivo(b, archivoTarjeta(codigo, formato))
      onAviso({ tono: 'ok', t: formato === 'pdf' ? 'Tarjeta para imprimir descargada (PDF A5).' : 'Imagen para WhatsApp descargada.' })
    } catch (e) { onAviso({ tono: 'error', t: e instanceof Error ? e.message : 'No se pudo generar la tarjeta.' }) }
    finally { setOcupado(null) }
  }

  async function pedirConfirmacion() {
    if (!tieneTel) return
    setOcupado('wa')
    try { setUrl(urlPortal(await tokenPortal(miembro))) }
    catch (e) { onAviso({ tono: 'error', t: aClubError(e).message }) }
    finally { setOcupado(null) }
  }
  function mandar() {
    // sincrónico dentro del toque de «Sí, es este»: el navegador no bloquea la ventana nueva
    const link = url && tel ? linkTarjetaWhatsApp(tel, nombre, url, tel) : null
    setUrl(null)
    if (!link) { onAviso({ tono: 'error', t: 'No se pudo armar el link de WhatsApp: copiá el link del portal.' }); return }
    window.open(link, '_blank', 'noopener')
    onAviso({ tono: 'ok', t: 'Se abrió WhatsApp: revisá el mensaje y mandalo.' })
  }

  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Tarjeta para huéspedes</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        La tarjeta de Satori con este mismo QR: para imprimir (A5) o para mandar por WhatsApp. El referente también la baja desde su portal.
      </div>
      {url ? (
        <ConfirmarWhatsApp tel={tel ?? ''} enviando={false} onSi={mandar} onCorregir={() => { setUrl(null); onEditar() }} />
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Btn variant="secondary" onClick={() => bajar('pdf')} disabled={!codigo || ocupado != null}>
            {ocupado === 'pdf' ? 'Generando…' : '⬇ Tarjeta para imprimir (PDF A5)'}
          </Btn>
          <Btn variant="secondary" onClick={() => bajar('png')} disabled={!codigo || ocupado != null}>
            {ocupado === 'png' ? 'Generando…' : '⬇ Imagen para WhatsApp (PNG)'}
          </Btn>
          {puedeEnviar && (
            <Btn onClick={pedirConfirmacion} disabled={!tieneTel || ocupado != null} title={tieneTel ? undefined : SIN_WHATSAPP_TARJETA}>
              Enviar tarjeta por WhatsApp
            </Btn>
          )}
        </div>
      )}
      {puedeEnviar && !tieneTel && !url && (
        <div style={{ fontSize: '0.82rem', color: C.muted, marginTop: 6 }}>{SIN_WHATSAPP_TARJETA}</div>
      )}
    </Card>
  )
}
