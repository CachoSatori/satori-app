// ── Ventas v2 · A-001: «Productos → Mix por persona» (SPEC-A001 §4) ─────────────────────────────────────────────
//
// Cuánto pide cada mesa, por clase (tapas, rolls, nigiris/sashimis/hosomakis, combos, platos, menú mediodía), sobre las
// mesas de salón con personas cargadas (A1), con la cobertura a la vista. Lee `pos_ventas_mix` (mig 255): una lectura
// del período y una por cada base de «Comparar con» (D3). Turno = el de la caja (como «Resumen»). Nada de esto cambia la
// venta neta ni la venta por persona D4: son unidades, no plata.
// Rediseño dic-2026 (PR 6): es una sección de «Productos», que pone el título y la monta (y lee) al abrirla.
import { Fragment, useEffect, useMemo, useState } from 'react'
import { getVentasMix, rangoMixValido, DIAS_MAX_MIX, type VentasMixRpc } from '../../shared/api/ventasMix'
import FalloLectura from './FalloLectura'
import { baseConFechas } from './barraVentasV2'
import { fechasCortas, type BaseId, type PeriodoV2 } from './periodos'
import { CORTO_BASE } from './cortoBase'
import { FilaDatos, ListaDatos } from './ListaDatos'
import { useAncho } from './useAncho'
import {
  cambioPorPersona, clasesVisibles, mixPorPersona, rotuloClase, sinComparar, COBERTURA_MINIMA, MESAS_MUESTRA_CHICA, type FiltroTurno, type MixPorPersona,
} from './mixPorPersona'

const pct = (x: number | null) => (x === null ? '—' : `${(x * 100).toFixed(1).replace('.', ',')} %`)
const dec = (x: number | null) => (x === null ? '—' : x.toFixed(2).replace('.', ','))
const num = (x: number) => Math.round(x).toLocaleString('es-CR')
const cambio = (x: number | null) => x === null ? 'sin comparación'
  : Math.abs(x) < 0.05 ? '0,0 %' : `${x > 0 ? '▲ +' : '▼ −'}${Math.abs(x).toFixed(1).replace('.', ',')} %`
const claseCambio = (x: number | null, gris: boolean) => x === null || gris || Math.abs(x) < 0.05 ? 'gris' : x > 0 ? 'sube' : 'baja'

const TURNOS: { id: FiltroTurno; label: string }[] = [
  { id: 'todo', label: 'Todo' }, { id: 'mañana', label: 'Mañana' }, { id: 'noche', label: 'Noche' },
]

interface Lectura { clave: string; periodo: VentasMixRpc; bases: Partial<Record<BaseId, VentasMixRpc>> }

export default function MixPorPersonaBloque({ local, periodo, bases }: { local: string; periodo: PeriodoV2; bases: BaseId[] }) {
  const aLeer = useMemo(() => bases.flatMap(id => {
    const b = periodo.bases[id]
    return b ? [{ id, desde: b.desde, hasta: b.hasta }] : []
  }), [bases, periodo])
  const clave = `${local}|${periodo.desde}|${periodo.hasta}|${aLeer.map(b => `${b.id}:${b.desde}:${b.hasta}`).join(',')}`
  const [lectura, setLectura] = useState<Lectura | null>(null)
  const [fallo, setFallo] = useState<{ clave: string; error: unknown } | null>(null)
  const [intento, setIntento] = useState(0)
  const reintentar = () => { setFallo(null); setIntento(i => i + 1) }
  const [turno, setTurno] = useState<FiltroTurno>('todo')

  const largo = !rangoMixValido(periodo.desde, periodo.hasta)
  useEffect(() => {
    if (largo) return
    let vivo = true
    Promise.all([getVentasMix(local, periodo.desde, periodo.hasta), ...aLeer.map(b => getVentasMix(local, b.desde, b.hasta))])
      .then(([p, ...bs]) => { if (vivo) setLectura({ clave, periodo: p, bases: Object.fromEntries(aLeer.map((b, i) => [b.id, bs[i]])) }) })
      .catch(e => { if (vivo) setFallo({ clave, error: e }) })
    return () => { vivo = false }
  }, [clave, local, periodo, aLeer, largo, intento])

  const l = lectura && lectura.clave === clave ? lectura : null
  const error = fallo && fallo.clave === clave ? fallo : null
  return (
    <section data-bloque="mix-por-persona" aria-label="Mix por persona">
      <div className="est vt-chips" role="group" aria-label="Turno del mix">
        {TURNOS.map(t => (
          <button key={t.id} type="button" aria-pressed={turno === t.id} onClick={() => setTurno(t.id)}>{t.label}</button>
        ))}
      </div>
      {largo && <p className="vt2-nota" data-testid="mix-largo">El mix por persona se mira en períodos de hasta {DIAS_MAX_MIX} días: elegí uno más corto.</p>}
      {error && <FalloLectura titulo="No se pudo leer el mix." error={error.error} onReintentar={reintentar} />}
      {!largo && !l && !error && <div className="vt2-cargando" role="status">Leyendo el mix por persona…</div>}
      {!largo && l && <Contenido l={l} turno={turno} periodo={periodo} bases={aLeer.map(b => b.id)} />}
    </section>
  )
}

