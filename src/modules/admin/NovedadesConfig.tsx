// Admin → Locales · «Inventario · novedades»: los interruptores de lo que entra oculto hasta la validación del dueño.
// Solo el owner, local por local. No toca la base: se recuerda en este navegador (`shared/novedades.ts`).
import { useEffect, useState } from 'react'
import { getLocalesCorreo } from '../../shared/api/locales'
import type { LocalCorreo } from './aliasCorreo'
import { guardarVerNovedad, leerVerNovedad, NOVEDADES, puedeVerNovedades } from '../../shared/novedades'

export default function NovedadesConfig({ rol, usuario }: { rol: string | null | undefined; usuario: string | null | undefined }) {
  const [locales, setLocales] = useState<LocalCorreo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [, refrescar] = useState(0)

  useEffect(() => {
    if (!puedeVerNovedades(rol)) return
    getLocalesCorreo().then(setLocales).catch(e => { setError(e instanceof Error ? e.message : 'No se pudieron leer los locales'); setLocales([]) })
  }, [rol])

  if (!puedeVerNovedades(rol)) return null
  if (locales === null) return null

  const cambiarCruce = (local: string, ver: boolean) => avisar(guardarVerNovedad('cruce226', rol, usuario, local, ver))
  const cambiarCobertura = (local: string, ver: boolean) => avisar(guardarVerNovedad('cobertura239', rol, usuario, local, ver))
  const cambiarRecetas = (local: string, ver: boolean) => avisar(guardarVerNovedad('recetas280', rol, usuario, local, ver))
  const cambiarFichas = (local: string, ver: boolean) => avisar(guardarVerNovedad('fichas248', rol, usuario, local, ver))
  const avisar = (ok: boolean) => {
    if (!ok) setError('No se pudo guardar en este navegador (¿modo privado?).')
    else setError(null)
    refrescar(n => n + 1)
  }

  return (
    <div className="admin-section" style={{ maxWidth: 820, marginTop: '1.5rem' }} data-testid="novedades-inventario">
      <div className="admin-section-header">
        <span className="admin-section-title">Inventario · novedades</span>
      </div>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginBottom: '1rem', lineHeight: 1.5 }}>
        Lo que prendas acá lo ves solo vos, en ese local. Queda guardado en este navegador.
      </p>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginBottom: '1rem', lineHeight: 1.5 }}>
        «{NOVEDADES.cruce226}»: lo nuevo de «🔗 Cruce de compras» para validarlo antes de mostrarlo al equipo (el aviso
        «quedó cruzada (exacta…)» y el bloque «Pedido repetido» con «Cruzar las dos»). Prendido lo ves solo vos en ese local.
      </p>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginBottom: '1rem', lineHeight: 1.5 }}>
        «{NOVEDADES.cobertura239}»: un medidor de solo lectura arriba de «🔗 Cruce de compras» (cuántas fotos de la Bandeja
        ya tienen su factura electrónica, por semana). Solo el dueño; prendido lo ves vos en ese local.
      </p>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginBottom: '1rem', lineHeight: 1.5 }}>
        «{NOVEDADES.recetas280}»: arriba de «Ver conteos» en Inventario, lo que respondieron los jefes de Barra y Cocina
        sobre lo que le falta a cada ficha, y el interruptor para mostrar esas preguntas en Satori Conteo. Solo el dueño.
      </p>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginBottom: '1rem', lineHeight: 1.5 }}>
        «{NOVEDADES.fichas248}»: arriba de «Ver conteos» en Inventario, cargar el lote.json de las fichas técnicas de
        Drive en el recetario de la marca (resumen antes, confirmación e historial). Solo el dueño.
      </p>
      {error && <p className="field-error" role="alert" style={{ marginBottom: '0.75rem' }}>{error}</p>}
      <table className="admin-table">
        <thead><tr><th>Local</th><th>{NOVEDADES.cruce226}</th><th>{NOVEDADES.cobertura239}</th><th>{NOVEDADES.recetas280}</th><th>{NOVEDADES.fichas248}</th></tr></thead>
        <tbody>
          {locales.map(l => {
            const onCruce = leerVerNovedad('cruce226', rol, usuario, l.id)
            const onCobertura = leerVerNovedad('cobertura239', rol, usuario, l.id)
            const onRecetas = leerVerNovedad('recetas280', rol, usuario, l.id)
            const onFichas = leerVerNovedad('fichas248', rol, usuario, l.id)
            return (
              <tr key={l.id}>
                <td>{l.name}{!l.is_active && <span style={{ marginLeft: '0.4rem', fontSize: '0.65rem', color: 'var(--c-gris)' }}>(apagado)</span>}</td>
                <td>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minHeight: 44, cursor: 'pointer' }}>
                    <input type="checkbox" aria-label={`Ver lo nuevo del cruce en ${l.name}`} checked={onCruce}
                      onChange={e => cambiarCruce(l.id, e.target.checked)} />
                    {onCruce ? 'Prendido' : 'Apagado'}
                  </label>
                </td>
                <td>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minHeight: 44, cursor: 'pointer' }}>
                    <input type="checkbox" aria-label={`Ver la cobertura de fotos en ${l.name}`} checked={onCobertura}
                      onChange={e => cambiarCobertura(l.id, e.target.checked)} />
                    {onCobertura ? 'Prendido' : 'Apagado'}
                  </label>
                </td>
                <td>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minHeight: 44, cursor: 'pointer' }}>
                    <input type="checkbox" aria-label={`Ver recetas: lo que falta en ${l.name}`} checked={onRecetas}
                      onChange={e => cambiarRecetas(l.id, e.target.checked)} />
                    {onRecetas ? 'Prendido' : 'Apagado'}
                  </label>
                </td>
                <td>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minHeight: 44, cursor: 'pointer' }}>
                    <input type="checkbox" aria-label={`Ver importar fichas en ${l.name}`} checked={onFichas}
                      onChange={e => cambiarFichas(l.id, e.target.checked)} />
                    {onFichas ? 'Prendido' : 'Apagado'}
                  </label>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
