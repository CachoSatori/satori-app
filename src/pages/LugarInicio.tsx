/**
 * E5: el lugar fijo de una tarjeta del Inicio. Está desde el primer dibujo y mide siempre lo mismo (index.css), así nada se
 * corre bajo el dedo cuando llega una lectura. Mientras no se leyó dice «revisando…», nunca «sin» ni cero. Si el contenido
 * no entra, «Ver todo» lo abre. Con `data-abrir` adentro (un error o algo por confirmar) se abre solo.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Lo que cada tarjeta avisa al Inicio. `nada` = se leyó y no hay nada. */
export type EstadoTarjeta = 'cargando' | 'nada' | 'hay' | 'fallo'

export function LugarInicio({ id, titulo, nada, estado, alto, cuantos, children }: {
  id: string; titulo: string; nada: string; estado: EstadoTarjeta; alto: 'fila' | 'lista' | 'hoy'
  /** Cuántos renglones hay en total, para «Ver todo (N)». */
  cuantos?: number; children: ReactNode
}) {
  const caja = useRef<HTMLDivElement>(null)
  const contenido = useRef<HTMLDivElement>(null)
  const [sobra, setSobra] = useState(false)
  const [abierto, setAbierto] = useState(false)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !caja.current || !contenido.current) return
    const c = caja.current, d = contenido.current
    const o = new ResizeObserver(() => { if (!c.dataset.abierto) setSobra(d.scrollHeight > c.clientHeight + 1) })
    o.observe(d); o.observe(c)
    return () => o.disconnect()
  }, [])
  return (
    <div ref={caja} className={`inicio-lugar inicio-lugar-${alto}`} data-lugar={id} data-estado={estado} data-abierto={abierto ? 'si' : undefined}>
      <div ref={contenido}>
        {estado === 'cargando' && <p className="inicio-vacio">{titulo}: revisando…</p>}
        {estado === 'nada' && <p className="inicio-vacio">{nada}</p>}
        {children}
      </div>
      {sobra && (
        <button type="button" className="inicio-lugar-ver" aria-expanded={abierto} aria-label={`${abierto ? 'Ver menos' : 'Ver todo'}: ${titulo}`}
          onClick={() => setAbierto(a => !a)}>{abierto ? 'Ver menos' : cuantos ? `Ver todo (${cuantos})` : 'Ver todo'}</button>
      )}
    </div>
  )
}
