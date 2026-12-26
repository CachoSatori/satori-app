import { useState, useEffect, useCallback, useRef, Suspense, lazy, type ReactNode } from 'react'
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { getProductMap, getMetas, getComps } from '../../shared/api/ventas'
import { fusionarProductMap } from './ventasUtils'
import type { DiasMap, HistMap, ProductMap, Meta, Comp } from '../../shared/types/ventas'
// La fuente de las ventas: SOLO el PoS (decisión del dueño, 16-nov). `ventas_hist` aporta solo
// lo anterior al corte del PoS (2023); ver `ventasFuente.ts`.
import { cargarDeFondo, cargarDiasEager, cargarHistEager, type EstadoPos } from './ventasFuente'
import AvisoFuentePos from './AvisoFuentePos'
import type { EstadoMetas } from './MetaDelMes'
import { completarBarra, recordarBarra } from './memoriaBarra'
import { todayCR } from '../../shared/utils'
import { ENTRADA_LABEL } from '../../shared/layout/modulos'
import PestanasVentas from './PestanasVentas'
import { PANEL_ID, idEntrada } from './pestanas'
import SeccionesVentas from './SeccionesVentas'
import { useSecciones } from './useSecciones'
import { titularDe } from './titularesSecciones'
import './ventasNav.css'
import {
  type AvisoRetiro, type Correccion, type Tab, resolverDireccion, direccionDe, entradasVisibles, entradaDe, principalPlegable, seccionesDe, CLAVE_V, VISTAS_SIN_DIAS, VISTAS_CON_FONDO,
} from './ventasTabs'

// Lazy-load every tab — each becomes its own JS chunk (loaded on first access)
// Pestaña ADITIVA (preliminar, datos simulados). No recibe props: lee su propio snapshot del
// mock y no toca `dias`, `pm` ni ninguna otra pestaña.
const VentasEnVivo       = lazy(() => import('./VentasEnVivo'))
const VentasSaloneroLineas = lazy(() => import('./VentasSaloneroLineas'))
// Ventas v2 · 3.2: «Productos» definitiva; lee `pos_ventas_productos` (mig 198) por su cuenta, con la barra global.
const VentasProductos    = lazy(() => import('./VentasProductos'))
const VentasMetas        = lazy(() => import('./VentasMetas'))
const VentasCompetencias = lazy(() => import('./VentasCompetencias'))
// Ventas v2 · 3.1b: «Ajustes → Catálogo» (reemplaza a VentasConfig); lee el catálogo por código por su cuenta.
const VentasCatalogo     = lazy(() => import('./VentasCatalogo'))
const VentasCajeros      = lazy(() => import('./VentasCajeros'))
const VentasICP          = lazy(() => import('./VentasICP'))
// Ventas v2 · fase 2.1: lee el PoS por su cuenta (no usa `dias`), con la barra global.
const VentasResumen      = lazy(() => import('./VentasResumen'))
const VentasTiempos      = lazy(() => import('./VentasTiempos'))
const VentasMesasInternas = lazy(() => import('./VentasMesasInternas'))
// Ventas v2 · 3.5.2 (D11 = A): lee lo suyo para el período de la barra.
const VentasRegalias     = lazy(() => import('./VentasRegalias'))
// Ventas v2 · 3.5.4: junta «Saloneros» y «Evaluación», con la barra global; lee lo suyo para el período.
const VentasEquipo       = lazy(() => import('./VentasEquipo'))

const AVISO_RETIRO: Record<AvisoRetiro, string> = {
  mix:  '«Mix» se retiró: el mix, el ticket por ítem y el buscador están acá, en «Productos».',
  menu: '«Ing. Menú» se retiró: lo que sigue está acá, en «Productos».',
}

/** La dirección con la corrección aplicada; lo demás (local, comparación) queda como estaba. */
function corregirDireccion(sp: URLSearchParams, c: Correccion): URLSearchParams {
  const next = new URLSearchParams(sp)
  if (c.tab) next.set('tab', c.tab)
  else next.delete('tab')
  if (c.v) next.set('v', c.v)
  else next.delete('v')
  if (c.p && !(c.aviso && next.has('p'))) {
    next.set('p', c.p)
    next.delete('d'); next.delete('desde'); next.delete('hasta')
    if (c.desde && c.hasta) { next.set('desde', c.desde); next.set('hasta', c.hasta) }
  }
  return next
}

