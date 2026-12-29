// El teclado del conteo sobre la lista de «Cerrar conteo»: un producto, su número, y al siguiente sin número del mismo lugar. Las mismas
// teclas, preguntas y freno de toques que dentro del lugar (el freno vive acá, no se reinicia al pasar de producto: el segundo «Listo» de
// un doble toque no contesta el que sigue). «Muy distinto a la vez pasada» lo dice la base al mandarlo, y se marca antes de cerrar.
import { useState } from 'react'
import { NO_HAY, VACIO, conNuevoValor, numeroTexto, pendienteDe, resuelto, type Pendiente, type ProductoConteo, type ValorLinea } from './conteoLogica'
import { alAbrir, conFraccion, conMedida, conTecla, numeroQueSeVe, vistaTeclado, type Tecleo } from './tecleo'
import { PreguntaUnidad } from './PreguntaUnidad'
import { Teclado } from './Teclado'
import { useFrenoToques } from './frenoToques'

interface Estado { clave: string; t: Tecleo; pregunta: { tipo: Pendiente; valor: ValorLinea } | null }
const abrir = (clave: string, p: ProductoConteo, valor: ValorLinea): Estado => {
  const tipo = pendienteDe(valor, p)
  return { clave, t: alAbrir(p, valor), pregunta: tipo ? { tipo, valor } : null }
}

export function NumeroEnLista({ clave, p, lugar, valor, onListo, onCerrar }: {
  /** Lugar y producto: al cambiar, el teclado empieza de nuevo con el producto que sigue. */
  clave: string
  p: ProductoConteo; lugar: string; valor: ValorLinea
  /** null: «Listo» sin teclear nada. Pasa al siguiente sin contestar este. */
  onListo: (v: ValorLinea | null) => void; onCerrar: () => void
}) {
  const [guardado, setEstado] = useState<Estado>(() => abrir(clave, p, valor))
  let estado = guardado
  if (estado.clave !== clave) { estado = abrir(clave, p, valor); setEstado(estado) }
  const { t, pregunta } = estado
  const setT = (x: Tecleo) => setEstado({ clave, t: x, pregunta: null })
  const { apurado, toques } = useFrenoToques({ revisando: false, producto: clave, forma: pregunta?.tipo ?? 'teclado' })
  /** Con una duda sin contestar no se da por puesto. */
  const poner = (v: ValorLinea) => { const tipo = pendienteDe(v, p); if (tipo) setEstado({ clave, t, pregunta: { tipo, valor: v } }); else onListo(v) }
  const corregir = () => setT(alAbrir(p, pregunta?.valor))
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
              onVaciar={() => setT({ ...alAbrir(p, VACIO), tecleado: true })} onNoHay={() => poner(conNuevoValor(valor, NO_HAY))}
              onListo={() => { const v = numeroQueSeVe(t, p); if (resuelto(v)) poner(v); else onListo(t.tecleado ? VACIO : null) }} />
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
        <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onCerrar}>Volver a la lista</button></div>
      </div>
    </div>
  )
}
