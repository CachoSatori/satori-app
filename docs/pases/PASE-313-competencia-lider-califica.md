# PASE 313 · Competencias: si el líder califica y cómo salió

⛔ **Sin firma.** Vía: merge → Branching. Nada se aplica a mano.

- **Qué pasa:** se reemplaza `pos_mi_competencia` (261). Con mínimos cargados en la competencia agrega `lider_califica` y, terminada,
  `resultado` y `ganador_nombre`. **Qué no:** sin tablas, datos, permisos, Edge, caja (I5) ni sagrados; sin `pg_net`.
- **Archivo:** `supabase/migrations/313_competencia_lider_califica.sql` · sha256 `2fe9a7eb66e188488586a44d454addf719287c3c4a79efdec7541f6098eefce7`.
- **Número:** el 313 era del #658 (E15); el dueño decidió el 28-dic que lo ceda y pase al final, con número nuevo. **Orden:** con R16, al
  entrar la 313 las 308 a 312 que sigan sin aplicar quedan por debajo del ledger: se aplican antes, o se renumeran.
- **Prerrequisitos:** el PR de la pantalla (`claude/competencias-minimos`) en `main`.
- **Lectura previa (prod, solo lectura):** `md5(prosrc)` de `pos_mi_competencia(text,text,uuid)` = `9772db3118a48d3d4d1e94891cfa4b7a`
  (prod = staging el 28-dic). Si no coincide, la guarda corta sin tocar nada.
- **Prueba en staging (28-dic, transacción descartada, ledger 307):** 16 de 16 casos; 14 mutaciones, todas muerden; vuelta atrás probada; staging
  quedó como estaba.
- **Medición (P2):** 28 días reales, 900 facturas (prod: 896), 5 participantes y 11 productos, 9 corridas: antes mediana 43,0 ms (máx 43,9);
  sin mínimos 44,2 (44,6); con mínimos 44,1 (45,1).
- **Humo después:** ledger 313 con una fila · `md5(prosrc)` = `0814f190588a07434675ba522f0ca2bf` · una competencia sin mínimos responde igual que antes.
- **Se para si:** el md5 previo no coincide o el check «Supabase Preview» no queda en success.
- **Vuelta atrás:** `scripts/sql/313_rollback.sql` (repone la 261 letra por letra) y, en el mismo momento, un PR que saca el `.sql` de `main`.
  La app sigue andando: vuelve a marcar al líder solo por sus puntos.
- **Ejecución y control:** a completar · **Firma y bitácora:** pendiente.
