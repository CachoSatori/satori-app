// Inventario C3 · «Ver conteos»: revisión del encargado, aprobación (I16) y stock del área (funciones de la 244 y 247).
// 247: con números «a confirmar», «Aprobar» queda apagado con el motivo y cada línea trae «Confirmar»
// (inv_conteo_confirmar_fuera: el owner, o un manager que no contó). Los errores de la base llegan traducidos, nunca crudos.
// Gerencia: owner y manager de su local aprueban; el contador lee. El manager de otro local recibe 42501 de la base y
// la pantalla lo muestra. 301: el owner puede aprobar un lugar a medias, con confirmación que dice cuántos productos quedan
// sin número; vale lo contado y el área no se ancla. 302: «Dicen que no está acá» se ve
// antes de aprobar; al aprobar, los marcados salen del lugar y los que se dejan quedan sin número. 254: «Pedir reconteo» por lugar, con motivo (owner o manager del local): el aparato o la sesión
// mandan uno nuevo que reemplaza al pedido; sin pedido, lo aprobado no se pisa. 307: también lo pide el contador; y arriba de los
// lugares se ve el cierre del jefe del área, con «Reabrir el conteo» y el correo al contador (CierreGerencia). «Esperado» es «—» hasta que haya
// recetas: nunca un cero inventado. 314: debajo del cierre, las dudas del conteo y lo que contestó el jefe (DudasGerencia, solo lectura). Recetario PR 2 (mig 291): «Consumo», lo que se gastó de cada producto entre dos
// conteos y cuánta plata es (ConsumoArea; ancla por producto, D-RC-5 a). 316: «Merma», lo que se anotó como tirado en la tablet (MermaGerencia, solo lectura).
// 323: «Pedir reconteo» elige productos o todo el lugar, y se ve antes → después (Reconteos).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { dateCR, horaCR, todayCR } from '../../../shared/utils'
import {
  conteoAprobar, conteoConfirmarFuera, conteoPedirReconteo, conteoRevision, envioAprobadoPrevio, fechasConEnvios, lineasDeEnvio,
  lugaresLeer, misEmpleados, movimientosFlujo, productosPorId, stockLeer, type LugarConfig,
} from '../../../shared/api/invConteo'
import { compartidosLeer } from '../../../shared/api/invCompartidos'
import { compartidosEntre, otraArea } from './compartidosLogica'
import { ConsumoArea } from './ConsumoArea'
import { MermaGerencia } from './MermaGerencia'
import { SinContar } from './SinContar'
import { CierreGerencia } from './CierreGerencia'
import { DudasGerencia } from './DudasGerencia'
import { cierreEstado, type EstadoCierre } from '../../../shared/api/invCierre'
import { conteoRetirarReconteo, reconteosLeer } from '../../../shared/api/invReconteo'
import { PedirReconteo, ReconteosLugar, RetirarPedido } from './Reconteos'
import { pedidoVencido, textoSigueAbierta, type Reconteo } from './reconteoLogica'
import { cerrado } from './cierreLogica'
import { DescargarConteos } from './DescargarConteos'
import { AREAS, NOMBRE_AREA, fechaLarga, type Area } from './conteoLogica'
import {
  ROLES_APRUEBAN, TEXTO_ESTADO_REVISION, armarDetalle, armarLugares, celda, cuentaAMedias, dicenQueNo, puedeAprobarDejando, textoCambio, estadoStock, textoMensual, salenPorDefecto, textoAMedias, fechaCalendario,
  marcaUnidadConfirmada, puedeAprobar, puedeConfirmar, resumenEstados, textoEsperado, type EnvioRevision, type FilaDetalle,
  type LugarRevision, type Stock,
} from './revisionLogica'

type Vista = 'conteos' | 'stock' | 'consumo' | 'merma'
const TEXTO_VISTA: Readonly<Record<Vista, string>> = { conteos: 'Conteos', stock: 'Stock', consumo: 'Consumo', merma: 'Merma' }

