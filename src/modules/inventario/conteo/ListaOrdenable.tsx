// Lista que se ordena arrastrando (dedo o mouse, desde la manija ⠿) y con ▲ ▼ (teclado y lectores de pantalla).
// El orden es el de la estantería: así aparece en el conteo.
import { useRef, useState, type ReactNode } from 'react'
import { mover } from './conteoLogica'

export function ListaOrdenable<T>({ items, clave, render, onCambio, etiqueta, deshabilitada }: {
  items: readonly T[]
  clave: (x: T) => string
  render: (x: T, i: number) => ReactNode
  onCambio: (nuevo: T[]) => void
  etiqueta: (x: T) => string
  deshabilitada?: boolean
}) {
  const ref = useRef<HTMLOListElement>(null)
  const [arrastrando, setArrastrando] = useState<number | null>(null)
  const [sobre, setSobre] = useState<number | null>(null)

  const indiceEn = (y: number): number => {
    const filas = Array.from(ref.current?.children ?? []) as HTMLElement[]
    for (let i = 0; i < filas.length; i++) {
      const r = filas[i].getBoundingClientRect()
      if (y < r.top + r.height / 2) return i
    }
    return Math.max(0, filas.length - 1)
  }

  return (
    <ol className="cnt-ordenable" ref={ref}>
      {items.map((x, i) => (
        <li key={clave(x)} className={`cnt-ordenable-fila${arrastrando === i ? ' arrastrando' : ''}${sobre === i && arrastrando !== null && arrastrando !== i ? ' sobre' : ''}`}>
          <span className="cnt-manija" aria-hidden="true" title="Arrastrá para ordenar"
            style={{ touchAction: 'none' }}
            onPointerDown={e => {
              if (deshabilitada) return
              e.currentTarget.setPointerCapture?.(e.pointerId)
              setArrastrando(i); setSobre(i)
            }}
            onPointerMove={e => { if (arrastrando !== null) setSobre(indiceEn(e.clientY)) }}
            onPointerUp={() => {
              if (arrastrando !== null && sobre !== null && sobre !== arrastrando) onCambio(mover(items, arrastrando, sobre))
              setArrastrando(null); setSobre(null)
            }}
            onPointerCancel={() => { setArrastrando(null); setSobre(null) }}>⠿</span>
          <span className="cnt-ordenable-cuerpo">{render(x, i)}</span>
          <span className="cnt-ordenable-flechas">
            <button type="button" aria-label={`Subir ${etiqueta(x)}`} disabled={deshabilitada || i === 0}
              onClick={() => onCambio(mover(items, i, i - 1))}>▲</button>
            <button type="button" aria-label={`Bajar ${etiqueta(x)}`} disabled={deshabilitada || i === items.length - 1}
              onClick={() => onCambio(mover(items, i, i + 1))}>▼</button>
          </span>
        </li>
      ))}
    </ol>
  )
}
