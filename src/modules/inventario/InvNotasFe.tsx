/**
 * Mig 212 (SPEC-212-nc-por-referencia §5) — dentro de «🔗 Cruce de compras»: las notas de crédito y débito que piden una
 * decisión y los saldos a favor. La base decide sola casi todo (`_fe_notas`); acá solo lo dudoso:
 *  · «Notas por resolver»: nota sin su factura, de otro emisor/moneda/local, con varias facturas, «¿qué corrige?» o que
 *    devuelve más de lo comprado. Owner y contador: «¿De qué factura es esta nota?» (facturas del mismo emisor y moneda),
 *    «No tenemos esa factura», «¿Qué corrige?» y «Deshacer». Nota obligatoria. El manager ve la lista: «Lo resuelve el
 *    dueño o el contador».
 *  · «Saldos a favor» (mig 225): lo detectado («Pasar a Caja», «Ya lo descontaron») y lo que ya está en Caja.
 * Nada de esto paga ni crea movimientos de Caja: el saldo pasado a Caja se resta con «💳 Aplicar crédito» en Pendientes.
 */
import {
  abrirSaldo, cerrarSaldo, confirmarSaldo, decidirNota, deshacerNota, reabrirSaldo,
  type EfectoAMano, type MotivoCierre, type RegistroSaldos, type SaldoDetectado, type SaldoEnCaja,
} from '../../shared/api/feCruce'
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

// Mig 225 (ítem 40): textos de lo detectado que no se puede pasar a Caja todavía
const NO_SE_ABRE: Record<string, string> = {
  falta_decidir: 'Primero decidí qué corrige la nota (arriba, en «Notas por resolver»).',
  sin_proveedor: 'El pago no tiene proveedor: vinculá el emisor con un proveedor de Caja (Ficha de proveedores).',
  en_dolares: 'En dólares: Caja todavía no aplica saldos en dólares.',
  otro_local: 'El pago es de otro local que la factura: revisalo a mano.',
  pago_compartido: 'El pago cubre varias facturas: la diferencia se revisa a mano.',
}
const CIERRE: Record<string, string> = { descontado: 'ya lo descontaron', devolvio: 'devolvió la plata', revertir: 'deshecho' }
// ronda 3 (345): el pago de la factura cambió o se borró después de pasar el saldo a Caja
const REVISAR: Record<string, string> = {
  pago_borrado: 'el pago de la factura se borró', pago_cambio: 'el pago de la factura cambió',
  vinculo_cambio: 'cambió la nota, la factura o su pago en el cruce',   // ronda 4 (H1)
}

/**
 * Mig 225 (ítem 40, D-40-2): «Saldos a favor». Arriba, lo que el cruce detecta y todavía no está en Caja: «Pasar a Caja»
 * (D-B2: lo confirma una persona) o «Ya lo descontaron» (marca TODAS las notas de esa fila: G-020, 307). Abajo, lo que
 * ya está en Caja (se ve en los Pendientes del proveedor y se resta al pagar con «💳 Aplicar crédito»): saldo, lo
 * aplicado, «Ya lo descontaron», «Devolvió la plata», «Deshacer» (solo sin nada aplicado) y «Reabrir».
 */
