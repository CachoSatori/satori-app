# Pase · FechaEmision de emisores de servicios (auditoría 16-dic, H1) — Edge `fe-ingesta` + reparseo de 14 FE

> **Qué es:** el lector de FE aceptaba la hora con hasta 6 decimales. Dos emisores de servicios (internet y agua) mandan
> 7 y 9: sus FE entraban a **«revisar»** con «FechaEmision con formato desconocido» y `fecha_emision` nula, y así
> quedaban fuera del corte, del cruce, de los pagos y del costo. En prod hay **14** (7 y 7, emitidas entre jun y dic; la
> última, del 11-dic). Siguen entrando una por mes de cada uno.
> **Sin migración.** El cambio vive en `src/shared/fe/parseFe.ts` (compartido con la Edge): **en `main` = cambio en prod**
> (regla 2, Branching despliega al mergear). Las 14 que ya están se corrigen **aparte** (paso B) con un script fuera del
> repo (tiene claves reales), con su propia firma.

## 1. Formato encontrado (ejemplos ficticios, misma forma que los reales)

| Emisor | Forma | Ejemplo ficticio | Se guarda como |
|---|---|---|---|
| Internet | 7 decimales **con** zona (formato «o» de .NET; la zona varía: -06, -07, -08) | `2026-11-30T07:15:00.1234567-08:00` | `2026-11-30T07:15:00.123456-08:00` (= 09:15 CR) |
| Agua | 9 decimales **sin** zona (el `FechaEmisionIR` de sus notas viene sin decimales) | `2026-11-30T09:15:00.123456789` | `2026-11-30T09:15:00.123456-06:00` |

Medido contra los XML reales: los 7 del emisor de internet (sha256 igual al guardado en la base, 7/7) y 2 del de agua
(una factura y una nota de marzo, misma versión 4.4). Ningún dato real en el repo.

## 2. Qué cambia (paso A, la Edge)

- La fracción de segundo acepta **1 a 9** dígitos (antes 1 a 6). Más de 6 se **trunca** a 6 (microsegundos, lo que guarda
  `timestamptz`; truncar nunca pasa al segundo siguiente).
- **Sin zona = hora de CR** (`-06:00`), igual que hasta hoy para el resto de los emisores (CR no tiene horario de verano).
  Para el emisor de agua es lo correcto: el día de la hora sin zona coincide con el de la clave en los casos medidos, y
  el control «la fecha de la clave no coincide» sigue activo para detectar lo contrario.
- **Con zona** se respeta la zona del XML (-07/-08 incluidas): la base la pasa a UTC sin adivinar.
- Lo que ya entraba **no cambia** (`fechaFeNormal` solo toca la fracción larga y agrega la zona que faltaba).
- **Sigue afuera** (revisar, fecha nula): 10 decimales, punto sin dígitos, fracción sin segundos, coma decimal, zona sin
  dos puntos, espacio antes de la zona, letras, cola. Y siguen los controles de fecha imposible y de día de la clave.

## 3. Qué NO cambia

Sin migración, sin secretos, sin pantallas, sin `config.toml`. Las referencias de las notas (`fe_referencias.fecha_ref`)
no se tocan. Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`
(`posFiscal.ts` solo en `staging`).

## 4. Firma de la Edge (paso A)

| Qué | Valor |
|---|---|
| Función | **`fe-ingesta`**, `verify_jwt = false` (sin cambio) |
| Archivo que cambia el paquete | `src/shared/fe/parseFe.ts` |
| Prod antes (16-dic, lectura) | `fe-ingesta` **v35**, `ezbr_sha256` `9536d9ed…`, verify_jwt false |
| SHA a firmar | la cabeza del PR con Gate verde (cuerpo del PR) |
| Despliegue | merge → Branching (regla 2). **Nada a mano** |

**Humo después del merge (solo lectura):** `fe-ingesta` con versión nueva y verify_jwt false; «Supabase Preview» en
success; la bitácora de las últimas 2 h sin `error` nuevos. La prueba funcional real es la próxima FE de cualquiera de
los dos emisores: tiene que entrar `ok` con fecha (internet factura cerca del 5 de cada mes; agua, cerca del 3):
```sql
begin read only;
select right(clave, 4), estado_parseo, motivo, fecha_emision from public.fe_comprobantes
 where recibido_en >= '<hora del merge>' and motivo like '%FechaEmision%';   -- debe dar 0 filas
