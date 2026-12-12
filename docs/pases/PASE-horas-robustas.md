# ⛔ firma — PASE corto · horas por plato robustas en el agente en vivo (12-dic)

> Repo público: sin montos, nombres, hosts ni secretos. Este PASE **no se corre hoy**: el despliegue en la PC del PoS se
> hace otro día, con guía paso a paso (bloques PowerShell como los de `PASE-puente-unificado.md`). Si algo no coincide
> con lo que dice este archivo, **se para y se avisa**.

## 0. Qué cambia y qué no
- **Cambia, solo en el agente en vivo** (`consultaAgente.ts` → `leerCerradas` y `leerProvisionales`):
  1. **Una hora nunca tira la factura ni el ciclo.** Si la consulta de `FAC_PedidosDet` da error, la factura y sus
     montos entran igual con las cinco horas en null y el log del ciclo lo dice. Si el cruce de una factura falla, solo
     esa va sin horas.
  2. **Rango** (el mismo `fuera_de_rango` del modo «solo horas», mig 253 / `PASE-horas-solo.md`): una hora cuya fecha de
     pared (CR) no cae entre el día anterior y el siguiente de la factura va **null** y se cuenta en el log
     (`hora por plato: N hora(s) fuera de rango…`). Sin día de factura legible: las horas presentes van null.
- **No cambia:** `backfill.ts`, `horas.ts` (#525), `pegarTiempos` (el cruce), `sqlTiemposLineas` (el SELECT), montos,
  clave FE, salonero, sagrados, Edge, base. Sin migración. El agente sigue siendo solo `SELECT`.

## 1. Archivos contra `884a775` (cabeza de `claude/puente-unificado`)
`docs/pases/PASE-horas-robustas.md` (este) · `pos-bridge/consultaAgente.ts` · `pos-bridge/tiempos.ts` ·
`pos-bridge/tiempos.test.ts`. Ningún otro: lo comprueba `git diff --name-only 884a775 <SHA firmado>`.

## 2. Despliegue (otro día, con la guía de Claude)
1. **Antes:** la PC corre `884a775` en `C:\satori\agente-uni` (si corre otra cosa, **PARAR**). #523/#525 terminados.
2. Con la tarea andando: `git fetch` de la rama y `git diff --name-only 884a775 <SHA>` = la lista de §1.
3. `npm ci` (si cambió el lock: no cambia), typecheck y pruebas del puente en esa carpeta: todo verde.
4. Detener la tarea (≈30 s), `git checkout --detach <SHA>`, arrancar la tarea.
5. **¿Late?** El latido sigue y el primer ciclo con facturas muestra el log sin errores. En prod (Claude, solo lectura):
   las líneas nuevas siguen llegando con horas y `fuera_de_rango` aparece en el log solo si el PoS mandó basura.

## 3. Vuelta atrás (2 min)
Detener la tarea, `git checkout --detach 884a775` en la misma carpeta, arrancar. No hay datos que volver: el cambio solo
deja en null horas que antes habrían entrado mal (o que tiraban el ciclo). Ningún monto se toca en ninguno de los dos
sentidos.

## 4. Firma y bitácora
| Paso | Hora CR (-06:00) | Quién | Resultado |
|---|---|---|---|
| Firma del dueño (SHA de este PR) | | | |
| Despliegue en la PC | | | |
| Humo después (Claude) | | | |
