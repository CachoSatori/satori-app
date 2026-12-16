# PASE — Copia al contador de los correos quincenales (Edges `ventas-dia-contador` y `monthly-report`, secreto opcional)

Pedido del dueño (16-dic-2026). **Firma pendiente.** Sin migración, sin esquema, sin sagrados.

## 1. Qué pasa y qué no
- **Pasa:** la Edge `ventas-dia-contador` lee un secreto **opcional** nuevo, `VENTAS_DIA_CC_EMAIL`, y manda el correo
  quincenal con esas direcciones en `cc` (Resend). El destino principal sigue siendo `REPORT_TO_EMAIL`, sin cambios.
- Lista separada por comas; cada dirección con la misma regla que `destinatarioDe`. Las inválidas se descartan; la
  igual al principal (sin distinguir mayúsculas) y las repetidas no se duplican.
- Sin el secreto, o sin ninguna dirección válida, el correo sale igual, solo al principal. Log sin direcciones:
  `{"etapa":"copias","secreto":"VENTAS_DIA_CC_EMAIL","estado":"sin_configurar|sin_copias_validas|parcial",…}`; la línea
  de éxito suma `copias: N`.
- **`monthly-report`** (ampliación del dueño, 16-dic): el MISMO secreto pone las copias en `cc` solo cuando el
  body trae `periodo: "quincena"` (job 4, ventas y propinas de Q1/Q2). El mensual (job 3) y los botones de Admin
  (mandan el mensual) salen solo al principal. Log igual, solo en la quincena.
- `monthly-report` (preexistente, arreglado acá): el error de Resend iba al log con su cuerpo completo; ahora solo
  `HTTP <status> <código>`.
- **No pasa:** `REPORT_TO_EMAIL`, el mensual, `cierre-email`, `pago-notificar`, los crons (jobs 3, 4 y el de la
  189), esquema.

## 1b. Estado de antes en prod (`list_edge_functions`, solo lectura, 16-dic)
| Función | Versión | `verify_jwt` | ezbr (8) |
|---|---|---|---|
| `monthly-report` | 71 | true | `3bcbcb90` |
| `ventas-dia-contador` | 45 | true | `d5c305d1` |

Después del merge: versión mayor, `verify_jwt` = true en las dos y ezbr distinto (contenido = `main`). Si no, parar.

## 2. Orden (cada paso con firma del dueño, por el chat)
1. **Merge del PR** (código de Edge en `main` = cambio en prod, regla 2): Branching despliega las dos Edge. Humo
   (`satori-merge-y-deploy` §4): versión nueva, `verify_jwt` igual, contenido = `main`.
   Hasta el paso 2, el comportamiento es el de hoy (log `sin_configurar`).
2. **Secreto** (coordinador, con firma): crear en prod `VENTAS_DIA_CC_EMAIL` con la dirección oficial del contador.
   El valor no se escribe en el repo, en el PR ni en el chat; se verifica solo por **nombre** (`secrets list`).
   Los secretos se leen al arrancar la función: si el despliegue fue antes, la próxima corrida ya lo toma.
3. **Prueba:** `dry_run: true` no manda (no prueba las copias). Prueba real solo con firma (manda UN correo al
   negocio y al contador); si no, se espera la corrida automática del día 1 o 16 y se mira el log (`copias: 1`, sin
   línea de `estado`); en `monthly-report`, la corrida de quincena del job 4 (`copias: 1`).

## 3. Vuelta atrás
- Sacar la copia sin desplegar: borrar el secreto `VENTAS_DIA_CC_EMAIL` (con firma) → vuelve a salir solo al principal.
- Código: revert del PR en `main` (Branching vuelve a desplegar la versión anterior).
