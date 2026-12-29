// Inicio · lo de adentro de la fila «Compras, stock y recetas»: la suma, un renglón por cosa que hacer y el camino a «Pendientes».
import type { RenglonInicio, ResumenCompras } from '../shared/fe/comprasInicio'
import { RUTA_SUELTAS } from '../shared/fe/sueltas'

export const RUTA_PENDIENTES = '/inventario?vista=pendientes'
/** «Pendientes» con «A cargo de otros» ya abierto. */
export const RUTA_DE_OTROS = `${RUTA_PENDIENTES}&otros=1`
export const RUTA_PARA_PUBLICAR = '/recetario?vista=publicar'
const rutaDe = (r: RenglonInicio) => (r.id === 'recetas' ? RUTA_PARA_PUBLICAR : RUTA_PENDIENTES)

export function ComprasInicio({ compras: c, onIr, onReintentar }: { compras: ResumenCompras; onIr: (path: string) => void; onReintentar: () => void }) {
  const aLaVista = c.renglones.filter(r => r.cosas > 0 || r.estado === 'sin-comprobar')
  const { ingesta } = c
  return (
    <section className="inicio-seccion" data-bloque="compras" aria-label="Compras, stock y recetas">
      {ingesta !== null && typeof ingesta === 'object' && ingesta.alerta && (
        <p className="inicio-vacio" data-bloque="ingesta-atrasada">
          <span className="pildora pildora-malo">facturas atrasadas</span> El correo de facturas electrónicas corrió {ingesta.texto}: puede haber facturas que todavía no entraron y no están en esta cuenta.
        </p>
      )}
      {ingesta === 'fallo' && (
        <p className="inicio-vacio"><span className="pildora pildora-pendiente">sin comprobar</span> No se pudo leer cuándo entraron las últimas facturas electrónicas.</p>
      )}
      {c.vencidasSinLeer && (
        <p className="inicio-vacio"><span className="pildora pildora-pendiente">sin comprobar</span> No se pudo leer si hay facturas vencidas a cargo de otros.</p>
      )}
      <ul className="inicio-pendientes">
        {/* Al dueño no: lo suyo son las recetas, que están en el Recetario */}
        {c.renglones.some(r => rutaDe(r) === RUTA_PENDIENTES) && <li>
          <button type="button" className="inicio-pendiente" onClick={() => onIr(RUTA_PENDIENTES)}>
            <span className="inicio-pendiente-texto"><strong>Abrir «Pendientes»</strong>
              <span className="inicio-pendiente-detalle" data-testid="compras-suma">{c.suma || 'Nada pendiente'}</span></span>
            <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
          </button>
        </li>}
        {aLaVista.map(r => (
          <li key={r.id} data-renglon={r.id}>
            <button type="button" className="inicio-pendiente" onClick={() => onIr(rutaDe(r))}>
              <span className="inicio-pendiente-texto">{r.titulo}
                <span className="inicio-pendiente-detalle">{r.detalle}</span></span>
              {r.estado === 'listo' ? <span className="inicio-fila-dato" data-cosas={r.cosas}>{r.cosas}</span> : <span className="pildora pildora-pendiente">sin comprobar</span>}
              <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
            </button>
          </li>
        ))}
        <li>
          <button type="button" className="inicio-pendiente" onClick={() => onIr(RUTA_SUELTAS)}>
            <span className="inicio-pendiente-texto">Ver «Facturas sueltas»
              <span className="inicio-pendiente-detalle">Las que llegaron hace poco y las de emisores que no conocemos. No suman acá.</span></span>
            <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
          </button>
        </li>
        <li data-renglon="otros">
          <button type="button" className="inicio-pendiente" onClick={() => onIr(RUTA_DE_OTROS)}>
            <span className="inicio-pendiente-texto">A cargo de otros
              <span className="inicio-pendiente-detalle">No se leyó acá: se lee al abrirlo.</span></span>
            <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
          </button>
        </li>
      </ul>
      <p className="inicio-vacio">
        {c.hora && `Leído a las ${c.hora}. `}
        {ingesta === 'no-la-ve' ? 'Cuenta lo que ya llegó.' : ingesta !== null && ingesta !== 'fallo' && !ingesta.alerta && `Correo de facturas: corrió ${ingesta.texto} · último comprobante recibido, ${ingesta.ultima}.`}
      </p>
      {c.incompleta && <button type="button" className="btn-secondary" onClick={onReintentar}>Reintentar</button>}
    </section>
  )
}
