-- 339_muestras · Lo que la base contesta a la tablet (la lista) y al jefe (el cierre) en el mismo momento, con datos ficticios. Lo arma 339_pruebas.py --muestras.
create temp table _m (n serial, caso text, lista jsonb, cierre jsonb) on commit drop;
create function pg_temp.saca(p text, p_caso text) returns void language sql as $f$ insert into _m (caso, lista, cierre) values (p_caso, pg_temp.lista(p), pg_temp.verc(p)) $f$;
do $m$ declare q text; h date := (now() at time zone 'America/Costa_Rica')::date; begin
  perform pg_temp.vuelve(); perform pg_temp.base('z'); perform pg_temp.saca('z', 'lunes, vacío');
  perform pg_temp.env('z', '1', 'A', '{"P": 1}'); perform pg_temp.saca('z', 'lunes, a medias');
  perform pg_temp.env('z', '2', 'A', '{"Q": 2, "M": 7, "N": 0}', null, null, 'NO', 'completo'); perform pg_temp.saca('z', 'lunes, un mensual de más y uno que no se cuenta');
  perform pg_temp.env('z', '3', 'E', '{"NE": 4}'); perform pg_temp.saca('z', 'lunes, contado un lugar donde no tocaba nada');
  perform pg_temp.env('z', '5', 'A', '{}', array['M', 'Q']); perform pg_temp.saca('z', 'lunes, no está acá');
  perform pg_temp.base('y'); perform pg_temp.en(pg_temp.dia1()); perform pg_temp.saca('y', 'día 1, vacío');
  perform pg_temp.env('y', '1', 'A', '{"P": 1, "Q": 2, "N": 9}', null, null, 'NO', 'completo'); perform pg_temp.saca('y', 'día 1, falta el mensual'); perform pg_temp.vuelve();
  foreach q in array array['P', 'M', 'N'] loop perform pg_temp.base('r' || q); perform pg_temp.env('r' || q, '1', 'A', '{"P": 1, "Q": 2, "M": 3, "N": 4}'); perform pg_temp.pedir('MA', 'r' || q, 'A', array[q]); perform pg_temp.saca('r' || q, 'reconteo pedido de ' || q); end loop;
  perform pg_temp.base('s', false); perform pg_temp.env('s', '1', 'A', '{"P": 1}'); perform pg_temp.saca('s', 'sin reglas');
  alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check; perform pg_temp.en(h);
  perform pg_temp.base('v', false); perform pg_temp.prod('v', 'V', 'botella', 'AB'); perform pg_temp.frec('v', 'V', 'nunca', h, now() - interval '10 seconds');
  perform pg_temp.env('v', '1', 'B', '{"S": 4}', null, null, 'NO', 'completo'); perform pg_temp.saca('v', 'cambió ese día: B completo sin V');
  perform pg_temp.env('v', '2', 'A', '{"P": 1, "V": 3}', null, null, 'NO', 'parcial', '20 seconds'); perform pg_temp.saca('v', 'cambió ese día: V volvió a tocar');
end $m$;
select '@@' || jsonb_agg(jsonb_build_object('caso', caso, 'lista', lista, 'cierre', cierre - 'huella') order by n)::text from _m;
rollback;
\q
