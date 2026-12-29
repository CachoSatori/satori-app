// (22-dic, mig 308) Ficha del proveedor → «Se paga sin factura física». Solo el dueño la cambia (y elige los días de espera);
// el resto la ve de solo lectura. Si la marca no se pudo leer, no hay casilla: lo dice y ofrece reintentar. Ver sinFacturaFisica.ts. Quien la usa le pone key={proveedor} (estado nuevo por proveedor).
import { useEffect, useState } from 'react'
import { dateCR } from '../../shared/utils'
import { olvidarComprasInicio } from '../../shared/fe/comprasInicio'
import { cambiarMarcaSinPapel, DIAS_OPCIONES, DIAS_POR_DEFECTO, leerMarcaSinPapel, puedeMarcarSinPapel, puedeVerMarcaSinPapel,
  SIN_MARCA_PAPEL, TEXTO_NO_DISPONIBLE, TEXTO_NO_SE_LEYO, textoConfirmarDias, textoConfirmarSinPapel, type LecturaMarca } from './sinFacturaFisica'

const GRIS = { fontSize: '0.75rem', color: 'var(--c-gris)' } as const

export const TEXTO_CONFIRMAR_SACAR =
  'Las facturas de este proveedor vuelven a avisar como «sin foto» a los 3 días. ¿Sacar la marca?'

export default function MarcaSinFacturaFisica({ supplierId, rol }: { supplierId: string; rol: string | null | undefined }) {
  const [lectura, setLectura] = useState<LecturaMarca | null>(null)   // null = leyendo
  const [intento, setIntento] = useState(0)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ver = puedeVerMarcaSinPapel(rol)
  const editable = puedeMarcarSinPapel(rol)

  useEffect(() => {
    if (!ver) return
    let vivo = true
    void leerMarcaSinPapel(supplierId).then(l => { if (vivo) setLectura(l) })
    return () => { vivo = false }
  }, [supplierId, ver, intento])

  if (!ver) return null
  if (lectura && lectura.estado !== 'ok') {
    return (
      <div data-marca-sin-papel={lectura.estado} style={{ marginTop: '0.6rem' }}>
        <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>📄 Se paga sin factura física</p>
        <p role="status" style={lectura.estado === 'error' ? { ...GRIS, color: 'var(--c-laca)' } : GRIS}>
          {lectura.estado === 'error' ? TEXTO_NO_SE_LEYO : TEXTO_NO_DISPONIBLE}
        </p>
        <button type="button" className="btn-secondary" onClick={() => { setLectura(null); setIntento(n => n + 1) }}>Reintentar</button>
      </div>
    )
  }
  const m = lectura?.marca ?? SIN_MARCA_PAPEL

  const guardar = async (activo: boolean, dias: number, texto: string) => {
    if (!editable || guardando) return
    if (!window.confirm(texto)) return
    setGuardando(true); setError(null)
    try { setLectura({ estado: 'ok', marca: await cambiarMarcaSinPapel(supplierId, activo, dias) }) }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar la marca') }
    finally { olvidarComprasInicio(); setGuardando(false) }   // la fila del Inicio se relee (si se cortó la red, pudo guardar igual)
  }

  return (
    <div data-marca-sin-papel={m.activo ? 'si' : 'no'} style={{ marginTop: '0.6rem' }}>
      <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.85rem', fontWeight: 600 }}>
        <input type="checkbox" checked={m.activo} disabled={!editable || guardando || lectura === null}
          onChange={e => void (e.target.checked
            ? guardar(true, DIAS_POR_DEFECTO, textoConfirmarSinPapel(DIAS_POR_DEFECTO))
            : guardar(false, m.dias ?? DIAS_POR_DEFECTO, TEXTO_CONFIRMAR_SACAR))}
          aria-label="Se paga sin factura física" />
        📄 Se paga sin factura física
      </label>
      {m.activo && (
        <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.8rem', marginTop: '0.25rem' }}>
          Avisar en Facturas sueltas a los
          <select aria-label="Días de espera" value={m.dias ?? DIAS_POR_DEFECTO} disabled={!editable || guardando}
            onChange={e => { const d = Number(e.target.value); void guardar(true, d, textoConfirmarDias(d)) }}>
            {[...new Set([...DIAS_OPCIONES, m.dias ?? DIAS_POR_DEFECTO])].sort((a, b) => a - b)
              .map(d => <option key={d} value={d}>{d} días</option>)}
          </select>
          sin pago unido
        </label>
      )}
      <p style={GRIS}>
        {m.activo
          ? `Sus facturas no piden foto: Facturas sueltas avisa solo si pasan ${m.dias} días sin pago unido${m.desde ? ` (marcado el ${dateCR(m.desde)})` : ''}.`
          : 'Para proveedores que casi nunca dan factura en papel (a crédito por transferencia o con tarjeta): sus facturas no avisan como «sin foto».'}
        {!editable && ' 🔒 La marca la pone o la saca el dueño.'}
      </p>
      {error && <p role="alert" style={{ ...GRIS, color: 'var(--c-laca)' }}>{error}</p>}
    </div>
  )
}