export function SaldosAFavor({ registro, rol, ocupado, correr, setAviso }: {
  registro: RegistroSaldos; rol: string; ocupado: boolean; correr: Correr; setAviso: (t: string) => void
}) {
  // ronda 2 de la 212 (decisión del dueño): solo owner y contador ven los saldos a favor
  if (!VEN_SALDOS.includes(rol)) return null
  const { detectados, en_caja } = registro
  if (!detectados.length && !en_caja.length) return null
  const decide = DECIDEN_NOTAS.includes(rol)
  const quien = (d: { emisor_nombre?: string | null; proveedor?: string | null }) => d.emisor_nombre ?? d.proveedor ?? 'El proveedor'
  const pasar = (d: SaldoDetectado) => {
    let texto: string | null = null
    if (d.origen === 'dif_pago') {
      const t = pedirTexto(`¿Se le pagó a ${quien(d)} el total de la factura sin descontar la nota (${monto(d.monto, d.moneda)} de más)? Escribí cómo lo sabés (obligatorio).`)
      if (t === null) return
      if (!t) { setAviso('Para pasarlo a Caja hace falta una nota de al menos 3 letras.'); return }
      texto = t
    } else if (!window.confirm(`¿Pasar a Caja ${monto(d.monto, d.moneda)} a favor de la nota …${(d.nota_clave_fin ?? '').slice(-4)}? Se va a ver en los pendientes de ${quien(d)} y se resta al pagar.`)) {
      return
    }
    void correr(`saldo${d.nota_id}${d.factura_id}`, () => abrirSaldo(d.nota_id, d.factura_id, texto),
      'Listo: el saldo está en Caja → Pendientes del proveedor. Se resta con «💳 Aplicar crédito».')
  }
  const descontado = (d: SaldoDetectado) => {
    const texto = pedirTexto(`¿${quien(d)} ya descontó ${monto(d.monto, d.moneda)}? Escribí cómo (obligatorio; p. ej. «lo rebajó en la factura siguiente»).`)
    if (texto === null) return
    if (!texto) { setAviso('Hace falta una nota de al menos 3 letras.'); return }
    void correr(`saldo${d.nota_id}${d.factura_id}`, async () => {
      // una decisión por nota (307): todas las de la fila, no solo la última
      for (const n of d.notas) {
        const r = await decidirNota(n, 'efecto', { descontado: true, texto })
        if (!r.ok) return r
      }
      return { ok: true }
    }, 'Listo: queda como descontado.')
  }
  const cerrar = (c: SaldoEnCaja, motivo: MotivoCierre) => {
    const pregunta = motivo === 'descontado' ? `¿${quien(c)} ya descontó lo que queda (${monto(c.saldo)})? Escribí cómo (obligatorio).`
      : motivo === 'devolvio' ? `¿${quien(c)} devolvió la plata (${monto(c.saldo)})? El ingreso se registra en Caja como siempre. Escribí cómo (obligatorio).`
      : '¿Deshacer? El saldo sale de Caja y la nota vuelve a la lista. Escribí por qué (obligatorio).'
    const texto = pedirTexto(pregunta)
    if (texto === null) return
    if (!texto) { setAviso('Hace falta una nota de al menos 3 letras.'); return }
    void correr(`caja${c.id}`, () => cerrarSaldo(c.id, motivo, texto), motivo === 'revertir' ? 'Listo: el saldo salió de Caja.' : 'Listo: el saldo quedó cerrado.')
  }
  const reabrir = (c: SaldoEnCaja) => {
    const texto = pedirTexto('¿Reabrir este saldo? Vuelve a verse en Caja. Escribí por qué (obligatorio).')
    if (texto === null) return
    if (!texto) { setAviso('Hace falta una nota de al menos 3 letras.'); return }
    void correr(`caja${c.id}`, () => reabrirSaldo(c.id, texto), 'Listo: el saldo volvió a Caja.')
  }
  const confirmar = (c: SaldoEnCaja) => {
    const texto = pedirTexto(`${REVISAR[c.revisar_motivo ?? 'pago_cambio']}. ¿El saldo de ${monto(c.saldo)} sigue valiendo? Escribí por qué (obligatorio). Si no correspondía, usá «Deshacer».`)
    if (texto === null) return
    if (!texto) { setAviso('Hace falta una nota de al menos 3 letras.'); return }
    void correr(`caja${c.id}`, () => confirmarSaldo(c.id, texto), 'Listo: el saldo se puede aplicar en Caja otra vez.')
  }
  return (
    <div data-bloque="saldos-a-favor" style={{ border: '1px solid var(--c-azul)', borderRadius: 8, padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
      <div className="vt-sl" style={{ marginTop: 0 }}>Saldos a favor</div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0 0 0.4rem' }}>
        Facturas ya pagadas con una nota de crédito que el proveedor todavía debe. «Pasar a Caja» lo deja en los pendientes del
        proveedor: se resta al pagar con «💳 Aplicar crédito» (solo en el mismo local). Nada de esto mueve plata.
      </p>
      {detectados.map(d => (
        <div key={`${d.nota_id}${d.factura_id}`} data-saldo={d.factura_id} data-nota={d.nota_id}
          style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.85rem', ...ENVUELVE }}>
          <span>{quien(d)} te debe <strong>{monto(d.monto, d.moneda)}</strong>
            {d.nota_clave_fin ? ` por la nota …${d.nota_clave_fin.slice(-4)}` : ''}
            {d.origen === 'dif_pago' ? ' (la nota llegó antes y se pagó el total)' : ' (llegó después del pago)'}</span>
          {d.estado !== 'por_abrir' && <span style={{ fontSize: '0.78rem', color: 'var(--c-laca)' }}>{NO_SE_ABRE[d.estado]}</span>}
          {decide && d.estado === 'por_abrir' && <button className="tips-btn-teal" disabled={ocupado} onClick={() => pasar(d)}>Pasar a Caja</button>}
          {decide && <button className="tips-btn-ghost" disabled={ocupado} onClick={() => descontado(d)}>Ya lo descontaron</button>}
        </div>
      ))}
      {en_caja.length > 0 && <div className="vt-sl" style={{ fontSize: '0.8rem' }}>En Caja</div>}
      {en_caja.map(c => (
        <div key={c.id} data-en-caja={c.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.85rem', ...ENVUELVE }}>
          <span>{quien(c)}{c.nota_clave_fin ? ` · nota …${c.nota_clave_fin.slice(-4)}` : ''}: {monto(c.monto)}
            {c.aplicado > 0 ? ` · aplicado ${monto(c.aplicado)}` : ''}
            {c.cerrado_motivo ? ` · ${CIERRE[c.cerrado_motivo]}` : <> · queda <strong>{monto(c.saldo)}</strong></>}</span>
          {c.revisar_motivo && !c.cerrado_motivo && (
            <span data-revisar={c.revisar_motivo} style={{ fontSize: '0.78rem', color: 'var(--c-laca)' }}>
              ⚠ A revisar: {REVISAR[c.revisar_motivo]}. No se aplica en Caja hasta confirmarlo.
            </span>
          )}
          {decide && c.revisar_motivo && !c.cerrado_motivo && (
            <button className="tips-btn-teal" disabled={ocupado} onClick={() => confirmar(c)}>Sigue valiendo</button>
          )}
          {decide && !c.cerrado_motivo && c.saldo > 0 && <>
            <button className="tips-btn-ghost" disabled={ocupado} onClick={() => cerrar(c, 'descontado')}>Ya lo descontaron</button>
            <button className="tips-btn-ghost" disabled={ocupado} onClick={() => cerrar(c, 'devolvio')}>Devolvió la plata</button>
          </>}
          {decide && !c.cerrado_motivo && c.aplicaciones === 0 && (
            <button className="tips-btn-ghost" disabled={ocupado} onClick={() => cerrar(c, 'revertir')}>Deshacer</button>
          )}
          {decide && c.cerrado_motivo && c.cerrado_motivo !== 'revertir' && (
            <button className="tips-btn-ghost" disabled={ocupado} onClick={() => reabrir(c)}>Reabrir</button>
          )}
        </div>
      ))}
    </div>
  )
}
