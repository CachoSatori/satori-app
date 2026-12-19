/**
 * Mig 173 (D-cumple-2, firmada por el dueño el 15-nov) · Inicio de owner y manager: «Cumpleaños en los próximos N días».
 * N = «días antes» del beneficio del local (Club → Promociones). Socios ACTIVOS que dieron su cumpleaños con permiso
 * (no hace falta el opt-in de ofertas: el beneficio es parte de su cuenta). Cada socio tiene «WhatsApp ↗»: la base marca
 * «enviado» (una vez por socio y por año del cumpleaños; queda auditado) y devuelve el número; se abre WhatsApp con el
 * saludo en «usted», el beneficio vigente y el link de reserva. Lo manda la persona a mano.
 * 19-dic (ronda 2, mig 290): «enviado» se marca SOLO con WhatsApp abierto. Primero `club_cumple_preparar` (no marca) arma
 * el mensaje; con la pestaña todavía abierta después de esa espera, se carga wa.me y recién ahí `club_cumple_enviar` marca.
 * Si la cerraron mientras esperaba: «No se abrió WhatsApp. Probá de nuevo.» y no se marca. Si el navegador no abre pestañas
 * (PWA del iPhone, bloqueador): WhatsApp en la misma ventana, SIN marcar; al volver, «¿Se abrió WhatsApp? Marcar enviado»
 * y la persona lo confirma (o «No se abrió»).
 * Si el beneficio está apagado, no hay nadie o la lectura falla (p. ej. la base sin la 173), no se muestra nada.
 * Mig 186 (backlog del Club firmado el 16-nov): el OWNER ve además «Ya saludados» (los marcados de esta ventana) y puede
 * «Deshacer enviado» con una nota obligatoria (queda auditada); el socio vuelve a la lista. El manager no lo ve. Si la
 * base no tiene la 186, esa parte no se muestra.
 */
import { useEffect, useState } from 'react'
import type { CumpleEnviado, CumpleProximo, CumpleProximos } from '../../shared/api/club'
import { todayCR } from '../../shared/utils'
import {
  MSG_CONFIRMAR_ABRIO, MSG_NO_ABRIO, cuandoCumple, guardarPendiente, leerPendiente, linkCumpleWhatsApp, navegar, nuevaPendiente,
  type CumplePendiente,
} from './cumple'

/** Abre la pestaña en blanco en el mismo clic. `null` si el navegador no la abrió (PWA del iPhone, bloqueador, sin
 *  `window`, o la devolvió ya cerrada): en ese caso se va a WhatsApp en la misma ventana y se pregunta al volver. */
function abrirPestana(): Window | null {
  if (typeof window === 'undefined' || typeof window.open !== 'function') return null
  try {
    const w = window.open('', '_blank')
    return w && !w.closed ? w : null
  } catch { return null }
}

