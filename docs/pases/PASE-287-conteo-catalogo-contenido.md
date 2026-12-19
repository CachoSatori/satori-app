# Pase a PROD de la mig 287 (el catálogo del conteo manda el contenido del paquete) — CON FIRMA

⛔ **DECISIÓN DEL DUEÑO (19-dic: «Aviso al jefe + arreglo después»):** esquema (`_inv_conteo_catalogo` reemplazada, misma
firma). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR #588.

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron; nada a mano por el conector). Rama
`claude/conteo-unidad-contenido`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el
SHA, Gate verde) · verificador independiente (esquema + pantalla). Número 287: era la 285 y se renumeró el 19-dic por R16
(la 286 de #591 entró antes a prod: prod = staging = 286; cuerpo de la función idéntico, solo cambia el número). **Validación física:** la ve el personal en Satori Conteo (unidad con contenido y aviso nuevo).

## 1. Qué pasa y qué no

**Pasa:**
- `_inv_conteo_catalogo(p_local, p_area)` reemplazada (guarda md5 = la de la 267, misma firma y permisos): cada producto
  suma `unidad_base` y `contenido_base` (columnas de la 222). El resto del cuerpo es el de la 267 byte a byte (lo prueba
  `supabase/migraciones287.test.ts`).
- Con eso la pantalla de contar muestra «ud · 5 kg» y pregunta «¿Contaste en gramos?» si lo tecleado es ≥ el contenido de un
  paquete (mínimo 100). El aviso es de la app: llega con el mismo merge (Pages).

**No pasa:** tablas, columnas, datos, permisos (anon sigue sin acceso directo; la llaman `inv_aparato_catalogo` e
`inv_conteo_catalogo`, que no cambian), `_inv_conteo_guardar`, stock, costos, `cash_movements` (I5), sagrados, pg_net.
El aparato sigue sin ver stock, costo, proveedor ni precio (el contenido no es nada de eso).

**Qué ve el personal (Satori Conteo, pantalla de contar):** «ud · 5 kg», «botella · 750 ml», «litro · 1 L» al lado del
producto y el aviso con «Corregir» / «Sí, son N». **Qué ve el encargado («🗂 Ver conteos»):** «¿paquetes? confirmó N» cuando
quien contó confirmó un número grande en un producto por paquete.

## 2. Lecturas previas en prod (solo lectura, `begin read only` … `rollback`)

| Qué | Valor (19-dic) |
|---|---|
| ledger (`select max(version)`) | 284 el 19-dic temprano; **286** después del merge de #591 (repetir el día del pase) |
| md5 `_inv_conteo_catalogo` (prosrc sin espacios) | `417866196c2e0d91741f0a1e8bac9b97` (= 267 = staging antes; la 286 no toca esta función) |
| productos activos en lugares activos | Barra 214 (205 con aviso: base g/ml, contenido > 1, unidad ≠ g/ml) · Cocina 168 (37) |

Consulta (solo SELECT), repetirla el día del pase:

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = '_inv_conteo_catalogo') as md5_catalogo;
rollback;
```

Si `md5_catalogo` no es `417866…`, la guarda de la 287 frena el merge: se para (§5).

## 3. Prueba en staging

- Batería `scripts/sql/287_pruebas.py` (una transacción descartada, área real de staging, sin escribir datos):
  **287-OK** · cada producto trae las 2 claves iguales a `inv_productos` · nada de stock/costo/proveedor/banda · permiso de
  anon igual · mutación (catálogo de antes, sin las claves) → caen 2 · vuelta atrás vuelve al md5 de la 267.
- **P2:** 87 productos, 2,2 ms por catálogo (20 corridas). Prod tiene 214 en el área más grande: sin riesgo.
- Aplicada en staging el 19-dic por el verificador independiente del #588 (archivo tal cual + fila del ledger `285`, pasada a `287` el mismo día sin re-aplicar,
  `inv_conteo_catalogo_contenido`); md5 en staging = `be7791630f4e8005443447f0ed800234` (el del archivo).

## 4. Humo antes y después (solo lectura)

Antes: §2. Después: ledger con exactamente 1 fila `287` con su `name`; md5 de `_inv_conteo_catalogo` = `be779163…`; check
«Supabase Preview» en success; y:

```sql
begin read only;
select count(*) as productos,
       count(*) filter (where x ? 'unidad_base' and x ? 'contenido_base') as con_claves
  from jsonb_array_elements(public._inv_conteo_catalogo('<local>', 'cocina')->'lugares') lg,
       jsonb_array_elements(lg->'productos') x;
rollback;
```

Esperado: `con_claves = productos` (168 en Cocina al 19-dic). En la tablet (después de «Actualizar»): «ud · …» en un
producto por paquete.

## 5. Criterios de parada

La guarda md5 frena; el ledger no queda con 1 fila `287`; el humo da `con_claves < productos`; la tablet no abre el lugar.

## 6. Vuelta atrás

`scripts/sql/287_rollback.sql` (en prod, como migración nueva: regla 10): guarda md5 de la 287 y vuelve
`_inv_conteo_catalogo` **exacta** a la 267 (probado en la batería y en `migraciones287.test.ts`). No toca datos. La app
nueva aguanta la vuelta atrás: sin los campos muestra solo la unidad y no hace el aviso. App: revert del merge (el `.sql`
del ledger se queda).

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| 2026-12-19 | Lecturas previas en prod (solo lectura): ledger 284, md5 `417866…` | agente |
| 2026-12-19 | Batería en staging (transacción descartada): 285-OK | agente |
| 2026-12-19 | Aplicada en staging (archivo + ledger 285) | verificador independiente del #588 |
| 2026-12-19 | Renumerada 285 → 287 (R16, tras #591): archivos y referencias; cuerpo idéntico (md5 de la función `be779163…` sin cambio); ledger de staging: fila 285 → 287 sin re-aplicar | agente de migraciones |
| | Firma del dueño sobre el SHA | |
| | Merge → Branching; humo después | |
