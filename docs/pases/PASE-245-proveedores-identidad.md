# Pase a PROD de la mig 245 (Proveedores PR 1: identidad del proveedor) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema y permisos (7 columnas nuevas en `suppliers` con relleno, una tabla, una vista, tres
funciones nuevas, dos funciones y una política reemplazadas). No se mergea ni se aplica sin su firma por chat sobre el SHA
de cabeza del PR.

Formato de `PASE-243`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/proveedores-pr1-identidad` sobre `main` `ca39561`. Responsables: ejecución =
sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente de
esquema y permisos recomendado). Validación física: no (sin pantallas; el PR 3 trae las pantallas y su validación).
Orden con otros PR: la 244 (#502, conteo) es independiente; si se mergea antes, `ultimo_ledger_prod` sube y esta rama
solo trae `main` (sin tocar la 245).

## 1. Qué pasa y qué no

**Pasa:**
- `suppliers` + `emite_fe` (`si` · `no` · `sin_definir`; `si` exige cédula), `sin_fe_motivo`, `sin_fe_por`,
  `sin_fe_confirmado_por`, `sin_fe_confirmado_en`, `razon_social_origen` (`fe` · `hacienda` · `manual`), `fusionado_en`.
  Relleno: `si` los que tienen cédula, `sin_definir` el resto; `razon_social_origen = 'fe'` donde ya hay razón social.
  Sin tocar nombre, cédula, estado ni `updated_at`; sin filas de bitácora.
- `hacienda_contribuyentes` (caché por cédula; vacía; la escribe la Edge del PR 2 con service_role; leen owner y contador).
- `proveedor_alta` con la cédula de un proveedor **desactivado y no unido** no crea otro ni lo reactiva: devuelve
  `accion = 'ya_existe_desactivado'` con su id (decisión del dueño 10-dic; la pantalla dirá «Ya existe desactivado: lo
  reactiva el dueño»). Un proveedor unido lleva al que quedó.
- `proveedor_buscar(texto, limite)` y `proveedor_alta(…)` (owner, contador, manager, cajero; SECURITY DEFINER, rol
  adentro, `search_path` fijo, anon nada). Ninguna pantalla las llama todavía (PR 3).
- D-3: `_suppliers_guarda_pago` (215) y `_suppliers_cedula` (231) dejan pasar también al **contador** (datos de pago,
  activo, cédula, razón social); `suppliers_op_update` suma al contador. El DELETE sigue solo del dueño. Todo a la bitácora.
- `_suppliers_cedula` además: `emite_fe` sigue a la cédula (desvincular desde el Cruce la deja en `sin_definir`, no frena)
  y la identidad nueva solo la cambian owner y contador; cajero y manager ponen cédula solo al crear, por `proveedor_alta`.
- Vista `proveedores_aviso_cuenta_pago`: cuenta IBAN puesta o cambiada por alguien que **no** es el dueño (lee la
  bitácora inmutable; la RLS la deja a owner y contador). Solo IBAN (decisión del dueño 10-dic: no se amplía a correo,
  WhatsApp ni método). **Un cambio de IBAN hecho con service_role** (o postgres, sin usuario en el JWT) queda en la
  bitácora con rol `sistema` y **no avisa**: el aviso es para cambios de personas desde la app.
- «No emite FE» confirmado → `proveedor_compras_config.emite_fe = false` en cada local activo (solo donde no había
  decisión). Hoy no hay ninguno: no cambia ninguna fila al aplicar.

**No pasa:** ningún pago, cierre, propina ni sagrado; I5: no escribe `cash_movements`; las altas de hoy desde Caja,
asistente y Bandeja siguen igual (nacen `sin_definir`); la guarda que las rechaza es el PR 4. Ninguna función 207–243
cambia. Nada sale a internet desde la base.

**Qué ve el personal:** nada (sin pantallas). El contador, si edita a mano la ficha de un proveedor por la API, ahora
puede cambiar datos de pago (D-3); hoy ninguna pantalla se lo ofrece.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/245_proveedor_identidad.sql`: anotar al firmar
  (`git hash-object`, 12 caracteres).
- Guarda (leída en PROD y staging en solo lectura el 10-dic, ledger prod 243 / staging 237, iguales):
  `_suppliers_guarda_pago` `91acdec3cec3d0e3510db281ac3f641f` · `_suppliers_cedula` `f7741d429c703c04a63e969c6f5abc03` ·
  política `suppliers_op_update` (cmd|roles|qual|with_check) `b16656e61038e89a713ef919cd4bce40` · triggers de `suppliers`
  = los cuatro de la 231.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en prod (solo lectura, 10-dic)

| Dato | Valor |
|---|---|
| Proveedores: total · activos | 92 · 63 |
| Activos con cédula → `si` · sin cédula → `sin_definir` | 33 · 30 |
| Inactivos con cédula | 0 |
| Con razón social → `razon_social_origen = 'fe'` | 32 |
| Proveedores con la cédula del receptor · FE emitidas por el receptor | 0 · 0 |
| `proveedor_compras_config` con `emite_fe = false` | 0 |
| Fotos con FE enlazada cuya cédula leída por la IA no es la del emisor de la FE | 7 (en el alta, manda la FE) |
| FE · emisores | 1 269 · 57 |

