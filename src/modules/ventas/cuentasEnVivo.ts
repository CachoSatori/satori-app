// Ventas · En vivo (rediseño de usabilidad, dic-2026, PR 7) · las cuentas del día, en un solo lugar para todos sus bloques.
//
// NINGUNA MÉTRICA SE REIMPLEMENTA. El día del PoS llega armado como `DiaData` y pasa por las mismas funciones de siempre:
//   getDayStats  → venta neta/bruta, IVA, servicio, salón, delivery, pax
//   aggGeneral   → Prom/PAX, Prom/Plato, Prom/Bebida, Beb/PAX, ratio C/B, comidas, bebidas
//   aggSalonero  → la fila de cada mesero en el ranking · aggCajero → la línea de caja
// Este archivo es lo que hasta el PR 6 estaba adentro de `VentasEnVivo.tsx`, movido tal cual.
import { aggCajero, aggGeneral, aggSalonero, getDayStats } from './ventasUtils'
import { avisoHuerfanas, cobradoAlMomento, rotuloCajaAbierta } from './ventasEnVivoDatos'
import { ticketPromedioDe, ticketsDelDia, type SnapshotEnVivo } from './ventasEnVivoTypes'
import type { CajeroDay, DiasMap, Meta } from '../../shared/types/ventas'

/**
 * Sin metas cargadas no hay semáforo: `getMeta` devuelve 0 y `metaColor` devuelve cadena vacía.
 * Es el default explícito — la pestaña se dibuja igual aunque nadie le pase metas.
 */
export const META_VACIA: Meta = {
  restaurante: {}, margen: {}, salMetas: {},
  global: { promPax: 0, bebPax: 0, ratioCB: 0, ticketItem: 0, ventas: 0 },
}

/** Porcentaje de una parte sobre un total. Sin total no hay porcentaje, y se dice. */
export function porcentaje(parte: number, total: number): string {
  return total > 0 ? `${((parte / total) * 100).toFixed(1)}%` : '—'
}

