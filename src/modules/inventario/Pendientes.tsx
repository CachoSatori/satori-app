// «Pendientes» de Compras (28-dic): una sola lista de trabajo. Cada persona ve primero lo suyo; lo de los demás va plegado en «A cargo de
// otros» y se abre con los permisos de siempre (los decide la base). Reemplaza en el menú a «Cruce de compras» y «Líneas y costos».
//  · Al abrir corre lo mismo que corría «Líneas y costos» (aplicar lo aprendido a las facturas y fotos que llegaron).
//  · Adentro de cada renglón está el bloque de la pantalla vieja, no una copia: `LineasVista` y `CruceVista`, con las mismas lecturas.
//  · Lo que no se pudo leer dice «sin comprobar» y tiene «Reintentar» (reglas en shared/fe/pendientesCompras.ts).
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { cierresPendientes, type CierrePendiente } from '../../shared/api/invCierre'
import { pedidosDeHoy, pedidosDeHoyGuardados, type PedidosDeHoy } from '../../shared/api/invQuePedir'
import { getResumenIngesta } from '../../shared/api/feIngesta'
import { estadoIngesta } from '../../shared/fe/resumenIngesta'
import {
  armarRenglones, CARGO_TEXTO, deOtros, fraseArriba, partesConteo, partesContenido, partesDosFotos, partesLineas, partesPedidos, partesPedirFe, partesPrecios,
  partesSinFoto, suyos, textoSuma, type IdRenglon, type Ingesta, type Leido, type Renglon,
} from '../../shared/fe/pendientesCompras'
import { rutaPedir, RUTA_VER_CONTEOS } from '../../shared/layout/pendientes'
import { todayCR } from '../../shared/utils'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { leerCopiado } from './conteo/quePedirLogica'
import { CruceVista } from './InvCruceFe'
import { LineasVista } from './InvLineasCostos'
import { useCruceFe } from './useCruceFe'
import { useLineasCostos } from './useLineasCostos'
import './pendientes.css'

/** Los que ven la ingesta (199, 42501 para el resto). */
const VEN_INGESTA = ['owner', 'contador']
type Leyendo<T> = { d: T } | 'fallo' | null
const leer = <T,>(p: Promise<T>): Promise<Leyendo<T>> => p.then(d => ({ d }), () => 'fallo' as const)
const leerIngesta = () => leer(getResumenIngesta(14).then(r => { if (!r.ok) throw new Error(r.error); return estadoIngesta(r.resumen, new Date()) }))

