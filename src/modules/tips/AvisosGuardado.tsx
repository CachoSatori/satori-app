// Lo que todavía no quedó guardado del turno abierto, dicho al lado de lo que falta (E10). Solo presentación.
import type { ReactNode } from 'react'
import type { PozoTurno } from '../../shared/api/tipsFilas'
import { Aviso, Boton } from '../../shared/ui/estandar'
import {
  filaTxt, horasTxt, NOMBRE_POZO, noSumaPropia, plata, platasDe, rolTxt,
  type ChoqueFila, type EstadoFila, type EstadoPozo, type Falla,
} from './guardadoTurno'

const Caja = ({ id, children }: { id: string; children: ReactNode }) => (
  <div className="est" style={{ background: 'transparent', padding: '4px 0 8px', display: 'grid', gap: 8 }} data-testid={id}>{children}</div>
)

/** Un cuadro que cargaron dos aparatos: los dos valores y los dos botones. */
function Pregunta({ que, mio, otro, nota, onElegir }: { que: string; mio: string; otro: string; nota?: string; onElegir: (mio: boolean) => void }) {
  return (
    <div style={{ marginTop: 8 }}>
      <div><strong>{que}:</strong> acá {mio} · en el otro aparato {otro}.{nota && ` ${nota}`}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
        <Boton onClick={() => onElegir(true)}>Dejar lo mío: {mio}</Boton>
        <Boton onClick={() => onElegir(false)}>Usar lo del otro: {otro}</Boton>
      </div>
    </div>
  )
}

/** El aparato no dejó anotar (sin espacio): lo escrito vive solo en la pantalla. */
const SinCopia = () => <Aviso tipo="error" titulo="No se pudo anotar en este aparato (no tiene espacio).">No cierres la app hasta que esto se guarde.</Aviso>

const SinGuardar = ({ que, falla, sinCopia, onReintentar }: { que: string; falla: Falla; sinCopia?: boolean; onReintentar: () => void }) => {
  const sinSenal = typeof navigator !== 'undefined' && navigator.onLine === false
  return (
    <Aviso tipo={falla.sola ? 'atencion' : 'error'} titulo={sinSenal ? 'Esperando señal.' : `No se guardó ${que}:`}>
      {sinSenal ? `${sinCopia ? 'S' : 'Queda anotado en este aparato y s'}e guarda solo al volver la conexión.` : `${falla.motivo}${falla.sola ? (sinCopia ? ' Se reintenta solo.' : ' Queda anotado en este aparato y se reintenta solo.') : ''}`}
      <div style={{ marginTop: 8 }}><Boton onClick={onReintentar}>Reintentar</Boton></div>
    </Aviso>
  )
}

export function AvisoDeFila({ nombre, rolNatural, estado, falla, sinCopia, sinHoras, onReintentar, onElegir, onQuitarPropina }: {
  nombre: string; rolNatural: string; estado?: EstadoFila; falla?: Falla; sinCopia?: boolean; sinHoras: boolean
  onReintentar: () => void; onElegir: (k: ChoqueFila, mio: boolean) => void; onQuitarPropina: () => void
}) {
  if (!estado) return null
  const { local, base, choques } = estado
  const rol = (cubierto: string | null | undefined) => rolTxt(cubierto ?? rolNatural)
  const noSuma = !choques.length && noSumaPropia(local, rolNatural)
  if (!choques.length && !noSuma && !falla && !sinHoras) return null
  return (
    <Caja id={`aviso-fila-${nombre}`}>
      {choques.length > 0 && (
        <Aviso tipo="error" titulo={`Otro aparato también cargó a ${nombre}.`}>
          ¿Cuál queda? Lo demás no cambia.
          {choques.map(k => (
            <Pregunta key={k} onElegir={mio => onElegir(k, mio)}
              {...(k === 'fila' ? { que: 'En el turno', mio: filaTxt(local), otro: filaTxt(base) }
                : k === 'hours' ? { que: 'Horas', mio: horasTxt(local!.hours), otro: horasTxt(base!.hours) }
                : k === 'covered' ? {
                  que: 'Rol', mio: rol(local!.covered), otro: rol(base!.covered),
                  nota: noSumaPropia({ ...local!, covered: base!.covered }, rolNatural) ? `${rol(base!.covered)} no lleva propina propia: con ese rol, ${platasDe(local)} no entran al pozo.` : undefined,
                }
                : { que: k === 'crc' ? 'Electrónico ₡' : 'Electrónico $', mio: plata(local![k], k === 'usd'), otro: plata(base![k], k === 'usd') })} />
          ))}
        </Aviso>
      )}
      {noSuma && (
        <Aviso tipo="error" titulo={`${nombre} tiene ${platasDe(local)} de propina propia que no entran al reparto.`}>
          {rol(local!.covered)} no lleva propina propia. Si es de otra persona, cargásela a ella y quitala de acá.{local!.covered && ` Si es de ${nombre}, sacale la cobertura con «×» y cargala en su rol.`}
          <div style={{ marginTop: 8 }}><Boton onClick={onQuitarPropina}>Quitar {platasDe(local)}</Boton></div>
        </Aviso>
      )}
      {sinCopia && <SinCopia />}
      {falla && <SinGuardar que={`a ${nombre}`} falla={falla} sinCopia={sinCopia} onReintentar={onReintentar} />}
      {sinHoras && !falla && !choques.length && (
        <Aviso tipo="atencion" titulo="Falta cargar las horas.">Hasta entonces {nombre} no queda en el turno.</Aviso>
      )}
    </Caja>
  )
}

export function AvisoDePozo({ estado, falla, sinCopia, onReintentar, onElegir }: {
  estado: EstadoPozo; falla?: Falla; sinCopia?: boolean; onReintentar: () => void; onElegir: (k: keyof PozoTurno, mio: boolean) => void
}) {
  if (!estado.choques.length && !falla) return null
  return (
    <Caja id="aviso-pozo">
      {estado.choques.length > 0 && (
        <Aviso tipo="error" titulo="Otro aparato también cargó el pozo.">
          ¿Cuál queda? Lo demás no cambia.
          {estado.choques.map(k => (
            <Pregunta key={k} que={NOMBRE_POZO[k]} mio={plata(estado.local[k], k === 'efectivoUSD')} otro={plata(estado.base[k], k === 'efectivoUSD')} onElegir={mio => onElegir(k, mio)} />
          ))}
        </Aviso>
      )}
      {sinCopia && <SinCopia />}
      {falla && <SinGuardar que="el pozo" falla={falla} sinCopia={sinCopia} onReintentar={onReintentar} />}
    </Caja>
  )
}
