// Gancho de resolución para correr los módulos TS de src/ con `node --experimental-strip-types`: los imports del
// repo van sin extensión (estilo bundler); acá se reintenta con «.ts». Solo para scripts de consola.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(especificador, contexto, siguiente) {
    try {
      return siguiente(especificador, contexto)
    } catch (e) {
      if ((especificador.startsWith('.') || especificador.startsWith('/')) && !/\.[cm]?[jt]s$/.test(especificador)) {
        return siguiente(especificador + '.ts', contexto)
      }
      throw e
    }
  },
})
