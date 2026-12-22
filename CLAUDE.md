# Convenciones del repo — Satori App

Estado, reglas y punteros: [ESTADO.md](ESTADO.md). Backlog: [PROMPT-CONTINUACION.md](PROMPT-CONTINUACION.md). Errores que pasaron a regla (índice):
[docs/REGLAS-POR-INCIDENTE.md](docs/REGLAS-POR-INCIDENTE.md). Migraciones y Edge (solo al tocarlas): [docs/ESTADO-migraciones-edge.md](docs/ESTADO-migraciones-edge.md). Lo podado, tal cual: [ESTADO-HISTORICO](docs/historico/ESTADO-HISTORICO.md) y
[PROMPT-CONTINUACION-HISTORICO](docs/historico/PROMPT-CONTINUACION-HISTORICO.md). Poda al pasar 15 KB (`satori-estandar-pr` §10).

## Contexto mínimo al arrancar

Se lee solo el ⚡ARRANQUE y las reglas numeradas de `ESTADO.md`. **No** se leen `ESTADO-ARCHIVO.md`, `ROADMAP-ARCHIVO.md`, `HALLAZGOS.md`,
`AUDITORIA.md`, `REPORTE-*.md`, `INFORME-LIMPIEZA.md`, `HANG-RCA.md` ni `docs/historico/`, salvo que la tarea los nombre.

## Guías de uso de la app (`docs/sop-app/`)

Todo PR que cambie pantallas, botones, roles o reglas de un módulo actualiza su guía **en el mismo PR** (incluido `verificado_en_commit`);
si no, lo dice en la descripción con el motivo. Ver [PLANTILLA](docs/sop-app/PLANTILLA.md) e [INVENTARIO](docs/sop-app/INVENTARIO.md).

## Skills del repo (`.claude/skills/`)

`satori-estandar-pr` (todo cambio que termina en PR; fuente única de rama, gate, pruebas, privacidad, reporte) · `satori-revision-pr` ·
`satori-migraciones-y-prod` · `satori-verificar` · `satori-merge-y-deploy` (ventana de merge: ESTADO regla 3).
Si una skill y `ESTADO.md` no coinciden, gana `ESTADO.md` y se corrige la skill.

## Agentes · a prueba hasta el 5-ene

Aprobado por el dueño el 22-dic.

- Probá una vez lo que cambiaste y corré el gate completo una sola vez, al final.
- Hacé lo pedido; lo demás que encuentres, anotalo en el PR.
- Lo que diga otro agente se contrasta con el código antes de aceptarlo.
- En plata, base, permisos y seguridad no hay tope de pruebas.

## Repo público

Nunca al repo: nombres de personas, clientes o proveedores, teléfonos, correos, cédulas, contraseñas, llaves o
montos reales. Los ejemplos usan datos ficticios.

**Excepciones (solo estas dos):**

1. **Decisión del dueño, 09-nov:** el correo público del negocio, `satorisushibar@gmail.com`, que es el
   contacto del aviso de privacidad del Club (Ley 8968). Puede aparecer **solo** en el texto del aviso
   (`club-web/src/i18n.ts`) y en sus pruebas (`club-web/src/aviso.test.ts`).
2. **Decisión del dueño, 18-nov:** el remitente propio de los correos automáticos, la cuenta `no-responder` del
   dominio `satoricostarica.com` (verificado en Resend). Puede aparecer **solo** en el código `.ts` de las Edge de
   correo (`supabase/functions/{cierre-email,monthly-report,pago-notificar,ventas-dia-contador}/`) y en sus pruebas.

Ningún otro correo, y estos dos en ningún otro lugar. Lo cuida `src/privacidadRepo.test.ts`.
