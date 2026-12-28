// Una base de compras FICTICIA, con la forma cruda en que contesta cada función y un volumen parecido al de prod (informe de usabilidad del
// 27-dic: 440 productos, 93 facturas sin foto, 48 con su pago, 24 de un proveedor marcado). Sirve para que las pantallas viejas y las
// nuevas lean EXACTAMENTE lo mismo, y para contar lecturas. Nombres, cédulas y montos inventados.
import { llave, unidadLlave } from '../../shared/fe/sugerencias'
import { dateCR, todayCR } from '../../shared/utils'

export const LOCAL = 'local-a'
type Fila = Record<string, unknown>
export interface Base { rpc: Record<string, unknown>; tablas: Record<string, Fila[]> }
const DIA = 86_400_000
const hace = (d: number) => dateCR(new Date(Date.now() - d * DIA).toISOString())
const rango = (n: number) => Array.from({ length: n }, (_, i) => i)
const ced = (i: number) => String(310100000000 + i)
const prov = (i: number) => `Proveedor ficticio ${i}`

export function baseFicticia(rol: string, { avisosManager = true }: { avisosManager?: boolean } = {}): Base {
  const hoy = todayCR()
  const productos = rango(440).map(i => ({ id: `p${i}`, location_id: LOCAL, nombre: `Producto ficticio ${i}`, unidad: i % 3 ? 'ud' : 'botella', area: i % 2 ? 'cocina' : 'barra',
    categoria: i % 2 ? 'alimentos' : 'licores', cuenta_pl: 'alimentos' }))
  const cuentas = [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: null }, { id: 'servicios', nombre: 'Servicios', tipo: 'gasto_operativo', finance_account_id: null }]
  // ── líneas nuevas: 12 facturas de 5 líneas, todas sin asociar (60) ──
  const facturas = rango(12).map(i => ({ id: `fl${i}`, clave: `clave-ficticia-${i}`, location_id: LOCAL, tipo: 'factura', fecha_emision: `${hace(2 + i)}T18:00:00Z`, emisor_cedula: ced(i),
    emisor_nombre: prov(i), emisor_nombre_comercial: null, consecutivo: `0010000101${String(i).padStart(10, '0')}`, moneda: 'CRC', tipo_cambio: 1, total_venta_neta: 5000, total_descuentos: 0,
    total_impuesto: 650, total_comprobante: 5650, recibido_en: `${hace(2 + i)}T19:00:00Z` }))
  const lineas = facturas.flatMap((f, i) => rango(5).map(j => ({ comprobante_id: f.id, numero_linea: j + 1, cabys: `21${String(i * 5 + j).padStart(11, '0')}`, codigo_comercial: `COD-${i}-${j}`,
    detalle: `Artículo ficticio ${i * 5 + j}`, cantidad: 1, unidad: 'Unid', unidad_comercial: null, precio_unitario: 1000, monto_total: 1000, descuento: 0, subtotal: 1000,
    impuesto_tarifa: 13, impuesto_monto: 130, total_linea: 1130 })))
  const grupos = lineas.map(l => {
    const f = facturas.find(x => x.id === l.comprobante_id)!
    return { location_id: LOCAL, proveedor: f.emisor_cedula, emisor_nombre: f.emisor_nombre, llave: llave(l.codigo_comercial, l.cabys, l.detalle, unidadLlave(l.unidad, l.unidad_comercial)), codigo: l.codigo_comercial, cabys: l.cabys,
      detalle: l.detalle, unidad: 'unid', cantidad: 1, costo_linea: 1000, moneda: 'CRC', tipo_cambio: 1, lineas: 1, ultima_fecha: f.fecha_emision.slice(0, 10), antecedentes: [], unidad_fe: 'Unid' }
  })
  const foto = (i: number, dias: number) => ({ location_id: LOCAL, document_id: `foto${i}`, indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: prov(70), supplier_id: 's70', proveedor_ficha: prov(70),
    fecha: hace(dias), moneda: 'CRC', descripcion: `Verdura ficticia ${i}`, codigo: null, unidad: 'kg', cantidad: 1, precio_unitario: 900, total: 900 })
  const aConfirmar = rango(3).map(i => ({ id: `mc${i}`, estado: 'a_confirmar', location_id: LOCAL, producto_id: `p${i}`, producto: `Producto ficticio ${i}`, unidad: 'ud', fecha: hace(4),
    proveedor_nombre: prov(i), origen: 'fe', cantidad: 1, cantidad_original: 1, unidad_original: 'Unid', factor: 1, costo_crc: 9000, ultimo_crc: 1000, motivo: null }))
  const cola = { hoy, rol, grupos, historico: [], fotos: [...rango(7).map(i => foto(i, 5 + i)), ...rango(2).map(i => foto(20 + i, 80))], reglas_foto: [], reglas_foto_avisos: [], a_confirmar: aConfirmar,
    sin_cantidad: [], sin_fecha: [], costo_cero: [], gastos_emisor: [], productos, cuentas,
    servicios_producto: [{ location_id: LOCAL, proveedor: ced(1), emisor_nombre: prov(1), producto_id: 'p1', producto: 'Producto ficticio 1', lineas: 1, regla_id: 'r1', regla_codigo: 'X1', regla_unidad: 'sp' }] }
  const costos = { hoy, productos: productos.map((p, i) => ({ ...p, activo: true, costo_manual: null, ultimo: 1000, ultimo_fecha: hace(4), ultimo_proveedor: prov(1), promedio_90: 1000, compras_90: 3,
    cantidad_30d: 5, referencia: i < 9 ? null : 1000, fuente: i < 9 ? null : 'promedio_90', sin_precio: i < 9 })) }
  const avisos = rango(18).map(i => ({ movimiento_id: `ma${i}`, location_id: LOCAL, producto_id: `p${i}`, producto: `Producto ficticio ${i}`, unidad: 'ud', proveedor: ced(i), proveedor_nombre: prov(i),
    fecha: hace(3), antes: 1000, despues: i < 6 ? 1300 : 1100, pct: i < 6 ? 30 : 10, sentido: 'suba', cantidad_30d: 10, impacto_mensual: i < 6 ? 9000 : 1000 }))
  const contenido = { hoy, rol, faltan: 40, productos: productos.slice(0, 40).map(p => ({ ...p, monto_30d: 1000, lineas: [] })) }

  // ── el cruce: 290 facturas ──
  const fe = (id: string, i: number, estado: string, dias: number, o: Fila = {}) => ({ id, consecutivo: String(1000 + i).padStart(20, '0'), tipo: 'factura', location_id: LOCAL, location_original: LOCAL,
    clase: 'normal', emisor_cedula: ced(i), emisor_nombre: prov(i), supplier_id: `s${i}`, fecha_emision: hace(dias), moneda: 'CRC', total: 8000 + i, esperado: 8000 + i, margen: 100, estado,
    notas: [], candidatos: [], ...o })
  const candidato = (id: string, dias: number) => ({ document_id: id, indice: 0, total: 8000, fecha: hace(dias), diferencia: 0 })
  const comprobantes = [
    ...rango(21).map(i => fe(`sf${i}`, i % 9, 'fe_sin_recepcion', 31 + i)),                                          // sin foto ni pago
    ...rango(24).map(i => fe(`sp${i}`, 50, 'fe_sin_recepcion', 31 + i)),                                             // del proveedor marcado (308)
    ...rango(48).map(i => fe(`cp${i}`, 10 + (i % 9), 'fe_sin_recepcion', 31 + i, { pago_movimiento: `mv${i}`, pago_estado: 'aprobado', pago_via: 'grupo' })),
    ...rango(23).map(i => fe(`ee${i}`, 20 + (i % 9), 'espera_recepcion', 3 + i)),
    ...rango(4).map(i => fe(`pr${i}`, 30 + i, 'para_revisar', 6, { motivo: '2 recepciones posibles: elegí cuál', candidatos: [candidato(`d${i}a`, 6), candidato(`d${i}b`, 5)] })),
    ...rango(2).map(i => fe(`ex${i}`, 34 + i, 'exacta_por_confirmar', 6, { candidatos: [{ ...candidato(`e${i}`, 6), exacta: true }] })),
    fe('md0', 36, 'montos_distintos', 7, { total_recepcion: 7000, diferencia: 1036 }),
    fe('nc0', 37, 'nota_sin_factura', 7, { tipo: 'nota_credito', nc_vinculo: 'sin_factura' }),
    ...rango(166).map(i => fe(`ok${i}`, 40 + (i % 9), 'conciliada', 1 + (i % 100), { metodo: 'clave' })),
  ]
  const recepciones = rango(11).map(i => ({ document_id: `rf${i}`, indice: 0, movimiento: null, location_id: LOCAL, supplier_id: `s${60 + i}`, proveedor: prov(60 + i), fecha: hace(20 + i), total: 1300,
    moneda: 'CRC', estado: 'falta_fe_vencida', dias: 20 + i, dias_limite: 15 }))
  const cruce = { hoy, rol, cruce_exacta_auto: false, avisos_locales: rol !== 'manager' ? ['*'] : avisosManager ? [LOCAL] : [], comprobantes, recepciones }
  const servicio = (i: number, estado: string) => ({ location_id: LOCAL, cedula: ced(80 + i), emisor_nombre: `Servicio ficticio ${i}`, estado, decision_id: estado === 'confirmado' ? `ds${i}` : null, pago: null,
    cuenta: null, facturas: 3, mixtas: 0, lineas: 3, posteriores_al_corte: 1, divisiones: ['69'], cuenta_sugerida: 'servicios', otro_local: [] })
  return {
    rpc: {
      inv_compras_sincronizar: { resultado: 'ok' }, inv_foto_reglas_aplicar: { lineas: 0 }, inv_cola: cola, inv_costos: costos, inv_avisos_precio: { avisos }, inv_contenido_pendientes: contenido,
      fe_corte_historico: '2026-11-01T06:00:00+00:00',
      fe_pago_exactas_unir: { cruce, pares: [], grupos_app: [], soltadas: [] }, fe_servicios: { rol, emisores: [servicio(0, 'por_confirmar'), servicio(1, 'por_confirmar'), servicio(2, 'confirmado')] },
      fe_servicio_pago_candidatos: { rol, unidos: [], facturas: [{ id: 'sv0', location_id: LOCAL, emisor_nombre: 'Servicio ficticio 2', consecutivo: '00000000000000000077', fecha_emision: hace(9),
        moneda: 'CRC', total: 5000, esperado: 5000, candidatos: [{ movimiento: 'mx1', fecha: hace(8), monto: 5000, diferencia: 0, dias: 1 }] }] },
      fe_ingesta_resumen: { latidos: [['cuenta-ficticia', new Date().toISOString()]], dias: [[hoy, 6, 1, 0, 0, 0, 0]], revisar: [], errores: [], ultima: new Date().toISOString() },
      inv_conteo_cierres_pendientes: [{ local: LOCAL, local_nombre: 'Local A', area: 'barra', fecha: hace(1), que: 'sin_cerrar' }, { local: LOCAL, local_nombre: 'Local A', area: 'cocina', fecha: hace(1), que: 'correo' }],
      mis_locales_estricto: [LOCAL],
      inv_que_pedir: { hoy, semanas: 6, proveedores: rango(5).map(i => ({ supplier_id: `s${i}`, nombre: prov(i), activado: true, dias: [1], demora: 1, pide: i < 3 ? hoy : hace(-2), llega: hace(-3), productos: 4, facturas: 6 })) },
      fe_sin_receptor: { rol, emisores: [], cuentas: [], locales: [] }, cc_proveedores_saldos: { proveedores: [] }, cc_servicios: {}, fe_emisores_sin_destino: [], fe_emisores_no_proveedor: [],
    },
    tablas: {
      locations: [{ id: LOCAL, name: 'Local A', is_active: true, correo_base: null }],
      suppliers: rango(90).map(i => ({ id: `s${i}`, name: prov(i), cedula: ced(i), is_active: true })),
      proveedor_sin_factura_fisica: [{ supplier_id: 's50', dias: 30, vigente: true, activo: true }],
      pl_cuentas: cuentas.map((c, orden) => ({ ...c, activo: true, orden })),
      cash_movements: [], fe_pago_grupos: [], proveedor_compras_config: [], fe_emisor_proveedor: [], compras_avisos_local: [], inv_linea_producto: [], fe_linea_cuenta: [], fe_emisor_servicio: [],
      fe_comprobantes_pl: facturas, fe_comprobantes: facturas, fe_lineas: lineas,
    },
  }
}

