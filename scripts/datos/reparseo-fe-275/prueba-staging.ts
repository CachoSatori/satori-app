// Reparseo 275 · arma la prueba SQL para STAGING (hwiatgic…) con FE FICTICIAS insertadas dentro de la transacción.
//   node --experimental-strip-types scripts/datos/reparseo-fe-275/prueba-staging.ts <variante> <ledger-staging> [commit]
// Variantes:
//   ok      A vacía → se llena (normalizada); B ya llena → NO se pisa; repetir = idempotente; caja sin cambios.
//   pisa    MUTACIÓN: además de la función, un update que pisa la FE ya llena → tiene que caer GUARDA_UNIVERSO.
//   sha     la fila de datos trae otro sha (XML cambió) → tiene que caer GUARDA_DATOS.
//   ledger  ledger esperado incorrecto → tiene que caer GUARDA_LEDGER.
// Por defecto termina en rollback (ensayo descartado). Con «commit» (solo `ok`) deja las FE ficticias en staging para
// probar la vuelta atrás de verdad; se borran después con limpieza-staging (las claves ficticias empiezan con 999).
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { armar, bloqueDatos, lit } from './reparseo.ts'

const AQUI = dirname(fileURLToPath(import.meta.url))
export const CLAVE_A = '999' + '0'.repeat(46) + '1'
export const CLAVE_B = '999' + '0'.repeat(46) + '2'
const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

export function pruebaStaging(variante: string, ledger: string, fin: 'commit' | 'rollback' = 'rollback'): string {
  let plantilla = readFileSync(join(AQUI, 'aplicar.sql'), 'utf8')
  plantilla = plantilla.replace("LEDGER_ESPERADO constant text := '286'",
    `LEDGER_ESPERADO constant text := ${lit(variante === 'ledger' ? '1' : ledger)}`)
  if (variante === 'pisa') {
    plantilla = plantilla.replace(
      'select public.fe_receptor_completar(d.clave, d.sha, d.nombre) as r from _rp275 d order by d.clave;',
      `select public.fe_receptor_completar(d.clave, d.sha, d.nombre) as r from _rp275 d order by d.clave;
update public.fe_comprobantes c set receptor_nombre = d.nombre from _rp275 d
 where d.clave = c.clave and not exists (select 1 from _rp275_tocadas t where t.id = c.id);`)
  }
  const fixtures = `
insert into public.fe_comprobantes (clave, tipo, moneda, xml_path, xml_sha256, estado_parseo, motivo, fuente, receptor_nombre)
values (${lit(CLAVE_A)}, 'otro', 'CRC', 'prueba/a.xml', ${lit(SHA_A)}, 'receptor_distinto', 'prueba reparseo 275', 'prueba', null),
       (${lit(CLAVE_B)}, 'otro', 'CRC', 'prueba/b.xml', ${lit(SHA_B)}, 'receptor_distinto', 'prueba reparseo 275', 'prueba', 'YA LLENO');
`
  const datos = bloqueDatos([
    { clave: CLAVE_A, sha: variante === 'sha' ? 'c'.repeat(64) : SHA_A, nombre: '  SOCIEDAD   FICTICIA ( CUENTA A ) ' },
    { clave: CLAVE_B, sha: SHA_B, nombre: 'OTRO NOMBRE QUE NO DEBE ENTRAR' },
  ])
  const asserts = `
do $t$
declare v text; n integer;
begin
  select receptor_nombre into v from public.fe_comprobantes where clave = ${lit(CLAVE_A)};
  if v is distinct from 'SOCIEDAD FICTICIA ( CUENTA A )' then raise exception 'PRUEBA: A no quedó normalizada (%)', v; end if;
  select receptor_nombre into v from public.fe_comprobantes where clave = ${lit(CLAVE_B)};
  if v is distinct from 'YA LLENO' then raise exception 'PRUEBA: B se pisó'; end if;
  select count(*) into n from _rp275 d where public.fe_receptor_completar(d.clave, d.sha, d.nombre) <> 'sin_cambio';
  if n <> 0 then raise exception 'PRUEBA: no es idempotente (% cambios en la 2.ª pasada)', n; end if;
  if (select count(*) from _rp275_tocadas) <> 1 then raise exception 'PRUEBA: tocadas ≠ 1'; end if;
end
$t$;
`
  const txt = armar(plantilla, '-- @@DATOS@@', fixtures + datos, fin)
  return txt.replace('-- ── 4. Reporte', asserts + '\n-- ── 4. Reporte')
}

if (process.argv[1] && process.argv[1].endsWith('prueba-staging.ts')) {
  const [variante = 'ok', ledger = '', fin] = process.argv.slice(2)
  if (!ledger) { console.error('uso: prueba-staging.ts <ok|pisa|sha|ledger> <ledger-staging> [commit]'); process.exit(2) }
  if (fin === 'commit' && variante !== 'ok') { console.error('commit solo con la variante ok'); process.exit(2) }
  process.stdout.write(pruebaStaging(variante, ledger, fin === 'commit' ? 'commit' : 'rollback'))
}
