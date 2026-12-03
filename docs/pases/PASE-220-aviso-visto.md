# Pase a PROD de la mig 220 `aviso_visto` (hallazgo 297) — SIN FIRMA

Formato de `PASE-215`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, secretos ni cron; nada bajo
`supabase/functions/`). Origen: hallazgo 297 de Grok (Baja) y decisión del dueño del 3-dic: el «Visto» de la tarjeta
«Cambios en proveedores» se sincroniza entre aparatos. Numeración: 219 reservada (SPEC-contenido-por-unidad) · **220 = esta**
· 221 = otro PR. Rama `claude/aviso-cambios-proveedor-297`, PR #445.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate
verde, batería y mutaciones en staging por la sesión de CC del dueño, verificador independiente —esquema y seguridad— y
validación física: owner y contador ven la tarjeta; el cajero no ve nada nuevo).

## 1. Qué pasa y qué no

**Pasa:**
- `public.aviso_visto (usuario, aviso, visto_hasta, actualizado)`, clave (usuario, aviso); `aviso` en lista cerrada (hoy solo
  `cambios_proveedores`); `usuario` con FK a `auth.users` (on delete cascade) y por defecto `auth.uid()`.
- RLS: cada usuario **lee, inserta y actualiza solo su fila** (`usuario = auth.uid()`). Sin política ni grant de DELETE ni
  TRUNCATE. anon: nada.
- `public.aviso_marcar_visto(p_aviso, p_hasta)` **SECURITY INVOKER** (`search_path = public, pg_temp`): upsert de la fila
  propia, **nunca retrocede** (`greatest`). Ejecutable solo por `authenticated`.
- App: la tarjeta del Inicio lee el «visto» de la base y lo combina con la copia local (el más nuevo de los dos); «Visto»
  guarda en los dos. Si la base no responde, usa la copia local (la tarjeta sigue andando).

**No pasa:** no toca la 215 (`suppliers`, `suppliers_bitacora` y sus políticas quedan iguales; batería G2), plata, Caja,
pagos ni sagrados. No crea datos: la tabla arranca vacía.

**Lo que ve el personal:** nada nuevo para cajero y encargado. Owner y contador: «Visto» saca la tarjeta en todos sus aparatos.

## 2. Huellas
- SHA de la rama: el de la cabeza del PR al firmar.
- No reemplaza nada (R13 no aplica). Guarda: aborta si `aviso_visto` o `aviso_marcar_visto` ya existen.

## 3. Lectura previa en PROD (solo lectura, `begin read only … rollback`, ref `yiczgdti…` leído antes; solo conteos)

| Qué | Valor (3-dic) |
|---|---|
| Ledger | 218 |
| `public.aviso_visto` / `aviso_marcar_visto(text, timestamptz)` | libres / libres |
| Perfiles activos owner o contador (los que van a escribir filas) | 4 |
| Políticas de `suppliers_bitacora` | 1 (`suppliers_bitacora_lee`, sin cambios) |

## 4. Prueba
- **Local (Postgres 16, `HASTA=219`):** `python3 scripts/sql/220_pruebas.py --psql "<local>" --local` → 15/15 ok;
  `--mutar todas` → las 10 mutaciones muerden (ver `--lista`); la migración aplica sola, una segunda vez aborta por la guarda,
  y `220_rollback.sql` la saca entera.
- **P2 (local):** `--medir` con 1001 filas: `marcar_visto` 0,10 ms · `leer_visto` 0,03 ms (metas 5 ms) → cumple.
- **Staging:** la corre la sesión de CC del dueño (regla 14), con el prompt de abajo. Pendiente.

## 5. Humo antes y después (prod, solo lectura)
- Antes: lo de §3.
- Después: ledger 220 con 1 fila `aviso_visto` · tabla con 3 políticas (select, insert, update) y 0 filas · función INVOKER,
  sin `EXECUTE` para anon · `suppliers_bitacora` con la misma política · Supabase Preview en success.
- Después, en la app (validación física): owner marca «Visto» en un aparato → en otro aparato la tarjeta no sale.

## 6. Criterios de parada
Cualquier diferencia en §5 · Branching falla · la tarjeta no aparece con un cambio de cajero de prueba en staging.

## 7. Vuelta atrás
`scripts/sql/220_rollback.sql` (saca función, tabla y fila del ledger; las filas son solo marcas de «visto», no rastro ni
plata) **y en el mismo momento** un PR que saca el `.sql` de `main` (regla 10 / §6 de la skill). La app sigue andando: cae a
la copia local.

## 8. Prompt para la sesión de CC del dueño (staging)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia; NO prod). Rama claude/aviso-cambios-proveedor-297, cabeza <SHA del PR>.
Objetivo: batería y mutaciones de la mig 220 en staging, sin dejar nada (todo en ROLLBACK).
1. Confirmá el ref en pantalla y que la 220 NO está (select to_regclass('public.aviso_visto') → null).
2. python3 scripts/sql/220_pruebas.py --psql "<conexión staging>"            → TOTAL ok (15/15)
3. python3 scripts/sql/220_pruebas.py --psql "<conexión staging>" --mutar todas → las 10 con ✓
4. python3 scripts/sql/220_pruebas.py --medir --psql "<conexión staging>"     → "cumple": true
5. Volvé a confirmar que no quedó nada (to_regclass null; count de auth.users con id like '00000000-0000-4000-8220-%' = 0).
Guardrails: no aplicar la 220 en staging sin OK del dueño; no tocar prod; no mostrar conexiones ni claves.
Entrega: las 3 salidas (sin la conexión), hora CR y SHA.
```

## 9. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | — | (sin firma) |
