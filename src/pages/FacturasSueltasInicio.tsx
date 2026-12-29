// Mig 274 (SPEC-aviso-fe-sueltas §5): tarjeta «🧾 Facturas sueltas · N» en el Inicio de owner, contador y manager (el
// cajero no la ve; un usuario sin local tampoco: la base devuelve 0). Con 0 no se dibuja; si alguna tiene más de 7 días,
// el número va en rojo. El número se guarda 5 minutos en el equipo (fe_conciliacion tarda ~0,3 s en prod). Si la
// lectura falla, lo dice («sin comprobar»): nunca se calla.
import { useEffect, useState } from 'react'
import { getResumenSueltas } from '../shared/api/feSueltas'
import { ORDEN, pedirTurno } from './colaInicio'
import type { AvisarTarjeta } from './FilaInicio'
import { detalleTarjeta, guardarMemoria, leerMemoria, RUTA_SUELTAS, tarjetaRoja, tarjetaVisible, veSueltas,
  type ResumenSueltas } from '../shared/fe/sueltas'

export function FacturasSueltasInicio({ rol, usuario, onIr, onEstado }: {
  rol:     string
  usuario: string
  onIr:    (path: string) => void
  onEstado?: AvisarTarjeta
}) {
  const ve = veSueltas(rol) && !!usuario
  const [datos, setDatos] = useState<ResumenSueltas | 'fallo' | null>(() => (ve ? leerMemoria(usuario, Date.now()) : null))

  useEffect(() => {
    if (!ve) return
    if (leerMemoria(usuario, Date.now())) return   // leído hace menos de 5 minutos en este equipo
    let vivo = true
    const turno = pedirTurno(ORDEN.sueltas, getResumenSueltas)   // E5: pesada, sale al final y sola
    void turno.lectura.then(r => {
      if (!vivo) return
      if (r.ok) { guardarMemoria(usuario, Date.now(), r.data); setDatos(r.data) } else setDatos('fallo')
    }).catch(() => { if (vivo) setDatos('fallo') })   // no contestó a tiempo
    return () => { vivo = false; turno.soltar() }
  }, [ve, usuario])
  const estado = datos === null ? 'cargando' : datos === 'fallo' ? 'fallo' : tarjetaVisible(datos) ? 'hay' : 'nada'
  const leida = datos !== null && datos !== 'fallo' ? datos : null
  const texto = leida ? String(leida.total) : undefined
  const rojas = leida ? leida.viejas : 0
  const rojasSinPago = leida ? leida.viejas_sin_pago : 0
  const detalle = leida ? detalleTarjeta(leida) : undefined
  useEffect(() => { onEstado?.(estado, texto, rojas, detalle, rojasSinPago) }, [estado, texto, rojas, detalle, rojasSinPago, onEstado])

  if (!ve || datos === null) return null
  if (datos === 'fallo') {
    return (
      <section className="inicio-seccion" data-bloque="fe-sueltas">
        <p className="inicio-vacio">
          <span className="pildora pildora-pendiente">sin comprobar</span> No se pudo leer el aviso de facturas sueltas.
        </p>
      </section>
    )
  }
  if (!tarjetaVisible(datos)) return null
  const roja = tarjetaRoja(datos)
  return (
    <section className="inicio-seccion" data-bloque="fe-sueltas" aria-label="Facturas sueltas">
      <ul className="inicio-pendientes">
        <li>
          <button type="button" className="inicio-pendiente" onClick={() => onIr(RUTA_SUELTAS)}>
            <span className="inicio-pendiente-texto">
              🧾 Facturas sueltas ·{' '}
              <strong data-testid="fe-sueltas-numero" data-rojo={roja ? 'si' : 'no'}
                style={roja ? { color: 'var(--c-laca)' } : undefined}>{datos.total}</strong>
              <span className="inicio-pendiente-detalle">{detalleTarjeta(datos)}</span>
            </span>
            <span className="pildora pildora-pendiente">Ver →</span>
          </button>
        </li>
      </ul>
    </section>
  )
}
