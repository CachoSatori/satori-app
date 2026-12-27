// Invariante I5 (SPEC flujo compras/stock, §2.7): inventario, cruce o saldos nunca cambian un pago.
// Guarda estática: ninguna migración con número ≥ 225 escribe en public.cash_movements (insert, update,
// delete, truncate o merge; con o sin esquema, en mayúsculas o minúsculas, también dentro de cuerpos
// de funciones y de SQL dinámico). Los comentarios SQL no cuentan.
// Si de verdad hace falta una excepción: va en LISTA_BLANCA con número, motivo y firma del dueño.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const MIGRACIONES = join(__dirname, 'migrations')
const FIXTURE = join(__dirname, 'fixtures', 'i5', 'escribe_cash_movements.sql')
const DESDE = 225

/** Excepciones para migraciones ≥ 225. Toda entrada necesita firma del dueño (fecha y PR en el motivo). */
const LISTA_BLANCA: Record<string, string> = {
  '238_caja_pago_foto_y_saldo_favor.sql':
    'Firma del dueño 8-dic-2026 (PR #486): solo redefine reemplazar_pago_caja y delete_movement_cascade de la 206 ' +
    'con las mismas dos escrituras a cash_movements, sin escrituras nuevas; delete_supplier_credit no escribe cash_movements.',
  '272_fe_servicio_genera_pendiente.sql':
    'Firma del dueño 16-dic-2026 (PR #561), texto de firma corregido el 21-dic (hallazgo 434): la FE de un proveedor de servicio marcado crea UNA ' +
    'transferencia pendiente (insert, idempotente por clave) y, si llega una NC, solo antepone «⚠ REVISAR» a la descripción de ' +
    'ESE pendiente mientras siga pendiente; no toca montos, estados ni ningún otro movimiento.',
  '289_cc_revisar_pendientes.sql':
    'Firma del dueño 20-dic-2026 por pop-up (excepción I5 explícita), spec servicios-cuenta-corriente fase 3 (PR #596): si la factura de un servicio se reclasifica ' +
    '(otra empresa, personal, otro local) o Hacienda la rechaza, SOLO antepone «⚠ REVISAR …» a la descripción del pendiente que ' +
    'creó la 272 para ESA factura (grupo fe_servicio_272), una vez y mientras siga pendiente; nunca monto, estado, fecha, cuenta ' +
    'ni otro movimiento. La nota de débito no crea movimiento (solo una fila de aviso en caja_pendiente_fe).',
  '318_propina_corregir_dia_cerrado.sql':
    'PENDIENTE de la Firma del dueño (PR #672): corregir un turno de propinas cerrado escribe en dos lugares: (1) amount_crc del pago de ESE turno, solo si está pendiente o su día de caja ' +
    'no tiene cierre completo; (2) con el día cerrado y solo si la plata se movió, UN movimiento nuevo «Ajuste de propinas». El pago de un día cerrado nunca se toca. No borra nada.',
  '325_propina_puesto_del_turno.sql':
    'PENDIENTE de la Firma del dueño (PR #692): vuelve a definir propina_turno_corregir de la 318 para revisar el puesto y los puntos de ESE turno, con las mismas dos ' +
    'escrituras a cash_movements y en las mismas ramas (la prueba de la 318 corre también sobre la 325). Ninguna escritura nueva. ' +
    'Su disparador sobre cash_movements (_propina_pago_turno_eliminado) no escribe: solo rechaza el pago de un turno de propinas eliminado.',
}
/** Lo que está firmado hoy. Sumar una excepción exige tocar esta lista también (y la firma en el PR). */
const FIRMADAS = ['238_caja_pago_foto_y_saldo_favor.sql', '272_fe_servicio_genera_pendiente.sql', '289_cc_revisar_pendientes.sql', '318_propina_corregir_dia_cerrado.sql', '325_propina_puesto_del_turno.sql']

/**
 * Migraciones anteriores a la 225 que ya escriben en cash_movements (inventario al 5-dic-2026).
 * No se escanean como violación (son caja/plata viva y ya están en prod); se listan para que el
 * inventario sea explícito y la prueba de abajo falle si cambia.
 */
const LEGADAS = ['038', '039', '043', '044', '053', '069', '071', '074', '200', '202', '206']

const ID = String.raw`(?:"?public"?\s*\.\s*)?"?cash_movements"?(?![\w$])`
const ESCRITURA = new RegExp(
  String.raw`\b(?:insert\s+into|delete\s+from(?:\s+only)?|update(?:\s+only)?|truncate(?:\s+table)?(?:\s+only)?|merge\s+into(?:\s+only)?)\s+` + ID,
  'i',
)

// Quita los comentarios de línea (guion doble) y de bloque; las cadenas no se tocan: el SQL dinámico cuenta.
export function sinComentarios(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
}

export function escribeCashMovements(sql: string): boolean {
  return ESCRITURA.test(sinComentarios(sql))
}

