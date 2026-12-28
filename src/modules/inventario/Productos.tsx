// «Productos» (28-dic): el catálogo que estaba adentro de «Líneas y costos», con la misma ficha. No ordena nada al abrir: eso es de «Pendientes».
import { LineasVista } from './InvLineasCostos'
import { useLineasCostos } from './useLineasCostos'

export default function Productos({ rol }: { rol: string }) {
  return <div className="vt-section"><LineasVista d={useLineasCostos(rol, true)} rol={rol} solo="productos" /></div>
}