export function CumplesInicio({ rol }: { rol: string | null | undefined }) {
  const [datos, setDatos] = useState<CumpleProximos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState<string | null>(null)
  const [enviados, setEnviados] = useState<CumpleEnviado[]>([])
  const [recarga, setRecarga] = useState(0)
  const [pendiente, setPendiente] = useState<CumplePendiente | null>(() => leerPendiente())
  const esOwner = rol === 'owner'
  useEffect(() => {
    let vivo = true
    import('../../shared/api/club')
      .then(async m => {
        await m.asegurarLocalParaRol(rol)
        const d = await m.getCumpleProximos()
        if (vivo) setDatos(d)
        // «Ya saludados»: solo owner; sin la 186 (o con error) no se muestra
        const e = esOwner ? await m.getCumplesEnviados().catch(() => [] as CumpleEnviado[]) : []
        if (vivo) setEnviados(e)
      })
      .catch(() => { if (vivo) setDatos(null) })
    return () => { vivo = false }
  }, [rol, esOwner, recarga])
  if (!datos || !datos.activo || (datos.socios.length === 0 && enviados.length === 0)) return null

  async function deshacer(s: CumpleEnviado) {
    const nota = window.prompt(`Deshacer «enviado» del saludo a ${s.nombre}. Vuelve a la lista para mandárselo de nuevo. Motivo (queda registrado):`)
    if (nota === null) return
    setError(null); setEnviando(s.miembro_id)
    try {
      const m = await import('../../shared/api/club')
      await m.deshacerEnvioCumple(s.miembro_id, nota.trim())
      setRecarga(n => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo deshacer: probá de nuevo.')
    } finally { setEnviando(null) }
  }

  const quitar = (miembro: string) => setDatos(d => d && { ...d, socios: d.socios.filter(s => s.miembro_id !== miembro) })
  const olvidarPendiente = () => { guardarPendiente(null); setPendiente(null) }

  /** Marca «enviado» (club_cumple_enviar) y saca al socio de la lista. */
  async function marcar(miembro: string) {
    const m = await import('../../shared/api/club')
    await m.enviarCumple(miembro)
    quitar(miembro)
  }

  async function enviar(s: CumpleProximo) {
    setError(null)
    // la pestaña se abre YA (en el clic): si se abre después de esperar a la base, el navegador la bloquea.
    const w = abrirPestana()
    setEnviando(s.miembro_id)
    let abierto = false
    try {
      const m = await import('../../shared/api/club')
      const e = await m.prepararCumple(s.miembro_id)   // NO marca
      const link = linkCumpleWhatsApp(e, todayCR())
      if (!link) { w?.close(); setError('Ese socio no tiene un WhatsApp válido: corregilo en su ficha. No quedó marcado.'); return }
      if (!w) {
        // PWA del iPhone o pestaña bloqueada: WhatsApp en esta misma ventana, SIN marcar; al volver se pregunta.
        const p = nuevaPendiente(s.miembro_id, s.nombre)
        guardarPendiente(p); setPendiente(p)
        navegar.assign(link)
        return
      }
      // después de esperar a la base: si la pestaña ya no está (la cerraron), no hay WhatsApp y no se marca
      if (w.closed) { setError(MSG_NO_ABRIO); return }
      w.location.href = link
      abierto = true
      await marcar(s.miembro_id)
    } catch (e) {
      if (!abierto) w?.close()   // con WhatsApp ya abierto no se cierra: solo se avisa (p. ej. otra persona lo marcó)
      setError(e instanceof Error ? e.message : 'No se pudo marcar: probá de nuevo.')
    } finally { setEnviando(null) }
  }

  async function confirmarPendiente(p: CumplePendiente) {
    setError(null); setEnviando(p.miembro)
    try {
      await marcar(p.miembro)
      olvidarPendiente()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo marcar: probá de nuevo.')
    } finally { setEnviando(null) }
  }

  const n = datos.socios.length
  return (
    <section className="inicio-seccion" aria-labelledby="inicio-club-cumples">
      <h2 id="inicio-club-cumples" className="inicio-subtitulo">
        Cumpleaños en los próximos {datos.dias_antes} {datos.dias_antes === 1 ? 'día' : 'días'}: {n} {n === 1 ? 'socio' : 'socios'}
      </h2>
      <p className="inicio-vacio">Beneficio: {datos.beneficio}. Cada saludo se manda una vez por año; queda marcado como enviado cuando se abre WhatsApp.</p>
      {error && <p className="inicio-vacio" role="alert"><span className="pildora pildora-pendiente">error</span> {error}</p>}
      {pendiente && datos.socios.some(s => s.miembro_id === pendiente.miembro) && (
        <div className="inicio-vacio" role="status">
          <p>{MSG_CONFIRMAR_ABRIO.split('?')[0]}? (saludo a {pendiente.nombre}). Si lo mandaste, marcalo; si no, probá de nuevo.</p>
          <button type="button" className="btn-primary" disabled={enviando !== null} onClick={() => confirmarPendiente(pendiente)}>
            {enviando === pendiente.miembro ? 'Marcando…' : 'Marcar enviado'}
          </button>{' '}
          <button type="button" className="btn-secondary" disabled={enviando !== null} onClick={olvidarPendiente}>No se abrió</button>
        </div>
      )}
      <ul className="inicio-pendientes">
        {datos.socios.map(s => (
          <li key={s.miembro_id}>
            <button type="button" className="inicio-pendiente" disabled={!s.con_whatsapp || enviando !== null}
              onClick={() => enviar(s)} aria-label={`Mandar saludo de cumpleaños por WhatsApp a ${s.nombre}`}>
              <span className="inicio-pendiente-texto">
                {s.nombre}
                <span className="inicio-pendiente-detalle">{s.con_whatsapp ? `Cumple ${cuandoCumple(s.faltan)}.` : 'Sin WhatsApp cargado.'}</span>
              </span>
              <span className="pildora pildora-pendiente">{enviando === s.miembro_id ? 'Abriendo…' : 'WhatsApp ↗'}</span>
            </button>
          </li>
        ))}
      </ul>
      {esOwner && enviados.length > 0 && (
        <>
          <p className="inicio-vacio">Ya saludados ({enviados.length}). Si se marcó por error, deshacelo con un motivo:</p>
          <ul className="inicio-pendientes">
            {enviados.map(s => (
              <li key={s.miembro_id}>
                <button type="button" className="inicio-pendiente" disabled={enviando !== null}
                  onClick={() => deshacer(s)} aria-label={`Deshacer «enviado» del saludo a ${s.nombre}`}>
                  <span className="inicio-pendiente-texto">
                    {s.nombre}
                    <span className="inicio-pendiente-detalle">{`Cumple ${cuandoCumple(s.faltan)}. Saludo marcado como enviado.`}</span>
                  </span>
                  <span className="pildora pildora-pendiente">{enviando === s.miembro_id ? 'Deshaciendo…' : 'Deshacer'}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
