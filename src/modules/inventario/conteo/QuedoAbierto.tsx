// 339 · un lugar, «Terminar conteo» o «Cerrar conteo» que quedó abierto de un conteo anterior: tapa la pantalla y no deja anotar nada hasta pasar al de hoy.
import { useEffect, useRef } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { fechaLarga } from './conteoLogica'

/** Lo que quedó abierto: un lugar, o la `pantalla` («Terminar conteo», «Cerrar conteo»). `sinGuardar`: hay algo tecleado que no se guardó, en el borrador de su fecha. */
export interface Viejo { lugar: { id: string; nombre: string } | null; pantalla: string; fecha: string; sinGuardar: boolean }

export function QuedoAbierto({ viejo, onHoy }: { viejo: Viejo; onHoy: () => void }) {
  // el foco va al aviso y no al botón: un Enter que venía de antes no lo contesta
  const caja = useRef<HTMLElement>(null)
  useEffect(() => { caja.current?.focus() }, [])
  const dia = fechaLarga(viejo.fecha)
  return (
    <section ref={caja} tabIndex={-1} className="cnt-paso cnt-quedo-abierto" role="alertdialog" aria-label="Quedó abierto de otro conteo" data-testid="quedo-abierto">
      <h2 className="cnt-titulo">{viejo.lugar?.nombre ?? viejo.pantalla}</h2>
      <Aviso tipo="atencion" titulo={`${viejo.lugar ? 'Este lugar' : 'Esta pantalla'} quedó ${viejo.lugar ? 'abierto' : 'abierta'} del conteo del ${dia.charAt(0).toLowerCase()}${dia.slice(1)}.`}>Hoy es otro conteo.</Aviso>
      {viejo.sinGuardar && <p className="cnt-quien" data-testid="quedo-sin-guardar">Lo que quedó sin guardar sigue en este aparato, con su fecha. No pasa al de hoy.</p>}
      <div className="cnt-pie"><button type="button" className="cnt-accion primaria" onClick={onHoy}>Contar el de hoy</button></div>
    </section>
  )
}
