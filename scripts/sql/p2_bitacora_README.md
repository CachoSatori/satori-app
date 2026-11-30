# P2 · bitácora temporal de `pos_ndf_tickets` (solo staging)

Prueba P2/P3/P4 de [SPEC-pos-cuenta-al-pagarse](../../docs/specs/SPEC-pos-cuenta-al-pagarse.md) §5, antes de
construir la Fase B de Ventas «En vivo» (camino A, solo lectura). **No es una migración**: no va a
`supabase/migrations/` ni al ledger. Vive en staging mientras dura la medición y se borra.

- **Dónde:** solo staging, ref `hwiatgicyyqyezqwldia`. Cada script aborta si el identificador del clúster
  (`pg_control_system().system_identifier`) no es el de staging. Nunca en prod.
- **Qué mide** (por jornada, corte 07:00 CR): % de `R` que pasan a `C` con el mismo total (meta ≥ 99 %), `R` → `X`,
  `R` que cambian de monto, latencia `fecha_registra` → primera vista (p95 ≤ 150 s) y cuadre por lote de cierre.
- **Orden:** `p2_bitacora_crear.sql` → 2 servicios completos con el agente de staging subiendo →
  `p2_bitacora_medir.sql` (guardar la salida) → `p2_bitacora_borrar.sql`.
- **No frena la ingesta:** si la bitácora falla, el trigger avisa y el upsert del PoS sigue.
- **Acceso:** RLS sin políticas y sin grants para `anon`/`authenticated`; solo postgres / service_role.
- **Regla 14:** si el conector cancela la confirmación del `drop`, no se reescribe el SQL; lo corre la sesión de CC
  del dueño (Management API, ref de staging fijo).
