// «Facturas» (28-dic): arriba, si las facturas electrónicas están entrando («Última ingesta») y las cuatro cifras del cruce (dueño y
// contador); al pie, «Controles»: lo que se consulta o se corrige de vez en cuando y no es una tarea del día. Los permisos son los de
// siempre: el encargado ve en «Controles» lo mismo que veía en «Cruce de compras», de su local, y no ve la ingesta (la base no se la muestra).
import { lazy, useState } from 'react'
import { DECIDEN_NOTAS, notaPorResolver } from '../../shared/fe/notas'
import { CruceVista } from './InvCruceFe'
import InvFacturasFe from './InvFacturasFe'
import InvFeEmisores from './InvFeEmisores'
import InvFeSinReceptor from './InvFeSinReceptor'
import { LineasVista } from './InvLineasCostos'
import { useCruceFe } from './useCruceFe'
import { useLineasCostos } from './useLineasCostos'
import './pendientes.css'

const InvCoberturaFotos = lazy(() => import('./InvCoberturaFotos'))
/** Los de la pestaña vieja «Facturas electrónicas». */
const VEN_INGESTA = ['owner', 'contador']
/** «Proveedores que nos deben» enlazado desde la ficha del proveedor: abre con los controles a la vista. */
const pideCuentas = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('cc')

/** «Servicios asociados a un producto» (211): se lee recién al abrir «Controles». */
function ServiciosAsociados({ rol }: { rol: string }) {
  return <LineasVista d={useLineasCostos(rol, true)} rol={rol} solo="servicios" />
}

export default function Facturas({ rol, verNuevo226 = false, verCobertura = false }: { rol: string; verNuevo226?: boolean; verCobertura?: boolean }) {
  const c = useCruceFe(rol, verNuevo226)
  const veIngesta = VEN_INGESTA.includes(rol)
  const [ver, setVer] = useState(() => !veIngesta || pideCuentas())   // al encargado le queda solo esto: abierto
  const [vuelta, setVuelta] = useState(0)
  const notas = (c.conc?.comprobantes ?? []).filter(notaPorResolver).length
  return (
    <>
      {veIngesta && (
        <InvFacturasFe key={vuelta}>
          <div className="vt-sl">Cruce con las fotos y los pagos · últimos 120 días</div>
          <CruceVista d={c} rol={rol} solo="cifras" />
        </InvFacturasFe>
      )}
      <div className="pc-borde"><button type="button" className="pc-pliegue" aria-expanded={ver} onClick={() => setVer(v => !v)}>
        <span>Controles</span>
        <small>{c.error ? 'No se pudo leer el cruce' : notas > 0 && DECIDEN_NOTAS.includes(rol) ? `${notas} ${notas === 1 ? 'nota' : 'notas'} por resolver` : veIngesta ? 'Reclasificar, notas, saldos y fichas' : 'Todas las facturas, notas y fichas'}</small>
      </button></div>
      {ver && (
        <div data-bloque="controles">
          {verCobertura && <InvCoberturaFotos />}
          <div className="vt-section" style={{ paddingBottom: 0 }}>
            <button className="vt-range-btn" onClick={() => void c.cargar()} disabled={!!c.ocupado}>Actualizar el cruce</button>
            {veIngesta && <><InvFeEmisores rol={rol} onCambio={() => setVuelta(v => v + 1)} /><InvFeSinReceptor rol={rol} /><ServiciosAsociados rol={rol} /></>}
          </div>
          <CruceVista d={c} rol={rol} solo="controles" />
        </div>
      )}
    </>
  )
}
