// Recetario PR 12 (mig 326) · Dentro de «Consumo»: los tres renglones que van aparte del costo de cada área (D-RC-7), por mes y por local, con su
// costo por receta. Dueño, contador y manager de su local. Nunca un monto sin decir qué le falta: «al menos», «sin costo todavía», «sin detalle».
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { fueraCosto, fueraGerencia } from '../../../shared/api/invFuera'
import { todayCR } from '../../../shared/utils'
import type { Area } from './conteoLogica'
import { colonesTexto } from './consumoLogica'
import { FueraPantalla, TITULO_FUERA } from './FueraPantalla'
import { LigarCortesias } from './LigarCortesias'
import { cuanto, deDonde, diaCorto, meses, NO_HUBO, queEs, RENGLONES, TEXTO_TURNO, textoDias, textoFalta, textoMonto, type CostoFuera, type FilaCosto, type Motivo } from './fueraLogica'
import { useFuera } from './useFuera'
import './fuera.css'

export function FueraGerencia({ local, area, onCambio }: { local: string; area: Area; /** Se anotó o se anuló algo: el consumo de arriba cambió. */ onCambio?: () => void }) {
  const opciones = useMemo(() => meses(todayCR()), [])
  const [mes, setMes] = useState(opciones[0].id)
  const { desde, hasta } = opciones.find(m => m.id === mes) ?? opciones[0]
  const clave = `${local}:${desde}:${hasta}`
  const [vuelta, setVuelta] = useState(0)
  const [leido, setLeido] = useState<{ clave: string; costo: CostoFuera | null; error: string | null; falta: boolean } | null>(null)
  const [anotar, setAnotar] = useState<{ area: Area; inicio: Motivo } | null>(null)
  const [anulando, setAnulando] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void fueraCosto(local, desde, hasta).then(r => { if (vivo) setLeido({ clave, costo: r.ok ? r.data : null, error: r.ok ? null : r.error, falta: !r.ok && r.falta === true }) })
    return () => { vivo = false }
  }, [local, desde, hasta, clave, vuelta])
  const releer = useCallback(() => { setVuelta(v => v + 1); onCambio?.() }, [onCambio])
  const anular = async (f: FilaCosto) => {
    if (!f.id || !f.area) return
    const r = await fueraGerencia(local, [f.area]).anular(f.area, null, f.id)
    setAnulando(null); setError(r.tipo === 'ok' ? null : r.tipo === 'red' ? 'No hubo respuesta: probá de nuevo.' : r.motivo)
    releer()
  }
  const [noHubo, setNoHubo] = useState<{ dia: string; seguro: boolean } | null>(null)      // `seguro`: ya dijo que sí y está saliendo
  const decirNoHubo = async (dia: string) => {
    setNoHubo({ dia, seguro: true })
    const r = await fueraGerencia(local, ['cocina']).anotar({ ...NO_HUBO, id: globalThis.crypto.randomUUID(), area: 'cocina', empleado: null, motivo: 'sin_comida', cantidad: 0, porQue: null, nota: null, factura: null, codigo: null, dia, anotada_en: new Date().toISOString(), intentos: 0 }, new Date())
    setNoHubo(null); setError(r.tipo === 'ok' ? null : r.tipo === 'red' ? 'No hubo respuesta: probá de nuevo. Decirlo dos veces no hace nada.' : r.motivo)
    releer()
  }
  const anularNoHubo = async (id: string) => {
    const r = await fueraGerencia(local, ['cocina']).anular('cocina', null, id)
    setError(r.tipo === 'ok' ? null : r.tipo === 'red' ? 'No hubo respuesta: probá de nuevo.' : r.motivo); releer()
  }

  if (anotar) return <Anotar local={local} area={anotar.area} inicio={anotar.inicio} onSalir={() => { setAnotar(null); releer() }} />
  const este = leido?.clave === clave ? leido : null
  if (este?.falta) return null                    // la app salió antes que la base: no se ofrece nada
  const c = este?.costo
  const lista = (xs: readonly FilaCosto[]) => (
    <ul className="fue-filas">{xs.map((f, i) => (
      <li key={f.id ?? `${f.momento}${i}`}>
        <span>{diaCorto(f.dia)}{f.turno && `, ${TEXTO_TURNO[f.turno]}`} · «{f.nombre}» · {cuanto(f.cantidad, f.unidad)} · <strong>{textoMonto(f, colonesTexto)}</strong>
          <small>{f.renglon !== 'personal' && f.fuente === 'app' && `${queEs('cortesia', f.porQue, f.nota)} · `}{deDonde(f)}</small>
          {f.sinCobro && <span className="rev-marca cons-marca">Factura {f.sinCobro}: no se cobró entera</span>}
          {(f.estado === 'al_menos' || f.estado === 'sin_costo') && <small>Sin costo completo: {textoFalta(f)}.</small>}
          {f.repetido && <span className="rev-marca cons-marca">Posible repetido: el mismo plato, el mismo día, por el PoS y por la app</span>}
          {f.repetidoApp && <span className="rev-marca cons-marca">Posible repetido: lo mismo, en el mismo turno, anotado desde dos aparatos</span>}
          {f.tarde && <span className="rev-marca cons-marca">Se anotó cuando ese mes ya había terminado</span>}</span>
        {f.id && f.area && (anulando === f.id
          ? <span className="cnt-pie"><button type="button" className="cnt-accion peligro" onClick={() => void anular(f)}>Sí, anular</button><button type="button" className="cnt-accion" onClick={() => setAnulando(null)}>No</button></span>
          : <button type="button" className="cnt-accion texto" onClick={() => setAnulando(f.id)}>Anular</button>)}
      </li>))}</ul>
  )
  const incompletas = c?.filas.filter(f => f.estado === 'al_menos' || f.estado === 'sin_costo') ?? []
  const genericas = c?.filas.filter(f => f.fuente === 'generica') ?? []
  const dias = c && textoDias(c)
  const antes = (d: string) => !!c?.empezo && d < c.empezo
  return (
    <section className="fue-ger" data-testid="fuera-gerencia">
      <div className="fue-ger-cab">
        <h3>{TITULO_FUERA}</h3>
        <label className="cnt-local">Mes <select value={mes} onChange={e => setMes(e.target.value)}>{opciones.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}</select></label>
        <button type="button" className="cnt-accion" onClick={() => setAnotar({ area, inicio: 'personal' })}>Anotar</button>
      </div>
      <p className="cnt-nota">De todo el local, Barra y Cocina. Lo anotado con su ficha completa va aparte: no está en la diferencia ni en el costo de ninguna de las dos. Lo que falta saber sigue adentro, y se dice.</p>
      {error && <Aviso tipo="error" titulo={error} />}
      {dias && <p className="cnt-nota" data-testid="fuera-dias-anotados"><strong>{dias.titulo}</strong>{dias.porQue && <> {dias.porQue}</>}</p>}
      {!este ? <p className="cnt-nota" role="status">Cargando…</p> : !c ? <Aviso tipo="error" titulo={este.error ?? 'No se pudo leer.'} /> : <>
        {RENGLONES.map(({ id, nombre }) => { const r = c.renglones[id]
          return (
            <details key={id} className="cons-plegado" data-testid={`renglon-${id}`}>
              <summary><span>{nombre} <small>{r.anotaciones} {r.anotaciones === 1 ? 'anotación' : 'anotaciones'}</small></span><strong>{textoMonto(r, colonesTexto)}</strong></summary>
              {r.anotaciones === 0 ? <p className="cnt-nota">{r.alMenos ? id === 'personal' ? 'Nadie anotó nada en este mes: no se sabe cuánto fue.' : 'Nada con su plato en este mes: falta decir qué fueron las cortesías sin detalle.' : 'Nada en este mes.'}</p> : lista(c.filas.filter(f => f.renglon === id))}
            </details>)
        })}
        {c.facturasSinCobrar > 0 && <p className="cnt-nota" data-testid="fuera-sin-cobrar"><strong>{c.facturasSinCobrar === 1 ? '1 factura entera no se cobró' : `${c.facturasSinCobrar} facturas enteras no se cobraron`}.</strong> Lo que se sirvió cuenta como cortesía, no como venta; está marcado arriba. Si se cobra después, acá sigue como cortesía: el PoS no la vuelve a mandar. Anotá el número y avisale al contador, para que la descuente a mano de las cortesías de ese mes.</p>}
        {incompletas.length > 0 && <details className="cons-plegado" data-testid="fuera-sin-costo"><summary><span>Sin costo todavía: {incompletas.length} <small>se completan solas cuando se completa su ficha</small></span></summary>{lista(incompletas)}</details>}
        {genericas.length > 0 && <details className="cons-plegado" data-testid="fuera-genericas"><summary><span>Cortesías sin detalle: {c.sinDetalle} <small>no dicen qué se regaló: siguen dentro de la diferencia</small></span></summary>
          <ul className="fue-filas">{genericas.map((f, i) => <li key={i}><span>{diaCorto(f.dia)} · el PoS marcó «{f.nombre}» × {f.cantidad}{!f.sePuede && <small>Pasaron más de 14 días: queda así.</small>}</span></li>)}</ul>
          {genericas.some(f => f.sePuede) && <div className="cnt-pie">{(['cocina', 'barra'] as const).map(a => <button key={a} type="button" className="cnt-accion" onClick={() => setAnotar({ area: a, inicio: 'cortesia' })}>Decir qué fue: {a === 'cocina' ? 'un plato' : 'un trago'}</button>)}</div>}</details>}
        {c.codigos.length > 0 && <LigarCortesias local={local} codigos={c.codigos} onLigado={releer} />}
        {c.diasSinPersonal.length > 0 && <details className="cons-plegado" data-testid="fuera-dias"><summary><span>Días sin comida del personal anotada: {c.diasSinPersonal.length} <small>con «Anotar» podés elegir el día; si no hubo, decilo acá</small></span></summary>
          <ul className="fue-filas">{c.diasSinPersonal.map(d => <li key={d}><span>{diaCorto(d)}{antes(d) && <small>De antes de empezar a anotar.</small>}</span>
            {noHubo?.dia === d ? <span className="cnt-pie"><button type="button" className="cnt-accion primaria" disabled={noHubo.seguro} onClick={() => void decirNoHubo(d)}>Sí, no hubo comida</button><button type="button" className="cnt-accion" disabled={noHubo.seguro} onClick={() => setNoHubo(null)}>No</button></span>
              : <button type="button" className="cnt-accion texto" onClick={() => setNoHubo({ dia: d, seguro: false })}>No hubo</button>}</li>)}</ul></details>}
        {c.sinComida.length > 0 && <details className="cons-plegado" data-testid="fuera-no-hubo"><summary><span>Días en que no hubo comida: {c.sinComida.length} <small>lo dijo Cocina o gerencia; cuentan como anotados</small></span></summary>
          <ul className="fue-filas">{c.sinComida.map(x => <li key={x.id}><span>{diaCorto(x.dia)}</span><button type="button" className="cnt-accion texto" onClick={() => void anularNoHubo(x.id)}>Sacar</button></li>)}</ul></details>}
        {c.anuladas.length > 0 && <details className="cons-plegado" data-testid="fuera-anuladas"><summary><span>Anuladas: {c.anuladas.length}</span></summary>
          <ul className="fue-filas">{c.anuladas.map(x => <li key={x.id} className="anulada"><span><s>{diaCorto(x.dia)} · «{x.nombre}» · {cuanto(x.cantidad, x.unidad)}</s><small>Anotó {x.quien ?? '?'} · anuló {x.anulo ?? '?'}</small></span></li>)}</ul></details>}
      </>}
    </section>
  )
}

function Anotar({ local, area: primera, inicio, onSalir }: { local: string; area: Area; inicio: Motivo; onSalir: () => void }) {
  const [area, setArea] = useState(primera)
  const fuente = useMemo(() => fueraGerencia(local, ['cocina', 'barra']), [local])
  const fuera = useFuera(fuente)
  return (
    <div data-testid="fuera-anotar">
      <div className="fue-tabs" role="group" aria-label="Área">{(['cocina', 'barra'] as const).map(a => <button key={a} type="button" aria-pressed={area === a} className={`cnt-opcion${area === a ? ' activa' : ''}`} onClick={() => setArea(a)}>{a === 'cocina' ? 'De Cocina' : 'De Barra'}</button>)}</div>
      <FueraPantalla key={area} area={area} fuera={fuera} inicio={inicio} onSalir={onSalir} />
    </div>
  )
}
