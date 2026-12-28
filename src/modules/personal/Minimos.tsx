// Salarios mínimos por puesto: los carga el contador con cada decreto. La app no trae ningún valor.
import { useCallback, useEffect, useState } from 'react'
import { Boton, ErrorLectura } from '../../shared/ui/estandar'
import { guardarMinimo, leerMinimos } from '../../shared/api/personal'
import Formulario from './Formulario'
import { colones, errorMontos, fechaTxt, leerMonto, PUESTOS, puestoTxt } from './logica'
import type { Minimos as Datos } from './tipos'

export default function Minimos({ local }: { local: string }) {
  const [d, setD] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargar, setCargar] = useState<string | null>(null)
  const leer = useCallback(async () => { const r = await leerMinimos(local); if (r.ok) { setD(r.dato); setError(null) } else setError(r.error) }, [local])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura al entrar
  useEffect(() => { void leer() }, [leer])
  if (!d) return error ? <ErrorLectura titulo="No se pudieron leer los mínimos." onReintentar={() => void leer()}>{error}</ErrorLectura> : <p className="est-nota" role="status">Leyendo…</p>
  return (
    <section>
      <h2 className="est-titulo-bloque">Salarios mínimos</h2>
      <p className="est-nota">Del decreto, por mes y por puesto. La ficha los compara con la tarifa; nunca impide guardar.</p>
      <ul className="per-lista">{PUESTOS.map(p => {
        const suyos = d.minimos.filter(m => m.rol === p), rige = suyos.find(m => m.desde <= d.hoy), despues = suyos.filter(m => m.desde > d.hoy).at(-1)
        return <li key={p}><button type="button" className="per-fila" onClick={() => setCargar(p)}><span><b>{puestoTxt(p)}</b>
          <small>{rige ? `${rige.decreto}, desde el ${fechaTxt(rige.desde)}` : 'Sin cargar'}{despues && ` · ${colones(despues.por_mes)} desde el ${fechaTxt(despues.desde)}`}</small></span><span className="per-monto">{rige ? colones(rige.por_mes) : ''}</span><span className="hor-flecha" aria-hidden>›</span></button></li>
      })}</ul>
      <Boton variante="primario" onClick={() => setCargar(PUESTOS[0])}>Cargar un mínimo</Boton>
      {cargar && <Formulario<Datos> key={cargar} titulo="Cargar un mínimo" boton="Guardar" onCerrar={() => setCargar(null)} onListo={x => { setD(x); setCargar(null) }}
        nota="Lo ya cargado no se borra: si te equivocaste, cargalo de nuevo con la misma fecha y vale el último."
        inicial={{ rol: cargar, decreto: '', monto: '', desde: '' }}
        campos={[{ k: 'rol', txt: 'Puesto', opciones: PUESTOS.map(p => ({ v: p, txt: puestoTxt(p) })) }, { k: 'decreto', txt: 'Decreto (número)', largo: 80 }, { k: 'monto', txt: 'Mínimo por mes, en colones', tipo: 'plata' }, { k: 'desde', txt: 'Rige desde', tipo: 'date' }]}
        revisar={v => (v.decreto.trim().length < 3 ? 'Escribí el número del decreto.' : leerMonto(v.monto) === null ? 'Escribí el monto por mes.' : errorMontos(leerMonto(v.monto), null) ? errorMontos(leerMonto(v.monto), null) : !v.desde ? 'Elegí desde cuándo rige.' : null)}
        onGuardar={v => guardarMinimo(local, v.rol, v.decreto, leerMonto(v.monto)!, v.desde)} />}
    </section>
  )
}
