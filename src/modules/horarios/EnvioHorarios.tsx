// Horarios desde cualquier pantalla: manda los cambios guardados sin señal y, en el Inicio y en Horarios, dice qué falta mandar o
// resolver. Se carga aparte (`import()`), así no pesa en el arranque; si no se pudo cargar (sin señal), se prueba al volver.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { Aviso, Boton } from '../../shared/ui/estandar'
import type { Pendiente } from './colas'

const armaHorarios = (rol?: string) => rol === 'owner' || rol === 'manager'

function useColas(usuario: string | null, alCargar: (m: typeof import('./colas'), usuario: string) => () => void) {
  useEffect(() => {
    if (!usuario) return
    let vivo = true, parar: (() => void) | null = null
    const probar = () => { if (!parar) import('./colas').then(m => { if (vivo && !parar) parar = alCargar(m, usuario) }).catch(() => undefined) }
    probar()
    window.addEventListener('online', probar)
    return () => { vivo = false; window.removeEventListener('online', probar); parar?.() }
  }, [usuario, alCargar])
}
const enviar = (m: typeof import('./colas'), usuario: string) => m.iniciarEnvio(usuario)

/** Va una sola vez, en App: no dibuja nada. */
export default function EnvioHorarios() {
  const { profile } = useAuth()
  useColas(armaHorarios(profile?.role) ? profile!.id : null, enviar)
  return null
}

const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** Un renglón por semana con algo sin mandar o sin resolver. `menos` = la semana que ya está en pantalla. */
export function HorariosSinMandar({ menos }: { menos?: string }) {
  const { profile } = useAuth()
  const usuario = armaHorarios(profile?.role) ? profile!.id : null
  const [lista, setLista] = useState<Pendiente[]>([])
  const [mirar] = useState(() => (m: typeof import('./colas'), u: string) => { const f = () => setLista(m.pendientesDe(u)); f(); return m.suscribir(f) })
  useColas(usuario, mirar)
  const ver = usuario ? lista.filter(p => `${p.local}|${p.lunes}` !== menos) : []
  if (ver.length === 0) return null
  return (
    <div className="est" style={{ background: 'transparent' }}>
      {ver.map(p => <SinMandar key={`${p.local}|${p.lunes}`} usuario={usuario!} p={p} />)}
    </div>
  )
}

const CUANDO: Record<'senal' | 'sesion' | 'candado', string> = {
  senal: 'cuando haya señal, con la app abierta', sesion: 'cuando vuelva tu sesión. Si sigue así, salí y volvé a entrar',
  candado: 'cuando se libere otra pestaña de la app. Si sigue así, cerrá las otras pestañas',
}
const BOTONES = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0 var(--e-4)' } as const   // sin horarios.css: también va en el Inicio

function SinMandar({ usuario, p }: { usuario: string; p: Pendiente }) {
  const [aDescartar, setADescartar] = useState<{ textos: string[]; descartar: () => void } | null>(null)
  const semana = `${+p.lunes.slice(8)} ${MES[+p.lunes.slice(5, 7) - 1]}`
  // Lo rechazado puede ser de un local al que ya no se entra: «Abrir la semana» no llega y desde acá es la única forma de sacarlo
  const sePuede = p.motivo === 'error' || p.topes > 0
  const preguntar = () => void import('./colas').then(m => m.loPendiente({ usuario, local: p.local, lunes: p.lunes })).then(setADescartar).catch(() => undefined)
  if (aDescartar && sePuede) return (
    <Aviso tipo="atencion" titulo={`¿Descartar lo tuyo de la semana del ${semana}?`}>
      Se pierde esto, que no llegó a guardarse en el horario. No se puede deshacer.
      <ul style={{ paddingLeft: '1.2em' }}>{aDescartar.textos.map((t, i) => <li key={i}>{t}</li>)}</ul>
      <span style={BOTONES}>
        <Boton variante="peligro" onClick={() => { aDescartar.descartar(); setADescartar(null) }}>Descartar</Boton>
        <Boton variante="texto" onClick={() => setADescartar(null)}>No, dejarlo</Boton>
      </span>
    </Aviso>
  )
  return (
    <Aviso tipo="atencion" titulo={`Horarios, semana del ${semana}:`}>
      {[p.cambios > 0 && (p.motivo === 'motivo' ? `${plural(p.cambios, 'cambio espera', 'cambios esperan')} un motivo, porque otra persona la publicó`
          : p.motivo === 'error' ? `${plural(p.cambios, 'cambio no se pudo', 'cambios no se pudieron')} guardar`
          : `${plural(p.cambios, 'cambio sin mandar', 'cambios sin mandar')}. Se ${p.cambios === 1 ? 'manda solo' : 'mandan solos'} ${CUANDO[p.motivo]}`),
        p.topes > 0 && `${plural(p.topes, 'cambio tuyo no entró', 'cambios tuyos no entraron')}: hay que resolver${p.topes === 1 ? 'lo' : 'los'}`,
        !p.guardada && 'Este aparato todavía no los pudo guardar: no cierres la app'].filter(Boolean).join(' · ')}.
      <span style={BOTONES}><Link className="est-btn texto" to={`/horarios?local=${encodeURIComponent(p.local)}&semana=${p.lunes}`}>Abrir la semana</Link>
      {sePuede && <Boton variante="texto" onClick={preguntar}>Descartar</Boton>}</span>
    </Aviso>
  )
}
