# PASE-313 · Confirmar un pago ya no recalcula todo el cruce (E15) — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA, **desde el 6-ene** (congelado). Entra por **merge → Branching**
> (regla 1). Rama `claude/fe-confirmar-rapido`. Va **después** de la 308 a la 312 (#634, #648, #651, #653, #652): si entra antes, esas toman número
> nuevo (R16). No depende de ellas: probada en una base con las cinco y en una sin ninguna. Detrás siguen la 314 (#659) y la 315 (tarjetas en el
> Tablero del Club); próxima libre, 316.

## 1. Qué pasa y qué no

- **Pasa:** «Confirmar» (Caja → Pendientes) lee el cruce de las facturas de **ese proveedor**, no el de todo el local.
- **Igual que antes:** qué se une, qué se rechaza, los mensajes, los permisos, los candados y la fila que se escribe.
- **No toca:** `fe_conciliacion`, `_fe_pago_exactas`, `fe_pago_exactas_unir`, lo que cambia la 308, tablas, datos, `cash_movements` (I5), sagrados, Edge.
- **Red:** si después alguien cambia `fe_conciliacion` sin rehacer la parcial, «Confirmar» usa la lectura completa: lento, nunca distinto.
  El gate lo avisa solo si esa migración escribe la función entera (`create … function public.fe_conciliacion(`); si la edita por reemplazo de texto,
  como la 312 y la 313, **no lo ve**: hay que mirarlo en la revisión.
- **#614 (frenado) reescribe `fe_conciliacion`:** si entra después de la 313, su migración tiene que rehacer `_fe_conciliacion_de` y la huella de la red
  en `_fe_conciliacion_proveedores`; si no, «Confirmar» vuelve a ser lento.

## 2. Huellas (md5 de `prosrc` sin espacios; la guarda para si no calzan)

| Función | Antes | Después |
|---|---|---|
| `fe_conciliacion(text,integer)` | `7d8d2d4acc86b578799a6570f55d6263` (tal cual: `9cbab6a75216ac3f92c81609b34e90fe`) | igual |
| `_fe_pago_exactas(text,jsonb)` | `53d498e9b69151a7d6d368c1ff5b2863` | igual |
| `fe_pago_exacta_confirmar(uuid)` | `26fe4cc0fe72043bdc8ac5c673e14ffa` | `334bf5d9c846a3d0a6257bcf1a97f0bb` |

Leídas el 24-dic en prod y en staging (solo lectura, ledger 307): iguales a las del repo.

## 3. Medición (P2)

`scripts/sql/313_medir.py`, PostgreSQL 16 local, datos ficticios con la forma de prod (24-dic). ms de procesador por llamada; la máquina estaba ocupada con
otras tareas, por eso no se usa el reloj salvo donde se dice.

| | Antes, volumen de prod | Después | Antes, prod × 3 | Después |
|---|---|---|---|---|
| Confirmar, conexión en uso (mediana / peor) | 164 / 171 | **34 / 52** | 414 / 693 | **80 / 205** |
| Confirmar, conexión nueva (mediana / peor) | 212 / 218 | **116 / 149** | 514 / 794 | **190 / 408** |
| 14 a la vez, reloj de la última | 1.934 | **811** | 5.423 | **2.494** |
| Abrir la pantalla, sin nada por unir (no cambia) | 215 | 215 | 590 | 590 |

Cortes a los 8 s: 0 en las cuatro (la base local es más rápida que prod: los cortes del 21-dic no se reprodujeron, solo la cola que los causa).

En prod (24-dic, solo lectura, en calma): armar el plan ~70 ms + cruce ~180 ms = ~250 ms por llamada; con otras consultas a la vez, 1 a 2 s.

## 4. Pruebas

- `313_equivalencia.py`: función vieja contra nueva sobre datos al azar. Resultado y mutaciones, en el PR.
- **Datos reales de prod (solo lectura, solo conteos):** los 45 proveedores con pagos y sus 354 facturas, todos los campos: 0 diferencias.
- `313_pruebas.py` (casos a mano, con los bordes 06, 27 y 28 del verificador; guarda, permisos, red, vuelta atrás) y `313_concurrencia.py` (dos personas a la vez).
- Staging (PostgreSQL 17, transacción descartada): aplica; los pagos contestan lo mismo antes y después. Casi no tiene facturas: no prueba más que eso.

## 5. Orden y humo

1. Antes: ledger y huellas del §2. 2. Merge: Branching aplica la 313. 3. Después: ledger 313 con una fila, «Supabase Preview» en success, y:

```sql
begin read only;
select p.oid::regprocedure, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as con_sesion
  from pg_proc p where p.proname in ('_fe_conciliacion_de', '_fe_conciliacion_proveedores', 'fe_pago_exacta_confirmar');   -- con_sesion solo en la última
rollback;
```

4. Con los primeros «Confirmar» reales: tiempo en los registros (antes, 0,7 a 2 s sola) y 0 respuestas 500.
**Parar** si «Confirmar» rechaza un pago que la pantalla muestra con su factura exacta y al reabrir la sigue mostrando, o si tarda más de 2 s.

## 6. Vuelta atrás

`scripts/sql/313_rollback.sql` como migración nueva (regla 10). Vuelve «Confirmar» a la 264 letra por letra. No hay datos que deshacer.

## Firma y bitácora

Pendiente.
