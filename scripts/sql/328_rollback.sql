-- 328 · Vuelta atrás: saca las tablas, la secuencia y las funciones de Apple Wallet. No toca eventos, pases emitidos ni Google.
-- ⚠️ Se pierde la lista de iPhone registrados: las tarjetas ya agregadas quedan en el teléfono, pero dejan de actualizarse hasta
-- que la persona la borre y la agregue otra vez. Con tarjetas en la calle, conviene apagar la bandera y corregir hacia adelante.
-- El cursor `apple` de club_pase_cursor vuelve a no existir (se crea solo). Con la 328 en el ledger de prod, esto va como
-- migración nueva (regla 10) y el Edge deja de ofrecer Apple (sin estas funciones responde error, nunca un pase a medias).
begin;
drop function public.club_apple_registrar(text, text, text, text), public.club_apple_borrar(text, text, text), public.club_apple_serie(uuid), public.club_apple_cambiados(text, text, bigint),
  public.club_apple_encolar(), public.club_apple_pendientes(text, integer), public.club_apple_avisado(text, text, bigint, boolean),
  public.club_apple_token_muerto(text, timestamptz), public.club_apple_activo(uuid), public.club_apple_ultimo_cambio(uuid);
drop table public.club_apple_registros, public.club_apple_aparatos;
drop sequence public.club_apple_cambio_seq;
delete from public.club_pase_cursor where nombre = 'apple';
commit;
