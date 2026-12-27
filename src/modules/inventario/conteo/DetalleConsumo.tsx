// Recetario PR 10 · De dónde sale una diferencia: conteos, compras, lo vendido y lo que falta ligar, los cuatro a la vista (§2.7).
// Solo gerencia. Por producto, nunca por persona. «¿Qué pasó?» llega con el PR 11.
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { consumoProductoLeer } from '../../../shared/api/invConsumo'
import { fechaLarga, type Area } from './conteoLogica'
import { celda } from './revisionLogica'
import { conSigno, type Detalle, type Grupo } from './debioLogica'

export const LIGAR = `${import.meta.env.BASE_URL}recetario?vista=salud`

export function DetalleConsumo({ local, area, desde, hasta, producto, grupo }: { local: string; area: Area; desde: string; hasta: string; producto: string; grupo: Grupo | null }) {
  const clave = `${local}:${area}:${desde}:${hasta}:${producto}`
  const [leido, setLeido] = useState<{ clave: string; detalle: Detalle | null; error: string | null } | null>(null)
  useEffect(() => {
    let vivo = true
    void consumoProductoLeer(local, area, desde, hasta, producto).then(r => {
      if (!vivo) return
      const d = r.ok ? r.data.debio?.detalle ?? null : null
      setLeido({ clave, detalle: d, error: r.ok ? (d ? null : 'No se pudo leer de dónde sale este número.') : r.error })
    })
    return () => { vivo = false }
  }, [clave, local, area, desde, hasta, producto])
  const este = leido?.clave === clave ? leido : null
  if (!este) return <p className="cnt-nota">Cargando…</p>
  if (este.error || !este.detalle) return <Aviso tipo="error" titulo={este.error ?? 'No se pudo leer de dónde sale este número.'} />
  const d = este.detalle
  const varios = new Set([...d.conteos.map(c => c.producto), ...d.compras.map(c => c.producto)]).size > 1
  const veces = new Map<string, number>()      // un código que cambió de ficha en el período sale una vez por ficha
  for (const v of d.vendido) veces.set(v.codigo, (veces.get(v.codigo) ?? 0) + 1)
  const u = grupo ? (grupo.tipo === 'colones' ? '₡' : grupo.unidad ?? '') : ''
  return (
    <div className="cons-detalle" data-testid={`detalle-${producto}`}>
      {grupo && grupo.diferencia !== null && (
        <p><strong>Se gastó {celda(grupo.seGasto)} {u} · debió gastarse {grupo.parcial ? 'al menos ' : ''}{celda(grupo.debio)} · diferencia {grupo.parcial ? 'hasta ' : ''}{conSigno(grupo.diferencia)}</strong>
          <br /><small>El número puede errar hasta {celda(grupo.margen)} {u} por cómo se cuenta.</small></p>
      )}
      <section><h4>1 · Conteos</h4>
        {d.conteos.length === 0 ? <p>No hay ningún conteo de este producto en esas fechas.</p> : (
          <ul>{[desde, hasta].map(f => {
            const cs = d.conteos.filter(c => c.fecha === f)
            return <li key={f}>{f === desde ? 'Había' : 'Quedó'} el {fechaLarga(f)}: {cs.length === 0 ? 'sin contar' : cs.map(c =>
              `${varios ? `${c.producto}, ` : ''}${c.lugar} ${celda(c.cantidad)}${c.aprobado ? '' : ' (sin aprobar)'}${c.muyDistinto ? (c.confirmado ? ' ⚑ confirmaron un número muy distinto' : ' ⚑ muy distinto a la vez pasada') : ''}`).join(' · ')}</li>
          })}</ul>)}
      </section>
      <section><h4>2 · Compras</h4>
        {d.compras.length === 0 ? <p>No entró ninguna compra. ¿Falta cargar alguna?</p> : (
          <ul>{d.compras.map((c, i) => <li key={i}>{varios && `${c.producto}: `}{c.tipo === 'nc' ? 'nota de crédito ' : ''}{celda(c.cantidad)} · factura del {fechaLarga(c.factura)}
            {c.recibido && c.recibido !== c.factura && ` · recibida el ${fechaLarga(c.recibido)}`}{c.aConfirmar && <strong> · a confirmar: no está sumada</strong>}</li>)}</ul>)}
      </section>
      <section><h4>3 · Lo vendido</h4>
        {d.vendido.length === 0 ? <p>{grupo ? 'No se vendió nada que lo lleve.' : 'Ninguna ficha dice cuánto lleva.'}</p> : (
          <ul>{d.vendido.map(v => <li key={`${v.codigo}|${v.fichaId}`}>{v.nombre}{(veces.get(v.codigo) ?? 0) > 1 && ` (ficha «${v.ficha}»)`} × {celda(v.uds)}{v.udsCero > 0 && ` + ${celda(v.udsCero)} de cortesía`} = {celda(v.vendido === null ? null : v.vendido + (v.cortesia ?? 0))} {u}
            {v.incompleta && <small> · a la ficha «{v.ficha}» le falta algo</small>}{v.publicada && <small> · con la ficha publicada el {fechaLarga(v.publicada)}</small>}</li>)}</ul>)}
      </section>
      {d.anotado.length > 0 && (
        <section data-testid="detalle-anotado"><h4>Servido sin cobrar, y anotado</h4>
          <ul>{d.anotado.map(x => <li key={x.nombre}>{x.nombre}: {[x.personal ? `${celda(x.personal)} ${u} para el personal` : null, x.cortesia ? `${celda(x.cortesia)} ${u} de cortesía` : null].filter(Boolean).join(' · ') || 'falta un dato para convertirlo'}</li>)}</ul>
        </section>
      )}
      <section><h4>4 · Sin ligar</h4>
        {d.sinLigar.codigos === 0 ? <p>Todo lo que se vendió del rubro tiene ficha asignada.</p> : (
          <p>{d.sinLigar.codigos === 1 ? '1 código vendido sin ficha podría llevarlo' : `${d.sinLigar.codigos} códigos vendidos sin ficha podrían llevarlo`} ({celda(d.sinLigar.uds)} vendidos): {d.sinLigar.primeros.map(p => `${p.nombre} × ${celda(p.uds)}`).join(' · ')}{d.sinLigar.codigos > d.sinLigar.primeros.length && '…'}{' '}
            <a href={LIGAR}>Ligar ›</a></p>)}
      </section>
    </div>
  )
}
