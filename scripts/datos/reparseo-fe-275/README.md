# Reparseo 275 · `receptor_nombre` de las FE viejas (script de datos, sin migración)

La 275 agregó **una sola** columna a `fe_comprobantes`: `receptor_nombre` (ver
[PASE-275](../../../docs/pases/PASE-275-fe-cuenta-receptor.md)). Las FE que entraron con la Edge anterior la tienen en
`null`. Este script la completa **releyendo el XML guardado** con el mismo parser que usa hoy `fe-ingesta`
(`src/shared/fe/parseFe.ts`), sin pisar nada.

## Por qué en dos pasos

El XML **no está en la base**: `fe_comprobantes` guarda solo `xml_path` y `xml_sha256`; el archivo vive en Storage
(bucket `fe-xml`). Desde SQL no se puede leer sin `pg_net`, y los agentes no lo usan (lección g). Entonces:

1. **`reparseo.ts extraer`** (Node, con la service role del ref, **solo lectura** de base y Storage): baja cada XML,
   verifica que su sha256 sea el de la fila (si no, lo salta y lo cuenta), lo lee con `parsearFe` (vía `reparsear()` de
   `scripts/fe/275-reparseo-receptor.ts`, sin parseo duplicado) y escribe **fuera del repo** `ensayo-<ref>.sql` y
   `aplicar-<ref>.sql` = plantilla [`aplicar.sql`](aplicar.sql) + las filas `(clave, sha, nombre)`.
2. **SQL por el conector del ref** (`execute_sql`): una transacción con guardas que llama a
   `public.fe_receptor_completar` (la función de la 275: solo vacío, solo ese sha; la normalización es la de la base).
3. **`reparseo.ts vuelta`**: arma `rollback-<ref>.sql` con los `ids_tocadas` que devolvió el paso 2 (solo uuid).

`scripts/fe/275-reparseo-receptor.ts` (de la 275) hace lo mismo fila por fila por RPC; este paquete lo reemplaza para
prod porque da transacción única, guardas de ledger/conteo/efectos y vuelta atrás exacta.

## Archivos y huellas

| Archivo | md5 | Qué es |
|---|---|---|
| `aplicar.sql` | `495c4ce65f0f92767b8ce3ab5effb038` | plantilla del reparseo (ledger esperado **286**) |
| `rollback.sql` | `f298d6389215404a7282f1fa1f7f6f04` | plantilla de la vuelta atrás (ledger esperado **286**) |
| `reparseo.ts` | — | `extraer` / `vuelta` (arma los .sql; nunca escribe en la base) |
| `prueba-staging.ts` | — | arma la prueba en staging con FE ficticias (variantes ok / pisa / sha / ledger) |
| `reparseo.test.ts` | — | vitest: igualdad con `parsearFe`, sha distinto, ilegibles, armado y escapes |

Lección (r): si el ledger de prod cambia antes de correrlo, se edita `LEDGER_ESPERADO` en las dos plantillas, cambia el
md5 y se re-firma.

## Guardas (cualquiera aborta TODO; una sola transacción, `repeatable read`)

- Ledger = el esperado · huella de `fe_receptor_completar` (`c605d613…`, prod y staging el 19-dic).
- **Cero reglas de cuenta del receptor vigentes** (`proveedor_fe_cuenta_regla`): con reglas, el trigger de la 275
  podría clasificar «otra empresa» o generar un pendiente al llenar el nombre. Hoy en prod: 0. Si alguien carga una
  regla antes del reparseo, se para y se decide.
- Cada fila de datos apunta a una FE con esa clave **y ese sha** (si el XML cambió desde la extracción, aborta).
- Completadas = previstas · vacías después = vacías antes − tocadas · huella de las FE que ya tenían nombre igual
  (nunca pisa, lección j) · `cash_movements`, `fe_clasificaciones`, `caja_pendiente_fe`, `fe_cuenta_aplicada` sin cambios.
- Salida sin nombres ni montos: conteos, `md5_ids` e `ids_tocadas`.

