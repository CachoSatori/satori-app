// «Enviar reporte» de Admin: un botón abre las opciones, y recién la confirmación (qué se manda y a quién) envía.
// Las opciones quedan a la vista arriba de la confirmación: así un doble toque en una opción no cae en «Enviar ahora».
import { Aviso, Boton } from '../../shared/ui/estandar'
import type { TipoReporte } from '../../shared/api/reporteMensual'
import { fmtMonthLabel } from '../ventas/ventasUtils'
import type { useEnvioReporte } from './useEnvioReporte'

const OPCIONES: { tipo: TipoReporte; boton: string; que: string }[] = [
  { tipo: 'ventas',   boton: 'Ventas',   que: 'el reporte de ventas' },
  { tipo: 'propinas', boton: 'Propinas', que: 'el reporte de propinas' },
  { tipo: 'ambos',    boton: 'Ambos',    que: 'los reportes de ventas y de propinas' },
]

export default function EnviarReporte({ envio }: { envio: ReturnType<typeof useEnvioReporte> }) {
  const { abierto, elegido, enviando, resultado } = envio
  const fila = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--e-2)' } as const
  return (
    <div className="est" style={{ padding: 'var(--e-3) 1.5rem', borderBottom: '1px solid var(--c-linea)', display: 'grid', gap: 'var(--e-3)' }}>
      <div style={{ ...fila, columnGap: 'var(--e-4)' }}>
        <Boton onClick={envio.abrir} disabled={abierto} aria-expanded={abierto}>Enviar reporte</Boton>
        <span className="est-nota" style={{ flex: '1 1 240px' }}>
          Se mandan solos: el día 1 (mes anterior y 2.ª quincena, 16–fin) y el día 16 (1.ª quincena, 1–15).
        </span>
      </div>

      {abierto && (
        <div role="group" aria-label="Qué reporte enviar" style={fila}>
          {OPCIONES.map(o => (
            <Boton key={o.tipo} variante={elegido?.tipo === o.tipo ? 'primario' : 'secundario'}
              aria-pressed={elegido?.tipo === o.tipo} disabled={enviando} onClick={() => envio.elegir(o.tipo)}>
              {o.boton}
            </Boton>
          ))}
          {!elegido && <Boton variante="texto" onClick={envio.cancelar}>Cancelar</Boton>}
        </div>
      )}

      {elegido && (
        <Aviso tipo="atencion" titulo={`Enviar ahora ${OPCIONES.find(o => o.tipo === elegido.tipo)!.que} de ${fmtMonthLabel(elegido.mes).toLowerCase()}.`}>
          {elegido.tipo === 'ambos' ? 'Salen dos correos' : 'Sale un correo'} a la dirección de reportes del negocio, la misma que recibe
          los automáticos. El contador no recibe copia.
          <div style={{ ...fila, columnGap: 'var(--e-4)', marginTop: 'var(--e-3)' }}>
            <Boton variante="primario" disabled={enviando} onClick={envio.enviar}>{enviando ? 'Enviando…' : 'Enviar ahora'}</Boton>
            <Boton variante="texto" disabled={enviando} onClick={envio.cancelar}>Cancelar</Boton>
          </div>
        </Aviso>
      )}

      {resultado && <Aviso tipo={resultado.ok ? 'hecho' : 'error'} titulo={resultado.texto} />}
    </div>
  )
}
