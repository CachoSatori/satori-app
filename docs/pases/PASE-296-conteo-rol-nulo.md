# PASE-296 · Una cuenta inactiva no pasa el control de rol en 8 funciones del conteo — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), después de
> la 295. Rama `claude/conteo-permisos-inactivos`.

## Qué pasa y qué no

- **Pasa:** en 8 funciones, el control de rol pasa de `if not (…)` a `if (…) is not true`. Con el rol en NULL (cuenta inactiva o
  sin perfil) antes no frenaba; ahora responde 42501.
- **No cambia:** owner y manager de su local, igual; la excepción de la 295, igual. Sin pantallas, tablas, datos, Edge, caja (I5)
  ni sagrados.
- **En prod (21-dic, solo lectura):** ninguna cuenta inactiva dejó rastro en códigos, aparatos, áreas, aprobaciones, reconteos ni
  confirmaciones.

## Huellas (md5 de prosrc sin espacios; la migración para si las de «antes» no coinciden)

| Función | antes | después |
|---|---|---|
| `inv_aparato_codigo` | `edf40dfb6262c09125d4be6ab8119ef9` | `59665fe8c8f0624735364d04bf42c3b3` |
| `inv_aparato_revocar` | `64c3788dae1b1700e25d55bdcfe10723` | `b3dd1ba06c21a02a45974a93ab566437` |
| `inv_aparatos` | `dd2c59a7e0dfb40fd7400847e736d632` | `2e722a07f73fe39a165573a24cbff8eb` |
| `inv_conteo_area_configurar` | `6089de1c961be87dabb4ce29a2690e02` | `04dd8b085170e42c656fc7f5369038e6` |
| `inv_conteo_pedir_reconteo` | `b961d18e54aa738a02707a0a7c78364e` | `015d7e79ecedd1ef85cb86f611b61213` |
| `inv_conteo_aprobar` | `d0869db8072ee7379ee70ef44583074c` | `45b0d3c7a2d59c77c177074c5bb84a39` |
| `inv_conteo_confirmar_fuera` | `59d83dfff9dde36a76c5649d0fcf30d2` | `68fbef8bf0186eb74f4a745cdbd5683c` |
| `inv_encuesta_propuestas` | `4237…ad5243d5172e6eb370bbd0bc` (completa, en la guarda) | `32fff104a339ce96b3c451e47103ff67` |

## Prueba (21-dic)

- **Postgres 16 local, con los archivos reales** (migraciones hasta la 270, después la 295 y la 296): «296-OK · pasaron 11 de
  11». Cuenta inactiva que fue owner, usuario sin perfil, contador y manager de otro local: 42501 en las 8. Owner y manager del
  local: las 8 andan. T0 comprueba que antes la inactiva pasaba en las 8.
- **Mutación:** volver al control viejo en una sola función hace caer la prueba.
- P2: no aplica (mismas consultas por clave).

## Humo de después (solo lectura)

Ledger 296 con una sola fila, las 8 huellas de «después» y «Supabase Preview» en success.

## Orden y vuelta atrás

Después de la 295. El Recetario PR 6 (293 en staging) pasa a la 298. Vuelta atrás: `scripts/sql/296_rollback.sql` como migración
nueva (regla 10); reabre el agujero.

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #605, merge `200faca` (08:01 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo #605» sobre `dbc56f3f`. Verificador independiente: listo (ronda 2). Gate verde (según el mensaje del merge).

Ledger de prod en 301 el 21-dic (leído por la sesión coordinadora). Hora en que se aplicó, lecturas previas y humo de después: no consta.
