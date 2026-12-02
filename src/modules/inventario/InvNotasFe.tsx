/**
 * Mig 212 (SPEC-212-nc-por-referencia §5) — dentro de «🔗 Cruce de compras»: las notas de crédito y débito que piden una
 * decisión y los saldos a favor. La base decide sola casi todo (`_fe_notas`); acá solo lo dudoso:
 *  · «Notas por resolver»: nota sin su factura, de otro emisor/moneda/local, con varias facturas, «¿qué corrige?» o que
 *    devuelve más de lo comprado. Owner y contador: «¿De qué factura es esta nota?» (facturas del mismo emisor y moneda),
 *    «No tenemos esa factura», «¿Qué corrige?» y «Deshacer». Nota obligatoria. El manager ve la lista: «Lo resuelve el
 *    dueño o el contador».
 *  · «Saldos a favor»: «Proveedor A te debe ₡… por la nota …0002 (factura ya pagada)» · «Ya lo descontaron».
 * Nada de esto paga, cobra ni cambia la Caja: el efecto en el cruce y en los costos se ve al «Actualizar».
 */
import { decidirNota, deshacerNota, type EfectoAMano, type SaldoAFavor } from '../../shared/api/feCruce'
import { monto, type ComprobanteCruce, type Conciliacion } from '../../shared/fe/cruce'
import { DECIDEN_NOTAS, EFECTOS_A_MANO, VEN_SALDOS, facturasParaNota, notaPorResolver, textoNota } from '../../shared/fe/notas'

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
type Correr = (clave: string, accion: () => Promise<{ ok: boolean; error?: string; mensaje?: string }>, listo: string) => Promise<void>

const nombre = (c: ComprobanteCruce) => `${c.emisor_nombre ?? 'Emisor sin nombre'}${c.clave_fin ? ` · nota …${c.clave_fin.slice(-4)}` : ''}`
const pedirTexto = (pregunta: string): string | null => {
  const t = window.prompt(pregunta)
  if (t === null) return null
  return t.trim().length >= 3 ? t.trim() : ''
}

