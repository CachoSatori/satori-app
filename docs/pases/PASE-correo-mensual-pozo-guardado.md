# PASE — El correo de propinas toma el pozo guardado (Edge `monthly-report`)

> **🖊️ Firma pendiente del dueño sobre el SHA exacto.** Toca prod en un solo lugar, **por merge → Branching** (regla 2): el código
> de la Edge `monthly-report`. Sin migración, cron, secretos ni `verify_jwt`. Nada a mano.

**Pasa:** en los correos de propinas (mensual y quincenal) el pozo de cada turno es `pool_total_crc`, lo guardado al cerrar (regla 16);
si faltara, el recálculo de antes. Solo turnos de Santa Teresa, como las ventas del mismo correo.
**No pasa:** el correo de ventas, lo que se llevó cada persona, los destinatarios, los horarios, los sagrados.

| Antes, en prod (27-dic, solo lectura) | Valor |
|---|---|
| Edge | v81, `verify_jwt` true, `ezbr` `acc8d883…` |

**Orden:** merge fuera de 01:30–02:30 CR de los días 1 y 16 (los envíos son a las 02:00). Humo «antes» previo al merge.
**Después:** solo `monthly-report` cambia de versión, con el código de `main` y `verify_jwt` true. `dry_run` con el JWT del dueño
(`{"tipo":"propinas","dry_run":true}`) → 200 y `enviados: ["propinas"]`, sin mandar correo. En el primer correo real, el pozo es el de
Propinas → Historial.
**Parar si** cambia otra función o el `dry_run` no da 200. **Vuelta atrás:** revertir el merge (Branching vuelve a desplegar lo anterior).
**NO PROBADO:** la Edge nueva en un runtime real.

Firma y bitácora: —
