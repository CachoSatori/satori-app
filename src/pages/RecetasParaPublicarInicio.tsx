// Recetario PR 5 (SPEC-recetario-consumo-por-producto §2.2 y §2.9): renglón «📋 Recetas para publicar · N» en el Inicio
// del dueño y del contador (los que publican, D-RC-2). El manager no lo ve: solo mira, no publica. Con 0 no se dibuja.
// Si la lectura falla, lo dice («sin comprobar»): nunca se calla. Suma todos los locales de quien mira.
import { useEffect, useState } from 'react'
import { contarParaPublicar, RUTA_PARA_PUBLICAR, vePublicar } from './recetasParaPublicar'

export function RecetasParaPublicarInicio({ rol, usuario, onIr }: { rol: string; usuario: string; onIr: (path: string) => void }) {
  const ve = vePublicar(rol) && !!usuario
  const [n, setN] = useState<number | 'fallo' | null>(null)
  useEffect(() => {
    if (!ve) return
    let vivo = true
    void contarParaPublicar().then(x => { if (vivo) setN(x) })
    return () => { vivo = false }
  }, [ve, usuario])

  if (!ve || n === null || n === 0) return null
  if (n === 'fallo') {
    return (
      <section className="inicio-seccion" data-bloque="recetas-publicar">
        <p className="inicio-vacio"><span className="pildora pildora-pendiente">sin comprobar</span> No se pudo leer cuántas recetas hay para publicar.</p>
      </section>
    )
  }
  return (
    <section className="inicio-seccion" data-bloque="recetas-publicar" aria-label="Recetas para publicar">
      <ul className="inicio-pendientes">
        <li>
          <button type="button" className="inicio-pendiente" onClick={() => onIr(RUTA_PARA_PUBLICAR)}>
            <span className="inicio-pendiente-texto">
              📋 Recetas para publicar · <strong data-testid="recetas-publicar-numero">{n}</strong>
              <span className="inicio-pendiente-detalle">Las revisaron los jefes: publicalas en un toque.</span>
            </span>
            <span className="pildora pildora-pendiente">Ver →</span>
          </button>
        </li>
      </ul>
    </section>
  )
}
