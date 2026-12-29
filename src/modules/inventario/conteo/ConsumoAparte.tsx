// Mig 337 · «Consumo»: los dos renglones de lo que no se mide en el período. «Se gasta al comprar» (no se cuenta: vale la compra) y, plegado,
// «No tocaba» (se cuenta una vez al mes). Van aparte del total de «Se gastó»: uno es medido y el otro no.
import { celda } from './revisionLogica'
import { colonesTexto, textoLlegada, type Consumo } from './consumoLogica'
import { fechaLarga } from './conteoLogica'
import { diaCorto, diaTexto } from './frecuenciaLogica'
import { marcasGasta, periodoDeMes, proximoDia1, textoNoTocaba } from './aparteLogica'

const productos = (n: number) => (n === 1 ? '1 producto' : `${n} productos`)
const conSigno = (n: number) => `${n > 0 ? '+' : ''}${colonesTexto(n)}`

export function ConsumoAparte({ consumo, verPeriodo }: { consumo: Consumo; verPeriodo: (desde: string, hasta: string) => void }) {
  const { seGasta: g, noTocaba: n, desde, hasta } = consumo
  if (!g && !n) return null
  const mes = n ? periodoDeMes(consumo.fechas, hasta) : null
  const esteMes = !!mes && mes.desde === desde && mes.hasta === hasta
  return (
    <>
      {g && (
        <section className="cnt-bloque cons-aparte" data-testid="consumo-se-gasta" aria-label="Se gasta al comprar">
          <p><strong>Se gasta al comprar {desde ? colonesTexto(g.compradoCrc) : '—'}</strong> · {productos(g.productos)}</p>
          <p className="cnt-nota">
            Son los que no se cuentan, como lo fresco. Lo que se compró en el período se da por gastado. Es compra, no conteo: no está sumado en «Se gastó».
          </p>
          {g.cambioCrc !== null && g.cambioCrc !== 0 && (
            <p className="cnt-nota" data-testid="consumo-cambio">
              Aparte, <strong>{conSigno(g.cambioCrc)}</strong> de productos que cambiaron en este período: lo que había cuando se dejaron de contar, menos lo que quedó contado en los que empezaron.
            </p>
          )}
          {g.cambioSinDato > 0 && (
            <p className="cnt-nota" data-testid="consumo-cambio-sin-dato">
              {g.cambioSinDato === 1 ? '1 producto cambió de regla en este período y no tiene' : `${g.cambioSinDato} productos cambiaron de regla en este período y no tienen`} número o costo para saber cuánta plata era lo que había. No es un error: pasa solo en el período del cambio; el siguiente ya no lo trae.
            </p>
          )}
          {g.compartidos.productos > 0 && (
            <p className="cnt-nota" data-testid="consumo-se-gasta-compartidos">
              De Barra y Cocina: {colonesTexto(g.compartidos.compradoCrc)} en {productos(g.compartidos.productos)}, fuera de este total. Es la misma línea en las dos áreas: se suma una sola vez.
            </p>
          )}
          <details>
            <summary>Ver {g.productos === 1 ? 'el producto' : `los ${g.productos} productos`}</summary>
            <ul className="cons-tarjetas">
              {g.detalle.map(f => (
                <li key={f.producto_id} className="cons-tarjeta" data-testid={`gasta-${f.producto_id}`}>
                  <div className="cons-tarjeta-cab">
                    <span>{f.nombre} <small className="cnt-nota">compró {celda(f.comprado)} {f.unidad}{textoLlegada(f) && ` · ${textoLlegada(f)}`}</small></span>
                    <strong>{colonesTexto(f.compradoCrc)}</strong>
                  </div>
                  {marcasGasta(f, celda, diaCorto, desde, hasta).map(m => <span key={m} className="rev-marca cons-marca">{m}</span>)}
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
      {n && (
        <section className="cnt-bloque cons-aparte" data-testid="consumo-no-tocaba" aria-label="No tocaba contar">
          <details>
            <summary><strong>No tocaba contar {productos(n.productos)}</strong>{desde && <> · se compraron {colonesTexto(n.compradoCrc)}</>}</summary>
            <p className="cnt-nota">
              Se cuentan una vez al mes, el día 1, y este período no va de un día 1 a otro (o cambiaron hace poco). <strong>No falta nada:</strong> no están en «Se gastó» y no hay que reclamarlos.
            </p>
            {n.compartidos.productos > 0 && <p className="cnt-nota">De Barra y Cocina: {colonesTexto(n.compartidos.compradoCrc)} en {productos(n.compartidos.productos)}, fuera de ese total.</p>}
            <ul className="cons-tarjetas">
              {n.detalle.map(f => (
                <li key={f.producto_id} className="cons-tarjeta" data-testid={`no-tocaba-${f.producto_id}`}>
                  <div className="cons-tarjeta-cab">
                    <span>{f.nombre} <small className="cnt-nota">{f.unidad} · {textoNoTocaba(f, celda, diaCorto, desde, hasta)}</small></span>
                    <strong>{colonesTexto(f.compradoCrc)}</strong>
                  </div>
                </li>
              ))}
            </ul>
          </details>
          {mes && !esteMes ? (
            <button type="button" className="cnt-accion" onClick={() => verPeriodo(mes.desde, mes.hasta)}>Ver el mes: del {diaTexto(mes.desde)} al {diaTexto(mes.hasta)}</button>
          ) : !mes && hasta && (
            <p className="cnt-nota">Su consumo se va a ver cuando haya conteo en dos días 1. El próximo es el {fechaLarga(proximoDia1(hasta)).toLowerCase()}.</p>
          )}
        </section>
      )}
    </>
  )
}
