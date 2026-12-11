-- 248_rollback · Recetario R3: saca la función del importador. Las TABLAS de seguimiento se borran solo si están
-- vacías: si ya hubo corridas, se quedan (sin la función nadie escribe; con RLS y su política solo las lee gerencia) y se
-- avisa. NO toca nada de la 246 ni las recetas, versiones o insumos que el importador creó (son datos del recetario:
-- se corrigen desde la app o con una migración nueva, nunca borrando a ciegas).
--
-- FILA 248 DEL LEDGER: en PROD nunca se borra ni se marca «reverted» (regla 10): la vuelta atrás entra como migración
-- nueva con este cuerpo, por merge → Branching y con firma. En STAGING, si se deshace una aplicación de prueba, la fila se
-- borra a mano en la misma transacción: delete from supabase_migrations.schema_migrations where version = '248';
begin;
do $rb248$
begin
  drop function if exists public.recetario_importar_lote(jsonb);
  if to_regclass('public.inv_receta_importacion') is not null then
    if exists (select 1 from public.inv_receta_importacion) or exists (select 1 from public.inv_receta_import_corridas) then
      raise warning '248 rollback: las tablas de seguimiento tienen corridas: se conservan (sin función nadie escribe)';
    else
      drop table public.inv_receta_importacion;
      drop table public.inv_receta_import_corridas;
    end if;
  end if;
end $rb248$;
commit;
