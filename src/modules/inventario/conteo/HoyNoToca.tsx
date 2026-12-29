// 339 · Lo que hoy no toca contar: se ve plegado, abajo de lo que sí, y se puede contar igual. Lo que toca lo dice la base (`tocaLogica`).
import { useState, type ReactNode } from 'react'
import { fechaLarga, listaY, resuelto, type LugarConteo, type ProductoConteo, type ValorLinea } from './conteoLogica'
import { textoOtroDia } from './tocaLogica'

function Plegado({ titulo, nota, abierto, onCambiar, testid, children }: { titulo: string; nota?: string; abierto: boolean; onCambiar: () => void; testid: string; children: ReactNode }) {
  return (
    <div className="cnt-otro-dia" data-testid={testid}>
      <button type="button" className="cnt-otro-dia-titulo" aria-expanded={abierto} onClick={onCambiar}>
        <span>{titulo}{nota && <small>{nota}</small>}</span><span aria-hidden="true">{abierto ? '▲' : '▼'}</span>
      </button>
      {abierto && children}
    </div>
  )
}

/** En un lugar. `abrir`: el producto que se está contando es de estos, o ahí hoy no toca nada más. Los que ya tienen número sí cuentan: no van en el «hoy no». */
export function HoyNoSeCuentan({ productos, valores, abrir, children }: { productos: readonly ProductoConteo[]; valores: Readonly<Record<string, ValorLinea>>; abrir: boolean; children: ReactNode }) {
  const [abierto, setAbierto] = useState(abrir)
  const [antes, setAntes] = useState(abrir)
  if (abrir !== antes) { setAntes(abrir); if (abrir) setAbierto(true) }      // al elegir uno de estos (buscándolo) se abre; no se cierra solo
  const vacios = productos.filter(p => !resuelto(valores[p.id]))
  const con = productos.length - vacios.length
  const nota = con === 0 ? 'Si querés, podés contarlos igual.' : con === 1 ? '1 que no tocaba ya está anotado.' : `${con} que no tocaban ya están anotados.`
  return (
    <Plegado testid="hoy-no" abierto={abierto} onCambiar={() => setAbierto(a => !a)} nota={nota} titulo={vacios.length > 0 ? `${textoOtroDia(vacios, fechaLarga)}.` : 'Lo que hoy no tocaba'}>
      <ol className="cnt-productos">{children}</ol>
    </Plegado>
  )
}

/** Ya no se cuentan, pero alguien les puso un número (la lista cambió después): a la vista, para que no se pierda. */
export function SobranConNumero({ children }: { children: ReactNode }) {
  return <div className="cnt-otro-dia" data-testid="sobran"><p className="cnt-otro-dia-titulo">Esto ya no se cuenta. Lo que anotaste queda guardado.</p><ol className="cnt-productos">{children}</ol></div>
}

/** En «Lugares»: donde hoy no toca nada. No frenan ni se piden. */
export function LugaresQueNoTocan({ lugares, todos, area, sePuede, onAbrir }: { lugares: readonly LugarConteo[]; todos: boolean; area: string; sePuede: (l: LugarConteo) => boolean; onAbrir: (l: LugarConteo) => void }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <Plegado testid="lugares-no-tocan" abierto={abierto} onCambiar={() => setAbierto(a => !a)} titulo={todos ? `Hoy no hay nada que contar en ${area}.` : `Hoy no toca nada en ${listaY(lugares.map(l => l.nombre))}.`}>
      <ul className="cnt-lugares">
        {lugares.map(l => (
          <li key={l.id}><button type="button" className="cnt-lugar" disabled={!sePuede(l)} onClick={() => onAbrir(l)}>
            <span className="cnt-lugar-nombre">{l.nombre}</span><span className="cnt-lugar-detalle">{sePuede(l) ? 'Contar igual' : 'Hoy no toca nada'}</span></button></li>
        ))}
      </ul>
    </Plegado>
  )
}
