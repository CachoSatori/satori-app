// Horarios desde cualquier pantalla: manda los cambios guardados sin señal y, en el Inicio y en Horarios, dice qué falta mandar o
// resolver. Se carga aparte (`import()`), así no pesa en el arranque; si no se pudo cargar (sin señal), se prueba al volver.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { Aviso } from '../../shared/ui/estandar'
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
      {ver.map(p => (
        <Aviso key={`${p.local}|${p.lunes}`} tipo="atencion" titulo={`Horarios, semana del ${+p.lunes.slice(8)} ${MES[+p.lunes.slice(5, 7) - 1]}:`}>
          {[p.cambios > 0 && (p.motivo === 'motivo' ? `${plural(p.cambios, 'cambio espera', 'cambios esperan')} un motivo, porque otra persona la publicó`
              : p.motivo === 'error' ? `${plural(p.cambios, 'cambio no se pudo', 'cambios no se pudieron')} guardar`
              : `${plural(p.cambios, 'cambio sin mandar', 'cambios sin mandar')}. Se ${p.cambios === 1 ? 'manda solo' : 'mandan solos'} cuando haya señal, con la app abierta`),
            p.topes > 0 && `${plural(p.topes, 'cambio tuyo no entró', 'cambios tuyos no entraron')}: hay que resolver${p.topes === 1 ? 'lo' : 'los'}`].filter(Boolean).join(' · ')}.{' '}
          <Link className="est-btn texto" to={`/horarios?local=${encodeURIComponent(p.local)}&semana=${p.lunes}`}>Abrir la semana</Link>
        </Aviso>
      ))}
    </div>
  )
}