/** Un cliente que contesta con esa base. `leidas`: cada pedido, en orden. `falla`: lo que hoy no anda (función o tabla). */
export function clienteFicticio(estado: { base: Base; falla: Set<string>; leidas: string[] }) {
  const contesta = (que: string, data: () => unknown) => {
    estado.leidas.push(que)
    return estado.falla.has(que) ? { data: null, error: { code: 'XX000', message: 'falla de prueba' } } : { data: data(), error: null }
  }
  return {
    rpc: async (fn: string) => contesta(fn, () => estado.base.rpc[fn] ?? null),
    from(tabla: string) {
      const filtros: ((f: Fila) => boolean)[] = []
      let corte: [number, number] | null = null
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'order', 'or', 'gte', 'lte', 'is', 'neq', 'not', 'limit', 'ilike']) q[m] = () => q
      q.eq = (k: string, v: unknown) => { filtros.push(f => !(k in f) || f[k] === v); return q }
      q.in = (k: string, vs: unknown[]) => { filtros.push(f => !(k in f) || vs.includes(f[k])); return q }
      q.range = (a: number, b: number) => { corte = [a, b + 1]; return q }
      q.then = (ok: (r: unknown) => unknown, mal: (e: unknown) => unknown) => Promise.resolve(contesta(tabla, () => {
        const filas = (estado.base.tablas[tabla] ?? []).filter(f => filtros.every(x => x(f)))
        return corte ? filas.slice(...corte) : filas
      })).then(ok, mal)
      return q
    },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }), removeChannel: () => undefined,
  }
}
