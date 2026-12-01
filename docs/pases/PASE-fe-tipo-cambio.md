# Pase · Cordura del tipo de cambio en las FE (hallazgo 267 / G017-02) — Edge `fe-ingesta` + corrección de 1 FE

> **Qué es:** el lector de facturas electrónicas solo exigía `TipoCambio > 0`. Una FE en dólares con tipo de cambio
> ~3,4 (debería rondar 500) entró «ok» y quedó en `fe_comprobantes_pl`: su costo y su P&L ~130 veces abajo. Con este
> cambio, una FE en moneda distinta de colones con tipo de cambio fuera de rango entra a **«revisar»** con el motivo
> («tipo de cambio fuera de rango: X para USD»), y «revisar» **no cuenta** para costos ni P&L.
> **Sin migración.** El código vive en `src/shared/fe/parseFe.ts` (compartido con la Edge): **en `main` = cambio en prod**
> (ESTADO regla 2, Branching despliega al mergear). PR en borrador, verificador y firma del dueño sobre el SHA.
> La FE que ya está en prod se corrige **aparte** (paso B), con su propia firma.

## 1. Qué cambia (paso A, la Edge)

| Caso | Antes | Después |
|---|---|---|
| USD con 3,417 | ok | revisar · «tipo de cambio fuera de rango: 3.417 para USD» |
| USD con 510 | ok | ok |
| USD sin `TipoCambio` | ok con tipo de cambio 1 (costo 500 veces abajo) | revisar · «falta TipoCambio para USD» |
| USD/EUR con `TipoCambio` ilegible | revisar («TipoCambio no es un número»), guardado como 1 | revisar, con los dos motivos |
| EUR con 590 | ok | ok |
| CRC con 1 (o sin `TipoCambio`) | ok | ok |
| CRC con 500 | ok | revisar · «tipo de cambio fuera de rango: 500 para CRC (debe ser 1)» |
| Moneda no prevista (JPY…) o ilegible | revisar (moneda) | igual; no se le aplica rango |
| `TipoCambio` 0 o negativo | revisar «TipoCambio no positivo» | igual |

El valor del XML **se guarda tal cual** en `tipo_cambio` (la prueba del error queda a la vista); solo cambia el estado.

### Rango elegido (colones por unidad; inclusive)

| Moneda | Rango | Evidencia (BCCR, tipo de cambio de referencia / MONEX) |
|---|---|---|
| USD | **350 – 900** | Última década entre ~₡444 (mínimo histórico, feb-2026) y ~₡700 (pico de 2022). En prod, las otras 49 FE en USD van de 445 a 510 |
| EUR | **350 – 1100** | EUR/USD entre ~0,95 y ~1,25 → ~₡420 a ~₡875. Sin FE en EUR en prod |

Fuente oficial: Banco Central de Costa Rica, Indicadores económicos — «Tipo de cambio de compra y de venta del dólar de
los Estados Unidos de América» y «Tipo de cambio promedio MONEX» (`gee.bccr.fi.cr/indicadoreseconomicos`, cuadro 748
para MONEX); euro: «Tipo de cambio del colón con respecto a otras monedas» (mismo sitio). Se consultaron, no se llaman en
tiempo de ejecución. El rango busca errores de orden de magnitud (3,4 · 0,002 · 1 · 5100), no el valor exacto del día;
holgura ~20 % abajo del mínimo y ~30 % arriba del máximo. Si el colón saliera del rango, las FE caen a «revisar» (nunca
se pierden) y se ajusta `RANGO_TIPO_CAMBIO` con evidencia nueva.

### Por qué no hace falta migración (verificado en prod, solo lectura, 1-dic)

- `fe_comprobantes_pl` filtra `estado_parseo = 'ok'` (definición viva de prod). De ahí leen `inv_compras_sincronizar`
  (mig 210), los precios de F3, la cola y el P&L de la app (`src/shared/api/invCompras.ts`). «revisar» queda afuera.
- `fe_conciliacion` manda `estado_parseo <> 'ok'` a «para revisar»; el pago agrupado exige `'ok'` (mig 209).
- Si una FE pasa de ok a revisar, la próxima sincronización deja sus movimientos de costo como `reemplazado/fuera` (mig 210).
- `fe_ingestar` ya acepta `estado = 'revisar'` con motivos (mig 201). La restricción `tipo_cambio > 0` no cambia.

## 2. Qué NO cambia