function Contenido({ l, turno, periodo, bases }: { l: Lectura; turno: FiltroTurno; periodo: PeriodoV2; bases: BaseId[] }) {
  const ancho = useAncho()
  const m = useMemo(() => mixPorPersona(l.periodo, turno), [l, turno])
  const mb = useMemo(() => Object.fromEntries(bases.map(id => {
    const r = l.bases[id]
    return [id, r ? mixPorPersona(r, turno) : null]
  })) as Record<BaseId, MixPorPersona | null>, [l, bases, turno])
  const fechas = fechasCortas(periodo, Number(periodo.ancla.slice(0, 4)))

  if (m.mesas === 0) {
    return <p className="vt2-nota" data-testid="mix-vacio">En {fechas} no hay mesas de salón en el PoS para este turno (un local sin PoS no tiene mix).</p>
  }
  const gris = m.muestraChica || m.coberturaBaja
  const tapa = m.clases.find(c => c.clase === 'tapa')
  const clases = clasesVisibles(m.clases, turno)
  const visible = new Set(clases.map(c => c.clase))
  return (
    <>
      <p className="vt2-bajada" data-testid="mix-bajada">
        {`${pct(m.pctMesasConTapa)} de las mesas pidió al menos una tapa; ${dec(tapa?.porPersona ?? null)} tapas por persona en las mesas con personas cargadas.`}
      </p>
      <div className="vt-kpi-grid vt2-cifras">
        <div className="vt-kpi" data-cifra="cobertura">
          <div className="vt-kpi-label">Mesas con personas cargadas</div>
          <div className="vt-kpi-value">{pct(m.cobertura)}</div>
          <div className="vt2-sub">{num(m.mesasConPax)} de {num(m.mesas)} mesas · {num(m.personas)} personas</div>
        </div>
        <div className="vt-kpi" data-cifra="mesas-con-tapa">
          <div className="vt-kpi-label">Mesas con tapa</div>
          <div className="vt-kpi-value">{pct(m.pctMesasConTapa)}</div>
          <div className="vt2-sub">{num(m.mesasConTapa)} de {num(m.mesas)} mesas (no usa personas)</div>
        </div>
      </div>
      {m.coberturaBaja && (
        <div className="vt2-aviso" role="note">
          Solo el {pct(m.cobertura)} de las mesas tiene las personas cargadas (menos del {pct(COBERTURA_MINIMA)}): «por persona» va en gris.
        </div>
      )}
      {m.muestraChica && <div className="vt2-aviso" role="note">Menos de {MESAS_MUESTRA_CHICA} mesas en el período: muestra chica, en gris.</div>}

      {!ancho ? (
        <ListaDatos etiqueta="Mix por persona" columna="Clase">
          {clases.map(c => {
            const cmps = bases.map(id => {
              const b = mb[id]?.clases.find(x => x.clase === c.clase)?.porPersona ?? null
              return { id, b, x: cambioPorPersona(c.porPersona, b), no: sinComparar(c.clase, turno) }
            })
            return (
              <FilaDatos key={c.clase} data-clase={c.clase} nombre={rotuloClase(c.clase)}
                corto={cmps[0] && !cmps[0].no && <><span className={`vt2-delta ${claseCambio(cmps[0].x, gris)}`}>{cambio(cmps[0].x)}</span> {CORTO_BASE[cmps[0].id]}</>}
                valor={<span style={gris ? { color: 'var(--c-gris)' } : undefined}>{dec(c.porPersona)}</span>} rotulo="Por persona"
                datos={[
                  ...cmps.map(({ id, b, x, no }) => ({
                    rotulo: `vs ${baseConFechas(periodo, id)}`,
                    valor: no ? <span className="vt2-delta gris" data-sin-comparar>—</span> : <><span className={`vt2-delta ${claseCambio(x, gris)}`}>{cambio(x)}</span><small>antes {dec(b)}</small></>,
                  })),
                  { rotulo: 'Unidades', valor: <>{num(c.unidades)}{c.incluidas > 0 && <small>+ {num(c.incluidas)} incluidas</small>}</> },
                ]} />
            )
          })}
        </ListaDatos>
      ) : <div className="vt-tabla-caja">
        <table className="vt-tbl" aria-label="Mix por persona">
          <thead>
            <tr>
              <th>Clase</th>
              <th className="r">Por persona</th>
              {bases.map(id => <th key={id} className="r" data-base={id}>vs {baseConFechas(periodo, id)}</th>)}
              <th className="r">Unidades</th>
            </tr>
          </thead>
          <tbody>
            {clases.map(c => (
              <tr key={c.clase} data-clase={c.clase} className={gris ? 'vt2-gris' : undefined}>
                <td>{rotuloClase(c.clase)}</td>
                <td className="r" style={gris ? { color: 'var(--c-gris)' } : undefined}>{dec(c.porPersona)}</td>
                {bases.map(id => {
                  if (sinComparar(c.clase, turno)) return <td key={id} className="r" data-sin-comparar><span className="vt2-delta gris">—</span></td>
                  const b = mb[id]?.clases.find(x => x.clase === c.clase)?.porPersona ?? null
                  const x = cambioPorPersona(c.porPersona, b)
                  return <td key={id} className="r"><span className={`vt2-delta ${claseCambio(x, gris)}`}>{cambio(x)}</span><span className="vt2-sub">antes {dec(b)}</span></td>
                })}
                <td className="r">{num(c.unidades)}{c.incluidas > 0 && <span className="vt2-sub">+ {num(c.incluidas)} incluidas</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      <p className="vt2-nota">
        Sobre el {pct(m.cobertura)} de las mesas de salón (las que tienen personas cargadas). Turno y día: los de la caja, como
        «Resumen». Unidades vendidas: sin lo que va en ₡0 ni las regalías (se muestran como «incluidas»). Los combos cuentan
        por las personas que rinden. Nigiris y sashimis se cuentan por orden, no por pieza. Afuera: mesas de dueños
        ({m.fuera.duenos}), regalías totales ({m.fuera.regalia}) y menús cerrados ({m.fuera.menu}).
        {m.sinPaxSinPedido > 0 && ` ${m.sinPaxSinPedido} ${m.sinPaxSinPedido === 1 ? 'factura sin personas y sin pedido (posible parte de una cuenta dividida) queda' : 'facturas sin personas y sin pedido (posibles partes de cuentas divididas) quedan'} fuera de «por persona».`}
        {m.inferidas > 0 && ` ${m.inferidas} sin caja de turno: el turno sale de la hora.`}
      </p>

      <details className="vt2-detalle" data-bloque="mix-por-mesa">
        <summary>Por tamaño de mesa y con o sin plato principal</summary>
        <div className="vt-tabla-caja">
          <table className="vt-tbl" aria-label="Mix por tamaño de mesa">
            <thead>
              <tr><th>Mesa</th><th className="r">Mesas</th>{clases.map(c => <th key={c.clase} className="r">{rotuloClase(c.clase)}</th>)}</tr>
            </thead>
            <tbody>
              {[...m.porTamano.map(t => ({ k: `t${t.tamano}`, rot: `${t.tamano} ${t.tamano === '1' ? 'persona' : 'personas'}`, c: t })),
                ...m.porPrincipal.map(p => ({ k: `p${p.principal}`, rot: p.principal ? 'Con principal' : 'Sin principal', c: p }))]
                .map(({ k, rot, c }) => (
                  <Fragment key={k}>
                    <tr data-corte={k}>
                      <td>{rot}</td>
                      <td className="r">{num(c.mesas)}</td>
                      {c.clases.filter(x => visible.has(x.clase)).map(x => <td key={x.clase} className="r" style={c.mesas < 10 ? { color: 'var(--c-gris)' } : undefined}>{dec(x.porPersona)}</td>)}
                    </tr>
                  </Fragment>
                ))}
            </tbody>
          </table>
        </div>
        <p className="vt2-nota">Por persona en cada corte. «Principal» = al menos un plato, un menú mediodía o un combo. Con menos de 10 mesas, en gris.</p>
      </details>
    </>
  )
}
