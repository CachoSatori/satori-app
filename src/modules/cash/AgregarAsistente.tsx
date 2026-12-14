import { useState, useMemo, useEffect, useRef } from 'react'
import { createCashMovement } from '../../shared/api/cash'
import AltaProveedor, { type ProveedorListo } from '../../shared/AltaProveedor'
import { cedulaDeFoto } from '../../shared/utils/altaProveedor'
import { getFinanceAccounts, type FinanceAccount } from '../../shared/api/finance'
import {
  uploadImage, extractImageDetalle, createDocumentRow, getDocByMovement, cuadra, sha256File, findDuplicate, findDuplicateClave, findFacturaParecida, findDocsPorSha,
  type DocExtract,
} from '../../shared/api/documents'
import {
  fechaCortaCR, revisarDocumentos, mensajeBloqueo, mensajePostPago, MSG_PARECIDA, MSG_QUEDAN_SIN_CARGAR,
  MSG_YA_EN_ESTA_CARGA, MSG_PARECIDA_EN_ESTA_CARGA, MSG_INDETERMINADA, msgProgreso, resumenVarias, cruzarConFoto, enEstaPasada,
  type DocRevisado, type ConFecha,
} from '../../shared/utils/facturaDuplicada'
import { normalizeInvoiceImage } from '../../shared/utils/imageNormalize'
import { avisoClaveFE, avisoLectura } from '../../shared/utils/lecturaFactura'
import { classifyMovement } from '../../shared/utils/classifyMovement'
import { PAGO_META, formasPago, type Pago } from '../../shared/utils/pagoMatrix'
import { norm } from '../../shared/api/inventoryIngest'
import { tipShiftToCaja, todayCR } from '../../shared/utils'
import { avisoFechaFactura, fechaLarga, preguntaFechaAmbigua } from '../../shared/utils/fechaFactura'
import { fi, fd } from './cashUtils'
import { validarMovimiento } from './validarMovimiento'
import { pagosIguales, horaCR, confirmarPagoRepetido } from './pagoRepetido'
import { useManagerOverride } from '../../shared/ManagerOverride'
import { claveProveedor, matchSupplier, decidirAlias, puedeAprenderAlias, msgAliasGuardado } from '../../shared/utils/proveedorAlias'
import { guardarAliasProveedor } from '../../shared/api/proveedorAlias'
import type { CashSession, CashMovement, Supplier, UserRole } from '../../shared/types/database'

// F4.3a — el "➕ Agregar" único de Caja Diaria (SPEC §5). Asistente de UNA pantalla con secciones
// progresivas: Captura MANUAL → Clasificación advisory (classifyMovement, RN-2) → Pago (matriz RN-3
// reusada) → Confirmar. Crea el cash_movement vía createCashMovement (idempotente por client_op_id):
//   · Mercadería → classification='mercaderia' (desde la 230 el trigger ya NO crea la tarea de Revisión).
//   · Operativa(aprobado, con cuenta) → el trigger postea el asiento operativo.
//   · Ingreso → movimiento de ingreso (dirección de flujo elegida explícitamente, NO se infiere).
// FOTO/IA (aditivo, Opción A): opcionalmente el cajero saca una foto → el MISMO pipeline de la Bandeja
// (normalizeInvoiceImage → uploadImage → extractImage) PRECARGA los campos (todo editable, RN-2) y, al
// confirmar, el documento se enlaza al movimiento recién creado (linked_movement_id) con sus ítems → si es
// mercadería la tarea nace con ítems (completable sin rectificación). El camino manual sigue igual.
// Los 3 botones viejos siguen vivos (F4.3c los retira).

type Clase = 'mercaderia' | 'operativa' | 'ingreso'

interface Props {
  openSession: CashSession            // requerido: el asistente vive en la vista de turno (caja abierta)
  suppliers:   Supplier[]
  role:        UserRole
  createdBy:   string                 // profile.id
  tc:          number                 // tipo de cambio vigente
  onCreated:   (m: CashMovement) => void
  onClose:     () => void
  /** (13-nov, prueba física caso B) Ya NO se usa: el aviso del módulo se pintaba DETRÁS del modal (overlay fijo).
   *  Todos los avisos del asistente se muestran ahora DENTRO del modal (estado `aviso`). Se deja opcional por compat. */
  onError?:    (msg: string) => void
  /** (D12) Se guardó un alias de proveedor: el padre recarga la lista de proveedores AL CERRAR el asistente. */
  onProveedoresCambiaron?: () => void
  /** (14-dic) Movimientos ya cargados y turnos, para el aviso de posible pago repetido (mismo proveedor, monto y día). */
  movimientos?: CashMovement[]
  sessions?:    CashSession[]
}

// Match de proveedor por nombre (trim + acentos/case) contra los activos — para enlazar supplier_id. La clave ignora
// también espacios y puntuación («X, S.A.» = «X S. A.» = «X SA», #154). Vive en shared/utils/proveedorAlias (D12): la
// misma clave decide si un alias aprendido ya está.

const claseLabel: Record<Clase, string> = { mercaderia: 'Mercadería', operativa: 'Operativa', ingreso: 'Ingreso' }

// ── Ingreso adicional (Caja Diaria) — endurecimiento ──────────────────────────────────────
// La categoría (dropdown) y el motivo son obligatorios; ambos se guardan en `description`
// (`${categoría} · ${motivo}`). subcategory se mantiene 'Ingreso adicional' (compat pozo/reportes)
// → SIN cambio de esquema. Un ingreso que supera el umbral (equivalente CRC = crc + usd·tc) exige
// autorización de gerencia antes de crear. SOLO aplica a esta clase del asistente.
const INGRESO_CATEGORIAS = ['Aceite/reciclaje', 'Reintegro', 'Devolución de proveedor', 'Otro'] as const
const INGRESO_UMBRAL_CRC = 100_000

const SIN_MOVS: CashMovement[] = []
const SIN_TURNOS: CashSession[] = []