export function NotasPorResolver({ conc, rol, ocupado, correr, setAviso }: {
  conc: Conciliacion; rol: string; ocupado: boolean; correr: Correr; setAviso: (t: string) => void
}) {
  const notas = conc.comprobantes.filter(notaPorResolver)
  if (!notas.length) return null
  const decide = DECIDEN_NOTAS.includes(rol)
  const unir = (n: ComprobanteCruce, facturaId: string) => {
    const f = conc.comprobantes.find(x => x.id === facturaId)
    const texto = pedirTexto(`¿Esta nota corrige la factura ${f?.consecutivo ?? ''} de ${f?.emisor_nombre ?? 'ese proveedor'}? Escribí por qué (obligatorio).`)
    if (texto === null) return
    if (!texto) { setAviso('Para unir la nota hace falta una nota de al menos 3 letras.'); return }
    void correr(n.id, () => decidirNota(n.id, 'unir', { factura: facturaId, texto }), 'Listo: la nota quedó unida a esa factura. Tocá «Actualizar» en «Líneas y costos» para ver el efecto en los costos.')
  }
  const sinFactura = (n: ComprobanteCruce) => {
    const texto = pedirTexto('¿Por qué no tenemos esa factura? (obligatorio; p. ej. «el proveedor nunca la mandó»)')
    if (texto === null) return
    if (!texto) { setAviso('Hace falta una nota de al menos 3 letras.'); return }
    void correr(n.id, () => decidirNota(n.id, 'sin_factura', { texto }), 'Listo: quedó «No tenemos esa factura», con tu nota.')
  }
  const efecto = (n: ComprobanteCruce, valor: EfectoAMano) => {
    const cual = EFECTOS_A_MANO.find(e => e.valor === valor)?.texto ?? valor
    const texto = pedirTexto(`«${cual}». ¿Por qué? (obligatorio)`)
    if (texto === null) return
    if (!texto) { setAviso('Hace falta una nota de al menos 3 letras.'); return }
    void correr(n.id, () => decidirNota(n.id, 'efecto', { efecto: valor, texto }), `Listo: «${cual}». El efecto en los costos se ve al «Actualizar».`)
  }
  return (
    <div data-bloque="notas-por-resolver" style={{ margin: '0 0 1rem' }}>
      <div className="vt-sl">Notas por resolver ({notas.length})</div>
      {notas.map(n => {
        const unida = n.nc_vinculo === 'unida' || n.nc_vinculo === 'historica'
        const opciones = facturasParaNota(n, conc)
        return (
          <div key={n.id} data-nota={n.id} className="cd-prov-card" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
              <strong style={ENVUELVE}>{n.tipo === 'nota_debito' ? 'Nota de débito' : 'Nota de crédito'} · {nombre(n)}</strong>
              <span>{monto(n.total, n.moneda)} · {n.fecha_emision ?? '—'}</span>
            </div>
            {textoNota(n) && <div style={{ fontSize: '0.8rem', ...ENVUELVE }}>{textoNota(n)}</div>}
            {n.motivo && <div style={{ fontSize: '0.8rem', color: 'var(--c-laca)', ...ENVUELVE }}>{n.motivo}</div>}
            {!decide ? (
              <div style={{ fontSize: '0.78rem', color: 'var(--c-gris)', marginTop: '0.3rem' }}>Lo resuelve el dueño o el contador.</div>
            ) : (
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
                {!unida && (
                  <select aria-label={`¿De qué factura es la nota ${nombre(n)}?`} defaultValue="" disabled={ocupado}
                    onChange={e => { if (e.target.value) unir(n, e.target.value) }}>
                    <option value="">¿De qué factura es esta nota?</option>
                    {opciones.map(f => (
                      <option key={f.id} value={f.id}>{f.fecha_emision ?? '—'} · fact {(f.consecutivo ?? '').replace(/^0+(?=.)/, '')} · {monto(f.total, f.moneda)}</option>
                    ))}
                  </select>
                )}
                {!unida && <button className="tips-btn-ghost" disabled={ocupado} onClick={() => sinFactura(n)}>No tenemos esa factura</button>}
                {unida && n.tipo === 'nota_credito' && (
                  <select aria-label={`¿Qué corrige la nota ${nombre(n)}?`} defaultValue="" disabled={ocupado}
                    onChange={e => { if (e.target.value) efecto(n, e.target.value as EfectoAMano) }}>
                    <option value="">¿Qué corrige?</option>
                    {EFECTOS_A_MANO.map(e => <option key={e.valor} value={e.valor}>{e.texto}</option>)}
                  </select>
                )}
                <BotonDeshacer nota={n} ocupado={ocupado} correr={correr} setAviso={setAviso} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** «Deshacer» siempre visible para owner y contador: la nota vuelve a lo automático (queda registrado). */
export function BotonDeshacer({ nota, ocupado, correr, setAviso }: { nota: ComprobanteCruce; ocupado: boolean; correr: Correr; setAviso: (t: string) => void }) {
  const deshacer = () => {
    const texto = pedirTexto('¿Deshacer lo decidido a mano sobre esta nota? Vuelve a lo automático. Escribí por qué (obligatorio).')
    if (texto === null) return
    if (!texto) { setAviso('Para deshacer hace falta una nota de al menos 3 letras.'); return }
    void correr(nota.id, async () => {
      const r = await deshacerNota(nota.id, texto)
      if (r.ok && r.data.resultado === 'ya_estaba') return { ok: true, mensaje: 'Esa nota no tenía nada decidido a mano.' }
      return r
    }, 'Listo: la nota volvió a lo automático.')
  }
  return <button className="tips-btn-ghost" disabled={ocupado} onClick={deshacer}>Deshacer</button>
}

export function SaldosAFavor({ saldos, rol, ocupado, correr, setAviso }: {
  saldos: SaldoAFavor[]; rol: string; ocupado: boolean; correr: Correr; setAviso: (t: string) => void
}) {
  // ronda 2 (decisión del dueño): solo owner y contador ven los saldos a favor
  if (!saldos.length || !VEN_SALDOS.includes(rol)) return null
  const decide = DECIDEN_NOTAS.includes(rol)
  const descontado = (s: SaldoAFavor) => {
    if (!s.nota_id) return
    const texto = pedirTexto(`¿${s.emisor_nombre ?? 'El proveedor'} ya descontó ${monto(s.saldo, s.moneda)}? Escribí cómo (obligatorio; p. ej. «lo rebajó en la factura siguiente»).`)
    if (texto === null) return
    if (!texto) { setAviso('Hace falta una nota de al menos 3 letras.'); return }
    void correr(`saldo${s.factura_id}`, () => decidirNota(s.nota_id as string, 'efecto', { descontado: true, texto }), 'Listo: el saldo a favor queda como descontado.')
  }
  return (
    <div data-bloque="saldos-a-favor" style={{ border: '1px solid var(--c-azul)', borderRadius: 8, padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
      <div className="vt-sl" style={{ marginTop: 0 }}>Saldos a favor</div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0 0 0.4rem' }}>
        Facturas que ya se pagaron y después recibieron una nota de crédito. Es para cobrar o descontar: la app no cambia la Caja.
      </p>
      {saldos.map(s => (
        <div key={s.factura_id} data-saldo={s.factura_id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.85rem', ...ENVUELVE }}>
          <span>{s.emisor_nombre ?? 'El proveedor'} te debe <strong>{monto(s.saldo, s.moneda)}</strong>
            {s.nota_clave_fin ? ` por la nota …${s.nota_clave_fin.slice(-4)}` : ''} (factura ya pagada)</span>
          {decide && s.nota_id && <button className="tips-btn-ghost" disabled={ocupado} onClick={() => descontado(s)}>Ya lo descontaron</button>}
        </div>
      ))}
    </div>
  )
}
