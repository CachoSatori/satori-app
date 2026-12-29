// «¿Son gramos?» y «¿Son N paquetes?» (287): lo que se pregunta de un número recién tecleado. Lo usan el lugar y la lista de «Cerrar conteo».
import { eranKilos, numeroTexto, propuestasPeso, textoPaquete, valorTexto, type ProductoConteo, type ValorLinea } from './conteoLogica'

export function PreguntaUnidad({ tipo, p, valor, onValor, onCorregir }: {
  tipo: 'gramos' | 'paquete'; p: ProductoConteo; valor: ValorLinea; onValor: (v: ValorLinea) => void; onCorregir: () => void
}) {
  if (tipo === 'gramos') return (
    <div className="cnt-pregunta" role="dialog" aria-label="¿Son gramos?">
      <p><strong>¿Son gramos?</strong> Anotaste {numeroTexto(valor.cantidad)} g de {p.nombre}. Este producto se cuenta en gramos.</p>
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" onClick={() => onValor({ ...valor, gramos_confirmado: true })}>
          Sí, son {numeroTexto(valor.cantidad)} g
        </button>
        <button type="button" className="cnt-accion" onClick={() => onValor(eranKilos(valor))}>
          No, eran kilos ({numeroTexto(eranKilos(valor).cantidad)} g)
        </button>
      </div>
    </div>
  )
  // 287: un número imposible como paquetes. No bloquea: «Son 1500 g: guardar 1,5» lo convierte y «Sí, son N» lo deja pasar.
  const t = textoPaquete(p, valor)
  return (
    <div className="cnt-pregunta" role="dialog" aria-label={t.titulo} data-testid="pregunta-paquete">
      <p><strong>{t.titulo}</strong> {p.nombre}. {t.cuerpo}</p>
      <div className="cnt-pie">
        {propuestasPeso(valor, p).map(peso => <button key={peso.texto} type="button" className={`cnt-accion${peso.probable ? ' primaria' : ''}`} data-testid="guardar-peso" onClick={() => onValor(peso.valor)}>
          Son {peso.texto}: guardar {valorTexto(peso.valor)}
        </button>)}
        {t.si && <button type="button" className="cnt-accion" onClick={() => onValor({ ...valor, gramos_confirmado: true })}>
          {t.si}
        </button>}
        <button type="button" className="cnt-accion" onClick={onCorregir}>Corregir</button>
      </div>
    </div>
  )
}
