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
 * Ronda 3: «Marcar enviado» queda deshabilitado mientras espera a la base (y un candado evita el doble toque); si la base
 * contesta «Ya se le mandó», es éxito: sin error y con la lista refrescada. En la computadora, si el marcado falla con
 * WhatsApp ya abierto, el reintento es solo «Marcar enviado» (no vuelve a abrir WhatsApp). La pendiente guardada en el
 * teléfono lleva usuario y local: solo la ve ese usuario en ese local, y se borra al cerrar sesión (useAuth).
 * Si el beneficio está apagado, no hay nadie o la lectura falla (p. ej. la base sin la 173), no se muestra nada.
 * Mig 186 (backlog del Club firmado el 16-nov): el OWNER ve además «Ya saludados» (los marcados de esta ventana) y puede
 * «Deshacer enviado» con una nota obligatoria (queda auditada); el socio vuelve a la lista. El manager no lo ve. Si la
 * base no tiene la 186, esa parte no se muestra.
 */
import { useEffect, useRef, useState } from 'react'
import type { CumpleEnviado, CumpleProximo, CumpleProximos } from '../../shared/api/club'
import { ORDEN, pedirTurno } from '../../pages/colaInicio'
import type { AvisarTarjeta } from '../../pages/FilaInicio'
import { useAuth } from '../../shared/hooks/useAuth'
import { todayCR } from '../../shared/utils'
import {
  MSG_ABIERTO_SIN_MARCAR, MSG_CONFIRMAR_ABRIO, MSG_NO_ABRIO, cuandoCumple, esYaMandado, guardarPendiente, leerPendiente,
  linkCumpleWhatsApp, navegar, nuevaPendiente, pendienteDe, type CumplePendiente,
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

export function CumplesInicio({ rol, onEstado }: { rol: string | null | undefined; onEstado?: AvisarTarjeta }) {
  const [datos, setDatos] = useState<CumpleProximos | null>(null)
  const [lectura, setLectura] = useState<'cargando' | 'lista' | 'fallo'>('cargando')   // E5: lo dice el lugar de la tarjeta
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState<string | null>(null)
  const [enviados, setEnviados] = useState<CumpleEnviado[]>([])
  const [recarga, setRecarga] = useState(0)
  const [pendiente, setPendiente] = useState<CumplePendiente | null>(() => leerPendiente())
  const ocupado = useRef(false)   // candado síncrono: dos toques en el mismo instante no llegan dos veces a la base
  const usuario = useAuth().profile?.id ?? null
  const esOwner = rol === 'owner'
  useEffect(() => {
    let vivo = true
    const turno = pedirTurno(ORDEN.cumples, () => import('../../shared/api/club')
      .then(async m => {
        await m.asegurarLocalParaRol(rol)
        const d = await m.getCumpleProximos()
        // «Ya saludados»: solo owner; sin la 186 (o con error) no se muestra
        const e = esOwner ? await m.getCumplesEnviados().catch(() => [] as CumpleEnviado[]) : []
        return { d, e }
      }))
    // El estado sale solo del turno: lo que llega después del tope se ignora (si no, «sin comprobar» pasaba a «nada»).
    turno.lectura
      .then(({ d, e }) => { if (vivo) { setDatos(d); setEnviados(e); setLectura('lista') } })
      .catch(() => { if (vivo) { setDatos(null); setLectura('fallo') } })
    return () => { vivo = false; turno.soltar() }
  }, [rol, esOwner, recarga])
  const nada = !datos || !datos.activo || (datos.socios.length === 0 && enviados.length === 0)
  const estado = lectura !== 'lista' ? lectura : nada ? 'nada' : 'hay'
  // Un saludo por confirmar (al volver de WhatsApp) se dice en la fila: cerrada, no puede quedar escondido.
  const porConfirmar = !!datos && !!pendiente && pendienteDe(pendiente, usuario, datos.location_id) && datos.socios.some(s => s.miembro_id === pendiente.miembro)
  const texto = !datos ? undefined : porConfirmar ? `${datos.socios.length} · falta confirmar uno`
    : datos.socios.length === 0 ? `${enviados.length} ya ${enviados.length === 1 ? 'saludado' : 'saludados'}` : String(datos.socios.length)
  useEffect(() => { onEstado?.(estado, texto) }, [estado, texto, onEstado])
  if (!datos || nada) return null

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

  /** Marca «enviado» (club_cumple_enviar) y saca al socio de la lista. «Ya se le mandó» = éxito (ya estaba marcado):
   *  también lo saca y refresca la lista desde la base. */
  async function marcar(miembro: string) {
    const m = await import('../../shared/api/club')
    try {
      await m.enviarCumple(miembro)
    } catch (e) {
      if (!esYaMandado(e)) throw e
      setRecarga(n => n + 1)
    }
    quitar(miembro)
  }

  async function enviar(s: CumpleProximo) {
    if (ocupado.current || !datos) return
    ocupado.current = true
    const local = datos.location_id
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
        // Sin usuario no se guarda nada: no habría a quién mostrárselo.
        if (!usuario) { setError('No se pudo abrir WhatsApp: volvé a entrar y probá de nuevo. No quedó marcado.'); return }
        const p = nuevaPendiente(s.miembro_id, s.nombre, usuario, local)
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
      if (!abierto) {
        w?.close()
        setError(e instanceof Error ? e.message : 'No se pudo marcar: probá de nuevo.')
      } else {
        // WhatsApp ya está abierto: no se cierra ni se vuelve a abrir; el reintento es solo «Marcar enviado».
        if (usuario) { const p = nuevaPendiente(s.miembro_id, s.nombre, usuario, local, true); guardarPendiente(p); setPendiente(p) }
        setError(`${MSG_ABIERTO_SIN_MARCAR}${e instanceof Error ? ` (${e.message})` : ''}`)
      }
    } finally { setEnviando(null); ocupado.current = false }
  }

  async function confirmarPendiente(p: CumplePendiente) {
    if (ocupado.current) return
    ocupado.current = true
    setError(null); setEnviando(p.miembro)
    try {
      await marcar(p.miembro)
      olvidarPendiente()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo marcar: probá de nuevo.')
    } finally { setEnviando(null); ocupado.current = false }
  }

  // la pendiente se muestra solo a quien la dejó, en el mismo local, y si el socio sigue en la lista
  const pend = porConfirmar ? pendiente : null

  const n = datos.socios.length
  return (
    <section className="inicio-seccion" aria-labelledby="inicio-club-cumples">
      <h2 id="inicio-club-cumples" className="inicio-subtitulo">
        Cumpleaños en los próximos {datos.dias_antes} {datos.dias_antes === 1 ? 'día' : 'días'}: {n} {n === 1 ? 'socio' : 'socios'}
      </h2>
      <p className="inicio-vacio">Beneficio: {datos.beneficio}. Cada saludo se manda una vez por año; queda marcado como enviado cuando se abre WhatsApp.</p>
      {error && <p className="inicio-vacio" role="alert"><span className="pildora pildora-pendiente">error</span> {error}</p>}
      {pend && (
        <div className="inicio-vacio" role="status">
          {pend.abierto
            ? <p>WhatsApp ya se abrió (saludo a {pend.nombre}). Si lo mandaste, marcalo.</p>
            : <p>{MSG_CONFIRMAR_ABRIO.split('?')[0]}? (saludo a {pend.nombre}). Si lo mandaste, marcalo; si no, probá de nuevo.</p>}
          <button type="button" className="btn-primary" disabled={enviando !== null} onClick={() => confirmarPendiente(pend)}>
            {enviando === pend.miembro ? 'Marcando…' : 'Marcar enviado'}
          </button>
          {!pend.abierto && <>{' '}
            <button type="button" className="btn-secondary" disabled={enviando !== null} onClick={olvidarPendiente}>No se abrió</button></>}
        </div>
      )}
      <ul className="inicio-pendientes">
        {datos.socios.map(s => (
          <li key={s.miembro_id}>
            <button type="button" className="inicio-pendiente"
              disabled={!s.con_whatsapp || enviando !== null || (pend?.abierto === true && pend.miembro === s.miembro_id)}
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
