# PASE-305 · Quién lee cierres, historia de ventas y pozos (paso 1 de 2) — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), **después de la
> 303 y la 304** (R16). Rama `claude/lectura-cierres-pozos`. Decisión del dueño (21-dic): el personal ve solo lo suyo; el pozo queda
> para owner, manager, contador y cajero.

## Qué pasa y qué no

- **Pasa (base):** los cierres del día los leen owner, manager, contador y cajero; la historia de ventas, owner, manager y contador;
  siempre con la cuenta activa. Función nueva `mis_propinas(desde)`: lo propio de quien llama, sin el pozo.
- **Pasa (app):** Mi Rendimiento le pide al personal su propina a esa función. El Inicio del personal y del cajero deja de pedir
  datos del resumen del día, que esos roles nunca vieron en pantalla.
- **Todavía no:** los turnos de propinas (`tip_sessions`). Eso es el paso 2.
- **No cambia:** escrituras, políticas `*_por_local`, `tip_entries`, reparto, datos, caja (I5), Edge ni sagrados.
- **El cajero deja de leer la historia de ventas** (así lo dice la decisión). Ninguna pantalla suya la usa.

## Por qué dos pasos

La app ya instalada arma la propina propia desde el turno. Si el turno se cierra en el mismo merge, un teléfono que no tocó
«Actualizar» mostraría **propina en cero** (caso C4 de la batería). Con el paso 1, la app vieja y la nueva muestran lo mismo.
Los cierres y la historia se cierran ya: ninguna pantalla de un rol de piso los pide.

**Paso 2** (`scripts/sql/305_paso2_tip_sessions.sql`, escrito y probado; entra con número, PR y firma propios). Condición: en los
registros de la API de prod, **7 días seguidos sin lecturas de `tip_sessions` hechas por roles de piso**. La app nueva no la pide con
esos roles, así que cada lectura que quede es un teléfono sin actualizar. Si los registros no dejan ver el rol, se confirma con el
encargado que cada persona tocó «Actualizar».

## Antes de firmar (solo lectura en prod)

La migración se para si las políticas no son las de staging, y una migración parada frena los despliegues: comprobarlo antes.

```sql
select p.tablename, p.policyname, md5(coalesce(p.qual, '') || '|' || coalesce(p.with_check, '') || '|' || p.cmd || '|' || p.permissive || '|' || p.roles::text) huella, c.relrowsecurity
from pg_policies p join pg_class c on c.oid = format('public.%I', p.tablename)::regclass
where p.schemaname = 'public' and p.tablename in ('cash_cierres_dia', 'ventas_hist', 'tip_sessions') order by 1, 2;
```

| Tabla | Políticas exactas | Huella de la de lectura |
|---|---|---|
| `cash_cierres_dia` | `cash_cierres_dia_por_local`, `cierre_read`, `cierre_write` | `90bdf1c2efbf8938183c5f8d74b46b13` |
| `ventas_hist` | `ventas_hist_read`, `ventas_hist_write` | `3f2b3658e839fb83fadaac471e5d5af3` |
| `tip_sessions` (paso 2) | `Todos ven sesiones de propinas`, `tip_sessions_op_write`, `tip_sessions_por_local` | `a4d0a0e9aacc129de8d082c512aeeb3c` |

RLS prendida (`true`) en todas.

## Prueba (21-dic)

- **Postgres 16 local** (`scripts/sql/305_pruebas.py --local`): «305-OK · 23 de 23»; 8 mutaciones, cada una hace caer su caso (`--lista`).
- **Staging**, transacción descartada, JWT simulado de 12 cuentas ficticias y anon: «305-OK · 22 de 22» (el freno del rollback, R1, solo local).
- **P2** de `mis_propinas` (local, sintético: 2.000 turnos, 60.000 entradas): menos de 5 ms.

## Humo de después (solo lectura)

Ledger 305 con una fila · «Supabase Preview» en success · la consulta de arriba con `cierre_read` y `ventas_hist_read` por rol · con el
JWT de un salonero real, en `begin read only` … `rollback`: 0 cierres, 0 historia y `mis_propinas` con las mismas filas que su lectura
de antes · owner y cajero: los mismos cierres que antes.

**Parar** si a alguien de piso le falta un turno propio, o si Caja o el correo del cierre no leen el cierre.

## Vuelta atrás

`scripts/sql/305_rollback.sql` como migración nueva (regla 10). La app nueva sigue andando sin la función: usa la lectura de antes. Con
el paso 2 puesto, el rollback se frena: primero se vuelve atrás el paso 2 (al pie de su archivo).

## Firma y bitácora

Pendiente.
