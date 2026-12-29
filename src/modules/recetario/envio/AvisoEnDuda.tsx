import type { Duda } from './envioEnDuda'

/** El aviso de un envío sin respuesta (`envioEnDuda.ts`), con el único paso que sigue. */
export default function AvisoEnDuda({ cuantos, cual, duda, comprobando, bloqueado, clase, claseBoton, onComprobar, onReintentar, onCancelar }: {
  cuantos: number; /** Cuando es uno solo, su nombre. */ cual?: string; duda: Duda; comprobando: boolean; bloqueado: boolean; clase: string; claseBoton: string
  onComprobar: () => void; onReintentar: () => void; onCancelar: () => void
}) {
  const uno = cuantos === 1
  const son = uno ? cual ?? 'el que mandaste' : `los ${cuantos} que mandaste`
  const boton = (texto: string, f: () => void) => <button type="button" className={claseBoton} disabled={bloqueado} onClick={f}>{texto}</button>
  return (
    <div role="status" data-testid="envio-en-duda" className={clase}>
      <span>{comprobando ? `Comprobando si ${uno ? 'entró' : 'entraron'}… (${son})`
        : duda === 'no_entro' ? (uno ? `No entró ${son}. Mandalo de nuevo tal cual, o cancelá el envío para cambiarlo.`
          : `No entraron ${son}. Mandalos de nuevo tal cual, o cancelá el envío para cambiarlos.`)
          : `No llegó la respuesta: todavía no se sabe si ${uno ? 'entró' : 'entraron'} ${son}. ${uno ? 'Queda fijo hasta comprobarlo' : 'Quedan fijos hasta comprobarlos'}; mientras tanto podés elegir otros.`}</span>
      {!comprobando && (duda === 'no_entro' ? <>{boton('Mandar de nuevo', onReintentar)}{boton('Cancelar el envío', onCancelar)}</> : boton('Comprobar ahora', onComprobar))}
    </div>
  )
}