/**
 * 289 (excepción acotada): cada escritura a cash_movements tiene que ser EXACTAMENTE un update que solo asigna
 * `description`, filtra por SU movimiento (`m.id = v_mov`, primero), el pendiente (`m.status = 'pendiente'`), no repite el
 * aviso (`position(...) = 0`) y exige el grupo de la 272 de ESA factura (`g.cash_movement_id = m.id and g.comprobante_id =
 * p_comprobante` y `g.origen = 'fe_servicio_272'`), sin ningún `or`. Devuelve lo que no cumple (vacío = dentro de la excepción).
 */
export function escrituras289(sql: string): string[] {
  const limpio = sinComentarios(sql)
  const sentencias = limpio.split(';').filter(s => escribeCashMovements(s))
  return sentencias.filter(s => {
    const t = s.replace(/\s+/g, ' ').trim()
    const m = /^update public\.cash_movements m set (.*?) where (.*)$/i.exec(t)
    if (!m) return true
    const set = m[1]
    if (!/^description = /i.test(set) || /,\s*[a-z_]+\s*=/i.test(set.replace(/coalesce\([^)]*\)/gi, ''))) return true
    const w = m[2]
    // un «or» abre el filtro a otros movimientos: fuera de la excepción, esté donde esté
    if (/\bor\b/i.test(w)) return true
    return !(/^m\.id = v_mov and /i.test(w) && /m\.status = 'pendiente'/.test(w) && /position\(p_aviso in coalesce\(m\.description, ''\)\) = 0/.test(w)
             && /g\.cash_movement_id = m\.id and g\.comprobante_id = p_comprobante and /.test(w) && /g\.origen = 'fe_servicio_272'/.test(w))
  })
}

/**
 * 318 (excepción acotada): exactamente dos escrituras. El update asigna SOLO amount_crc, a SU pago por id, y vive en la rama
 * «pendiente o día abierto»; el insert vive en la rama «día cerrado». Devuelve lo que no cumple (vacío = dentro de la excepción).
 */
