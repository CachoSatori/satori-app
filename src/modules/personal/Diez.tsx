// Regla del 10 % · el dueño dice quién participa y desde cuándo, y ve cómo queda para cada persona antes de guardar. El contador mira.
// La cuenta la hace la base (mig 351): acá no se suma ni se redondea plata. No aprueba, congela ni paga la quincena.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Aviso, Boton, ErrorLectura } from '../../shared/ui/estandar'
import { guardarParticipan, guardarRegla, leerRegla, verReparto } from '../../shared/api/personalServicio'
import type { Res } from '../../shared/api/personal'
import { dateCR } from '../../shared/utils'
import { armarPrueba, cambioReglaTxt, diasTxt, errorPeriodo, filasVista, horasTxt, MOTIVO, PARTICIPA, quincenaAnterior, quincenaDe, type Periodo, type ReglaServicio, type VistaServicio } from './diez'
import { colones, fechaTxt, puestoTxt } from './logica'

const conSigno = (n: number) => (n > 0 ? `+${colones(n)}` : n < 0 ? `−${colones(-n)}` : '₡0')

export default function Diez({ local }: { local: string }) {
  const [r, setR] = useState<ReglaServicio | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cambios, setCambios] = useState<Record<string, boolean>>({})
  const [desde, setDesde] = useState(''), [reglaDesde, setReglaDesde] = useState('')
  const [periodo, setPeriodo] = useState<Periodo>({ desde: '', hasta: '' })
  const [vista, setVista] = useState<{ v: VistaServicio; simulado: boolean } | null>(null)
  const [ocupado, setOcupado] = useState<'guardar' | 'calcular' | null>(null)
  const [aviso, setAviso] = useState<{ de: 'regla' | 'vista'; txt: string; hecho?: boolean } | null>(null)
  const enVuelo = useRef(false), pedido = useRef(0)   // dos toques seguidos; y una cuenta que llega tarde, de algo que ya se cambió

  const leer = useCallback(async () => {
    const x = await leerRegla(local)
    if (!x.ok) { setError(x.error); return }
    setR(x.dato); setError(null)
    setDesde(d => d || quincenaDe(x.dato.hoy).desde); setReglaDesde(d => d || quincenaDe(x.dato.hoy).desde)
    setPeriodo(p => (p.desde ? p : quincenaAnterior(x.dato.hoy)))
  }, [local])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura al entrar
  useEffect(() => { void leer() }, [leer])
  if (!r) return error ? <ErrorLectura titulo="No se pudo leer la regla del 10 %." onReintentar={() => void leer()}>{error}</ErrorLectura> : <p className="est-nota" role="status">Leyendo…</p>

  const lista = Object.entries(cambios).map(([ficha, participa]) => ({ ficha, participa }))
  /** Lo que se ve abajo es de antes de este cambio: se saca. */
  const tocar = () => { pedido.current++; setVista(null); setAviso(null); setOcupado(o => (o === 'calcular' ? null : o)) }
  const poner = (ficha: string, guardado: boolean | null, v: boolean) => {
    tocar(); setCambios(c => { const n = { ...c }; if (guardado === v) delete n[ficha]; else n[ficha] = v; return n })
  }
  const guardar = async (que: () => Promise<Res<ReglaServicio>>, listo: string) => {
    if (enVuelo.current) return
    enVuelo.current = true; tocar(); setOcupado('guardar')
    const x = await que()
    enVuelo.current = false; setOcupado(null)
    if (x.ok) { setR(x.dato); setAviso({ de: 'regla', txt: listo, hecho: true }); return true }
    setAviso({ de: 'regla', txt: x.error })
    if (x.detalle === 'cambio') await leer()   // lo elegido queda; se ve lo que cambió la otra persona
    return false
  }
  const calcular = async () => {
    const mal = errorPeriodo(periodo)
    if (mal) { setAviso({ de: 'vista', txt: mal }); return }
    const n = ++pedido.current, { prueba, simulado } = armarPrueba(r, lista, desde, reglaDesde, periodo)
    setVista(null); setAviso(null); setOcupado('calcular')
    const x = await verReparto(local, periodo.desde, periodo.hasta, prueba)
    if (n !== pedido.current) return
    setOcupado(null)
    if (x.ok) setVista({ v: x.dato, simulado }); else setAviso({ de: 'vista', txt: x.error })
  }
  const sinDefinir = r.personas.filter(p => p.activa && p.participa === null && cambios[p.ficha] === undefined).length

  return (
    <>
      <section>
        <h2 className="est-titulo-bloque">Regla del 10 %</h2>
        <p><b>Por horas, cada día.</b> El 10 % de servicio de cada día se divide entre las horas de ese día de quienes participan. La quincena es la suma de los días.</p>
        <p className="est-nota">Sale del 10 % de las facturas cerradas del PoS. El día va de 5:00 a 5:00. No es propina.</p>
        {r.regla_desde ? <p>Rige desde el <b>{fechaTxt(r.regla_desde)}</b>.</p>
          : r.puede_cambiar ? (
            <div className="per-diez-linea">
              <label>Rige desde <input type="date" value={reglaDesde} onChange={e => { tocar(); setReglaDesde(e.target.value) }} /></label>
              <Boton disabled={ocupado === 'guardar' || !reglaDesde} onClick={() => void guardar(() => guardarRegla(local, r.version, reglaDesde), 'La regla quedó guardada.')}>Poner la regla</Boton>
            </div>)
            : <p className="per-vacio">Todavía no rige: la pone el dueño.</p>}
        {!r.puede_cambiar && <p className="est-nota">La regla y quién participa los cambia solo el dueño.</p>}
      </section>

      <section>
        <h2 className="est-titulo-bloque">Quién participa</h2>
        <p className="est-nota">Quien no participa no cobra, y sus horas no cuentan para dividir.</p>
        {sinDefinir > 0 && <Aviso tipo="atencion" titulo={sinDefinir === 1 ? 'Falta definir a una persona.' : `Falta definir a ${sinDefinir} personas.`}>Mientras tanto no cobran.</Aviso>}
        {r.personas.length === 0 && <p>Todavía no hay fichas en este local. Abrilas en «Empleados».</p>}
        <ul className="per-lista">{r.personas.map(p => {
          const v = cambios[p.ficha] ?? p.participa
          return (
            <li key={p.ficha} className="per-diez-persona">
              <span><b>{p.nombre}</b> <em>{puestoTxt(p.rol)}{!p.activa && ', de baja'}</em>
                <small data-falta={p.participa === null || cambios[p.ficha] !== undefined ? '' : undefined}>
                  {cambios[p.ficha] !== undefined ? 'Sin guardar' : p.participa === null ? 'Sin definir' : `Desde el ${fechaTxt(p.desde)}`}
                  {p.despues?.map(x => ` · ${x.participa ? 'Participa' : 'No participa'} desde el ${fechaTxt(x.desde)}`)}</small></span>
              {r.puede_cambiar
                ? <span className="per-diez-si" role="group" aria-label={`¿${p.nombre} participa?`}>
                    <button type="button" aria-pressed={v === true} disabled={ocupado === 'guardar'} onClick={() => poner(p.ficha, p.participa, true)}>Sí</button>
                    <button type="button" aria-pressed={v === false} disabled={ocupado === 'guardar'} onClick={() => poner(p.ficha, p.participa, false)}>No</button></span>
                : <span>{v === null ? '—' : v ? 'Sí' : 'No'}</span>}
            </li>)
        })}</ul>
        {r.puede_cambiar && lista.length > 0 && (
          <div className="per-diez-linea">
            <label>Desde cuándo <input type="date" value={desde} onChange={e => { tocar(); setDesde(e.target.value) }} /></label>
            <Boton variante="primario" disabled={ocupado === 'guardar' || !desde}
              onClick={() => void guardar(() => guardarParticipan(local, r.version, desde, lista), 'Quedó guardado.').then(ok => { if (ok) setCambios({}) })}>
              {ocupado === 'guardar' ? 'Guardando…' : lista.length === 1 ? 'Guardar 1 cambio' : `Guardar ${lista.length} cambios`}</Boton>
            {desde && desde < r.hoy && <p className="est-nota">Cambia también la cuenta de los días que ya pasaron, desde el {fechaTxt(desde)}.</p>}
          </div>)}
        {aviso?.de === 'regla' && <Aviso tipo={aviso.hecho ? 'hecho' : 'error'} titulo={aviso.txt} />}
      </section>

      <section>
        <h2 className="est-titulo-bloque">Así queda para cada persona</h2>
        <p className="est-nota">Es una vista previa: no guarda ni paga nada.</p>
        <div className="per-diez-linea">
          <label>Desde <input type="date" value={periodo.desde} onChange={e => { tocar(); setPeriodo(p => ({ ...p, desde: e.target.value })) }} /></label>
          <label>Hasta <input type="date" value={periodo.hasta} onChange={e => { tocar(); setPeriodo(p => ({ ...p, hasta: e.target.value })) }} /></label>
          <Boton disabled={ocupado !== null} onClick={() => void calcular()}>{ocupado === 'calcular' ? 'Calculando…' : 'Ver cómo queda'}</Boton>
        </div>
        {aviso?.de === 'vista' && <Aviso tipo="error" titulo={aviso.txt} />}
        {vista && <Resultado v={vista.v} simulado={vista.simulado} />}
      </section>

      {r.cambios.length > 0 && <details className="per-seccion"><summary>Historial</summary>
        <ul className="per-lista per-hist">{r.cambios.map((c, i) => <li key={i}>{cambioReglaTxt(c)}<small>{c.por ?? 'Alguien'}, {fechaTxt(dateCR(new Date(c.en)))}</small></li>)}</ul></details>}
    </>
  )
}