export type DiaEnVivo = ReturnType<typeof cuentasDelDia>
export function cuentasDelDia(snap: SnapshotEnVivo) {
  const { dia, pm, porHora, turnos, ordenes, porTurno } = snap
  // `DiasMap` de una sola entrada: es todo lo que necesitan `aggGeneral`/`aggSalonero`.
  const dias: DiasMap = { [snap.fecha]: dia }
  const stats = getDayStats(dia)
  const gen   = aggGeneral([snap.fecha], dias, pm)

  // Meseros y caja se separan por la MARCA `esCajero`, no por el nombre: el login 111/222 y el
  // sistema salen marcados desde `armarDia`, así que ni compiten en el ranking ni se pierden.
  const entradas = Object.entries(dia.saloneros)
  const sals = entradas.filter(([, v]) => !(v as CajeroDay).esCajero).map(([k]) => k).sort()
  const cajs = entradas.filter(([,  v]) => (v as CajeroDay).esCajero).map(([k]) => k).sort()

  const salAggs = sals.map(nom => aggSalonero(nom, [snap.fecha], dias, pm))
  const cajAggs = cajs.map(nom => aggCajero(nom, [snap.fecha], dias))

  // Comidas y bebidas en plata, igual que las deriva «Hoy» a partir de `gen.prods`.
  const com = Object.entries(gen.prods).reduce((s, [n, v]) => s + (pm[n]?.tipo === 'comida' ? v.m : 0), 0)
  const beb = Object.entries(gen.prods).reduce((s, [n, v]) => s + (pm[n]?.tipo === 'bebida' ? v.m : 0), 0)
  const promPlato  = gen.iCom > 0 ? com / gen.iCom : 0
  const promBebida = gen.iBeb > 0 ? beb / gen.iBeb : 0

  // ── Fase B: lo cobrado AL MOMENTO (SPEC-pos-cuenta-al-pagarse §4) ──────────────────────────
  // En servicio, «Cobrado» = venta oficial (`getDayStats`, solo C, sin tocar) + las cuentas
  // cobradas con la caja todavía abierta (R de la jornada, `snap.cajaAbierta`). Con la jornada
  // cerrada, solo la oficial. «Abierto ≈» no entra nunca.
  const cobrado    = cobradoAlMomento(stats.ventaNeta, snap.cajaAbierta, snap.servicioEnCurso)
  const rotuloCaja = rotuloCajaAbierta(cobrado.cuentasCajaAbierta)
  const huerfanas  = avisoHuerfanas(snap.cajaAbierta?.huerfanas.cuentas ?? 0)
  // ── Las tres cifras que el modelo del xls no tiene ──
  // `porHora` es de lo cobrado (C + las R que cuentan), así que tickets y ticket promedio van
  // contra «Cobrado», no contra la oficial: si no, el promedio se hundiría con cada R.
  const tickets    = ticketsDelDia(porHora)
  const ticketProm = ticketPromedioDe(cobrado.total, tickets)
  // ── LOS TRES TICKET PROMEDIO, cada uno con su regla ────────────────────────────────────────
  // Son cifras DISTINTAS a propósito y por eso van con nombre. Antes había dos sin rótulo y
  // parecían la misma mal calculada:
  //   · restaurante → neto del día ENTERO ÷ tickets del día entero (incluye caja y sistema).
  //   · salón       → neto de los MESEROS ÷ órdenes de los meseros. Es el comparable del panel
  //                   de saloneros, cuyo general nunca tuvo un ticket promedio propio.
  //   · mesero      → su neto ÷ SUS órdenes (la fila del ranking).
  // Qué caja está abierta AHORA: el turno del lote que todavía no cerró. Sirve al encargado
  // más que cualquier badge de origen de datos.
  const turnoEnCurso = snap.servicioEnCurso
    ? porTurno?.find(t => t.turno !== null && t.tickets > 0)?.etiqueta ?? null
    : null

  const ordenesDe = (nombre: string): number => ordenes?.[nombre] ?? 0

  // ── SALONEROS POR TURNO ────────────────────────────────────────────────────────────────────
  // La misma partición que va a usar el dashboard por empleado: por turno + general. Cada turno
  // trae su `DiaData` completo (`snap.porTurno`, armado con el MISMO `armarDia`), así que acá se
  // corre `aggSalonero` igual que sobre el día entero — cambia el conjunto de tickets, no la
  // matemática. Así "trabajó en la tarde" se lee de que TIENE fila en ese turno.
  const saloneroPorTurno = (porTurno ?? [])
    .filter(t => t.turno !== null)
    .map(t => {
      const diasT: DiasMap = { [snap.fecha]: t.dia }
      const nombresT = Object.entries(t.dia.saloneros)
        .filter(([, v]) => !(v as CajeroDay).esCajero)
        .map(([k]) => k)
      const filas = nombresT
        .map(nom => {
          const a = aggSalonero(nom, [snap.fecha], diasT, t.pm)
          const ords = t.ordenes[nom] ?? 0
          return {
            nombre:     nom,
            total:      a.total,
            pax:        a.pax,
            ordenes:    ords,
            ticketProm: ords > 0 ? Math.round(a.total / ords) : 0,
            promPax:    a.promPax,
          }
        })
        .filter(f => f.total > 0 || f.ordenes > 0)
        .sort((a, b) => b.total - a.total)
      const netoMeseros = filas.reduce((acc, f) => acc + f.total, 0)
      return { turno: t.turno, etiqueta: t.etiqueta, filas, netoMeseros }
    })
    .filter(t => t.filas.length > 0)
  const ordenesSalon = sals.reduce((a, nom) => a + ordenesDe(nom), 0)
  const ticketPromSalon = ordenesSalon > 0 ? Math.round(gen.total / ordenesSalon) : 0

  // Todas las filas del panel: los turnos del mapa + las facturas sin caja conocida (solo si
  // hay alguna). Sumar una caja al mapa agrega su fila acá sola, sin tocar esta pantalla.
  const filasTurno = turnos
    ? [...turnos.turnos, ...(turnos.sinTurno.tickets > 0 ? [turnos.sinTurno] : [])]
    : []
  const netoTurnos    = filasTurno.reduce((a, t) => a + t.neto, 0)
  const ticketsTurno  = filasTurno.reduce((a, t) => a + t.tickets, 0)
  const paxTurno      = filasTurno.reduce((a, t) => a + t.pax, 0)

  return {
    dias, stats, gen, sals, salAggs, cajAggs, com, beb, promPlato, promBebida, cobrado, rotuloCaja, huerfanas, tickets, ticketProm,
    turnoEnCurso, saloneroPorTurno, ordenesSalon, ticketPromSalon, filasTurno, netoTurnos, ticketsTurno, paxTurno,
  }
}