export default function VentasModule() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const role        = profile?.role ?? ''

  // La vista activa vive en la URL (`/ventas?tab=<entrada>&v=<sub-vista>`, 3.5.1). Sin `tab`
  // abre «Resumen». Un `?tab=<vista vieja>` abre la misma vista de antes y la dirección se
  // reemplaza por la nueva; uno que el rol no ve, o que no existe, abre «Resumen». Las vistas
  // retiradas en el 3.5.2 («Hoy», «Ventas», «Histórico») abren «Resumen» con su período (`p`); las del 3.5.3
  // («Análisis», «Calendario»), «Tiempos»; las del 3.5.4 («Saloneros», «Evaluación»), «Equipo» con el suyo.
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const vParam   = searchParams.get('v')
  const { vista: tab, corregir } = resolverDireccion(role, tabParam, vParam)
  const entradas  = entradasVisibles(role)
  const entrada   = entradas.find(e => e.id === entradaDe(tab).id)
  // La pantalla de la pestaña y, si la dirección pide otra vista de la misma entrada, la sección que tiene que abrir.
  const principal = entrada?.vistas[0] ?? tab
  const secciones = seccionesDe(entrada)
  const plegable = principalPlegable(principal, secciones)
  const sec = useSecciones(principal, tab === principal ? null : tab, plegable)
  const { foco } = sec
  const abiertas = [...(plegable && sec.principalAbierta ? [principal] : []), ...sec.abiertas.filter(v => secciones.includes(v))]
  // Cambiar de pestaña agrega una entrada al historial: «Atrás» vuelve a la pestaña anterior.
  // Los demás parámetros (la barra: local, período, comparación) se conservan.
  const quien = profile?.id ?? role
  const setTab = (t: Tab) => {
    const next = new URLSearchParams(searchParams)
    const d = direccionDe(t)
    next.set('tab', d.tab)
    if (d.v) next.set('v', d.v)
    else next.delete('v')
    setSearchParams(next)
  }
  // «En vivo» no tiene barra de período: solo le cambia el local a la dirección, igual que la barra en las demás.
  const elegirLocal = (local: string) => {
    const next = new URLSearchParams(searchParams)
    next.set('local', local)
    setSearchParams(next)
  }
  // Abrir o cerrar una sección reemplaza la dirección (se puede guardar y mandar), sin sumar un paso al «Atrás».
  const tocarSeccion = (v: Tab) => {
    if (v === principal) { sec.alternarPrincipal(); return }
    const ultima = sec.alternar(v)
    const next = new URLSearchParams(searchParams)
    next.set('tab', entradaDe(v).id)
    if (ultima) next.set('v', CLAVE_V[ultima])
    else next.delete('v')
    setSearchParams(next, { replace: true })
  }
  // Una dirección sin el período (el menú lateral y la barra inferior: `/ventas?tab=…`) se completa con el que se
  // estaba mirando, sin sumar un paso al «Atrás». Solo al navegar adentro de la app (PUSH): una carga nueva o el «Atrás»
  // abren exactamente lo que dice la dirección.
  const navegacion = useNavigationType()
  // Redirección: la dirección vieja o inválida se corrige sin entrada nueva en el historial.
  // Se espera a tener el rol, para no tocar un `tab` válido mientras carga el perfil.
  const corregida = role && corregir ? corregirDireccion(searchParams, corregir) : null
  // Las dos cosas van en un solo paso: por separado, la corrección pisaba el período recién completado.
  const completar = (role && navegacion === 'PUSH'
    ? completarBarra(principal, corregida ?? searchParams, quien, todayCR())?.toString() : null) ?? null
  const destino = completar ?? corregida?.toString() ?? null
  // Quien llega por un enlace viejo de «Mix» o de «Ing. Menú» lo lee arriba de «Productos». Viaja en el paso del historial, no en
  // la dirección: al cambiar de período o de pestaña ya no está, y un enlace nuevo no lo lleva.
  const retiro = corregir?.aviso ?? null
  const { state } = useLocation()
  const llegoDe = principal === 'productos' ? (state as { retiro?: AvisoRetiro } | null)?.retiro ?? null : null
  useEffect(() => {
    if (destino !== null) { setSearchParams(new URLSearchParams(destino), { replace: true, state: retiro ? { retiro } : null }); return }
    if (role) recordarBarra(principal, searchParams, quien, todayCR())
  }, [destino, retiro, role, principal, searchParams, quien, setSearchParams])
  // Al pasar a otra pestaña (o al volver a tocarla en el menú) se empieza de arriba. Con «Atrás» lo acomoda el navegador.
  useEffect(() => {
    if (foco && !foco.vista && navegacion !== 'POP') window.scrollTo(0, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando se pide: `navegacion` se lee de ese momento
  }, [foco])
  const [error, setError]   = useState<string | null>(null)

  const [dias,     setDias]     = useState<DiasMap>({})
  const [diasFull, setDiasFull] = useState<DiasMap>({})
  /** La carga de fondo (historia completa del PoS) sigue corriendo. Solo para avisar. */
  const [cargandoFondo, setCargandoFondo] = useState(false)
  const [fuentePos, setFuentePos] = useState<EstadoPos | null>(null)
  const [hist,  setHist]  = useState<HistMap>({})
  const [pm,    setPm]    = useState<ProductMap>({})
  const [metas, setMetas] = useState<Meta>({
    restaurante: {}, margen: {},
    global: { promPax: 15000, bebPax: 1.2, ratioCB: 3.0, ticketItem: 7500, ventas: 800000 },
    salMetas: {},
  })
  const [comps, setComps] = useState<Comp[]>([])
  // «Resumen» no espera el resto de la base: pinta la entrada enseguida y la meta apenas llegan las metas.
  const [estadoMetas, setEstadoMetas] = useState<EstadoMetas>('cargando')

  // ── A5 · CUÁNDO se pide cada cosa (qué se pide y cómo se calcula, igual que antes) ────────
  // Tres cargas, cada una UNA vez por entrada al módulo (o por «recargar»):
  //   · base  — lo liviano (hist anterior al corte, product_map, metas, comps). Siempre; bloquea.
  //   · eager — los 90 días del PoS. Solo al abrir una vista que usa `dias`; En vivo y Por línea
  //             se pintan sin esperarla.
  //   · fondo — la historia completa del PoS. Solo al abrir una vista de `VISTAS_CON_FONDO`.
  // `gen` invalida lo que llega tarde de una carga anterior a un «recargar».
  const gen    = useRef(0)
  const baseP  = useRef<Promise<{ h: HistMap; p: ProductMap }> | null>(null)
  const eagerP = useRef<Promise<{ h: HistMap; dias: DiasMap }> | null>(null)
  const fondoP = useRef<Promise<void> | null>(null)
  const [recarga,    setRecarga]    = useState(0)
  const [baseListo,  setBaseListo]  = useState(false)
  const [eagerListo, setEagerListo] = useState(false)
  /** La base llegó bien alguna vez: un «recargar» (Competencias) ya no desarma la pestaña entera. */
  const [baseLlego, setBaseLlego] = useState(false)

  const msg = (e: unknown) => e instanceof Error ? e.message : 'Error cargando datos'

  const pedirBase = useCallback(() => {
    if (!baseP.current) {
      const g = gen.current
      const vigente = () => g === gen.current
      const metasP = getMetas()
      metasP.then(
        m => { if (vigente()) { setMetas(m); setEstadoMetas('lista') } },
        () => { if (vigente()) setEstadoMetas('error') },
      )
      baseP.current = Promise.all([
        cargarHistEager(),      // `ventas_hist` antes del corte (2023); el PoS llega en el fondo
        getProductMap(),
        metasP,
        getComps(),
      ]).then(([h, p, , c]) => {
        if (vigente()) { setHist(h); setComps(c); setBaseLlego(true) }
        return { h, p }
      })
      baseP.current
        .catch(e => { if (vigente()) setError(msg(e)) })
        .finally(() => { if (vigente()) setBaseListo(true) })
    }
    return baseP.current
  }, [])

  const pedirEager = useCallback(() => {
    if (!eagerP.current) {
      const g = gen.current
      const vigente = () => g === gen.current
      // ── LA FUENTE ES EL PoS (sin Excel de respaldo desde el 16-nov) ─────────────────
      eagerP.current = Promise.all([pedirBase(), cargarDiasEager()]).then(([{ h, p }, d]) => {
        if (vigente()) {
          setDias(d.dias)
          setFuentePos(d.estadoPos ?? null)
          // ── El ProductMap que ven las pantallas: curado + FAMILIA del PoS ───────────────
          // La fusión es CONSERVADORA (ver `fusionarProductMap`): la familia solo rellena lo
          // que no tiene un tipo válido puesto a mano. Un `cortesia`/`personal` curado no se
          // pisa, así que `cortTotal`/`persTotal` y Menu Engineering no se mueven.
          setPm(fusionarProductMap(p, d.pm))
        }
        return { h, dias: d.dias }
      })
      eagerP.current
        .catch(e => { if (vigente()) setError(msg(e)) })
        .finally(() => { if (vigente()) setEagerListo(true) })
    }
    return eagerP.current
  }, [pedirBase])

  const pedirFondo = useCallback(() => {
    if (!fondoP.current) {
      const g = gen.current
      const vigente = () => g === gen.current
      // La historia completa, en segundo plano: la necesitan las vistas que miran más atrás de
      // los 90 días (`VISTAS_CON_FONDO`). Hasta que llegue, muestran 2023 (`ventas_hist`) y los
      // 90 días del eager.
      fondoP.current = Promise.all([pedirBase(), pedirEager()]).then(([{ p }, { h, dias: d90 }]) => {
        if (!vigente()) return
        setCargandoFondo(true)
        return cargarDeFondo(h)
          .then(({ dias, hist, pm }) => {
            if (!vigente()) return
            setDiasFull(dias)
            setHist(hist)
            // El rango completo ve más productos que los 90 días del eager: se vuelve a fusionar
            // sobre el curado ORIGINAL (`p`), no sobre el ya fusionado, para que la regla se
            // aplique una sola vez y el resultado no dependa del orden de llegada.
            setPm(fusionarProductMap(p, pm))
          })
          .catch(() => { if (vigente()) setDiasFull(d90) })
          .finally(() => { if (vigente()) setCargandoFondo(false) })
      }, () => { /* el error de base/eager ya se mostró */ })
    }
    return fondoP.current
  }, [pedirBase, pedirEager])

  /** «Recargar» (Competencias): vuelve a pedir todo, como antes. */
  const loadAll = () => {
    gen.current += 1
    baseP.current = null
    eagerP.current = null
    fondoP.current = null
    setError(null)
    setBaseListo(false)
    setEstadoMetas('cargando')
    setEagerListo(false)
    setCargandoFondo(false)
    setRecarga(r => r + 1)
  }

  // Solo lo que está a la vista pide datos: la pantalla de la pestaña y las secciones abiertas.
  const aLaVista = plegable ? abiertas : [principal, ...abiertas]
  const usaDias  = aLaVista.some(v => !VISTAS_SIN_DIAS.has(v))
  const usaFondo = aLaVista.some(v => VISTAS_CON_FONDO.has(v))
  useEffect(() => {
    pedirBase()
    if (usaDias) pedirEager()
    if (usaFondo) pedirFondo()
  }, [usaDias, usaFondo, recarga, pedirBase, pedirEager, pedirFondo])

  if (!baseListo && !baseLlego && principal !== 'resumen') {
    return (
      <div className="module-loading">
        <span className="loading-mark">売</span>
      </div>
    )
  }

  const allDias = Object.keys(diasFull).length > 0 ? diasFull : dias
  const pantallas: Record<Tab, () => ReactNode> = {
    resumen:      () => <VentasResumen metas={metas} estadoMetas={estadoMetas} onReintentarMetas={loadAll} />,
    tiempos:      () => <VentasTiempos hist={hist} />,
    regalias:     () => <VentasRegalias />,
    internas:     () => <VentasMesasInternas />,
    envivo:       () => <VentasEnVivo       metas={metas} localInicial={searchParams.get('local')} onLocal={elegirLocal} />,
    equipo:       () => <VentasEquipo       metas={metas} />,
    salolineas:   () => <VentasSaloneroLineas />,
    icp:          () => <VentasICP />,
    cajeros:      () => <VentasCajeros />,
    productos:    () => <VentasProductos />,
    metas:        () => <VentasMetas        dias={allDias} hist={hist} metas={metas} onMetasUpdated={setMetas} />,
    competencias: () => <VentasCompetencias dias={allDias} pm={pm} comps={comps} onRefresh={loadAll} role={role} />,
    config:       () => <VentasCatalogo />,
  }
  // Cada pantalla espera lo suyo por separado: abrir una sección no tapa lo que ya se está leyendo.
  const pantalla = (v: Tab) => (
    <Suspense fallback={<TabLoader />}>
      {!VISTAS_SIN_DIAS.has(v) && !eagerListo ? <TabLoader /> : pantallas[v]()}
    </Suspense>
  )
  const avisoError = error && (
    <div className="tips-error" style={{ margin: '0.75rem 1.5rem' }}>
      <span>{error}</span>
      <button onClick={() => setError(null)}>✕</button>
    </div>
  )
  // La historia completa llega en segundo plano (P2-perf). Sin este aviso, las vistas que la usan (Metas,
  // Competencias) parecen "mal" (sin 2024 en adelante) hasta que el PoS entra.
  const avisosDias = (
    <>
      <AvisoFuentePos estado={fuentePos} />
      {cargandoFondo && (
        <div style={{ margin: '0.75rem 1.5rem', fontSize: 13, color: 'var(--c-gris)' }}>
          Cargando la historia completa del PoS… mientras tanto se ven los últimos 90 días y 2023.
        </div>
      )}
    </>
  )
  // Los avisos de esos datos van donde se usan: arriba quedarían fuera de la vista de quien mira una sección.
  const avisosEnSeccion = abiertas.some(v => !VISTAS_SIN_DIAS.has(v))

  return (
    <div className="vt-module est">

      {/* Header */}
      <div className="vt-module-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.5rem', color: 'var(--c-oro-texto)' }}>里</span>
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 700, color: 'var(--c-oro-texto)', letterSpacing: '0.18em' }}>
            SATORI
          </div>
          {role && <span className="role-badge">{role}</span>}
          {/* En la compu, sin la fila de pestañas, dice en cuál se está; en el celular lo dice la pestaña marcada. */}
          {entrada && <h1 className="vt-titulo">{ENTRADA_LABEL[entrada.id] ?? entrada.label}</h1>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }}
            onClick={() => navigate('/')}>← Inicio</button>
        </div>
      </div>

      <PestanasVentas entradas={entradas} activa={entrada?.id} onElegir={e => setTab(e.vistas[0])} />

      {!avisosEnSeccion && avisosDias}
      {avisoError}

      {completar !== null ? <TabLoader /> : (
        <div className="vt-content" role="tabpanel" id={PANEL_ID} aria-labelledby={idEntrada(entradaDe(tab).id)}>
          {llegoDe && <p className="vt-retiro" role="status">{AVISO_RETIRO[llegoDe]}</p>}
          {!plegable && <div data-pantalla={principal}>{pantalla(principal)}</div>}
          <SeccionesVentas key={principal} vistas={plegable ? [principal, ...secciones] : secciones} abiertas={abiertas} foco={foco}
            titular={v => titularDe(v, baseListo && baseLlego ? comps : null, todayCR())} onAlternar={tocarSeccion}>
            {v => (
              <>
                {!VISTAS_SIN_DIAS.has(v) && avisosDias}
                {!VISTAS_SIN_DIAS.has(v) && v !== principal && avisoError}
                {pantalla(v)}
              </>
            )}
          </SeccionesVentas>
        </div>
      )}
    </div>
  )
}

// Minimal inline spinner shown while a lazy tab chunk downloads (first access only)
function TabLoader() {
  return (
    <div style={{ display:'flex', justifyContent:'center', alignItems:'center', padding:'3rem', opacity:0.4 }}>
      <span className="loading-mark" style={{ fontSize:'1.5rem' }}>売</span>
    </div>
  )
}