export function escrituras318(sql: string): string[] {
  const t = sinComentarios(sql).replace(/\s+/g, ' ')
  const malas = t.split(';').filter(s => escribeCashMovements(s)).map(s => s.slice(s.search(ESCRITURA)).trim())
    .filter(s => s !== 'update public.cash_movements set amount_crc = v_monto where id = v_pago' && !/^insert into public\.cash_movements \(/.test(s))
  const cuantas = (re: RegExp) => (t.match(re) ?? []).length
  if (cuantas(/update public\.cash_movements/gi) !== 1 || cuantas(/insert into public\.cash_movements/gi) !== 1) malas.push('cantidad de escrituras')
  const abierto = t.indexOf("if v_caso in ('pendiente', 'dia_abierto') then"), cerrado = t.indexOf("elsif v_caso = 'dia_cerrado' then")
  const upd = t.indexOf('update public.cash_movements'), ins = t.indexOf('insert into public.cash_movements')
  if (!(abierto > 0 && abierto < upd && upd < cerrado && cerrado < ins)) malas.push('fuera de su rama')
  return malas
}

function migraciones(): { version: number; texto: string; archivo: string }[] {
  return readdirSync(MIGRACIONES)
    .filter(f => /^\d+_.+\.sql$/.test(f))
    .map(f => ({ version: Number(f.split('_')[0]), texto: readFileSync(join(MIGRACIONES, f), 'utf8'), archivo: f }))
}

describe('I5 · el flujo de compras y stock no escribe cash_movements', () => {
  const migs = migraciones()

  it('ninguna migración ≥ 225 escribe en cash_movements (salvo la lista blanca)', () => {
    const infractoras = migs
      .filter(m => m.version >= DESDE && !(m.archivo in LISTA_BLANCA) && escribeCashMovements(m.texto))
      .map(m => m.archivo)
    expect(infractoras).toEqual([])
  })

  it('la lista blanca solo tiene las excepciones firmadas por el dueño', () => {
    expect(Object.keys(LISTA_BLANCA).sort()).toEqual([...FIRMADAS].sort())
    for (const [archivo, motivo] of Object.entries(LISTA_BLANCA)) expect(motivo, archivo).toMatch(/Firma del dueño .*\(PR #\d+\)/)
  })

  it('la excepción cubre solo lo firmado: cada migración de la lista blanca existe y escribe cash_movements', () => {
    for (const archivo of Object.keys(LISTA_BLANCA)) {
      const m = migs.find(x => x.archivo === archivo)
      expect(m, archivo).toBeDefined()
      expect(escribeCashMovements(m!.texto), archivo).toBe(true)
    }
  })

  it('la excepción de la 289 es SOLO la descripción del pendiente de la 272, si sigue pendiente, una vez (muerde)', () => {
    expect(escrituras289(migs.find(m => m.archivo === '289_cc_revisar_pendientes.sql')!.texto)).toEqual([])
    // variantes que la excepción NO cubre: cada una se marca
    const base = "update public.cash_movements m set description = p_aviso || ' · ' || coalesce(m.description, '') " +
      "where m.id = v_mov and m.status = 'pendiente' and position(p_aviso in coalesce(m.description, '')) = 0 " +
      "and exists (select 1 from public.fe_pago_grupos g where g.cash_movement_id = m.id and g.comprobante_id = p_comprobante and g.origen = 'fe_servicio_272');"
    expect(escrituras289(base)).toEqual([])
    for (const [que, sql] of [
      ['cambia el monto', base.replace('set description', 'set amount_crc = 0, description')],
      ['cambia el estado', base.replace('set description', "set status = 'rechazado', description")],
      ['no exige que siga pendiente', base.replace(" and m.status = 'pendiente'", '')],
      ['no exige el grupo de la 272', base.replace(" and g.origen = 'fe_servicio_272'", '')],
      ['no exige que el grupo sea de ESTA factura', base.replace(' and g.comprobante_id = p_comprobante', '')],
      ['no filtra por su movimiento', base.replace('where m.id = v_mov and ', 'where ')],
      ['su movimiento solo de adorno (otro id)', base.replace('m.id = v_mov', 'm.id = m.id')],
      ['abre el filtro con un or', base.replace(" and m.status = 'pendiente'", " and m.status = 'pendiente' or true")],
      ['or escondido en el exists', base.replace(' and g.comprobante_id = p_comprobante', ' or g.comprobante_id = p_comprobante')],
      ['sin idempotencia', base.replace(" and position(p_aviso in coalesce(m.description, '')) = 0", '')],
      ['inserta un movimiento', base + ' insert into public.cash_movements (id) values (gen_random_uuid());'],
      ['borra un movimiento', base + ' delete from public.cash_movements where id = v_mov;'],
    ] as const) expect(escrituras289(sql).length, que).toBeGreaterThan(0)
  })

  it.each(['318_propina_corregir_dia_cerrado.sql', '325_propina_puesto_del_turno.sql'])('la excepción de la %s es SOLO el monto de su pago si el día no cerró, y un movimiento nuevo si cerró (muerde)', archivo => {
    const real = migs.find(m => m.archivo === archivo)!.texto
    expect(escrituras318(real)).toEqual([])
    const upd = 'update public.cash_movements set amount_crc = v_monto where id = v_pago;'
    expect(real).toContain(upd)
    for (const [que, sql] of [
      ['cambia también el estado', real.replace(upd, upd.replace('v_monto', "v_monto, status = 'aprobado'"))],
      ['sin filtrar por su pago', real.replace(upd, 'update public.cash_movements set amount_crc = v_monto;')],
      ['pisa el pago del día cerrado', real.replace("if v_caso in ('pendiente', 'dia_abierto') then", "if v_caso in ('pendiente', 'dia_abierto', 'dia_cerrado') then")],
      ['un segundo movimiento', real + ' insert into public.cash_movements (id) values (gen_random_uuid());'],
      ['borra un movimiento', real + ' delete from public.cash_movements where id = v_pago;'],
    ] as const) expect(escrituras318(sql).length, que).toBeGreaterThan(0)
  })

  it('el inventario de legadas (< 225) es exacto', () => {
    const reales = migs
      .filter(m => m.version < DESDE && escribeCashMovements(m.texto))
      .map(m => m.archivo.split('_')[0])
      .sort()
    expect(reales).toEqual([...LEGADAS].sort())
  })

  it('muerde: el fixture con «update public.cash_movements» se marca', () => {
    expect(escribeCashMovements(readFileSync(FIXTURE, 'utf8'))).toBe(true)
  })

  it('muerde: variantes (mayúsculas, sin esquema, comillas, delete, insert, truncate, EXECUTE)', () => {
    for (const sql of [
      'UPDATE PUBLIC.CASH_MOVEMENTS SET x = 1;',
      'update cash_movements set x = 1;',
      'update\n  public . cash_movements\n set x=1',
      'delete from public.cash_movements where true;',
      'INSERT INTO "public"."cash_movements" (a) values (1);',
      'insert into cash_movements select 1;',
      'truncate table public.cash_movements;',
      "execute 'update public.cash_movements set x = 1';",
      'with q as (update only public.cash_movements set x = 1 returning 1) select * from q;',
    ]) expect(escribeCashMovements(sql), sql).toBe(true)
  })

  it('no da falsos positivos: lecturas, triggers, otras tablas y comentarios', () => {
    for (const sql of [
      'select * from public.cash_movements;',
      'create trigger t after insert or update on public.cash_movements for each row execute function f();',
      'update public.cash_movements_audit set x = 1;',
      'insert into public.inv_movimientos (a) values (1);',
      'select 1 for update of cash_movements;',
      '-- update public.cash_movements set x = 1',
      '/* delete from public.cash_movements */ select 1;',
    ]) expect(escribeCashMovements(sql), sql).toBe(false)
  })
})
