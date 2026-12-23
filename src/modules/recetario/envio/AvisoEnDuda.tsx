import type { Duda } from './envioEnDuda'

/** El aviso de un envío sin respuesta (`envioEnDuda.ts`), con el único paso que sigue. */
export default function AvisoEnDuda({ cuantos, duda, comprobando, bloqueado, clase, claseBoton, onComprobar, onReintentar, onCancelar }: {
  cuantos: number; duda: Duda; comprobando: boolean; bloqueado: boolean; clase: string; claseBoton: string
  onComprobar: () => void; onReintentar: () => void; onCancelar: () => void
}) {
  const son = cuantos === 1 ? 'el que mandaste' : `los ${cuantos} que mandaste`
  const boton = (texto: string, f: () => void) => <button type="button" className={claseBoton} disabled={bloqueado} onClick={f}>{texto}</button>
  return (
    <div role="status" data-testid="envio-en-duda" className={clase}>
      <span>{comprobando ? `Comprobando si entró… (${son})`
        : duda === 'no_entro' ? `No entró ${son}. Mandalo de nuevo tal cual, o cancelá el envío para cambiarlo.`
          : `No llegó la respuesta: todavía no se sabe si entró ${son}. Queda fijo hasta comprobarlo; mientras tanto podés elegir otros.`}</span>
      {!comprobando && (duda === 'no_entro' ? <>{boton('Mandar de nuevo', onReintentar)}{boton('Cancelar el envío', onCancelar)}</> : boton('Comprobar ahora', onComprobar))}
    </div>
  )
}