export default function AgregarAsistente({ openSession, suppliers, role, createdBy, tc, onCreated, onClose, onProveedoresCambiaron,
                                          movimientos = SIN_MOVS, sessions = SIN_TURNOS }: Props) {
  // (13-nov, prueba física caso B) Aviso DENTRO del modal, arriba (bajo el título): bloqueo por foto/clave FE repetida,
  // «no se pudo verificar», lectura caída, error al registrar y el aviso post-pago. Antes iba a onError → el banner de
  // CashModule, que queda DETRÁS del overlay fijo del modal (index.css .cd-modal-overlay z-index 1000): la cajera no
  // veía nada. Se borra al cargar otra foto o al cerrar (el modal se desmonta).
  const [aviso, setAviso] = useState<string | null>(null)
  const avisoRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (aviso) avisoRef.current?.scrollIntoView?.({ block: 'nearest' })   // si el form estaba scrolleado, que se vea
  }, [aviso])
  // ── 1. Captura manual ──────────────────────────────────────
  const [descripcion, setDescripcion] = useState('')
  const [supplierName, setSupplierName] = useState('')
  const [montoCRC, setMontoCRC] = useState<number | ''>('')
  const [montoUSD, setMontoUSD] = useState<number | ''>('')
  // badInput de cada cuadro (texto que no es número: el cuadro entrega '' y contaría como vacío).
  const [crcMalo, setCrcMalo] = useState(false)
  const [usdMalo, setUsdMalo] = useState(false)
  const [fechaFactura, setFechaFactura] = useState('')   // opcional; la fecha de REGISTRO es hoy (RN-1)
  // (14-nov) Fecha ambigua (las dos lecturas día/mes son posibles): las dos opciones, la más cercana a hoy primero.
  // Mientras haya duda no se registra: el usuario elige una o escribe la fecha a mano. Si después vacía el campo, la
  // pregunta vuelve (no se registra una factura ambigua sin fecha).
  const [opcionesFecha, setOpcionesFecha] = useState<[string, string] | null>(null)
  const dudaFecha = opcionesFecha && !fechaFactura ? opcionesFecha : null
  // Resolución de proveedor: pickedSupplierId = uno elegido/creado a mano (pisa el auto-match por nombre);
  // createdSuppliers = altas al vuelo en este flujo (aún no en el prop suppliers).
  const [pickedSupplierId, setPickedSupplierId] = useState<string | null>(null)
  const [createdSuppliers, setCreatedSuppliers] = useState<Supplier[]>([])
  // (Proveedores PR 3) El alta abre el componente compartido (cédula o «no emite FE»); con foto, la cédula ya viene.
  const [altaSupAbierta, setAltaSupAbierta] = useState(false)
  const [avisoAltaSup, setAvisoAltaSup] = useState<string | null>(null)
  // (D12 = A) Nombre que leyó la IA y NO se reconoció, cuando la cajera eligió a mano un proveedor EXISTENTE para él.
  // Al confirmar (después de crear el movimiento) se guarda como alias de ese proveedor. Se borra si cambia el nombre,
  // si crea un proveedor nuevo o al pasar a otra factura.
  const [aliasLeido, setAliasLeido] = useState<string | null>(null)
  // Alias aprendidos en este asistente (aún no en el prop suppliers): la próxima factura de la misma foto ya los usa.
  const [aprendidos, setAprendidos] = useState<Record<string, string[]>>({})
  // Línea(s) discreta(s) «✓ Guardado: …». Ref para `terminar` (corre en el mismo tick que el guardado).
  const [notasAlias, setNotasAlias] = useState<string[]>([])
  const notasAliasRef = useRef<string[]>([])

  // ── 2. Clasificación advisory (RN-2: sugiere, el humano confirma) ──
  // (#154) La sugerencia usa el proveedor RESUELTO (si lo hay): así toda factura cuyo proveedor se reconoce (por nombre,
  // alias o variación de puntuación) recibe la misma sugerencia, no solo la que la IA leyó idéntica al alias.
  const allSuppliers = useMemo(() => [...suppliers, ...createdSuppliers].map(s =>
    aprendidos[s.id] ? { ...s, aliases: [...(s.aliases ?? []), ...aprendidos[s.id]] } : s,
  ), [suppliers, createdSuppliers, aprendidos])
  const autoMatch = useMemo(() => matchSupplier(supplierName, allSuppliers), [supplierName, allSuppliers])
  const pickedSupplier = pickedSupplierId ? (allSuppliers.find(s => s.id === pickedSupplierId) ?? null) : null
  const resolvedSupplier: Supplier | null = pickedSupplier ?? autoMatch   // elegido/creado pisa el auto-match
  const sugerencia = useMemo(
    () => classifyMovement({ text: descripcion, supplierName: resolvedSupplier?.name ?? supplierName, amount: Number(montoCRC) || 0 }, suppliers),
    [descripcion, supplierName, resolvedSupplier, montoCRC, suppliers],
  )
  // La clase efectiva sigue la sugerencia hasta que el humano elige otra (null = "seguir la sugerencia").
  const [clasePicked, setClasePicked] = useState<Clase | null>(null)
  const clase: Clase = clasePicked ?? sugerencia.suggestion

  // ── 3. Pago (matriz RN-3 reusada) ──────────────────────────
  const formas = useMemo(() => formasPago(role), [role])
  const [pago, setPago] = useState<Pago>(formas[0])   // local → 'efectivo'; oficina → 'pendiente'
  const [accountId, setAccountId] = useState<string>('')
  const [accounts, setAccounts] = useState<FinanceAccount[]>([])
  const [accountsError, setAccountsError] = useState(false)   // falló la carga (≠ "no hay cuentas")
  useEffect(() => {
    let on = true
    getFinanceAccounts()
      .then(a => { if (on) { setAccounts(a); setAccountsError(false) } })
      .catch(() => { if (on) setAccountsError(true) })   // no bloquea: el gasto se registra igual (P&L cae al catch-all)
    return () => { on = false }
  }, [])
  const cuentasGasto = useMemo(() => accounts.filter(a => a.section === 'expenses' && a.is_leaf), [accounts])

  const [saving, setSaving] = useState(false)

  // ── Ingreso adicional (Caja Diaria): categoría + motivo obligatorios; umbral con autorización ──
  const requireManager = useManagerOverride()
  const [ingresoCategoria, setIngresoCategoria] = useState<string>('')   // '' = sin elegir (bloquea)
  const [ingresoMotivo, setIngresoMotivo] = useState('')

  // ── Flujo guiado (decisión del dueño): el modal abre con DOS opciones — foto (protagonista)
  // o carga manual — y el formulario completo recién se revela después. 'form' se alcanza por:
  // (a) foto sacada y leída (onPhoto lo setea al terminar) o (b) tap en "Carga manual".
  // Cancelar la cámara NO dispara el change del input → la vista queda en 'opciones' sola.
  // 'listo' (13-nov, caso B): el pago YA se registró pero hubo un aviso post-pago → queda a la vista hasta «Cerrar».
  const [vista, setVista] = useState<'opciones' | 'form' | 'listo'>('opciones')

  // Borra los campos del formulario (no la foto). Lo usan «← Volver» y el paso a la próxima factura de la misma foto.
  const limpiarCampos = () => {
    setDescripcion(''); setSupplierName(''); setMontoCRC(''); setMontoUSD(''); setCrcMalo(false); setUsdMalo(false); setFechaFactura(''); setOpcionesFecha(null)
    setPickedSupplierId(null); setClasePicked(null); setAliasLeido(null)
    setIngresoCategoria(''); setIngresoMotivo('')
    setPago(formas[0]); setAccountId('')
  }
  // ← Volver desde el form: limpia el borrador SIN crear nada y regresa a las dos opciones.
  // (createdSuppliers no se limpia: los proveedores creados ya existen en la base.)
  const volverAOpciones = () => {
    limpiarCampos()
    setPhoto(null); setParecida(null); setEsOtra(false); setAviso(null); setPendiente(null)
    notasAliasRef.current = []; setNotasAlias([])
    setVista('opciones')
  }

  // ── Foto/IA (aditivo) ──────────────────────────────────────
  // photo = la factura ya subida + lo extraído por la IA, para enlazarla al movimiento al confirmar.
  // (13-nov, el dueño — #149) `docs`: los documentos de la foto POR CARGAR; `idx`: el que se está cargando ahora
  // (`extracted` = docs[idx]). Con 2 o más, el asistente los carga UNO POR UNO sin cerrarse: cada uno es su propio
  // movimiento y su propio documento «procesado» (mismo path/sha). Nada va a la Bandeja como «nuevo» desde acá.
  // (D11 = B) `parcial`: la MISMA foto ya se había cargado → `docs` son solo las NO reconocidas (R de N sí);
  // `dudas[i]`: TODAS las no reconocidas: no se puede confirmar si ya se pagaron → «parecida» (Es otra / Saltear).
  // `fallo`: la lectura falló (≠ la IA no vio documentos). `parecida`: aviso no bloqueante: hay que tocar «Es otra».
  type Foto = {
    path: string; sha: string; fallo: boolean; docs: DocExtract[]
    parcial?: { registradas: number; total: number; enBandeja?: number } | null
    dudas?: (ConFecha | null)[]
  }
  const [photo, setPhoto] = useState<(Foto & { idx: number; extracted: DocExtract | null }) | null>(null)
  const [parecida, setParecida] = useState<{ texto: string } | null>(null)
  const [esOtra, setEsOtra] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  // ── Varias facturas en una foto (#149) ──
  const varias = (photo?.docs.length ?? 0) >= 2 || !!photo?.parcial
  // (13-nov) Aviso de la fecha de factura: el de la lectura (D/M invertida o futura) mientras siga la fecha precargada;
  // si el usuario la cambia, solo se avisa si queda en el futuro (nunca una fecha futura sin aviso).
  const avisoFecha = photo?.extracted?.aviso_fecha && fechaFactura === photo.extracted.fecha
    ? photo.extracted.aviso_fecha
    : avisoFechaFactura(fechaFactura, todayCR())
  // La fecha de factura solo va en egresos (la descripción «· fact …»): en un ingreso la duda no frena.
  const faltaElegirFecha = !!dudaFecha && clase !== 'ingreso'
  // La factura actual no se puede registrar: 'repetida' (clave FE ya cargada) o 'error' (no se pudo verificar).
  // El formulario se oculta y solo se ofrece «Saltear esta factura» (y «Reintentar» si fue error).
  const [pendiente, setPendiente] = useState<'repetida' | 'error' | null>(null)
  const [verificando, setVerificando] = useState(false)          // revisando la próxima factura de la foto
  const [confirmarSalida, setConfirmarSalida] = useState<number | null>(null)   // K facturas sin cargar
  const [resumenListo, setResumenListo] = useState('✓ El movimiento quedó registrado.')
  const [hechas, setHechas] = useState(0)                        // espejo para el render (← Volver / Cambiar foto)
  // Plata: refs (no estado) para que un doble toque en el MISMO render no pase dos veces. `registradas` = índices de
  // la foto que ya tienen movimiento: confirmar nunca registra dos veces el mismo índice (doble toque, reintento).
  // `salteadas` ídem para «Saltear». `creando`: el movimiento se está creando (no se puede salir en ese instante).
  const guardandoRef = useRef(false)
  const creandoRef = useRef(false)
  const saliendoRef = useRef(false)
  const registradasRef = useRef<Set<number>>(new Set())
  const salteadasIdxRef = useRef<Set<number>>(new Set())
  const hechasRef = useRef(0)
  const salteadasRef = useRef(0)
  const postAvisosRef = useRef<string[]>([])
  // (5-dic, hallazgo 217) Enlaces de factura que fallaron después del pago: «Reintentar enlace» los vuelve a intentar desde
  // «listo» (mismo documento, mismo movimiento). `texto` es el aviso que se sacó a postAvisosRef (se quita si se enlaza).
  const enlacesFallidosRef = useRef<{ movId: string; ex: DocExtract | null; texto: string }[]>([])
  const [enlacesPendientes, setEnlacesPendientes] = useState(0)
  const [reenlazando, setReenlazando] = useState(false)
  const reenlazandoRef = useRef(false)
  const [notaEnlace, setNotaEnlace] = useState<string | null>(null)
  // (verificación #154, hallazgo 1) Las facturas YA registradas en esta pasada, en memoria: la siguiente se compara
  // contra esta lista además de contra la base. Si el enlace del documento falló, la base no la ve: la memoria sí.
  const registradasMemRef = useRef<DocExtract[]>([])
  const depsRevision = { porClave: findDuplicateClave, parecida: findFacturaParecida }

  const precargar = (ex: DocExtract) => {
    if (ex.proveedor) { setSupplierName(ex.proveedor); setPickedSupplierId(null) }   // re-resolver por el nombre leído
    if (ex.concepto || ex.proveedor) setDescripcion(ex.concepto || ex.proveedor || '')
    if (ex.total != null) {
      if (ex.moneda === 'USD') { setMontoUSD(ex.total); setUsdMalo(false) }
      else { setMontoCRC(ex.total); setCrcMalo(false) }
    }
    if (ex.fecha) setFechaFactura(ex.fecha)
    setOpcionesFecha(ex.fecha_origen === 'ambigua' && ex.fecha_opciones ? ex.fecha_opciones : null)
    setClasePicked(null)   // que la sugerencia se recalcule sobre lo recién precargado
  }

  // Deja a la vista la factura `idx` de la foto, ya revisada (clave FE y parecida, en la base y en esta pasada). Si su
  // clave FE ya está cargada, no se precarga para registrar: solo «Saltear esta factura».
  const mostrarFactura = (base: Foto, idx: number, rev: DocRevisado<DocExtract> | null) => {
    const ex = base.docs[idx] ?? null
    const k = base.docs.length
    limpiarCampos()
    if (ex) precargar(ex)
    setPhoto({ ...base, idx, extracted: ex })
    setEsOtra(false)
    const enPasada = ex ? enEstaPasada(ex, registradasMemRef.current) : null
    if (rev?.claveRepetida || enPasada === 'clave') {
      setParecida(null)
      setPendiente('repetida')
      setAviso(rev?.claveRepetida
        ? `Factura ${idx + 1} de ${k}: ${mensajeBloqueo('clave', rev.claveRepetida, 'caja')} Tocá «Saltear esta factura».`
        : `Factura ${idx + 1} de ${k}: ${MSG_YA_EN_ESTA_CARGA}`)
    } else {
      setPendiente(null)
      setAviso(null)
      // D11: con la foto ya vista, toda factura ofrecida es duda (aunque falte el documento de referencia).
      const duda = base.parcial ? (base.dudas?.[idx] ?? { created_at: '' }) : null
      setParecida(rev?.parecida ? { texto: MSG_PARECIDA(fechaCortaCR(rev.parecida.created_at), String(ex?.numero_documento ?? '')) }
        : enPasada === 'parecida' ? { texto: MSG_PARECIDA_EN_ESTA_CARGA }
        : duda ? { texto: MSG_INDETERMINADA(fechaCortaCR(duda.created_at)) }
        : null)
    }
  }

  // Pasa a la factura `idx` de la misma foto: la revisa recién ahora (así ve la que se acaba de registrar).
  // Si no se puede verificar → no se precarga para registrar: «Reintentar» o «Saltear esta factura».
  // Si la cajera ya eligió «Salir» mientras se revisaba, no se pisa el resumen.
  const irAFactura = async (base: Foto, idx: number) => {
    setVerificando(true)
    try {
      const [rev] = await revisarDocumentos([base.docs[idx]], depsRevision)
      if (saliendoRef.current) return
      mostrarFactura(base, idx, rev ?? null)
    } catch (e) {
      if (saliendoRef.current) return
      mostrarFactura(base, idx, null)
      setParecida(null)
      setPendiente('error')
      setAviso(`Factura ${idx + 1} de ${base.docs.length}: ${e instanceof Error ? e.message : 'No se pudo verificar la factura.'}`)
    } finally {
      setVerificando(false)
    }
  }

  // Aviso y título de «listo» a partir de lo que pasó (lo usan `terminar` y «Reintentar enlace»).
  const avisoListo = (): { aviso: string | null; titulo: string } => {
    const post = postAvisosRef.current
    if (!varias) return { aviso: post.length ? post.join(' ') : null, titulo: '✓ El movimiento quedó registrado.' }
    const r = resumenVarias(photo?.docs.length ?? 0, hechasRef.current, salteadasRef.current, post)
    return { aviso: r?.aviso ?? null, titulo: r?.titulo ?? '✓ El movimiento quedó registrado.' }
  }

  // (5-dic, hallazgo 217) Reintenta enlazar las facturas cuyo enlace falló. Antes de crear, mira si el documento ya quedó
  // enlazado (la primera vez pudo entrar y fallar solo la respuesta): así nunca hay dos documentos para el mismo pago.
  // El pago no se toca. Si sigue fallando, el aviso queda (y dice que se avise al encargado).
  const reintentarEnlace = async () => {
    if (!photo || reenlazandoRef.current || !enlacesFallidosRef.current.length) return
    reenlazandoRef.current = true
    setReenlazando(true); setNotaEnlace(null)
    let siguenFallando = 0
    for (const f of [...enlacesFallidosRef.current]) {
      try {
        const ya = await getDocByMovement(f.movId)
        if (!ya) await createDocumentRow(photo.path, photo.sha, f.ex, createdBy, f.movId, 'procesado')
        enlacesFallidosRef.current = enlacesFallidosRef.current.filter(x => x !== f)
        postAvisosRef.current = postAvisosRef.current.filter(t => t !== f.texto)
      } catch {
        siguenFallando += 1
      }
    }
    setEnlacesPendientes(enlacesFallidosRef.current.length)
    const { aviso: av, titulo } = avisoListo()
    setAviso(av); setResumenListo(titulo)
    setNotaEnlace(siguenFallando ? `No se pudo enlazar todavía (${siguenFallando}). Reintentá con señal o avisá al encargado.`
      : '✓ Factura enlazada al pago.')
    reenlazandoRef.current = false
    setReenlazando(false)
  }

  // Fin del recorrido (o salida a medias). Sin nada que avisar → se cierra como siempre; si no → «listo» con el resumen.
  const terminar = (salida: boolean) => {
    saliendoRef.current = true
    const total = photo?.docs.length ?? 0
    const post = postAvisosRef.current
    if (!varias) {
      // (D12) Con alias aprendido, también queda en «listo» para que se vea la línea «✓ Guardado: …».
      if (post.length) setAviso(post.join(' '))
      if (post.length || notasAliasRef.current.length) { setResumenListo('✓ El movimiento quedó registrado.'); setVista('listo') }
      else onClose()
      return
    }
    const r = resumenVarias(total, hechasRef.current, salteadasRef.current, post)
    if (!r || (salida && hechasRef.current === 0)) { onClose(); return }   // nada registrado al salir → nada que avisar
    setAviso(r.aviso); setResumenListo(r.titulo); setPendiente(null); setConfirmarSalida(null); setVista('listo')
  }

  // (verificación #154, hallazgo 2) Mismo candado que «Confirmar»: un doble toque no saltea dos.
  const saltear = async () => {
    if (!photo || guardandoRef.current || salteadasIdxRef.current.has(photo.idx) || registradasRef.current.has(photo.idx)) return
    guardandoRef.current = true
    salteadasIdxRef.current.add(photo.idx)
    salteadasRef.current += 1
    try {
      if (photo.idx + 1 >= photo.docs.length) terminar(false)
      else await irAFactura(photo, photo.idx + 1)
    } finally {
      guardandoRef.current = false
    }
  }

  // Cancelar / tocar afuera: con varias facturas a medias, primero se pregunta (dentro del modal). Se puede preguntar
  // también mientras se revisa la próxima factura; solo no se corta mientras se crea el movimiento.
  const intentarCerrar = () => {
    if (creandoRef.current || reenlazandoRef.current) return
    if (vista === 'form' && varias && photo) {
      const quedan = photo.docs.length - hechasRef.current - salteadasRef.current
      if (quedan > 0) { setConfirmarSalida(quedan); return }
    }
    onClose()
  }

  // Reusa EXACTO el pipeline de la Bandeja: normalizar → (13-nov) ¿foto repetida? → subir → leer → (13-nov) ¿clave FE
  // repetida? ¿factura parecida? La extracción PRECARGA los campos (todo editable; RN-2: la IA no confirma). El doc se
  // enlaza recién al confirmar (con el id del movimiento).
  // Misma clave FE → BLOQUEA (decisión del dueño, sin excepción de rol). Misma foto: (D11 = B) si trae varias facturas
  // y faltan algunas, ofrece solo las que faltan; si están todas (o es de una sola factura) → BLOQUEA como siempre.
  const onPhoto = async (file: File) => {
    setPhotoBusy(true)
    setAviso(null)   // otra foto → el aviso anterior se va
    try {
      const { blob, filename } = await normalizeInvoiceImage(file)
      const shaFoto = await sha256File(blob)
      // Foto repetida (sha): se revisa UNA vez, acá. Las facturas de esta misma foto comparten sha y no se bloquean entre sí.
      const dupFoto = await findDuplicate(shaFoto, null)
      let base: Foto
      if (dupFoto) {
        const bloquear = () => setAviso(mensajeBloqueo('foto', dupFoto, 'caja'))
        // (D11 = B) Se vuelve a leer la foto YA subida (no se sube otra vez). Si no se puede leer o trae una sola
        // factura → el bloqueo de siempre (falla cerrada).
        if (!dupFoto.image_path) { bloquear(); return }
        const lect = await extractImageDetalle(dupFoto.image_path).catch(() => null)
        if (!lect || lect.fallo || lect.documentos.length < 2) { bloquear(); return }
        const previos = await findDocsPorSha(shaFoto)
        const cruce = cruzarConFoto(lect.documentos, previos)
        const faltan = lect.documentos.map((d, i) => ({ d, i })).filter(x => !cruce.registradas[x.i])
        // Todas reconocidas: el bloqueo de siempre; si alguna está en la Bandeja, el aviso lo dice (D11, punto 3).
        if (!faltan.length) { setAviso(mensajeBloqueo('foto', cruce.docBandeja ?? dupFoto, 'caja')); return }
        // (re-verificación) Las NO reconocidas son TODAS duda (cruce.dudas): puede que su pago exista sin documento
        // (enlace caído en la primera pasada). Nunca se confirman directo: «Es otra» o «Saltear».
        base = {
          path: dupFoto.image_path, sha: shaFoto, fallo: false, docs: faltan.map(x => x.d),
          parcial: { registradas: lect.documentos.length - faltan.length, total: lect.documentos.length, enBandeja: cruce.enBandeja },
          dudas: faltan.map(x => cruce.dudas[x.i]),
        }
      } else {
        const { path, sha } = await uploadImage(blob, filename)
        const { documentos, fallo } = await extractImageDetalle(path)
        base = { path, sha, fallo, docs: documentos }
      }
      // Recorrido nuevo: nada registrado todavía de esta foto.
      registradasRef.current = new Set(); salteadasIdxRef.current = new Set(); registradasMemRef.current = []
      hechasRef.current = 0; salteadasRef.current = 0; postAvisosRef.current = []; saliendoRef.current = false
      enlacesFallidosRef.current = []; setEnlacesPendientes(0); setNotaEnlace(null)
      notasAliasRef.current = []; setNotasAlias([])
      setHechas(0); setConfirmarSalida(null)
      // Revisión de la PRIMERA factura (clave FE y parecida); las siguientes se revisan al llegar a cada una.
      const [rev] = await revisarDocumentos(base.docs.slice(0, 1), depsRevision)
      // Una sola factura con clave FE repetida → BLOQUEA como siempre (no abre el formulario).
      if (base.docs.length < 2 && !base.parcial && rev?.claveRepetida) { setAviso(mensajeBloqueo('clave', rev.claveRepetida, 'caja')); return }
      mostrarFactura(base, 0, rev ?? null)
      // Flujo guiado: con la foto lista (leída o no), recién ahora se revela el formulario
      // completo (precarga + confirmación). Si falla (catch), la vista no cambia → el usuario
      // sigue en las dos opciones y puede sacar otra foto o ir a manual.
      setVista('form')
    } catch (e) {
      setAviso(e instanceof Error ? e.message : 'No se pudo leer la factura — probá otra foto o cargá a mano.')
    } finally {
      setPhotoBusy(false)
    }
  }
  const onPickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (f) onPhoto(f)
    e.target.value = ''   // permite re-sacar la misma foto
  }

  // Montos (20-nov, ex #73): misma regla que Nuevo movimiento y la API. Vacío, cero, no numérico o negativo no se
  // registra; apenas el cajero escribe algo, el aviso dice por qué (antes `Number(x) || 0` callaba lo no numérico).
  const validacionMonto = validarMovimiento(
    { tipo: clase === 'ingreso' ? 'ingreso' : 'egreso', crc: crcMalo ? Number.NaN : montoCRC, usd: usdMalo ? Number.NaN : montoUSD }, 'alta')
  const amountCRC = validacionMonto.ok ? validacionMonto.crc : 0
  const amountUSD = validacionMonto.ok ? validacionMonto.usd : 0
  const montoOk = validacionMonto.ok
  const avisoMonto = !validacionMonto.ok && (montoCRC !== '' || montoUSD !== '' || crcMalo || usdMalo) ? validacionMonto.error : null

  // Ingreso adicional: categoría + motivo completos (sino no se puede crear) y si el equivalente en
  // colones (crc + usd·tc) supera el umbral → hay que pedir autorización de gerencia antes de crear.
  const ingresoCompleto = ingresoCategoria !== '' && ingresoMotivo.trim() !== ''
  const ingresoSuperaUmbral = clase === 'ingreso' && amountCRC + amountUSD * tc > INGRESO_UMBRAL_CRC

  // Preview del destino, para que el cajero vea qué va a pasar antes de confirmar. (mig 230, PR 9) la mercadería ya
  // no genera la tarea de Revisión de inventario: el «Resultado» no la anuncia (cae revisionApagada230.test.ts si vuelve).
  const preview = clase === 'ingreso'
    ? 'Ingreso → entra a la Registradora'
    : `${PAGO_META[pago].caja} · ${PAGO_META[pago].status === 'pendiente' ? 'Pendiente (cuenta por pagar)' : 'Pagado'}`

  // ── Resolución de proveedor ────────────────────────────────
  // Lista total = proveedores del padre + los recién creados acá. El RESUELTO = el elegido/creado a mano
  // (pickedSupplierId) o, si no, el match EXACTO por nombre (matchSupplier/norm reusado, sin reimplementar).
  // (allSuppliers / autoMatch / pickedSupplier / resolvedSupplier se calculan arriba, antes de la sugerencia.)
  const nameTrimmed = supplierName.trim()
  const resolvedSupplierId = resolvedSupplier?.id ?? null
  const supplierUnknown = nameTrimmed.length > 0 && !resolvedSupplier
  // Parecidos (anti-duplicado): comparten substring o un token significativo (≥4) con lo tipeado/leído.
  const similares = useMemo(() => {
    if (!supplierUnknown) return []
    const q = norm(nameTrimmed)
    const qtok = new Set(q.split(/\s+/).filter(t => t.length >= 4))
    return allSuppliers.filter(s => s.is_active && (
      norm(s.name).includes(q) || q.includes(norm(s.name)) ||
      [...new Set(norm(s.name).split(/\s+/))].some(t => t.length >= 4 && qtok.has(t))
    )).slice(0, 6)
  }, [supplierUnknown, nameTrimmed, allSuppliers])

  // (D12) Si el nombre no reconocido es el que leyó la IA, se recuerda para guardarlo como alias al confirmar.
  const pickSupplier = (s: Supplier) => {
    const leidoIA = photo?.extracted?.proveedor?.trim() ?? ''
    setAliasLeido(supplierUnknown && leidoIA && claveProveedor(leidoIA) === claveProveedor(nameTrimmed) ? leidoIA : null)
    setPickedSupplierId(s.id); setSupplierName(s.name)
  }
  // (D12) Guarda el alias DESPUÉS del pago. Nunca tira error ni bloquea: si falla (red, permisos, demora), el pago
  // queda igual y no se muestra nada. Tope de 5 s para no dejar «Registrando…» colgado.
  const aprenderAlias = async (leido: string, destinoId: string) => {
    if (!puedeAprenderAlias(role)) return
    const d = decidirAlias(leido, destinoId, allSuppliers)
    if (!d.agregar) return
    const destino = allSuppliers.find(x => x.id === destinoId)
    try {
      const r = await Promise.race([
        guardarAliasProveedor(destinoId, d.alias),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5_000)),
      ])
      setAprendidos(prev => ({ ...prev, [destinoId]: [...(prev[destinoId] ?? []), d.alias] }))
      if (r === 'agregado') {
        const nota = msgAliasGuardado(d.alias, destino?.name ?? '')
        notasAliasRef.current = [...notasAliasRef.current, nota]
        setNotasAlias(notasAliasRef.current)
        onProveedoresCambiaron?.()
      }
    } catch { /* best-effort: el pago ya está; el alias se puede aprender la próxima vez */ }
  }
  const proveedorCreado = (p: ProveedorListo) => {
    setAltaSupAbierta(false)
    setAvisoAltaSup(p.aviso)
    if (p.supplier && !allSuppliers.some(x => x.id === p.supplierId)) {
      const sup = p.supplier
      setCreatedSuppliers(prev => [...prev, sup])
    }
    // un proveedor que ya existía con otro nombre (encontrado por cédula): el nombre leído se puede aprender como alias
    if (p.accion === 'creado') setAliasLeido(null)
    else {
      const leidoIA = photo?.extracted?.proveedor?.trim() ?? ''
      setAliasLeido(leidoIA && claveProveedor(leidoIA) === claveProveedor(nameTrimmed) ? leidoIA : null)
    }
    setPickedSupplierId(p.supplierId)
    setSupplierName(p.nombre)
  }
  const cedulaFoto = cedulaDeFoto(photo?.extracted)

  // (14-dic) Posible pago repetido: el aviso pide «Sí, es otro pago» o «Cancelar». No bloquea.
  const [repetidos, setRepetidos] = useState<CashMovement[] | null>(null)
  // Si cambia el proveedor o el monto con el aviso abierto, el aviso se cierra: «Confirmar» vuelve a evaluar con lo nuevo.
  const claveRepetido = `${resolvedSupplierId ?? ''}|${amountCRC}|${amountUSD}`
  const [claveAviso, setClaveAviso] = useState(claveRepetido)
  if (claveAviso !== claveRepetido) { setClaveAviso(claveRepetido); if (repetidos) setRepetidos(null) }
  // okIds: los pagos iguales que el cajero confirmó como distintos («Sí, es otro pago»).
  const confirmar = async (okIds?: string[]) => {
    if (!montoOk || saving || guardandoRef.current || verificando || pendiente) return
    // (#149) Índice de la factura de la foto que se registra. Si ya tiene movimiento, nunca se registra otra vez.
    const idx = photo?.idx ?? 0
    if (photo && registradasRef.current.has(idx)) return
    setAviso(null)
    if (parecida && !esOtra) return   // (13-nov) aviso de factura parecida: hay que confirmar «Es otra»
    // Ingreso adicional: sin categoría o sin motivo NO se crea (se elimina el default mudo).
    if (clase === 'ingreso' && !ingresoCompleto) return
    if (faltaElegirFecha) { setAviso('Elegí la fecha de la factura antes de registrar.'); return }   // (14-nov)
    if (clase !== 'ingreso' && resolvedSupplierId && !okIds) {
      const iguales = pagosIguales({ supplier_id: resolvedSupplierId, crc: amountCRC, usd: amountUSD, dia: openSession.session_date },
        movimientos, sessions)
      if (iguales.length > 0) { setRepetidos(iguales); return }
    }
    setRepetidos(null)
    guardandoRef.current = true
    creandoRef.current = true
    setSaving(true)

    // Umbral (Caja Diaria): un ingreso cuyo equivalente en colones supera ₡100.000 exige autorización
    // de gerencia ANTES de crear. owner/manager pasan solos; otros → modal de contraseña. Si cancela o
    // la contraseña no valida (!auth.ok) → no se crea nada. Patrón canónico de ManagerOverride.
    if (ingresoSuperaUmbral) {
      const auth = await requireManager()
      if (!auth.ok) { guardandoRef.current = false; creandoRef.current = false; setSaving(false); return }
    }

    // Paso 1 — crear el movimiento (plata). Si falla, NO se intenta el doc (no se duplica el movimiento).
    let mov: CashMovement
    try {
      if (clase === 'ingreso') {
        // Dirección de flujo = entrada. No lleva clasificación mercadería/operativa. La categoría
        // elegida + el motivo se persisten en description; subcategory se mantiene 'Ingreso adicional'.
        const description = `${ingresoCategoria} · ${ingresoMotivo.trim()}`
        mov = await createCashMovement({
          session_id:    openSession.id,
          created_by:    createdBy,
          movement_type: 'ingreso',
          amount_crc:    amountCRC,
          amount_usd:    amountUSD,
          currency:      'CRC',
          exchange_rate: tc,
          description,
          subcategory:   'Ingreso adicional',
          method:        'Efectivo',
          caja_origen:   'Registradora',
          shift:         tipShiftToCaja(openSession.shift_type),
        })
      } else {
        const baseDesc = descripcion.trim() || supplierName.trim() || claseLabel[clase]
        const description = fechaFactura ? `${baseDesc} · fact ${fechaFactura}` : baseDesc
        const { method, status, caja } = PAGO_META[pago]
        const esMercaderia = clase === 'mercaderia'
        mov = await createCashMovement({
          session_id:    openSession.id,
          created_by:    createdBy,
          movement_type: esMercaderia ? 'egreso_mercaderia' : 'egreso_operativo',
          amount_crc:    amountCRC,
          amount_usd:    amountUSD,
          currency:      'CRC',
          exchange_rate: tc,
          description,
          subcategory:   esMercaderia ? 'Proveedor mercadería' : 'Operativo',
          // Proveedor RESUELTO (matcheado / elegido / recién creado) → va en mercadería Y operativa para
          // que los movimientos agrupen/filtren por proveedor. No es campo de plata.
          supplier_id:   resolvedSupplierId,
          supplier_name: (resolvedSupplier?.name ?? supplierName.trim()) || undefined,
          method,
          caja_origen:   caja,
          status,
          // Operativa: la cuenta de gasto dispara el asiento operativo del trigger (aprobado + account_id).
          account_id:    esMercaderia ? null : (accountId || null),
          // Efectivo descuenta la caja física → necesita el turno; lo electrónico sale del Banco.
          shift:         pago === 'efectivo' ? tipShiftToCaja(openSession.shift_type) : undefined,
          // Clase EFECTIVA = la confirmada por el humano. suggested_* = snapshot de lo que propuso el
          // sistema (auditoría: qué sugirió vs qué eligió el humano).
          classification:           clase,
          suggested_classification: sugerencia.suggestion,
          suggested_confidence:     sugerencia.confidence,
        })
      }
    } catch (e) {
      setAviso(e instanceof Error ? e.message : 'No se pudo registrar el movimiento — reintentá.')
      guardandoRef.current = false
      creandoRef.current = false
      setSaving(false)
      return
    }
    // El movimiento YA está: este índice no se vuelve a registrar, y la factura queda en la memoria de esta pasada
    // (aunque después falle el enlace del documento).
    registradasRef.current.add(idx)
    // (14-dic, mig 266) Marca «es otro pago» con quién y cuándo. Sin la 266 o sin red no queda: el par sale en Pendientes.
    if (okIds && okIds.length > 0) void confirmarPagoRepetido(mov.id, okIds, 'Confirmado al cargar el pago')
    if (photo?.extracted) registradasMemRef.current.push(photo.extracted)
    hechasRef.current += 1
    setHechas(hechasRef.current)

    // Paso 2 — si hubo foto, enlazar la factura al movimiento recién creado (estado='procesado' → no entra
    // a la cola de la Bandeja). Best-effort: el movimiento ya está; si el enlace falla, la factura se puede
    // adjuntar después en Revisión (vía F4.3b) → NO se reintenta el movimiento (evita duplicar plata).
    // (#149) Cada factura de la foto: su PROPIO documento «procesado» enlazado a SU movimiento (mismo path/sha).
    if (photo) {
      let enlaceFallo = false
      try {
        await createDocumentRow(photo.path, photo.sha, photo.extracted, createdBy, mov.id, 'procesado')
      } catch {
        enlaceFallo = true
      }
      // (13-nov, verificación) Si el enlace falló, nunca «subí la foto a la Bandeja»: entraría como «nuevo» y el pago
      // ya hecho se podría pagar dos veces. El aviso se junta y se muestra al final (en «listo»).
      const avisoPost = mensajePostPago(enlaceFallo, 0)
      if (avisoPost) {
        const texto = varias ? `Factura ${idx + 1}: ${avisoPost}` : avisoPost
        postAvisosRef.current.push(texto)
        if (enlaceFallo) {
          enlacesFallidosRef.current.push({ movId: mov.id, ex: photo.extracted, texto })
          setEnlacesPendientes(enlacesFallidosRef.current.length)
        }
      }
    }
    onCreated(mov)
    creandoRef.current = false
    // Paso 3 (D12) — el movimiento ya está: si la cajera eligió un proveedor existente para un nombre leído que no se
    // reconocía, ese nombre queda como alias. Nunca cambia ni bloquea el pago (errores tragados, con tope de tiempo).
    if (aliasLeido && clase !== 'ingreso' && pickedSupplierId && resolvedSupplierId === pickedSupplierId) {
      await aprenderAlias(aliasLeido, pickedSupplierId)
    }
    setSaving(false)
    // (#149) Quedan facturas de esta foto → NO se cierra: pasa a la siguiente. El candado se suelta recién cuando la
    // siguiente quedó a la vista (y el índice registrado ya está en `registradas`).
    if (photo && varias && idx + 1 < photo.docs.length) {
      await irAFactura(photo, idx + 1)
      guardandoRef.current = false
      return
    }
    guardandoRef.current = false
    // (13-nov, caso B) Con aviso post-pago el modal queda en «listo» hasta «Cerrar» (sin formulario → no se paga dos veces).
    terminar(false)
  }

  const confPct = Math.round(sugerencia.confidence * 100)
  const confNivel = sugerencia.confidence >= 0.8 ? 'alta' : sugerencia.confidence >= 0.6 ? 'media' : 'baja'

  // Calidad de la LECTURA de la IA (≠ confianza de la clasificación). Informativo (RN-2): no bloquea.
  // Reusa cuadra() para el cruce ítems↔total (no se reimplementa el chequeo).
  const lectura = photo?.extracted ?? null
  const lecturaPct = lectura ? Math.round((lectura.confianza ?? 0) * 100) : 0
  const lecturaCuadra = lectura ? cuadra(lectura) : true
  // (5-dic) «Confianza baja» solo si la confianza es baja; con requiere_revision y confianza alta dice «Requiere revisión».
  const lecturaAlerta = avisoLectura(lectura)
  // (5-dic) Clave FE leída: formato (50 dígitos, 506) y que fecha, cédula y consecutivo coincidan con lo leído. No bloquea.
  // (ronda 2) Mientras la fecha siga la leída, la diferencia clave ↔ fecha impresa ya la dice el aviso de fecha
  // («La clave dice … y la factura dice …»): no se repite. Si la cajera cambia la fecha, ese aviso se va y sale acá.
  const claveAlerta = avisoClaveFE(lectura, { fechaYaAvisada: !!lectura?.aviso_fecha && fechaFactura === lectura.fecha })
  // Ítems leídos (read-only) para revisar antes de confirmar. El emparejamiento va en Revisión, no acá.
  const lineItems = lectura?.items ?? []
  const fmtMoney = (n: number) => (lectura?.moneda === 'USD' ? fd : fi)(n)

  return (
    <div className="cd-modal-overlay" onClick={intentarCerrar}>
      <div className="cd-modal" onClick={e => e.stopPropagation()} style={{ maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="cd-modal-title">➕ Agregar factura / movimiento</div>

        {/* (13-nov, caso B) Aviso dentro del modal, arriba: se ve sin scroll en el celular. */}
        {aviso && (
          <div ref={avisoRef} className="tips-error" role="alert" data-testid="aviso-asistente" style={{ margin: '0.6rem 0 0.4rem' }}>
            <span>⚠ {aviso}</span>
          </div>
        )}

        {/* Input de cámara SIEMPRE montado: lo disparan la opción grande de la pantalla inicial
            Y el botón "Cambiar foto" del form. Cancelar la cámara no emite change → no pasa nada. */}
        <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onPickPhoto} aria-label="Foto de la factura" />

        {vista === 'listo' ? (
          /* ── Pago registrado con aviso post-pago: solo el aviso (arriba) y «Cerrar». ── */
          <>
            <div className="cd-method-info ok" style={{ marginTop: '0.4rem' }}>{resumenListo}</div>
            {notaEnlace && <div role="status" data-testid="nota-enlace" style={{ fontSize: '0.72rem', marginTop: 6 }}>{notaEnlace}</div>}
            {notasAlias.map((n, i) => (
              <div key={i} data-testid="nota-alias" style={{ fontSize: '0.66rem', color: 'var(--c-musgo)', marginTop: 4 }}>{n}</div>
            ))}
            <div className="cd-modal-actions" style={{ marginTop: '1rem' }}>
              {enlacesPendientes > 0 && (
                <button className="tips-btn-ghost" onClick={() => void reintentarEnlace()} disabled={reenlazando}>
                  {reenlazando ? 'Enlazando…' : 'Reintentar enlace'}
                </button>
              )}
              <button className="cd-btn-green" onClick={onClose} disabled={reenlazando}>Cerrar</button>
            </div>
          </>
        ) : vista === 'opciones' ? (
          /* ── Pantalla inicial (flujo guiado): foto protagonista, manual secundario ── */
          <>
            <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.4rem 0 1rem' }}>
              ¿Cómo querés cargar el movimiento?
            </p>
            <button className="cd-btn-green" style={{ width: '100%', padding: '1.1rem 1rem', fontSize: '1rem', lineHeight: 1.35 }}
              disabled={photoBusy} onClick={() => fileRef.current?.click()}>
              {photoBusy ? '📷 Leyendo factura…' : (
                <>
                  📷 Sacar foto de la factura
                  <div style={{ fontSize: '0.68rem', fontWeight: 400, opacity: 0.85, marginTop: 4 }}>
                    La IA lee la factura y precarga los campos — recomendado
                  </div>
                </>
              )}
            </button>
            <button className="tips-btn-ghost" style={{ width: '100%', marginTop: '0.6rem', padding: '0.7rem 1rem' }}
              disabled={photoBusy} onClick={() => setVista('form')}>
              ✏️ Carga manual (sin foto)
            </button>
            <div className="cd-modal-actions" style={{ marginTop: '1rem' }}>
              <button className="tips-btn-ghost" onClick={onClose} disabled={photoBusy}>Cancelar</button>
            </div>
          </>
        ) : confirmarSalida !== null ? (
          /* ── (#149) Salir a medias de una foto con varias facturas: se confirma dentro del modal. ── */
          <>
            <div className="cd-method-info pend" role="alert" data-testid="confirmar-salida" style={{ marginTop: '0.6rem' }}>
              ⚠ {MSG_QUEDAN_SIN_CARGAR(confirmarSalida)}
            </div>
            <div className="cd-modal-actions" style={{ marginTop: '1rem' }}>
              <button className="tips-btn-ghost" onClick={() => setConfirmarSalida(null)}>Seguir cargando</button>
              <button className="cd-btn-green" onClick={() => { setConfirmarSalida(null); terminar(true) }}>Salir</button>
            </div>
          </>
        ) : varias && (pendiente || verificando) ? (
          /* ── (#149) Factura de la foto que no se puede registrar (repetida / sin verificar) o en revisión. ── */
          <>
            {photo && (
              <div className="cd-method-info" role="status" data-testid="varias-progreso" style={{ marginTop: '0.4rem' }}>
                {msgProgreso(photo.docs.length, photo.idx + 1, photo.parcial ?? null)}
              </div>
            )}
            {verificando ? (
              <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.6rem 0' }}>Revisando la próxima factura…</p>
            ) : (
              <div className="cd-modal-actions" style={{ marginTop: '1rem' }}>
                <button className="tips-btn-ghost" onClick={intentarCerrar}>Cancelar</button>
                {pendiente === 'error' && photo && (
                  <button className="tips-btn-ghost" onClick={() => void irAFactura(photo, photo.idx)}>Reintentar</button>
                )}
                <button className="cd-btn-green" onClick={() => void saltear()}>Saltear esta factura</button>
              </div>
            )}
          </>
        ) : (
        <>
        {/* (#149) Varias facturas en la foto: en cuál va la cajera. */}
        {varias && photo && (
          <div className="cd-method-info" role="status" data-testid="varias-progreso" style={{ marginTop: '0.4rem' }}>
            {msgProgreso(photo.docs.length, photo.idx + 1, photo.parcial ?? null)}
          </div>
        )}
        {/* (D12) Alias aprendido en una factura anterior de esta foto: línea discreta. */}
        {varias && notasAlias.map((n, i) => (
          <div key={i} data-testid="nota-alias" style={{ fontSize: '0.66rem', color: 'var(--c-musgo)', marginTop: 4 }}>{n}</div>
        ))}
        {/* ← Volver: descarta el borrador (no se creó nada) y regresa a las dos opciones. Con facturas de la foto ya
            registradas no se puede (se perderían las que faltan sin aviso): se sale con «Cancelar», que pregunta. */}
        <button type="button" className="tips-btn-ghost" onClick={volverAOpciones} disabled={saving || photoBusy || hechas > 0}
          style={{ padding: '2px 10px', fontSize: '0.72rem', marginTop: '0.3rem' }}>
          ← Volver
        </button>

        {/* ── 1. Captura — foto (opcional) + manual ── */}
        <div className="tips-field" style={{ marginTop: '0.5rem' }}>
          <button className="tips-btn-ghost" style={{ width: '100%' }} disabled={photoBusy || hechas > 0}
            onClick={() => fileRef.current?.click()}>
            {photoBusy ? '📷 Leyendo factura…' : photo ? '📷 Cambiar foto' : '📷 Sacar foto de la factura (la IA precarga)'}
          </button>
          {photo && photo.extracted && (
            <div style={{ fontSize: '0.66rem', marginTop: 3 }}>
              <div style={{ color: 'var(--c-musgo)' }}>
                ✓ Factura leída{photo.extracted.items?.length ? ` · ${photo.extracted.items.length} ítem(s)` : ''} · confianza {lecturaPct}% — revisá y corregí los campos antes de confirmar.
              </div>
              <div style={{ color: lecturaCuadra ? 'var(--c-musgo)' : 'var(--c-oro-texto)', marginTop: 2 }}>
                {lecturaCuadra ? '✓ los ítems cuadran con el total leído' : '⚠ los ítems no suman el total — puede faltar alguna línea, revisá'}
              </div>
              {lecturaAlerta && (
                <div className="cd-method-info pend" role="alert" data-testid="aviso-lectura" style={{ marginTop: 4 }}>
                  ⚠ {lecturaAlerta}
                </div>
              )}
              {claveAlerta && (
                <div className="cd-method-info pend" role="alert" data-testid="revisar-clave" style={{ marginTop: 4 }}>
                  ⚠ {claveAlerta} Compará la clave con la factura; podés registrar igual.
                </div>
              )}
            </div>
          )}
          {photo && !photo.extracted && (
            <div className="cd-method-info pend" role="alert" style={{ fontSize: '0.66rem', marginTop: 3 }}>
              {photo.fallo
                ? '⚠ No se pudo leer la factura (falló la lectura) — completá los campos a mano. La foto igual se enlaza al pago.'
                : '⚠ La IA no encontró una factura en la foto — completá los campos a mano. La foto igual se enlaza al pago.'}
            </div>
          )}
          {parecida && (
            <div className="cd-method-info pend" role="alert" style={{ fontSize: '0.66rem', marginTop: 4 }}>
              ⚠ {parecida.texto}{' '}
              {esOtra ? <strong>✓ Marcada como otra factura.</strong> : (
                <button type="button" className="tips-btn-ghost" style={{ padding: '1px 8px', fontSize: '0.66rem' }} onClick={() => setEsOtra(true)}>
                  Es otra
                </button>
              )}
              {/* (#149) Con varias facturas en la foto, la parecida también se puede saltear (p. ej. la misma leída dos veces). */}
              {varias && !esOtra && (
                <>{' '}<button type="button" className="tips-btn-ghost" style={{ padding: '1px 8px', fontSize: '0.66rem' }} onClick={() => void saltear()} disabled={saving}>
                  Saltear esta factura
                </button></>
              )}
            </div>
          )}
        </div>

        {/* ── 2. Clasificación advisory ── (orden T3-B decidido por el dueño: Foto → Clasificación →
            Proveedor → Montos → Descripción → Fecha. La sugerencia es un useMemo puro sobre
            descripción/proveedor/monto → se recalcula sola aunque esos campos estén más abajo.) */}
        <div className="tips-field" style={{ marginTop: '1rem' }}>
          <div className="tips-field-label">
            Clasificación — sugerido: <strong>{claseLabel[sugerencia.suggestion]}</strong> (confianza {confNivel} · {confPct}%)
          </div>
          <div className="cd-metodo-tabs" role="group" aria-label="Clasificación">
            {(['mercaderia', 'operativa', 'ingreso'] as Clase[]).map(c => (
              <div key={c}
                className={`cd-metodo-tab ${clase === c ? 'active' : ''}`}
                role="button" tabIndex={0} aria-pressed={clase === c}
                onClick={() => setClasePicked(c)}>
                {claseLabel[c]}{c === sugerencia.suggestion ? ' ✦' : ''}
              </div>
            ))}
          </div>
          <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)', marginTop: 4 }}>
            Es una sugerencia: confirmala o cambiala. Ingreso se elige a mano (no se deduce del texto).
          </div>
        </div>

        <div className="tips-field" style={{ marginTop: '0.5rem' }}>
          <div className="tips-field-label">Proveedor (opcional)</div>
          {/* En carga manual (sin foto) el foco arranca acá — primer input del orden T3-B.
              Llegando por foto, photo ya está seteado → sin autofocus (no roba scroll). */}
          <input type="text" className="tips-input-dark" style={{ width: '100%' }} aria-label="Proveedor"
            placeholder="Nombre del proveedor, si aplica" autoFocus={!photo}
            value={supplierName} onChange={e => { setSupplierName(e.target.value); setPickedSupplierId(null); setAliasLeido(null) }} />
          {resolvedSupplier && (
            <div style={{ fontSize: '0.66rem', color: 'var(--c-musgo)', marginTop: 3 }}>✓ Proveedor reconocido: {resolvedSupplier.name}</div>
          )}
          {supplierUnknown && (
            <div style={{ marginTop: 4 }}>
              <div className="cd-method-info pend" role="alert">
                ⚠ «{nameTrimmed}» no existe en el sistema — puede ser un error de lectura. Elegí uno existente o crealo.
              </div>
              {similares.length > 0 && (
                <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)', marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                  ¿Quisiste decir?
                  {similares.map(s => (
                    <button key={s.id} type="button" className="tips-btn-ghost" style={{ padding: '2px 8px', fontSize: '0.7rem' }}
                      onClick={() => pickSupplier(s)}>{s.name}</button>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                <select className="tips-input-dark" style={{ flex: 1, minWidth: 160 }} aria-label="Elegir proveedor existente"
                  value="" onChange={e => { const s = allSuppliers.find(x => x.id === e.target.value); if (s) pickSupplier(s) }}>
                  <option value="">— elegir proveedor existente —</option>
                  {allSuppliers.filter(s => s.is_active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" className="cd-btn-green" onClick={() => { setAvisoAltaSup(null); setAltaSupAbierta(true) }} disabled={altaSupAbierta}>
                  + Nuevo proveedor
                </button>
              </div>
              {altaSupAbierta && (
                <div style={{ marginTop: 6 }}>
                  <AltaProveedor rol={role} textoInicial={cedulaFoto || nameTrimmed} nombreSugerido={nameTrimmed}
                    onCancelar={() => setAltaSupAbierta(false)} onListo={proveedorCreado} />
                </div>
              )}
            </div>
          )}
          {avisoAltaSup && resolvedSupplier && (
            <div role="status" style={{ fontSize: '0.66rem', color: 'var(--c-musgo)', marginTop: 3 }}>{avisoAltaSup}</div>
          )}
        </div>

        <div className="cd-grid2" style={{ marginTop: '0.75rem' }}>
          <div className="tips-field">
            <div className="tips-field-label">Monto ₡ colones</div>
            <div className="cd-monto-wrap">
              <span className="cd-prefix">₡</span>
              <input type="number" className="cd-monto-input" aria-label="Monto colones" placeholder="0" min={0} step="any"
                value={montoCRC} onInput={e => setCrcMalo(e.currentTarget.validity.badInput)}
                onChange={e => setMontoCRC(e.target.value === '' ? '' : Number(e.target.value))} />
            </div>
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Monto $ dólares</div>
            <div className="cd-monto-wrap usd">
              <span className="cd-prefix">$</span>
              <input type="number" className="cd-monto-input" aria-label="Monto dólares" placeholder="0" min={0} step="any"
                value={montoUSD} onInput={e => setUsdMalo(e.currentTarget.validity.badInput)}
                onChange={e => setMontoUSD(e.target.value === '' ? '' : Number(e.target.value))} />
            </div>
          </div>
        </div>
        {avisoMonto && (
          <div className="cd-method-info pend" role="alert" style={{ marginTop: 4 }}>
            ⚠ {avisoMonto}
          </div>
        )}

        {clase === 'ingreso' ? (
          /* Ingreso adicional: categoría (obligatoria) + motivo (obligatorio) reemplazan la descripción
             libre. Ambos se guardan juntos en `description` al confirmar (subcategory queda 'Ingreso adicional'). */
          <>
            <div className="tips-field" style={{ marginTop: '0.75rem' }}>
              <div className="tips-field-label">Categoría del ingreso</div>
              <select className="tips-input-dark" style={{ width: '100%' }} aria-label="Categoría del ingreso"
                value={ingresoCategoria} onChange={e => setIngresoCategoria(e.target.value)}>
                <option value="">— elegí una categoría —</option>
                {INGRESO_CATEGORIAS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="tips-field" style={{ marginTop: '0.75rem' }}>
              <div className="tips-field-label">Motivo / nota</div>
              <input type="text" className="tips-input-dark" style={{ width: '100%' }} aria-label="Motivo del ingreso"
                placeholder="Por qué entra esta plata (obligatorio)"
                value={ingresoMotivo} onChange={e => setIngresoMotivo(e.target.value)} />
            </div>
          </>
        ) : (
          <div className="tips-field" style={{ marginTop: '0.75rem' }}>
            <div className="tips-field-label">Descripción / concepto</div>
            <input type="text" className="tips-input-dark" style={{ width: '100%' }} aria-label="Descripción"
              placeholder="Ej: pescado fresco, alquiler del local, ingreso por…"
              value={descripcion} onChange={e => setDescripcion(e.target.value)} />
          </div>
        )}

        <div className="tips-field" style={{ marginTop: '0.75rem' }}>
          <div className="tips-field-label">Fecha de la factura (opcional)</div>
          <input type="date" className="tips-input-dark" style={{ width: '100%' }} aria-label="Fecha de factura"
            value={fechaFactura} onChange={e => setFechaFactura(e.target.value)} />
          {dudaFecha && (
            <div role="group" aria-label="Elegí la fecha de la factura" data-testid="duda-fecha"
              style={{ fontSize: '0.74rem', color: '#a07030', marginTop: 4, fontWeight: 600 }}>
              ⚠️ No está clara la fecha: {preguntaFechaAmbigua(dudaFecha, todayCR())} Mirá el papel y elegí una.
              <div style={{ display: 'flex', gap: '0.4rem', marginTop: 4, flexWrap: 'wrap' }}>
                {dudaFecha.map(op => (
                  <button key={op} type="button" className="tips-btn-ghost" style={{ padding: '2px 10px', fontSize: '0.72rem' }}
                    onClick={() => setFechaFactura(op)}>
                    {fechaLarga(op, todayCR())}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!dudaFecha && avisoFecha && (
            <div role="status" style={{ fontSize: '0.72rem', color: '#a07030', marginTop: 3, fontWeight: 600 }}>⚠️ {avisoFecha}</div>
          )}
          <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)', marginTop: 3 }}>
            La fecha de registro es HOY (entra hoy a la caja), nunca la de la factura. La de la factura va a la descripción.
          </div>
        </div>

        {/* Preview READ-ONLY de los ítems leídos — revisión previa; el emparejamiento es en Revisión. */}
        {lineItems.length > 0 && (
          <div className="tips-field" style={{ marginTop: '0.75rem' }}>
            <div className="tips-field-label">Ítems leídos por la IA ({lineItems.length}) — revisá antes de confirmar</div>
            <div style={{ border: '1px solid var(--c-linea)', borderRadius: 4, overflow: 'hidden', fontSize: '0.7rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 44px 78px 82px', gap: 4, padding: '4px 8px', fontWeight: 700, color: 'var(--c-gris)', borderBottom: '1px solid var(--c-linea)' }}>
                <span>Descripción</span><span style={{ textAlign: 'right' }}>Cant.</span><span style={{ textAlign: 'right' }}>P. unit.</span><span style={{ textAlign: 'right' }}>Total</span>
              </div>
              {lineItems.map((it, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 44px 78px 82px', gap: 4, padding: '4px 8px', borderBottom: i < lineItems.length - 1 ? '1px solid var(--c-linea)' : 'none' }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.descripcion}>{it.descripcion}</span>
                  <span style={{ textAlign: 'right' }}>{it.cantidad ?? '—'}</span>
                  <span style={{ textAlign: 'right' }}>{it.precio_unitario != null ? fmtMoney(it.precio_unitario) : '—'}</span>
                  <span style={{ textAlign: 'right' }}>{it.total != null ? fmtMoney(it.total) : '—'}</span>
                </div>
              ))}
            </div>
            <div style={{ fontSize: '0.64rem', color: 'var(--c-gris)', marginTop: 3 }}>
              Solo lectura. El emparejamiento ítem↔ingrediente se hace en Revisión de inventario.
            </div>
          </div>
        )}

        {/* ── 3. Pago (matriz RN-3) ── */}
        {clase !== 'ingreso' ? (
          <>
            <div className="tips-field" style={{ marginTop: '1rem' }}>
              <div className="tips-field-label">Forma de pago</div>
              <select className="tips-input-dark" style={{ width: '100%' }} aria-label="Forma de pago"
                value={pago} onChange={e => setPago(e.target.value as Pago)}>
                {formas.map(f => (
                  <option key={f} value={f}>
                    {f === 'efectivo' ? 'Efectivo (caja del local)' : f === 'pendiente' ? 'Transferencia — Pendiente' : 'Transferencia — Pagado desde Banco'}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)', marginTop: 3 }}>{PAGO_META[pago].label}</div>
            </div>

            {clase === 'operativa' && (
              <div className="tips-field" style={{ marginTop: '0.75rem' }}>
                <div className="tips-field-label">Cuenta de gasto (P&L)</div>
                <select className="tips-input-dark" style={{ width: '100%' }} aria-label="Cuenta de gasto"
                  value={accountId} onChange={e => setAccountId(e.target.value)}>
                  <option value="">— sin cuenta (no postea asiento) —</option>
                  {cuentasGasto.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                {accountsError && (
                  <div className="cd-method-info pend" role="alert" style={{ marginTop: 4 }}>
                    ⚠ No se pudieron cargar las cuentas (red/sesión). El gasto se registra igual; reabrí el asistente con conexión para asignar la cuenta y postear el asiento.
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="cd-method-info" style={{ marginTop: '1rem' }}>
            Ingreso en efectivo → entra a la Registradora.
            {ingresoSuperaUmbral && <> Supera ₡100.000 → requiere <strong>autorización de gerencia</strong> al confirmar.</>}
          </div>
        )}

        <div className="tips-field" style={{ marginTop: '0.75rem' }}>
          <div className="tips-field-label">Resultado</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--c-tinta)' }}>{preview}{montoOk ? ` · ${fi(amountCRC)}` : ''}</div>
        </div>

        {faltaElegirFecha && (
          <div data-testid="falta-fecha" style={{ fontSize: '0.72rem', color: '#a07030', marginTop: '0.75rem', fontWeight: 600, textAlign: 'right' }}>
            Elegí la fecha de la factura.
          </div>
        )}
        {repetidos && repetidos.length > 0 && (
          <div role="alertdialog" aria-label="¿Es repetido?" className="pago-repetido-aviso"
            style={{ marginTop: '1rem', padding: '0.75rem', borderRadius: 8, border: '1px solid var(--c-laca)', background: 'rgba(200, 60, 40, 0.08)' }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>⚠ ¿Es repetido?</div>
            <div style={{ fontSize: '0.8rem', marginBottom: 6 }}>
              {repetidos.length === 1 ? 'Ya hay un pago igual hoy' : `Ya hay ${repetidos.length} pagos iguales hoy`} (mismo proveedor y monto):
            </div>
            <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.8rem' }}>
              {repetidos.map(m => (
                <li key={m.id} data-testid="pago-igual">
                  {horaCR(m.created_at)} · ref. «{m.description || 'sin referencia'}» · {m.created_by === createdBy ? 'cargado por vos' : 'cargado por otra persona'}
                  {m.status === 'pendiente' ? ' · pendiente' : ''}
                </li>
              ))}
            </ul>
            <div className="cd-modal-actions" style={{ marginTop: '0.6rem' }}>
              <button className="tips-btn-ghost" onClick={() => setRepetidos(null)}>Cancelar</button>
              <button className="cd-btn-green" disabled={saving}
                onClick={() => { const ids = repetidos.map(m => m.id); setRepetidos(null); void confirmar(ids) }}>Sí, es otro pago</button>
            </div>
          </div>
        )}
        <div className="cd-modal-actions" style={{ marginTop: '1rem' }}>
          <button className="tips-btn-ghost" onClick={intentarCerrar} disabled={saving}>Cancelar</button>
          <button className="cd-btn-green" onClick={() => void confirmar()} disabled={!!repetidos || !montoOk || (clase === 'ingreso' && !ingresoCompleto) || (!!parecida && !esOtra) || faltaElegirFecha || saving}>
            {saving ? 'Registrando…' : '✓ Confirmar y registrar'}
          </button>
        </div>
        </>
        )}
      </div>
    </div>
  )
}