export function InvRevisionConteos({ local, rol, usuario, irALugares, irACostos }: { local: string; rol: string; usuario: string
  /** Adónde lleva «Se compra y no se cuenta»; sin ellos, solo se dice dónde se arregla. */
  irALugares?: () => void; irACostos?: () => void }) {
  const [area, setArea] = useState<Area>('barra')
  const [vista, setVista] = useState<Vista>('conteos')
  const [mios, setMios] = useState<string[]>([])
  useEffect(() => {
    if (!ROLES_APRUEBAN.includes(rol) || !usuario) return
    let vivo = true
    void misEmpleados(usuario).then(r => { if (vivo && r.ok) setMios(r.data) })
    return () => { vivo = false }
  }, [rol, usuario])

  return (
    <div className="cnt est" data-testid="inv-revision-conteos">
      <div className="cnt-subnav" role="tablist" aria-label="Área">
        {AREAS.map(a => (
          <button key={a} type="button" role="tab" aria-selected={area === a}
            className={`cnt-subtab${area === a ? ' activa' : ''}`} onClick={() => setArea(a)}>{NOMBRE_AREA[a]}</button>
        ))}
        <span style={{ flex: 1 }} />
        {(['conteos', 'stock', 'consumo', 'merma'] as const).map(v => (
          <button key={v} type="button" aria-pressed={vista === v}
            className={`cnt-subtab${vista === v ? ' activa' : ''}`} onClick={() => setVista(v)}>{TEXTO_VISTA[v]}</button>
        ))}
      </div>
      {vista === 'conteos' && <ConteosArea key={`${local}:${area}`} local={local} area={area} rol={rol} usuario={usuario} mios={mios} />}
      {vista === 'stock' && <StockArea key={`${local}:${area}`} local={local} area={area} />}
      {vista === 'consumo' && <SinContar key={local} local={local} irALugares={irALugares} irACostos={irACostos} />}
      {vista === 'consumo' && <ConsumoArea key={`${local}:${area}`} local={local} area={area} />}
      {vista === 'merma' && <MermaGerencia key={`${local}:${area}`} local={local} area={area} />}
    </div>
  )
}