export default function Pendientes({ rol, usuario, verNuevo226 = false }: { rol: string; usuario: string; verNuevo226?: boolean }) {
  const l = useLineasCostos(rol)
  const c = useCruceFe(rol, verNuevo226, true)
  const [pedidos, setPedidos] = useState<Leyendo<PedidosDeHoy[]>>(() => { const g = pedidosDeHoyGuardados(usuario); return g ? { d: g } : null })
  const [conteos, setConteos] = useState<Leyendo<CierrePendiente[]>>(null)
  const veIngesta = VEN_INGESTA.includes(rol)
  const [ultima, setUltima] = useState<Leyendo<{ texto: string; alerta: boolean }>>(null)
  const [abierta, setAbierta] = useState<IdRenglon | null>(null)
  // lo que se abrió desde la lista de arriba se queda ahí aunque llegue a cero: el «Listo» y el «Deshacer» no se van con el último toque
  const [quietas, setQuietas] = useState<ReadonlySet<IdRenglon>>(new Set())
  const [params] = useSearchParams()
  const [verOtros, setVerOtros] = useState(params.get('otros') === '1')   // «A cargo de otros» del Inicio llega con lo de otros abierto
  const [verHechos, setVerHechos] = useState(false)
  const [releyendo, setReleyendo] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    if (!pedidosDeHoyGuardados(usuario)) void leer(pedidosDeHoy(usuario)).then(x => { if (vivo) setPedidos(x) })
    void leer(cierresPendientes()).then(x => { if (vivo) setConteos(x) })
    if (veIngesta) void leerIngesta().then(x => { if (vivo) setUltima(x) })
    return () => { vivo = false }
  }, [usuario, veIngesta])

  const releerIngesta = () => leerIngesta().then(setUltima)
  const releer: Record<IdRenglon, () => Promise<unknown>> = {
    lineas: () => l.cargar(true), precios: () => l.cargar(true), contenido: l.reintentarPendientes,
    'dos-fotos': c.cargar, 'sin-foto': c.cargar, 'pedir-fe': c.cargar,
    pedidos: () => leer(pedidosDeHoy(usuario)).then(setPedidos), conteo: () => leer(cierresPendientes()).then(setConteos),
  }
  const correr = useCallback(async (clave: string, f: () => Promise<unknown>) => {
    setReleyendo(clave)
    try { await f() } finally { setReleyendo(null) }
  }, [])
  const actualizar = () => void correr('todo', () => Promise.all([l.cargar(true), c.cargar(), releer.pedidos(), releer.conteo(), veIngesta ? releerIngesta() : null]))

  // ── qué se leyó de cada cosa ──
  const porPedir = pedidos !== null && pedidos !== 'fallo'
    ? pedidos.d.map(x => ({ local: x.local, marcas: x.proveedores.map(p => leerCopiado(usuario, x.local, p.id, x.hoy)) }))
      .map(x => ({ local: x.local, faltan: x.marcas.filter(m => !m).length, copiados: x.marcas.filter(m => m && m.mandado === null).length })) : []
  const deAyer = pedidos !== null && pedidos !== 'fallo' && pedidos.d.some(x => x.hoy !== todayCR())   // la pantalla quedó abierta de un día para el otro
  const cierres = conteos !== null && conteos !== 'fallo' ? conteos.d : []
  const cruceListo = c.conc !== null || c.error !== null
  const sinSync = l.fallas.sync && 'No se pudo ordenar lo que llegó: puede faltar algo.'
  const leidos: Record<IdRenglon, Leido> = {
    lineas: { listo: l.listo, falla: l.fallas.cola ?? sinSync, partes: partesLineas(l.cola) },
    precios: { listo: l.listo, falla: l.fallas.avisos ?? sinSync, partes: partesPrecios(l.avisos.length) },
    contenido: { listo: l.listo, falla: l.fallas.contenido, partes: partesContenido(l.pendientes?.productos.length ?? 0) },
    'dos-fotos': { listo: cruceListo, falla: c.error ?? c.servError ?? c.candError,
      partes: partesDosFotos(c.facturas, c.servicios?.emisores.filter(e => e.estado === 'por_confirmar').length ?? 0, c.candidatos?.facturas.length ?? 0) },
    'sin-foto': { listo: cruceListo, partes: partesSinFoto(c.faltan, c.sinPapelProv),
      falla: c.error ?? (!c.pagosLeidos ? 'No se pudieron leer los pagos unidos.' : c.marcas === null ? 'No se pudo leer qué proveedores se pagan sin factura física.' : null),
      nada: c.enEspera.length > 0 ? `Nada vencido · ${c.enEspera.length} todavía en plazo` : undefined },
    'pedir-fe': { listo: cruceListo, falla: c.error, partes: partesPedirFe(c.avisos.faltaFeVencida),
      apagado: c.avisos.activos ? undefined : 'Estos avisos están apagados para tu local. Los enciende el dueño.' },
    pedidos: { listo: pedidos !== null, falla: pedidos === 'fallo' ? 'No se pudo leer a quién toca pedirle hoy.' : deAyer ? 'Lo leído es de ayer.' : null, nada: 'Hoy no falta pedirle a ningún proveedor activado',
      partes: partesPedidos(porPedir.reduce((s, x) => s + x.faltan, 0), porPedir.reduce((s, x) => s + x.copiados, 0)) },
    conteo: { listo: conteos !== null, falla: conteos === 'fallo' ? 'No se pudo leer qué conteos faltan cerrar.' : null,
      partes: partesConteo(cierres.filter(x => x.que === 'sin_cerrar').length, cierres.filter(x => x.que === 'correo').length) },
  }
  const renglones = armarRenglones(leidos)
  const ingesta: Ingesta = !veIngesta ? 'no-la-ve' : ultima === null ? 'leyendo' : ultima === 'fallo' ? 'fallo' : ultima.d.alerta ? 'atrasada' : 'al-dia'
  const frase = fraseArriba(renglones, rol, ingesta)
  const mios = suyos(renglones, rol), otros = deOtros(renglones, rol)
  const aLaVista = (r: Renglon) => r.cosas > 0 || r.estado !== 'listo' || quietas.has(r.id)
  const hechos = mios.filter(r => !aLaVista(r))

  // ── a dónde lleva o qué abre cada uno ──
  const conPedidos = porPedir.filter(x => x.faltan + x.copiados > 0)
  const ruta: Partial<Record<IdRenglon, string>> = { pedidos: rutaPedir(conPedidos.length === 1 ? conPedidos[0].local : null), conteo: RUTA_VER_CONTEOS }
  const cuerpo: Partial<Record<IdRenglon, () => ReactNode>> = {
    lineas: () => <LineasVista d={l} rol={rol} solo="lineas" />,
    precios: () => <LineasVista d={l} rol={rol} solo="precios" />,
    contenido: () => <LineasVista d={l} rol={rol} solo="contenido" />,
    'dos-fotos': () => <CruceVista d={c} rol={rol} solo="dos-fotos" />,
    'sin-foto': () => <CruceVista d={c} rol={rol} solo="sin-foto" />,
    'pedir-fe': () => <CruceVista d={c} rol={rol} solo="pedir-fe" />,
  }
  const alternar = (r: Renglon, fijar: boolean) => {
    setAbierta(a => (a === r.id ? null : r.id))
    if (fijar) setQuietas(q => new Set([...q, r.id]))
  }

  const fila = (r: Renglon, conCargo: boolean, fijar: boolean) => {
    const abre = abierta === r.id
    const cara = (
      <>
        <span className="pc-txt">
          <span className="pc-t">{r.titulo}</span>
          <span className={`pc-d${r.estado === 'sin-comprobar' ? ' falla' : ''}`}>{conCargo ? `${CARGO_TEXTO[r.cargo]} · ` : ''}{r.detalle}</span>
        </span>
        <span className="pc-n" data-estado={r.estado}>
          {r.estado === 'listo' ? r.cosas : r.estado === 'sin-comprobar' ? 'sin comprobar' : r.estado === 'leyendo' ? '…' : 'apagado'}</span>
      </>
    )
    return (
      <li key={r.id} data-renglon-pendiente={r.id} data-estado={r.estado}>
        <div className="est pc-fila">
          {ruta[r.id] ? <Link className="pc-boton" to={ruta[r.id]!}>{cara}</Link>
            : <button type="button" className="pc-boton" aria-expanded={abre} disabled={r.estado === 'leyendo'} onClick={() => alternar(r, fijar)}>{cara}</button>}
          {r.estado === 'sin-comprobar' && (
            <Boton disabled={releyendo !== null} aria-label={`Reintentar: ${r.titulo}`} onClick={() => void correr(r.id, releer[r.id])}>{releyendo === r.id ? 'Leyendo…' : 'Reintentar'}</Boton>
          )}
        </div>
        {abre && cuerpo[r.id] && (
          <div className="pc-cuerpo">
            {r.estado === 'listo' && r.cosas === 0 && <p className="pc-nada">No queda nada pendiente acá.</p>}
            {cuerpo[r.id]!()}
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="pc">
      <div className="est pc-cabeza">
        <div>
          <h2 className="est-titulo" data-testid="pendientes-suma" data-tono={frase.tono} role="status">{frase.texto}</h2>
          {rol === 'owner' && <p className="est-nota">Publicar recetas te toca a vos: está en el <Link to="/recetario">Recetario</Link> y no se cuenta acá.</p>}
          {rol === 'contador' && <p className="est-nota">Con qué producto se hace cada ingrediente se elige en el <Link to="/recetario">Recetario</Link> y no se cuenta acá.</p>}
        </div>
        <Boton onClick={actualizar} disabled={releyendo !== null}>{releyendo === 'todo' ? 'Leyendo…' : 'Actualizar'}</Boton>
      </div>
      {ultima !== null && ultima !== 'fallo' && ultima.d.alerta && (
        <div className="est pc-aviso" data-bloque="ingesta-atrasada">
          <Aviso tipo="atencion" titulo={`Última ingesta de facturas electrónicas: ${ultima.d.texto}.`}>
            Puede haber facturas que todavía no entraron y no salen en esta lista. <Link to="/inventario?vista=fe">Ver «Facturas»</Link></Aviso>
        </div>
      )}
      {ultima === 'fallo' && (
        <div className="est pc-aviso" data-bloque="ingesta-sin-leer">
          <Aviso tipo="error" titulo="No se pudo leer cuándo entraron las últimas facturas electrónicas.">Puede faltar algo en esta lista.</Aviso>
          <Boton disabled={releyendo !== null} onClick={() => void correr('ingesta', releerIngesta)}>Reintentar</Boton>
        </div>
      )}

      {mios.some(aLaVista) && <ul className="pc-lista" aria-label="A tu cargo">{mios.filter(aLaVista).map(r => fila(r, false, true))}</ul>}
      {hechos.length > 0 && (
        <section data-bloque="hechos">
          <button type="button" className="pc-pliegue" aria-expanded={verHechos} onClick={() => setVerHechos(v => !v)}>
            <span>Sin nada pendiente ({hechos.length})</span></button>
          {verHechos && <ul className="pc-lista" aria-label="Sin nada pendiente">{hechos.map(r => fila(r, false, false))}</ul>}
        </section>
      )}
      <section data-bloque="otros">
        <button type="button" className="pc-pliegue" aria-expanded={verOtros} onClick={() => setVerOtros(v => !v)}>
          <span>A cargo de otros</span>
          <small>{otros.some(r => r.estado === 'leyendo') ? 'Leyendo…' : textoSuma(otros) || 'Nada pendiente'}</small></button>
        {verOtros && <ul className="pc-lista" aria-label="A cargo de otros">{otros.map(r => fila(r, true, false))}</ul>}
      </section>
    </div>
  )
}
