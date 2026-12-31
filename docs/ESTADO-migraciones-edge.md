# Migraciones y Edge — se lee solo al tocar migraciones, Edge, Cloudflare o agentes

Parte viva de [ESTADO.md](../ESTADO.md), separada el 9-dic-2026 (auditoría del harness). Si choca con ESTADO, gana ESTADO. El texto
anterior, tal cual, y el detalle número a número: [histórico](historico/ESTADO-HISTORICO.md).

## 🗃️ Numeración de migraciones

**Fuente de verdad:** `supabase/migraciones-reservadas.json` (bloques, número → nombre, origen de cada renumeración y
`ultimo_ledger_prod`). Lo lee `supabase/migraciones.test.ts`; ESTADO ya no lleva la tabla de números.

1. **Bloques por rama:** CAJA / operación 087–99 (**lleno**; un número nuevo se pide al dueño) · CLUB + puente 100–149 · PASE A
   PROD 150–199 (solo renumeraciones; la 196 no se usa) · CAJA / operación, segundo bloque 200–249 (ratificado el 25-nov) · tercero 250–299 (se llenó con la 299)
   · cuarto, `operacion4`, 300–349 · quinto, `operacion5`, 350–399 (31-dic, desde la 350). Cuando la 350 esté en prod, ningún número menor entra (R16).
   Próximo libre de cada bloque: el siguiente al mayor registrado en el JSON. Reservadas, descartadas, no usadas y omitidas
   (hoy 213, 219, 223, 225, 234, 196, 293, 303, 305) llevan `estado` en el JSON o van en «omitidas» y la prueba falla si un `.sql` usa su número; cuando el PR
   que la reservó la usa de verdad, quita el `estado` en el mismo PR. La 189 se omite solo en staging (cron con URL de prod).
2. Cada PR que agrega una migración la registra en el JSON. El gate falla si no está registrada, queda fuera del bloque de su
   rama, repite número o usa uno con `estado` (reservada, descartada, no usada u omitida).
3. **Pase a prod:** ninguna migración entra con número ≤ al último del ledger de prod; se renombra al siguiente libre del bloque
   150–199 en el mismo PR (archivo, rollback, pruebas, scripts), con `origen` en el registro (R16). Branching rechaza una versión
   menor que la última aplicada.
4. Un número usado no se reutiliza. Las versiones son **texto**: `0090` y `0095` son históricas y distintas de `090` / `095`.

**Ledger:** no se anota a mano. Prod y staging: `select max(version) from supabase_migrations.schema_migrations` (solo lectura,
con el ref leído en pantalla, regla 7). `ultimo_ledger_prod` del JSON se sube en el PR que lleva la migración a prod.

## 📌 Pases del 21 y 22-dic a prod (por merge → Branching)

| Mig. | PR | Merge | Hora CR del merge |
|---|---|---|---|
| 294 | #603 | `63d840d` | 07:25 |
| 295 | #604 | `660c108` | 07:30 |
| 296 | #605 | `200faca` | 08:01 |
| 297 | #608 | `43f9bd5` | 08:08 |
| 298 | #609 | `9e1a071` | 08:48 |
| 299 | #610 | `bbd4ad9` | 09:04 |
| 300 | #611 | `9b40600` | 11:10 |
| 301 | #612 | `6646ab6` | 12:17 |
| 302 | #613 | `213519f8` | 18:21 |
| 304 | #617 | `8d715d09` | 23:37 |
| 306 | #631 | `512d36d4` | 09:12 (22-dic) |
| 307 | #635 | `f706b4dd` | 11:28 (22-dic) |

La 293 no se usa: el Recetario PR 6 entró como la 298 (R16). La 303 no se usa (#614, frenado: toma número nuevo). La 305 no se usa (#619, frenado: toma número nuevo). La 308 es del #634. Próxima libre: 309. Falta subir `ultimo_ledger_prod` a 307 en el JSON (en el #634). Las de la tabla hasta la 304 son del 21-dic. Bitácora de cada una: `docs/pases/PASE-NNN-*`.

## ☁️ Edge, Cloudflare y agentes

- **Funciones:** las declara `supabase/config.toml` (fuente única: qué funciones hay y el `verify_jwt` de cada una). `verify_jwt`
  **off** solo donde se llama sin JWT de usuario (`ingest-ndf` con `x-ingest-secret`, `club-pase` con portón `x-club-web`,
  `fe-ingesta` con `x-fe-secret`; `ingest-ndf-horas` —mig 253, modo «solo horas», entra con su firma— con el mismo
  `x-ingest-secret`; `conteo-cierre-email` —mig 307, en prod— con la credencial del aparato o la sesión de gerencia,
  que valida la base; `liq-ingesta` —mig 350, entra con su firma— con `x-liq-secret`); el resto **on**. `ingest-punches` no existe en prod.
- Branching despliega desde `main` (regla 2) y reempaqueta todas en cada push: `ezbr_sha256` y versión cambian solos. Código:
  por contenido (`get_edge_function` contra `main`). Secretos: por su lista (nombre + huella).
- **Cloudflare:** Pages `satori-club` y Worker `satori-club-api` (Workers Builds desde `main`; secretos a mano).
- **Agentes del PoS:** staging @ `14bd278`; prod `agente-fe` @ `07782e49`. `biotime-bridge` publica solo a staging.
