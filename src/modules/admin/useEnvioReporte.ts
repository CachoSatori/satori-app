import { useRef, useState } from 'react'
import { enviarReporteMensual, mensajeReporte, type TipoReporte } from '../../shared/api/reporteMensual'
import { todayCR } from '../../shared/utils'

/** El mes que se manda: el último terminado en Costa Rica (`YYYY-MM`), el mismo que toma la función si no se le dice cuál. */
export function mesAEnviar(hoy: string = todayCR()): string {
  const [y, m] = hoy.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/**
 * El envío a mano del reporte. Vive en `AdminModule` y no en el panel, porque el módulo desmonta sus pestañas al
 * recargar y se perderían el resultado y la traba.
 */
export function useEnvioReporte() {
  const [abierto, setAbierto] = useState(false)
  /** Lo elegido: exactamente lo que dice la confirmación y lo que se manda. */
  const [elegido, setElegido] = useState<{ tipo: TipoReporte; mes: string } | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null)
  const traba = useRef(false)   // síncrona: el segundo toque llega antes de que se pinte el botón apagado

  const abrir = () => { setAbierto(true); setElegido(null); setResultado(null) }
  const elegir = (tipo: TipoReporte) => { setElegido({ tipo, mes: mesAEnviar() }); setResultado(null) }
  const cancelar = () => { setAbierto(false); setElegido(null); setResultado(null) }
  const enviar = async () => {
    if (!elegido || traba.current) return
    traba.current = true
    setEnviando(true); setResultado(null)
    try {
      // SEC-02: la función exige el JWT del owner activo (functions.invoke lo reenvía).
      const texto = mensajeReporte(elegido.tipo, await enviarReporteMensual(elegido.tipo, elegido.mes))
      const ok = texto.startsWith('✓')
      setResultado({ ok, texto })
      if (ok) { setAbierto(false); setElegido(null) }   // si falló, la confirmación queda para reintentar
    } catch {
      setResultado({ ok: false, texto: '✗ No se pudo confirmar el envío. Revisá el correo antes de repetirlo.' })
    } finally {
      traba.current = false
      setEnviando(false)
    }
  }
  return { abierto, elegido, enviando, resultado, abrir, elegir, cancelar, enviar }
}
