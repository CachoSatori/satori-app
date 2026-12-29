// Las pruebas que tocan un botón tras otro sin pausa (más rápido que un dedo) importan esto. El freno se prueba en
// ConteoTecladoFijo.render.test.tsx.
import { FRENO } from './frenoToques'

Object.assign(FRENO, { asentar: 0, doble: 0, pausa: 0, gesto: 0, cero: 0 })