**P2:** 0 proveedores cambian nombre, cédula o estado con el relleno (el relleno solo escribe `emite_fe` y
`razon_social_origen`; lo demuestran los casos 00 y 26 de la batería con huella antes/después). La búsqueda por nombre
con los datos de prod (CTE de `proveedor_buscar`, `explain analyze`, solo lectura): **7,3 ms**.

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, ledger 237, una transacción que aborta siempre, datos ficticios): batería
  `scripts/sql/245_pruebas.sql` completa con migración y vuelta atrás (`--armar --informe`) → **27/27** (cabeza `46a67e6`);
  ronda 2: migración con el cambio de «ya_existe_desactivado» + caso 27 y relleno (00) en staging → verdes. P2 en la misma
  transacción, volumen llevado a 1 300 FE y 100 proveedores: buscar por nombre 11 ms · por cédula 5 ms · por alias 8 ms ·
  alta nueva 3 ms · alta existente 1 ms. Después: staging intacto (ledger 237, sin `proveedor_alta`).
- **Local** (Postgres 16 armado con `local_armar_base.sh` HASTA=244 + preludios 215 y 231):
  `python3 scripts/sql/245_pruebas.py --local "<local>" --semilla-local` → 28/28; `--mutar todas` → las 13 mutaciones
  muerden (desactivado duplica, sin identidad, duplica por cédula, cajero con pago, contador sin pago, sin aviso, receptor en la búsqueda,
  la foto manda, cédula después, receptor en el alta, emite_fe del cajero, «no» del cajero confirmado, relleno con
  updated_at).
- **Contrato estático** `src/shared/api/proveedores.contrato245.test.ts` (Gate): vuelta atrás letra por letra contra 215
  y 231, md5 de la guarda, DEFINER + search_path, anon nada, sin plata ni red, receptor excluido.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                 -- antes 243 (o 244) · después 245
       (select count(*) from supabase_migrations.schema_migrations where version = '245') as fila_245, -- antes 0 · después 1 (con su name)
       to_regprocedure('public.proveedor_alta(text,text,text,text,text,text,text,text,text,text,text,text,text,text,uuid)') is not null as alta,
       to_regprocedure('public.proveedor_buscar(text,integer)') is not null as buscar,                  -- antes false · después true
       to_regclass('public.hacienda_contribuyentes') is not null as cache,                             -- antes false · después true
       (select left(md5(prosrc), 8) from pg_proc where oid = 'public._suppliers_guarda_pago()'::regprocedure) as guarda, -- antes 91acdec3 · después el del repo
       (select left(md5(prosrc), 8) from pg_proc where oid = 'public._suppliers_cedula()'::regprocedure) as cedula,      -- antes f7741d42 · después el del repo
       (select count(*) from public.suppliers where is_active) as activos,                             -- 63 = 63
       (select count(*) filter (where emite_fe = 'si') || '/' || count(*) filter (where emite_fe = 'sin_definir')
          from public.suppliers where is_active) as emite,                                             -- después 33/30
       (select md5(string_agg(id::text || '|' || name || '|' || coalesce(cedula, '') || '|' || is_active::text, ',' order by id))
          from public.suppliers) as huella,                                                            -- antes = después (10-dic: e757919b…)
       (select count(*) from public.suppliers_bitacora) as bitacora,                                   -- antes = después
       (select count(*) from public.proveedor_compras_config) as pcc;                                  -- antes = después
rollback;
```

La columna `emite` no existe antes del merge: correr el «antes» sin esa línea.

## 6. Criterios de parada

- La guarda frena (md5 o triggers distintos): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 245 con su `name`.
- `activos`, `huella`, `bitacora` o `pcc` cambian; `emite` ≠ 33/30 (o lo que dé la lectura del día del merge).

## 7. Vuelta atrás

`scripts/sql/245_rollback.sql` (una transacción): borra vista, `proveedor_alta`, `proveedor_buscar`, la derivación a
`proveedor_compras_config` y la caché; devuelve `_suppliers_guarda_pago` (215), `_suppliers_cedula` (231) y
`suppliers_op_update` letra por letra (los comprueba por md5) y saca las columnas. Se para si hay proveedores «no emite
FE» (perderían la marca) salvo `set local satori.rollback_245 = 'forzar'`. No deshace: la bitácora (inmutable), los
proveedores dados de alta con `proveedor_alta` (siguen siendo proveedores) ni las filas `emite_fe = false` derivadas.
Regla 10: con la 245 en el ledger, su `.sql` se queda en `main` y la vuelta atrás va como migración nueva con este cuerpo.
Probada en staging y local dentro de la batería (caso 26).

## 8. Firma y bitácora

| Paso | Quién | Cuándo (-06:00) | Resultado |
|---|---|---|---|
| Firma sobre el SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge → Branching | coordinador | | |
| Humo después | coordinador | | |
