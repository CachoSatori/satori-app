-- 282 · Genera src/shared/fe/llave282.contrato.json: la llave que da Postgres (la 282) para casos ficticios, que la gemela
-- TS (`llave` de src/shared/fe/sugerencias.ts) tiene que dar igual (prueba de contrato en sugerencias.test.ts).
-- Postgres 16 LOCAL con la 282 aplicada (o staging en begin read only … rollback):
--   psql -X -At -d <base> -f scripts/sql/282_contrato.sql > src/shared/fe/llave282.contrato.json
select jsonb_pretty(jsonb_agg(jsonb_build_object('codigo', c, 'cabys', k, 'detalle', d, 'unidad', u,
                                                 'llave', public._inv_llave(c, k, d, u)) order by n))
  from (values
    (1, '9990000000001', '9990000000001', 'VINO FICTICIO TINTO 750ML', 'unid'),
    (2, ' 9990000000001 ', '9990000000001', 'Vino  Ficticio   Blanco', 'unid'),
    (3, '9990000000001', '9990000000002', 'Vino ficticio', 'unid'),
    (4, 'ABC-1', '9990000000003', 'Producto ficticio', 'kg'),
    (5, '', '9990000000004', 'Atún Ficticio ÑAME', 'kg'),
    (6, null, null, null, null),
    (7, '   ', '', 'x', 's/u'),
    (8, '9990000000005', '9990000000005', 'Queso ficticio LOTE L-2231 vence 12/2027', 'unid'),
    (9, '9990000000005', '9990000000005', 'Queso ficticio lote: 88A vto. 2027-01-15', 'unid'),
    (10, '9990000000006', '9990000000006', 'Alquiler ficticio 1 meses 01/05/2026 hasta 31/05/2026', 'unid'),
    (11, '9990000000006', '9990000000006', 'Atún ficticio 15.03.26 y 1-3/16', 'unid'),
    (12, '9990000000006', '9990000000006', 'Broca ficticia 1/4 9/16 1-3/16', 'unid'),
    (13, '9990000000006', '9990000000006', 'Vino ficticio 75cl 2021', 'unid'),
    (14, '9990000000006', '9990000000006', 'Lotes ficticios 5 kg lot 12', 'unid'),
    (15, '9990000000006', '9990000000006', 'fv:01-12-25 leche ficticia exp 3/27', 'unid'),
    (16, '9990000000006', '9990000000006', 'Café ficticio nº 3 lote', 'unid'),
    (17, '9990000000006', '9990000000006', 'Producto ficticio 32/13/2026 0/1/2026 1/1/2026x', 'unid'),
    (18, '9990000000006', '9990000000006', 'PRODUCTO-LOTE7 ficticio', 'unid'),
    (19, '9990000000006', '9990000000006', '  31-12-2026  ', 'unid'),
    (20, '9990000000006', '9990000000006', 'Caduca 2027 ficticio expreso', 'unid')
  ) x(n, c, k, d, u);