function Resultado({ v, simulado }: { v: VistaServicio; simulado: boolean }) {
  const { nuevo: n, aparte: a } = v, c = n.control, enCurso = n.dias.filter(d => d.en_curso).map(d => d.dia)
  return (
    <div className="per-diez-res">
      <Aviso titulo="Horas estimadas de Propinas.">Todavía no hay marcas de entrada y salida: son las horas que se cargaron en cada turno cerrado.</Aviso>
      {a.cocina.minutos > 0 && <Aviso tipo="atencion" titulo={`Cocina no está en esta cuenta: ${horasTxt(a.cocina.minutos)}.`}>En Propinas va en una sola fila, y no son horas de una persona. Si alguien de cocina participa, a los demás les va a tocar menos de lo que dice acá.</Aviso>}
      {simulado && <Aviso titulo="Lo nuevo empieza después de estos días.">«Nuevo» muestra cómo quedaría si hubiera regido desde el {fechaTxt(n.desde)}.</Aviso>}
      {n.personas.length === 0 ? <p>No hay horas de nadie con ficha en esos días.</p> : (
        <table className="per-diez-tabla">
          <thead><tr><th scope="col">Persona</th><th scope="col">Ahora</th><th scope="col">Nuevo</th><th scope="col">Diferencia</th></tr></thead>
          <tbody>{filasVista(v).map(f => (
            <tr key={f.ficha}><th scope="row">{f.nombre}<small data-falta={f.participa === 'sin_definir' ? '' : undefined}>{horasTxt(f.minutos)}, {PARTICIPA[f.participa]}</small></th>
              <td>{f.ahora === null ? '—' : colones(f.ahora)}</td><td><b>{colones(f.nuevo)}</b></td><td>{f.diferencia === null ? '—' : conSigno(f.diferencia)}</td></tr>))}</tbody>
          <tfoot><tr><th scope="row">Repartido</th><td>{v.ahora ? colones(v.ahora.control.repartido) : '—'}</td><td>{colones(c.repartido)}</td><td /></tr></tfoot>
        </table>)}
      {!v.ahora && <p className="est-nota">«Ahora» está vacío porque la regla no rige en esos días.</p>}
      {c.cuadra
        ? <Aviso tipo="hecho" titulo={c.sin_repartir === 0 ? `Repartido = 10 % del PoS: ${colones(c.pos)}.` : `Repartido + sin repartir = 10 % del PoS: ${colones(c.pos)}.`}>{!Number.isInteger(c.repartible) && 'El total se redondea al colón una sola vez.'}</Aviso>
        : <Aviso tipo="error" titulo="No cuadra con el PoS.">Repartido {colones(c.repartido)}, sin repartir {colones(c.sin_repartir)}, 10 % del PoS {colones(c.pos)}. No uses estos números y avisá.</Aviso>}
      {n.sin_repartir.length > 0 && <Aviso tipo="atencion" titulo={`Sin repartir: ${colones(c.sin_repartir)}.`}>No pasa a otro día. {n.sin_repartir.map(x => `${fechaTxt(x.dia)}: ${colones(x.monto)}, ${MOTIVO[x.motivo]}`).join('. ')}.</Aviso>}
      {n.falta_venta.length > 0 && <Aviso tipo="atencion" titulo="Faltan ventas del PoS.">{diasTxt(n.falta_venta)}. No se cuentan como cero. Si el local cerró esos días, está bien.</Aviso>}
      {enCurso.length > 0 && <Aviso titulo="Venta sin terminar.">{diasTxt(enCurso)}: el PoS todavía no mandó el día completo.</Aviso>}
      {c.facturas_sin_dato > 0 && <Aviso tipo="atencion" titulo={`${c.facturas_sin_dato} facturas sin el dato del 10 %.`}>No están sumadas.</Aviso>}
      {n.sin_definir.length > 0 && <Aviso tipo="atencion" titulo={`Sin definir: ${n.sin_definir.join(', ')}.`}>Tienen horas y no cobran. Decí arriba si participan.</Aviso>}
      {n.sin_horas.length > 0 && <Aviso titulo={`Participan y no tienen horas: ${n.sin_horas.join(', ')}.`}>O no trabajaron, o sus horas no están en Propinas.</Aviso>}
      {a.sin_ficha.length > 0 && <Aviso tipo="atencion" titulo={`Sin ficha en este local: ${a.sin_ficha.map(x => `${x.nombre} (${horasTxt(x.minutos)})`).join(', ')}.`}>Sus horas no entran. Abriles la ficha en «Empleados».</Aviso>}
      {a.turnos_abiertos > 0 && <Aviso titulo={a.turnos_abiertos === 1 ? 'Hay un turno de Propinas sin cerrar.' : `Hay ${a.turnos_abiertos} turnos de Propinas sin cerrar.`}>Sus horas no están contadas.</Aviso>}
    </div>
  )
}