rollback;
```
**Vuelta atrás (A):** revert del merge → Branching vuelve el paquete anterior. Lo que entró `ok` con la Edge nueva queda bien.

## 5. Paso B — las 14 que ya están (aparte, con su firma)

**Por qué no «releerlas»:** `fe_ingestar` con el mismo sha responde «duplicado» y no actualiza (mig 201); no hay función
de reparseo. La fecha solo está en el XML.

**Script:** fuera del repo (claves y sha reales), en la máquina del coordinador. Ruta y sha256 en la firma por chat.
- Una transacción (`begin … commit`). Guardas: ledger = **270** · cada fila con **ese** `xml_sha256`, una sola versión,
  `revisar`, motivo **exacto**, fecha nula, local asignado, emisor conocido activo, sin respuesta de Hacienda a revisar ·
  día/mes/año de la fecha = los de la clave · filas actualizadas = filas de la lista · `cash_movements` igual. Si una
  falla, `raise` y no cambia nada.
- Pone `fecha_emision`, `estado_parseo = 'ok'` y `motivo = null`. No toca líneas, cruces, pagos, inventario ni caja.
  Al pasar a `ok` entran a `fe_comprobantes_pl` y al cruce, que es lo buscado.
- Lectura previa (16-dic, prod, solo lectura): de las 14, 0 cruces, 0 clasificaciones, 0 pagos agrupados, 0 movimientos
  de inventario; 1 versión cada una; emisor conocido; local asignado; sin trigger de `UPDATE` en `fe_comprobantes`.
- **Sección A (internet, 7): lista.** Fechas sacadas con el parser nuevo de los XML del correo, sha 7/7 igual a la base;
  las guardas dieron 7/7 en una lectura de prod.
- **Sección B (agua, 7): faltan los XML.** No llegan al correo que ve el conector. El dueño baja las 7 rutas de
  Storage (`fe-xml`, listadas en el script) a una carpeta conectada; el coordinador corre el generador (mismo directorio
  del script) y pega las 7 filas. Se puede correr A primero y B después: son independientes.

**Orden:** (1) merge de este PR → (2) humo de la Edge → (3) script A → (4) script B cuando estén los XML. Correr el script
antes del merge no rompe nada, pero lo que entre entre medio con la Edge vieja vuelve a quedar sin fecha.

**Vuelta atrás (B):** al final del script, comentada: misma lista, frena si algo se colgó de esas filas (cruce, pago,
inventario, clasificación) y si no, deja fecha nula, `revisar` y el motivo original.

## 6. Pruebas

- `src/shared/fe/parseFe.test.ts` (describe «parsearFe — fecha»): 7 dígitos con -06 y -08, 9 sin zona, 8 con Z, 7 sin
  zona → ok, truncado, hora UTC correcta; 9 casos de basura → revisar con fecha nula; 9 dígitos con fecha imposible o
  día distinto de la clave → los controles siguen; `fechaFeNormal` no cambia lo que ya entraba.
- Mutaciones: volver el tope a 6 → caen 6 · no truncar → caen 7 · tope 10 → cae 1.
- Paso B en **staging** (`hwiatgic…`, transacción descartada, 4 filas espejo ficticias: 3 con el motivo y 1 con otro
  motivo): las 3 pasan a `ok` con la hora CR correcta (-07:00 → +1 h), la cuarta intacta, `cash_movements` igual (37).
  Mutaciones, cada una frena: sha distinto · fecha de otro día · fila ya `ok` · emisor inactivo · fracción de 7 · fila con
  otro motivo · dos versiones · fecha sin zona · ledger distinto. Después: 0 filas de prueba en staging.
- Medición P2: no aplica (código puro, una expresión por FE; el script toca 14 filas por clave).
- **NO PROBADO:** el script contra las filas reales (prod es solo lectura; solo se corrieron sus guardas en una lectura) y
  la sección B (sin XML).

## 7. Bitácora

| Fecha (CR) | Quién | Qué |
|---|---|---|
| 2026-12-16 | agente | PR en borrador; lecturas de prod; prueba del paso B en staging |