Sin migración, sin datos, sin secretos, sin pantallas (la FE afectada aparece en la lista «revisar» de la pestaña
«📨 Facturas electrónicas», que ya existe). Ningún sagrado: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` ·
`cierrePozo.ts` `bf22ee44` (`posFiscal.ts` solo en `staging`).

## 3. Firma de la Edge (paso A)

| Qué | Valor |
|---|---|
| Función | **`fe-ingesta`**, `verify_jwt = false` (sin cambio en `config.toml`) |
| Archivo que cambia el paquete | `src/shared/fe/parseFe.ts` |
| Prod antes (1-dic, lectura) | `fe-ingesta` **v9**, `ezbr_sha256` `551e841c…`, verify_jwt false |
| SHA a firmar | la cabeza del PR con Gate verde (cuerpo del PR) |
| Despliegue | merge → Branching (regla 2). **Nada a mano** |

## 4. Humo después del merge (solo lectura)

1. `list_edge_functions` de prod: `fe-ingesta` con **versión nueva** y **`ezbr_sha256` distinto** de `551e841c…` (anotar
   los dos en §7); `verify_jwt = false`; las otras 8 Edge con la misma versión y hash que antes. «Supabase Preview» en success.
2. La próxima corrida automática del script (o `correr` a mano en Apps Script): la Edge contesta 200 y la bitácora suma
   filas nuevas sin `error`:
   ```sql
   begin read only;
   select resultado, coalesce(motivo, '') motivo, count(*) from public.fe_ingesta_bitacora
    where ts >= now() - interval '2 hours' group by 1, 2 order by 3 desc;
   rollback;
   ```
3. Ninguna FE nueva en USD/EUR entra «ok» fuera de rango (debe dar 0):
   ```sql
   begin read only;
   select count(*) from public.fe_comprobantes
    where estado_parseo = 'ok' and recibido_en >= '<hora del merge>'
      and ((moneda = 'USD' and tipo_cambio not between 350 and 900)
        or (moneda = 'EUR' and tipo_cambio not between 350 and 1100)
        or (moneda = 'CRC' and tipo_cambio <> 1));
   rollback;
   ```

**Vuelta atrás (A):** revert del merge → Branching vuelve el paquete anterior. No hay datos que deshacer: lo que entró a
«revisar» con la Edge nueva queda en «revisar» hasta que alguien lo resuelva.

## 5. Paso B — la FE que ya está en prod (aparte, con su firma)

**Lectura (1-dic, prod, solo lectura):** de 50 FE en USD, **1** tiene tipo de cambio fuera de rango: clave `…5434`,
emitida el 2026-06-01, USD, tipo de cambio 3,417, `estado_parseo = 'ok'`, tipo factura, 3 líneas. Entró en la carga del
correo del 1-dic. Es **histórica** (antes del corte de la 209): no está en el cruce ni en pagos, pero **sí** en
`fe_comprobantes_pl` (precios y costos de F3, P&L). **Movimientos de costo generados: 0** (`inv_movimientos` sin filas
para ella; su emisor no tiene reglas vigentes). Sin cruces, sin clasificaciones, sin pago agrupado, 1 versión de XML.
El riesgo es a futuro: si se crea una regla para ese proveedor, la sincronización generaría costo ~130 veces abajo.

**Por qué no «releerla»:** reenviar el mismo XML con la Edge nueva da «duplicado» (misma clave y mismo sha) y no cambia
el estado. Hay que pasarla a «revisar» con una sentencia.

**Ejecución (TURNO DE PROD; ref `yiczgdtirrkdvohdquzf` leído en pantalla; firma del dueño):**
```sql
begin;
-- antes: debe dar exactamente 1 fila, estado 'ok', tipo_cambio 3.417, moneda USD
select id, right(clave, 4), moneda, tipo_cambio, estado_parseo from public.fe_comprobantes
 where id = 'd330d5c4-f066-4937-b2ac-7a1786d880b8';
update public.fe_comprobantes
   set estado_parseo = 'revisar',
       motivo = public.fe_motivo_sumar(motivo, 'tipo de cambio fuera de rango: 3.417 para USD (corrección 267)')
 where id = 'd330d5c4-f066-4937-b2ac-7a1786d880b8'
   and estado_parseo = 'ok' and moneda = 'USD' and tipo_cambio = 3.417;
-- criterio de parada: si no dice UPDATE 1 → rollback y avisar
-- después: 0 filas en la vista del P&L y 0 movimientos vigentes
select (select count(*) from public.fe_comprobantes_pl where id = 'd330d5c4-f066-4937-b2ac-7a1786d880b8') as en_pl,
       (select count(*) from public.inv_movimientos where fe_comprobante_id = 'd330d5c4-f066-4937-b2ac-7a1786d880b8'
         and estado <> 'reemplazado') as movs_vigentes;
commit;
```
Esperado: `UPDATE 1`, `en_pl = 0`, `movs_vigentes = 0`. La FE aparece en la lista «revisar» de la pestaña de FE.
(`fe_comprobantes` no tiene triggers en prod; la restricción `location_id ↔ receptor_distinto` se cumple: queda con su local.)

**Vuelta atrás (B):**
```sql
begin;
update public.fe_comprobantes set estado_parseo = 'ok', motivo = null
 where id = 'd330d5c4-f066-4937-b2ac-7a1786d880b8' and estado_parseo = 'revisar';
-- esperado: UPDATE 1 (antes de la corrección `motivo` era nulo)
commit;
```

**Después (decisión del dueño o del contador):** el documento real dice cuánto es en colones; se resuelve en la pantalla
de revisión. El paso B no inventa un tipo de cambio.

## 6. Pruebas

- `src/shared/fe/parseFe.test.ts` (describe «cordura del tipo de cambio (267)»): USD 3,417 / 0,002 / 1 / 5100, EUR 5,8,
  CRC 500 y 0,5 → revisar con el motivo exacto; USD 510 / 444,85 / 700 / 350 / 900, EUR 590 / 1100, CRC 1 → ok; bordes
  349,99 y 900,01; USD sin `TipoCambio`, vacío o ilegible → revisar; CRC sin `TipoCambio` → ok; JPY sin rango.
- `src/shared/fe/ingestaFe.test.ts`: contrato con la base falsa: la FE en USD con 3,417 llega a `fe_ingestar` con
  `estado = 'revisar'` y el motivo, y responde 200 «revisar».
- Mutaciones: rango USD a [1, 9999] → caen 5 · quitar el control de CRC → caen 2 · no empujar el motivo → caen 13.
- Medición P2: no aplica (código puro, una comparación por FE; no recorre historial).
- **NO PROBADO:** la sentencia del paso B no se corrió en ningún lado (prod es solo lectura y la FE no existe en staging).

## 7. Bitácora

| Fecha (CR) | Quién | Qué |
|---|---|---|
| 2026-12-01 | agente (Opus 5.5) | PR en borrador con Gate verde; lecturas de prod (solo lectura); sin despliegue ni cambios |