// ── Conteos por fecha y área ──────────────────────────────────────────────────────────────────────────────────────
function ConteosArea({ local, area, rol, usuario, mios }: { local: string; area: Area; rol: string; usuario: string; mios: string[] }) {
  const hoyCal = useMemo(() => fechaCalendario(todayCR()), [])
  const [fechas, setFechas] = useState<string[]>([hoyCal])
  const [fecha, setFecha] = useState(hoyCal)
  // Resultado con su clave (local · área · fecha): si la clave no es la actual, se está cargando.
  const clave = `${local}:${area}:${fecha}`
  const [leido, setLeido] = useState<{ clave: string; lugares: LugarRevision[]; error: string | null } | null>(null)
  const lugares = leido?.clave === clave ? leido.lugares : null
  const error = leido?.clave === clave ? leido.error : null
  const [abierto, setAbierto] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'hecho' | 'error'; texto: string } | null>(null)
  const [aprobando, setAprobando] = useState(false)
  // 307: el cierre del jefe. Si no se puede leer, se dice; el resto de la pantalla sigue.
  const [cierre, setCierre] = useState<{ clave: string; dato: EstadoCierre | null; error: string | null } | null>(null)
  const elCierre = cierre?.clave === clave ? cierre : null
  const [version, setVersion] = useState(0)      // 314: las dudas se leen aparte, para no demorar los lugares

  useEffect(() => {
    let vivo = true
    void fechasConEnvios(local, area).then(r => {
      if (!vivo || !r.ok) return
      setFechas([...new Set([hoyCal, ...r.data])].sort().reverse())
    })
    return () => { vivo = false }
  }, [local, area, hoyCal])

  const cargar = useCallback(async () => {
    const k = `${local}:${area}:${fecha}`
    const [cfg, rev, ci] = await Promise.all([lugaresLeer(local, area), conteoRevision(local, area, fecha), cierreEstado(local, area, fecha)])
    setCierre({ clave: k, dato: ci.ok ? ci.data : null, error: ci.ok || ci.falta ? null : ci.error })
    setVersion(v => v + 1)
    if (!rev.ok) { setLeido({ clave: k, lugares: [], error: rev.error }); return }
    if (!cfg.ok) { setLeido({ clave: k, lugares: [], error: cfg.error }); return }
    setLeido({ clave: k, lugares: armarLugares(cfg.data, rev.data), error: null })
  }, [local, area, fecha])
  useEffect(() => { void Promise.resolve().then(cargar) }, [cargar])

  const aprobar = async (e: EnvioRevision, sacar?: string[]) => {
    setAprobando(true); setAviso(null)
    const r = await (sacar ? conteoAprobar(e.id, sacar) : conteoAprobar(e.id))
    setAprobando(false)
    if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
    const salieron = r.data.sacados ? ` ${r.data.sacados === 1 ? 'Salió 1 producto' : `Salieron ${r.data.sacados} productos`} de ${e.lugar}.` : ''
    const siguen = r.data.siguen?.length ? ` No salieron, porque después los volvieron a poner o a contar ahí: ${r.data.siguen.join(', ')}.` : ''
    const sinLugar = r.data.sinLugar?.length ? ` Sin ningún lugar: ${r.data.sinLugar.join(', ')}. El jefe del área los ubica en «Ubicar productos» → «Sin ubicar».` : ''
    setAviso({ tipo: 'hecho', texto: (e.tipo === 'parcial' || r.data.tipo === 'parcial'
      ? `Aprobado a medias: ${e.lugar}. Vale lo que se contó; lo demás queda sin número y el stock del área no arranca de este conteo.`
      : r.data.area_anclada
      ? `Aprobado. ${NOMBRE_AREA[area]} quedó anclada el ${fechaLarga(fecha)}: el stock arranca de este conteo.`
      : 'Aprobado. El área se ancla cuando todos sus lugares de esta fecha estén aprobados.') + salieron + siguen + sinLugar })
    await cargar()
  }

  const confirmar = async (e: EnvioRevision, producto: string, nombre: string) => {
    setAviso(null)
    const r = await conteoConfirmarFuera(e.id, [producto])
    if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
    setAviso({ tipo: 'hecho', texto: r.data.pendientes > 0
      ? `Confirmado: ${nombre}. Faltan ${r.data.pendientes} por confirmar antes de aprobar.`
      : `Confirmado: ${nombre}. Ya se puede aprobar.` })
    await cargar()
  }

  const pedirReconteo = async (e: EnvioRevision, motivo: string, productos?: string[]): Promise<boolean> => {
    setAviso(null)
    const r = await (productos ? conteoPedirReconteo(e.id, motivo, productos) : conteoPedirReconteo(e.id, motivo))
    if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return false }
    setAviso({ tipo: 'hecho', texto: `Reconteo pedido: ${e.lugar}. ${productos ? `Quien cuenta ya ve en la tablet ${productos.length === 1 ? 'ese producto' : `esos ${productos.length} productos`}, sin el número anterior.` : 'Quien cuenta ya puede mandarlo de nuevo; el nuevo reemplaza a este.'}` })
    await cargar()
    return true
  }

  const reabierta = elCierre?.dato?.cierres[0]?.reabierto ? NOMBRE_AREA[area] : undefined
  const retirarReconteo = async (e: EnvioRevision): Promise<boolean> => {
    setAviso(null)
    const r = await conteoRetirarReconteo(e.id)
    if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return false }
    setAviso({ tipo: 'hecho', texto: r.data.retirado ? `Pedido retirado: ${e.lugar}. Valen los números que estaban.${reabierta ? ` ${textoSigueAbierta(reabierta)}` : ''}` : `${e.lugar} ya no tenía un pedido abierto.` })
    await cargar()
    return true
  }

  if (error) return <Aviso tipo="error" titulo={error}>Si es tu local, avisá al owner.</Aviso>
  const lugar = lugares?.find(l => l.lugar_id === abierto) ?? null
  if (lugar) {
    return (
      <>
        {aviso && <Aviso tipo={aviso.tipo} titulo={aviso.texto} />}
        <DetalleLugar cerroJefe={lugar.envio ? elCierre?.dato?.envios[lugar.envio.id] : undefined} local={local} area={area} fecha={fecha} lugar={lugar} rol={rol} usuario={usuario} mios={mios}
          aprobando={aprobando} onAprobar={aprobar} onConfirmar={confirmar} onPedirReconteo={pedirReconteo} onRetirar={retirarReconteo} reabierta={reabierta}
          onVolver={() => { setAbierto(null); setAviso(null) }} />
      </>
    )
  }
  const res = lugares ? resumenEstados(lugares) : null
  return (
    <div className="cnt-paso">
      <label className="cnt-local">Fecha del conteo{' '}
        <select value={fecha} onChange={e => setFecha(e.target.value)}>
          {fechas.map(f => <option key={f} value={f}>{fechaLarga(f)}</option>)}
        </select>
      </label>
      {aviso && <Aviso tipo={aviso.tipo} titulo={aviso.texto} />}
      {elCierre?.error && <Aviso tipo="error" titulo={`No se pudo leer si el jefe cerró: ${elCierre.error}`} />}
      {elCierre?.dato && <CierreGerencia key={clave} area={area} estado={elCierre.dato} onCambio={cargar} />}
      {elCierre?.dato?.aplica && <DudasGerencia local={local} area={area} fecha={fecha} version={version} cerrado={cerrado(elCierre.dato.cierres[0])} />}
      {lugares === null ? <p className="cnt-nota">Cargando…</p> : lugares.length === 0 ? (
        <Aviso tipo="info" titulo={`${NOMBRE_AREA[area]} no tiene lugares.`}>Se arman en «Lugares».</Aviso>
      ) : (
        <>
          {res && <p className="cnt-nota" data-testid="resumen-estados">
            {res.aprobado} aprobados · {res.aprobado_a_medias > 0 && <>{res.aprobado_a_medias} aprobados a medias · </>}{res.sin_aprobar} sin aprobar · {res.parcial} parciales · {res.sin_contar} sin contar
          </p>}
          <ul className="cnt-lugares">
            {lugares.map(l => (
              <li key={l.lugar_id}>
                <button type="button" className="cnt-lugar" onClick={() => setAbierto(l.lugar_id)} aria-label={l.nombre}>
                  <span className="cnt-lugar-nombre">{l.nombre}{l.deBaja ? ' (dado de baja)' : ''}</span>
                  <span className={`cnt-estado rev-${l.estado}`} data-testid={`estado-${l.lugar_id}`}>{TEXTO_ESTADO_REVISION[l.estado]}</span>
                  <span className="cnt-lugar-detalle">{l.envio ? quienYDesde(l.envio, elCierre?.dato?.envios[l.envio.id]) : 'Nadie lo contó en esta fecha.'}
                    {l.envio && l.envio.a_confirmar > 0 && <strong data-testid={`a-confirmar-${l.lugar_id}`}> · {l.envio.a_confirmar} a confirmar</strong>}
                    {l.envio?.reconteo && <strong data-testid={`reconteo-${l.lugar_id}`}> · ↺ reconteo pedido</strong>}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <DescargarConteos local={local} area={area} fecha={fecha} rol={rol} />
    </div>
  )
}

function quienYDesde(e: EnvioRevision, cerroJefe?: string): string {
  const hora = e.enviado_en ? `${dateCR(e.enviado_en) ? fechaCorta(dateCR(e.enviado_en)) + ' ' : ''}${horaCR(e.enviado_en)}` : ''
  const desde = e.origen === 'aparato'
    ? `aparato «${e.aparato?.nombre ?? '?'}»${e.aparato?.habilitado_por_nombre ? ` (lo habilitó ${e.aparato.habilitado_por_nombre}${e.aparato.habilitado_en ? ` el ${fechaCorta(dateCR(e.aparato.habilitado_en))}` : ''})` : ''}`
    : `sesión de ${e.sesion?.nombre ?? '?'}`
  const aprob = !e.aprobado_en ? '' : cerroJefe ? ` · cerró ${cerroJefe}` : ` · aprobó ${e.aprobado_por?.nombre ?? '?'}`
  return `Contó ${e.conto ?? '?'} · ${hora} · desde ${desde}${aprob}`
}
const fechaCorta = (iso: string) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '')

// ── Detalle de un lugar ───────────────────────────────────────────────────────────────────────────────────────────
function DetalleLugar(p: {
  /** 307: el jefe que hizo valer este lugar al cerrar. */
  cerroJefe?: string
  local: string; area: Area; fecha: string; lugar: LugarRevision; rol: string; usuario: string; mios: string[]
  aprobando: boolean; onAprobar: (e: EnvioRevision, sacar?: string[]) => void
  onConfirmar: (e: EnvioRevision, producto: string, nombre: string) => Promise<void>
  onPedirReconteo: (e: EnvioRevision, motivo: string, productos?: string[]) => Promise<boolean>; onRetirar: (e: EnvioRevision) => Promise<boolean>; reabierta?: string; onVolver: () => void
}) {
  const { local, area, fecha, lugar } = p
  const e = lugar.envio
  const [filas, setFilas] = useState<FilaDetalle[] | null>(null)
  const [previa, setPrevia] = useState<string | null>(null)
  const [enLugar, setEnLugar] = useState<ReadonlySet<string>>(() => new Set())
  // 323: undefined = todavía no se sabe (no se ofrece pedir) · null = base sin la 323
  const [reconteos, setReconteos] = useState<Reconteo[] | null | undefined>(undefined)
  const [errorReconteos, setErrorReconteos] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void reconteosLeer(local, area, fecha).then(r => { if (vivo) { setReconteos(r.ok ? r.data.filter(x => x.lugarId === lugar.lugar_id) : null); setErrorReconteos(r.ok || r.falta ? null : r.error) } })
    return () => { vivo = false }
  }, [local, area, fecha, lugar.lugar_id, e])
  const [error, setError] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState<string | null>(null)
  // 301: envío cuya aprobación a medias se está confirmando (si llega otro envío, la pregunta se cierra sola)
  const [preguntaDe, setPreguntaDe] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    void (async () => {
      const [cfg, lin, prev, comp] = await Promise.all([
        lugaresLeer(local, area),
        e ? lineasDeEnvio(e.id) : Promise.resolve({ ok: true as const, data: [] }),
        envioAprobadoPrevio(lugar.lugar_id, fecha),
        compartidosLeer(local),   // 304: sin saber cuáles son compartidos no se hace ninguna cuenta
      ])
      if (!vivo) return
      if (!cfg.ok || !lin.ok || !prev.ok || !comp.ok) { setError((!cfg.ok && cfg.error) || (!lin.ok && lin.error) || (!prev.ok && prev.error) || (!comp.ok && comp.error) || 'No se pudo leer el detalle.'); return }
      const lugaresPorProducto = new Map<string, number>()
      for (const l of cfg.data as LugarConfig[]) for (const x of l.productos) lugaresPorProducto.set(x.id, (lugaresPorProducto.get(x.id) ?? 0) + 1)
      const deLugar = cfg.data.find(l => l.id === lugar.lugar_id)?.productos ?? []
      const prevLin = prev.data ? await lineasDeEnvio(prev.data.id) : null
      const ids = [...new Set([...deLugar.map(x => x.id), ...lin.data.map(x => x.producto_id)])]
      const faltan = ids.filter(id => !deLugar.some(x => x.id === id))
      const extra = faltan.length ? await productosPorId(faltan) : { ok: true as const, data: [] }
      const movs = prev.data ? await movimientosFlujo(local, ids, prev.data.fecha) : { ok: true as const, data: [] }
      if (!vivo) return
      if ((prevLin && !prevLin.ok) || !movs.ok) { setError('No se pudieron leer la vez pasada o las compras.'); return }
      setPrevia(prev.data?.fecha ?? null)
      setEnLugar(new Set(deLugar.map(x => x.id)))
      setFilas(armarDetalle({
        productos: [...deLugar, ...(extra.ok ? extra.data : [])], lineas: lin.data,
        lineasPrevias: prevLin && prevLin.ok ? prevLin.data : null, fechaPrevia: prev.data?.fecha ?? null, fecha,
        movimientos: movs.data, lugaresPorProducto, compartidos: compartidosEntre(comp.data, prev.data?.fecha ?? null, fecha),
      }))
    })()
    return () => { vivo = false }
  }, [local, area, fecha, lugar.lugar_id, e])

  // 302: «Dicen que no está acá». Los marcados salen del lugar al aprobar; los que otra persona contó vienen sin marcar.
  const dicenNo = useMemo(() => dicenQueNo(e), [e])
  const [salen, setSalen] = useState<{ de: string; ids: string[] } | null>(null)
  const sacar = salen && salen.de === e?.id ? salen.ids : salenPorDefecto(dicenNo)
  const dejados = dicenNo.filter(n => !sacar.includes(n.producto_id)).length
  // a medias: ya venía así, o queda así por dejar en el lugar algo que nadie contó. Siempre pide confirmación.
  const aMedias = e?.tipo === 'parcial' || dejados > 0
  const aprobable = puedeAprobarDejando(puedeAprobar(p.rol, p.usuario, p.mios, e), p.rol, dejados, e)
  const marcar = (id: string, si: boolean) => { if (e) setSalen({ de: e.id, ids: si ? [...sacar, id] : sacar.filter(x => x !== id) }) }
  const mandarAprobar = (x: EnvioRevision) => (dicenNo.length > 0 ? p.onAprobar(x, sacar) : p.onAprobar(x))
  const lector = !ROLES_APRUEBAN.includes(p.rol)
  const vencido = pedidoVencido(fecha, todayCR())
  const confirmable = puedeConfirmar(p.rol, p.usuario, p.mios, e)
  const confirmarLinea = async (f: FilaDetalle) => {
    if (!e || !confirmable.ok) return
    setConfirmando(f.producto_id)
    try { await p.onConfirmar(e, f.producto_id, f.nombre) } finally { setConfirmando(null) }
  }
  return (
    <div className="cnt-paso" data-testid="detalle-lugar">
      <button type="button" className="cnt-link" onClick={p.onVolver}>← Lugares</button>
      <div className="cnt-encabezado">
        <span className="cnt-area">{lugar.nombre}</span>
        <span className={`cnt-estado rev-${lugar.estado}`}>{TEXTO_ESTADO_REVISION[lugar.estado]}</span>
      </div>
      <p className="cnt-nota">{fechaLarga(fecha)} · {e ? quienYDesde(e, p.cerroJefe) : 'Nadie lo contó en esta fecha.'}</p>
      {lugar.reemplazados > 0 && <p className="cnt-nota">Se envió {lugar.reemplazados + 1} veces: vale el último.</p>}
      <p className="cnt-nota">Vez pasada (último conteo aprobado): {previa ? fechaLarga(previa) : 'no hay'} · Compras: entre las dos fechas.</p>
      {e && (e.no_esta ?? []).length > 0 && (
        <div className="cnt-bloque" role="group" aria-label="Dicen que no está acá" data-testid="dicen-no-esta">
          <p><strong>Dicen que no está acá ({(e.no_esta ?? []).length})</strong></p>
          {dicenNo.length > 0 && <p className="cnt-nota">Al aprobar, los marcados salen de {lugar.nombre}. Desmarcá los que sí van acá: quedan en el lugar, sin número, y el conteo queda a medias (así solo lo aprueba el dueño).</p>}
          <ul className="cnt-candidatos">
            {(e.no_esta ?? []).map(n => (
              <li key={n.producto_id} data-testid={`no-esta-${n.producto_id}`}>
                {n.estado === 'propuesto' && n.enLugar ? (
                  <label className="rev-no-esta">
                    <input type="checkbox" disabled={lector || p.aprobando} checked={sacar.includes(n.producto_id)} onChange={ev => marcar(n.producto_id, ev.target.checked)} />
                    <span><strong>{n.nombre}</strong></span>
                  </label>
                ) : <span><strong>{n.nombre}</strong> · {n.estado === 'se_queda' ? 'se dejó en el lugar' : 'salió del lugar'}</span>}
                <span className="cnt-nota"> Lo dijo {n.quien ?? '?'}{n.en ? ` · ${fechaCorta(dateCR(n.en))} ${horaCR(n.en)}` : ''}</span>
                {n.antes !== null && <span className="rev-marca">⚑ antes habían contado {celda(n.antes)}</span>}
                {n.estado === 'propuesto' && n.otrosLugares === 0 && <span className="rev-marca">se queda sin ningún lugar</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {e && !lector && (
        <div className="cnt-pie">
          <button type="button" className="cnt-accion primaria" disabled={!aprobable.ok || p.aprobando || (aMedias && filas === null)}
            onClick={() => { if (!aprobable.ok) return; if (aMedias) setPreguntaDe(e.id); else mandarAprobar(e) }}>
            {p.aprobando ? 'Aprobando…' : aMedias ? 'Aprobar a medias' : 'Aprobar'}</button>
        </div>
      )}
      {e && aMedias && aprobable.ok && preguntaDe === e.id && filas !== null && (
        <div className="cnt-bloque" role="group" aria-label="Aprobar a medias" data-testid="confirmar-a-medias">
          <p><strong>{textoAMedias(cuentaAMedias(filas, sacar.length))}</strong></p>
          <p className="cnt-nota">En «Consumo» vale lo contado; lo demás sale «sin contar», nunca cero. El stock del área no arranca de este conteo.</p>
          <p className="cnt-nota"><strong>Para completarlo:</strong> tocá «Pedir reconteo». El lugar se vuelve a abrir en la tablet; cuentan lo que falta y se aprueba de nuevo.</p>
          <div className="cnt-pie">
            <button type="button" className="cnt-accion primaria" disabled={p.aprobando} onClick={() => { setPreguntaDe(null); mandarAprobar(e) }}>Sí, aprobar lo contado</button>
            <button type="button" className="cnt-accion texto" onClick={() => setPreguntaDe(null)}>Cancelar</button>
          </div>
        </div>
      )}
      {e && !aprobable.ok && !e.aprobado_en && <p className="cnt-nota" role="note" data-testid="motivo-no-aprobar">{aprobable.motivo}</p>}
      {e && !lector && e.a_confirmar > 0 && !confirmable.ok && <p className="cnt-nota" role="note" data-testid="motivo-no-confirmar">{confirmable.motivo}</p>}
      {e?.reconteo && (
        <div data-testid="reconteo-pedido">
          <Aviso tipo="atencion" titulo={`↺ Reconteo pedido: ${e.reconteo.motivo}`}>
            {`Lo pidió ${e.reconteo.por?.nombre ?? '?'}${e.reconteo.en ? ` el ${fechaCorta(dateCR(e.reconteo.en))} a las ${horaCR(e.reconteo.en)}` : ''}. `}
            {vencido ? `Ya no se puede contar: esa fecha cerró. ${e.aprobado_en ? 'Sigue valiendo lo aprobado.' : 'Para aprobar este lugar, retirá el pedido.'}` : e.aprobado_en ? 'Hasta que llegue el conteo nuevo, sigue valiendo este (aprobado).' : reconteos?.length ? 'Se aprueba cuando esté contado todo lo pedido.' : 'El conteo nuevo reemplaza a este y se aprueba ese.'}
          </Aviso>
        </div>
      )}
      {errorReconteos && <Aviso tipo="error" titulo={`No se pudo leer qué se recontó: ${errorReconteos}`} />}
      {e && !errorReconteos && reconteos !== undefined && <RetirarPedido rol={p.rol} envio={e} reconteos={reconteos} reabierta={p.reabierta} onRetirar={p.onRetirar} />}
      {e && !errorReconteos && reconteos !== undefined && !(e.reconteo && vencido) && <PedirReconteo rol={p.rol} envio={e} reconteos={reconteos} onPedir={p.onPedirReconteo}
        productos={(filas ?? []).filter(f => enLugar.has(f.producto_id)).map(f => ({ id: f.producto_id, nombre: f.nombre, unidad: f.unidad, contado: f.contado }))} />}
      {reconteos && <ReconteosLugar reconteos={reconteos} />}
      {error ? <Aviso tipo="error" titulo={error} /> : filas === null ? <p className="cnt-nota">Cargando…</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table className="rev-tabla">
            <thead><tr>
              <th>Producto</th><th>Contado</th><th>Vez pasada</th><th>Compras</th><th>Consumo</th><th>Esperado</th><th>Marcas</th>
            </tr></thead>
            <tbody>
              {filas.map(f => (
                <tr key={f.producto_id} data-testid={`fila-${f.producto_id}`}>
                  <td>{f.nombre} <small>{f.unidad}</small></td>
                  <td>{f.contado === null && e?.no_esta?.some(n => n.producto_id === f.producto_id && n.estado !== 'se_queda') ? 'no está acá' : celda(f.contado)}</td>
                  <td>{celda(f.vezPasada)}</td>
                  <td>{celda(f.compras)}{f.aConfirmar > 0 && <small> · {f.aConfirmar} a confirmar</small>}{f.compartido && f.compras !== null && <small> · de las dos áreas</small>}</td>
                  <td data-testid="consumo">{celda(f.consumo)}
                    {f.compartido && <small> · compartido con {NOMBRE_AREA[otraArea(area)]}: se ve en «Consumo»</small>}
                    {f.consumo === null && !f.compartido && f.lugares > 1 && <small> · en {f.lugares} lugares</small>}
                    {f.consumo === null && f.sinRegla > 0 && <small> · movimiento sin regla</small>}</td>
                  <td data-testid="esperado" title="Llega con las recetas">{textoEsperado(f)}</td>
                  <td>
                    {f.fueraBanda && <span className="rev-marca">{f.fueraConfirmado ? '⚑ confirmó un valor fuera de banda' : '⚑ a confirmar: muy distinto a la vez pasada'}</span>}
                    {f.fueraBanda && !f.fueraConfirmado && e && !lector && (
                      <button type="button" className="cnt-accion" data-testid={`confirmar-${f.producto_id}`}
                        disabled={!confirmable.ok || confirmando !== null} title={confirmable.ok ? undefined : confirmable.motivo}
                        onClick={() => void confirmarLinea(f)}>{confirmando === f.producto_id ? 'Confirmando…' : 'Confirmar'}</button>
                    )}
                    {marcaUnidadConfirmada(f) && <span className="rev-marca" data-testid={`marca-unidad-${f.producto_id}`}>{marcaUnidadConfirmada(f)}</span>}
                    {(e?.cambios ?? []).filter(c => c.producto_id === f.producto_id).map((c, i) => <span key={i} className="rev-marca" data-testid="cambio-respuesta">⚑ {textoCambio(c)}</span>)}
                    {f.pareceKilos && <span className="rev-marca">¿son gramos?</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Stock del área a una fecha (inv_stock) ─────────────────────────────────────────────────────────────────────────
const TEXTO_STOCK = { anclado: 'anclado', sin_total: 'sin total', negativo: 'negativo', sin_regla: 'sin regla', compartido: 'Compartido', no_se_cuenta: 'no se cuenta' } as const

function StockArea({ local, area }: { local: string; area: Area }) {
  const [fecha, setFecha] = useState(todayCR())
  const clave = `${local}:${area}:${fecha}`
  const [leido, setLeido] = useState<{ clave: string; stock: Stock | null; error: string | null } | null>(null)
  const stock = leido?.clave === clave ? leido.stock : null
  const error = leido?.clave === clave ? leido.error : null
  useEffect(() => {
    let vivo = true
    void stockLeer(local, area, fecha).then(r => {
      if (!vivo) return
      setLeido(r.ok ? { clave, stock: r.data, error: null } : { clave, stock: null, error: r.error })
    })
    return () => { vivo = false }
  }, [local, area, fecha, clave])
  return (
    <div className="cnt-paso" data-testid="stock-area">
      <label className="cnt-local">Al cierre del{' '}
        <input type="date" value={fecha} max={todayCR()} onChange={e => e.target.value && setFecha(e.target.value)} />
      </label>
      {error ? <Aviso tipo="error" titulo={error}>Si es tu local, avisá al owner.</Aviso> : stock === null ? <p className="cnt-nota">Cargando…</p> : (
        <>
          {stock.ultima_ancla
            ? <p className="cnt-nota">Anclado el {fechaLarga(stock.ultima_ancla)} (último conteo completo aprobado de todos los lugares).</p>
            : <Aviso tipo="atencion" titulo={`${NOMBRE_AREA[area]} todavía no está anclada.`}>Hasta que se aprueben todos los lugares de una fecha, no hay stock total.</Aviso>}
          {stock.productos.some(f => f.compartido && !f.no_se_cuenta) && <p className="cnt-nota" data-testid="stock-compartidos">
            «Compartido»: se cuenta en Barra y en Cocina. La compra no dice a qué área fue, así que no hay stock por área; se ve lo que contó {NOMBRE_AREA[area]}.</p>}
          {stock.productos.some(f => f.no_se_cuenta) && <p className="cnt-nota" data-testid="stock-no-se-cuentan">
            <strong>«No se cuenta»</strong> ({stock.productos.filter(f => f.no_se_cuenta).length}): se compra y se da por gastado, así que acá no tiene número. No quiere decir que haya 0. Cuánto se compró está en «Consumo», «Se gasta al comprar».</p>}
          {stock.productos.some(f => f.mensual) && <p className="cnt-nota" data-testid="stock-mensuales">
            <strong>«Una vez al mes»</strong> ({stock.productos.filter(f => f.mensual).length}): se cuenta solo el día 1. El stock es ese conteo más lo que se compró después: lo que se usó desde entonces todavía no está restado.</p>}
          <div style={{ overflowX: 'auto' }}>
            <table className="rev-tabla">
              <thead><tr><th>Producto</th><th>Conteo (fecha)</th><th>Compras desde</th><th>Stock</th><th>Estado</th></tr></thead>
              <tbody>
                {stock.productos.map(f => {
                  const est = estadoStock(f)
                  return (
                    <tr key={f.producto_id} data-testid={`stock-${f.producto_id}`} className={est === 'negativo' ? 'rev-negativo' : undefined}>
                      <td>{f.nombre} <small>{f.unidad}</small></td>
                      <td>{celda(f.conteo)}{f.ancla && <small> ({fechaCorta(f.ancla)})</small>}</td>
                      <td>{f.sin_total || f.no_se_cuenta ? '—' : celda(f.flujos)}{est === 'compartido' && !f.sin_total && <small> · de las dos áreas</small>}</td>
                      <td data-testid="stock-valor" className={est === 'negativo' ? 'rev-rojo' : undefined}>{celda(f.stock)}</td>
                      <td>
                        <span className={`rev-marca rev-st-${est}`}>{TEXTO_STOCK[est]}</span>
                        {est === 'compartido' && <span className="rev-marca" data-testid="stock-contado-aca">{f.contado_aca === null ? 'todavía sin conteo de esta área' : `contado acá: ${celda(f.contado_aca)}`}</span>}
                        {textoMensual(f, stock.fecha) && <small style={{ display: 'block' }} data-testid="stock-mensual">{textoMensual(f, stock.fecha)}</small>}
                        {f.compras_a_confirmar > 0 && <span className="rev-marca">{f.compras_a_confirmar} compras a confirmar</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
