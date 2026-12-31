-- 350 · vuelta atrás. ANTES, guardar lo que cargó una persona (no se puede rehacer):
--   select * from public.datafono_terminales order by terminal;
-- Con liquidaciones reales adentro NO se borra: se apaga el disparador del script (o se quita LIQ_INGESTA_SECRET) y se corrige
-- con una migración nueva. Por eso se para si hay filas; para borrar igual, con firma: set datafono.borrar = 'si';
-- Con la 350 en el ledger de prod esto va como migración NUEVA y el .sql de la 350 se queda (regla 10). La Edge liq-ingesta y su
-- bloque de config.toml salen en ese mismo PR.
-- El bucket liq-pdf NO se toca acá: Supabase frena el borrado por SQL. Se vacía y se borra después por la API de Storage.
begin;
do $guarda350r$
begin
  if exists (select 1 from public.datafono_liquidaciones) and coalesce(current_setting('datafono.borrar', true), '') <> 'si' then
    raise exception '350 rollback: hay liquidaciones guardadas: se para sin tocar nada';
  end if;
end $guarda350r$;
drop function public.datafono_control(), public.datafono_dar_por_vista(uuid, text), public.datafono_terminal_guardar(text, text, text, boolean),
  public.datafono_por_releer(integer, integer), public.datafono_latido(text), public.datafono_bitacora_error(text, text, text, text),
  public.datafono_resumen_anotar(text, text, text, date, date), public.datafono_ingestar(jsonb), public._datafono_candado(text);
drop table public.datafono_ingesta_latido, public.datafono_ingesta_bitacora, public.datafono_tasas, public.datafono_versiones,
  public.datafono_liquidacion_lineas, public.datafono_liquidaciones, public.datafono_terminales;
commit;
