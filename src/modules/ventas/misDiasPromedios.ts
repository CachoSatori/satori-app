// ── Mi Rendimiento del personal: los días armados desde PROMEDIOS (mig 258) ─────────────────────────────────────
//
// Decisión del dueño (12-dic): el salonero no ve ni recibe su venta total. La base (`pos_mi_dias`) le manda por día
// solo promedios redondeados a ₡100, personas y unidades. Acá se arma con eso el MISMO `DiasMap` que usa la pantalla
// (un balde por día, a nombre de la persona), así todas las cuentas de Mi Rendimiento (venta por persona, ticket por
// ítem, prom/plato, bebidas/PAX, por día de semana, semanas, ICP) siguen siendo las mismas funciones de siempre.
//
// Los montos del balde son RECONSTRUIDOS (promedio × unidades o personas): sirven solo para volver a dividir y NUNCA
// se muestran al personal (la pantalla los oculta con `vistaPersonal`). Difieren del real por el redondeo (hasta ₡50
// por persona o por ítem y por día). Puro: sin I/O ni reloj.

import type { DiasMap, ProductMap, SaloneroDay } from '../../shared/types/ventas'
import type { MiDiaFila } from '../../shared/api/misDias'
import type { Employee } from '../../shared/types/database'
import { claveDeEmpleado, nombreDeCodigo, nombresDeEmpleados } from '../../shared/ndf/personasNdf'
import { CATEGORIA_FAMILIA, FAMILIA_BEBIDA } from './ventasEnVivoDatos'

export interface DiasPersonales { dias: DiasMap; pm: ProductMap }

/** Una fila de `pos_mi_dias` → el balde del día (la forma de `armarDia`). */
export function baldeDesdePromedios(f: MiDiaFila): SaloneroDay {
  const pax = f.pax, iCom = f.icom, iBeb = f.ibeb, items = iCom + iBeb
  const total = (f.total_item ?? 0) * items
  const salon = pax > 0 ? (f.salon_pax ?? 0) * pax : (f.salon_item ?? 0) * items
  const com = (f.plato ?? 0) * iCom
  const beb = (f.bebida ?? 0) * iBeb
  const delivery = total - salon
  return {
    pax, total, com, beb, iCom, iBeb,
    ...(delivery !== 0 ? { delivery } : {}),
    iva: 0, serv: 0,
    promPax:    pax  ? salon / pax : 0,
    promPlato:  iCom ? com / iCom  : 0,
    promBebida: iBeb ? beb / iBeb  : 0,
    ratioCB:    beb  ? com / beb   : 0,
    ratioU:     iBeb ? iCom / iBeb : 0,
    bebPax:     pax  ? iBeb / pax  : 0,
    prods:      f.prods.map(([nombre, q]) => [nombre, q, 0] as [string, number, number]),
  }
}

/** Las filas de `pos_mi_dias` → `DiasMap` con UN balde por día a nombre de `clave`, y el `pm` por familia. */
export function armarDiasPersonales(filas: readonly MiDiaFila[], clave: string): DiasPersonales {
  const dias: DiasMap = {}
  const pm: ProductMap = {}
  for (const f of filas) {
    dias[f.dia] = { fileName: `promedios ${f.dia}`, uploadedAt: f.dia, saloneros: { [clave]: baldeDesdePromedios(f) } }
    for (const [nombre, , familia] of f.prods) {
      if (pm[nombre]) continue
      const esBebida = familia === FAMILIA_BEBIDA
      pm[nombre] = {
        tipo: esBebida ? 'bebida' : 'comida',
        clasificacion: CATEGORIA_FAMILIA[familia ?? -1] ?? 'Otros', subclasificacion: '', multiplicador: 1, costo_unitario: 0,
        tipoDeFamilia: true,
      }
    }
  }
  return { dias, pm }
}

/**
 * «Ver como» del owner a alguien del personal: en los días del owner (todo el local), el balde de esa persona se
 * reemplaza por el armado con SUS promedios (lo mismo que recibe ella). Los demás baldes quedan: la pantalla los usa
 * para comparar con el local, como antes.
 */
export function reemplazarBalde(diasLocal: DiasMap, clave: string, personales: DiasMap): DiasMap {
  const out: DiasMap = {}
  for (const [dia, d] of Object.entries(diasLocal)) {
    const { [clave]: _fuera, ...resto } = d.saloneros
    void _fuera
    out[dia] = { ...d, saloneros: resto }
  }
  for (const [dia, d] of Object.entries(personales)) {
    const base = out[dia] ?? { fileName: d.fileName, uploadedAt: d.uploadedAt, saloneros: {} }
    out[dia] = { ...base, saloneros: { ...base.saloneros, ...d.saloneros } }
  }
  return out
}

/**
 * La clave (nombre) del balde de ventas de un empleado: la misma que después busca `MiRendimiento`
 * (`claveDeEmpleado`). `claves` = los nombres que ya hay en los datos (vacío para el personal).
 */
export function claveVistaPersonal(emp: Employee, claves: readonly string[]): string {
  const nombres = nombresDeEmpleados([emp])
  return claveDeEmpleado(emp, nombres, claves)
    ?? nombreDeCodigo(emp.pos_login, nombres)
    ?? (emp.pos_name?.trim() || emp.full_name)
}
