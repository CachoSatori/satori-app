// El teclado del conteo sobre la lista de «Cerrar conteo»: un producto, su número, y se vuelve a la misma lista. Las mismas teclas y las
// mismas preguntas que dentro del lugar. «Muy distinto a la vez pasada» lo dice la base al mandarlo, y se marca antes de cerrar.
import { useState } from 'react'
import { NO_HAY, VACIO, conNuevoValor, numeroTexto, pendienteDe, resuelto, type Pendiente, type ProductoConteo, type ValorLinea } from './conteoLogica'
import { alAbrir, conFraccion, conMedida, conTecla, numeroQueSeVe, vistaTeclado, type Tecleo } from './tecleo'
import { PreguntaUnidad } from './PreguntaUnidad'
import { Teclado } from './Teclado'
import { useFrenoToques } from './frenoToques'

export function NumeroEnLista({ p, lugar, valor, onListo, onCerrar }: {
  p: ProductoConteo; lugar: string; valor: ValorLinea; onListo: (v: ValorLinea) => void; onCerrar: () => void
}) {
  const [t, setT] = useState<Tecleo>(() => alAbrir(p, valor))
  const [pregunta, setPregunta] = useState<{ tipo: Pendiente; valor: ValorLinea } | null>(() => { const tipo = pendienteDe(valor, p); return tipo ? { tipo, valor } : null })
  const { apurado, toques } = useFrenoToques({ revisando: false, producto: p.id, forma: pregunta?.tipo ?? 'teclado' })
  /** Con una duda sin contestar no se da por puesto. */
  const poner = (v: ValorLinea) => { const tipo = pendienteDe(v, p); if (tipo) setPregunta({ tipo, valor: v }); else onListo(v) }
  const corregir = () => { setT(alAbrir(p, pregunta?.valor)); setPregunta(null) }
  return (
    <div className="cnt-hoja" data-testid="numero-en-lista" role="dialog" aria-label={`${p.nombre}, ${lugar}`} data-apurado={apurado || undefined} {...toques}>
      <div className="cnt-hoja-cuerpo">
        <div className="cnt-teclado-titulo">
          <div className="cnt-teclado-producto">{p.nombre} · {lugar}</div>
          <span className="cnt-teclado-estado" role="status">{apurado ? 'Muy rápido: tecleá de nuevo' : ''}</span>
        </div>
        {!pregunta ? (
          <div className="cnt-teclado-caja">
            <Teclado {...vistaTeclado(t, p)} intacto={t.cargado && (!t.tecleado || (!!t.pesado && t.fraccion === null))}
              onMedida={m => setT(conMedida(t, p, m))} onTecla={k => setT(conTecla(t, k))} onFraccion={f => setT(conFraccion(t, f))}
              onVaciar={() => onListo(VACIO)} onNoHay={() => poner(conNuevoValor(valor, NO_HAY))} onListo={() => { const v = numeroQueSeVe(t, p); if (resuelto(v)) poner(v); else onCerrar() }} />
          </div>
        ) : pregunta.tipo !== 'fuera' ? (
          <PreguntaUnidad tipo={pregunta.tipo} p={p} valor={pregunta.valor} onValor={poner} onCorregir={corregir} />
        ) : (
          <div className="cnt-pregunta" role="dialog" aria-label="Muy distinto">
            <p><strong>Muy distinto a la vez pasada.</strong> Anotaste {numeroTexto(pregunta.valor.cantidad)} {p.unidad} de {p.nombre}.</p>
            <div className="cnt-pie">
              <button type="button" className="cnt-accion" onClick={corregir}>Corregir</button>
              <button type="button" className="cnt-accion primaria" onClick={() => poner({ ...pregunta.valor, fuera_confirmado: true })}>Sí, son {numeroTexto(pregunta.valor.cantidad)}</button>
            </div>
          </div>
        )}
        <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  )
}