## Procedimiento en PROD (`yiczgdti…`, solo con firma del dueño sobre el SHA y los md5)

0. **Turno de prod** (regla 13). Leer el ref en pantalla (regla 7). Medición previa, solo lectura:
   ```sql
   begin read only;
   select (select max(version) from supabase_migrations.schema_migrations) ledger,
          count(*) filter (where receptor_nombre is null and xml_path is not null) universo,
          count(*) filter (where receptor_nombre is null and xml_path is not null and fecha_emision <  '2026-11-01 00:00-06') antes_corte,
          count(*) filter (where receptor_nombre is null and xml_path is not null and fecha_emision >= '2026-11-01 00:00-06') desde_corte,
          (select count(*) from public.proveedor_fe_cuenta_regla where vigente and activo) reglas
     from public.fe_comprobantes;
   rollback;
   ```
   El 19-dic: ledger 286 · universo 1320 (989 antes del corte, 331 desde) · reglas 0.
1. **Extraer** (quien tenga la service role de prod, en su terminal; el valor nunca va al repo ni a un chat):
   ```bash
   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=… CONFIRMO_REF=<ref> \
     node --experimental-strip-types scripts/datos/reparseo-fe-275/reparseo.ts extraer --salida ~/rp275
   ```
   Universo por defecto: **todas las FE con XML y `receptor_nombre` vacío** (también las anteriores al corte: el nombre
   es un dato del XML y no mueve plata; el corte FE histórico decide qué entra al P&L, no qué se lee). Con
   `--desde 2026-11-01` solo las emitidas desde el corte. Anotar el md5 de los dos archivos y el resumen (`leidas`,
   `completadas`, `sha_distinto`, `ilegibles`, `sin_nombre`).
2. **Ensayo** en prod: pegar `ensayo-<ref>.sql` en `execute_sql` del conector de prod (termina en `rollback`: no
   cambia nada). Esperado: `tocadas` = `completadas` del paso 1, `vacias_despues` = `vacias_antes − tocadas`.
3. **Aplicar** (con la firma): `aplicar-<ref>.sql` (mismo md5 base, termina en `commit`). Guardar `ids_tocadas` en un
   archivo local `~/rp275/ids.txt` y anotar `tocadas` y `md5_ids` en el PASE.
4. **Después** (solo lectura): repetir la medición del paso 0 (universo = antes − tocadas, reglas 0) y
   `select count(*) from fe_cuenta_aplicada` = 0.

## Vuelta atrás

```bash
node --experimental-strip-types scripts/datos/reparseo-fe-275/reparseo.ts vuelta ~/rp275/ids.txt --salida ~/rp275 --ref <ref>
```
Genera `rollback-ensayo-<ref>.sql` (rollback) y `rollback-<ref>.sql` (commit): devuelve a `null` exactamente esos ids,
con las mismas guardas (ledger, reglas, cada id existe y tiene nombre, nada fuera de la lista cambia, sin efectos en caja).
`md5_ids` de la salida tiene que ser igual al del paso 3.

## Prueba en staging (19-dic, ledger staging 288; la plantilla se probó con `LEDGER_ESPERADO` = 288)

`node --experimental-strip-types scripts/datos/reparseo-fe-275/prueba-staging.ts <variante> <ledger-staging> [commit]`

| Variante | Resultado |
|---|---|
| `ok` (rollback) | A vacía → normalizada · B llena → no se pisa · 2.ª pasada = 0 cambios · tocadas 1, sin_cambio 1 |
| `pisa` (mutación: un update que pisa la FE llena) | cae `GUARDA_UNIVERSO` |
| `sha` (otro sha en los datos) | cae `GUARDA_DATOS` |
| ledger viejo (287 con staging en 288) | cae `GUARDA_LEDGER` |
| `ok` con `commit` + `vuelta` con commit | aplicado y devuelto de verdad: mismo `md5_ids`, A otra vez null, B intacta; FE ficticias borradas después |
