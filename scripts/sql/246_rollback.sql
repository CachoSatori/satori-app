-- 246_rollback · Recetario R2: saca las funciones, políticas y disparadores de la 246. Las TABLAS se borran solo si están
-- TODAS vacías: si ya hay recetas, insumos, categorías, versiones o activaciones cargadas por personas, se quedan (sin
-- funciones nadie escribe; con RLS prendida y sin política, nadie las lee) y se avisa. En ese caso también se queda
-- `_recetario_alergenos_ok` (la usan sus checks). El bucket `recetario-fotos` queda (sin políticas): Storage no deja borrarlo por SQL.
-- No toca nada que la 246 no creó. En el mismo momento va el PR que saca el .sql de main (si no, Branching la reaplica).
--
-- FILA 246 DEL LEDGER (supabase_migrations.schema_migrations):
--   · PROD: NUNCA se borra ni se marca «reverted» (regla 10 y satori-migraciones-y-prod §4). Con la 246 en el ledger de prod,
--     su .sql se QUEDA en main y la vuelta atrás entra como MIGRACIÓN NUEVA (número siguiente libre) con este cuerpo, por
--     merge → Branching y con firma del dueño. Este archivo no toca el ledger.
--   · STAGING: si se deshace una aplicación de prueba, la fila se borra a mano después de este script, en la misma
--     transacción: delete from supabase_migrations.schema_migrations where version = '246' and name = 'recetario_esquema';
begin;
do $rb246$
declare f text; t text; v_n bigint := 0; v_fotos bigint;
begin
  drop policy if exists recetario_fotos_leer on storage.objects;
  drop policy if exists recetario_fotos_subir on storage.objects;
  drop policy if exists recetario_fotos_borrar on storage.objects;
  foreach t in array array['inv_receta_categorias', 'inv_recetas', 'inv_receta_insumos', 'inv_receta_versiones',
                           'inv_receta_lineas', 'inv_receta_local', 'inv_receta_insumo_cambios'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on public.%I', t || '_leer', t);
    end if;
  end loop;
  if to_regclass('public.inv_receta_versiones') is not null then
    drop trigger if exists trg_inv_receta_versiones_inmutable on public.inv_receta_versiones;
    drop trigger if exists trg_inv_receta_versiones_sin_truncate on public.inv_receta_versiones;
  end if;
  if to_regclass('public.inv_receta_insumos') is not null then
    drop trigger if exists trg_inv_receta_insumos_cambio on public.inv_receta_insumos;
  end if;
  if to_regclass('public.inv_receta_lineas') is not null then
    drop trigger if exists trg_inv_receta_lineas_unidad on public.inv_receta_lineas;
    drop trigger if exists trg_inv_receta_lineas_inmutable on public.inv_receta_lineas;
    drop trigger if exists trg_inv_receta_lineas_sin_truncate on public.inv_receta_lineas;
  end if;
  foreach f in array array[
      'public.recetario_version_publicar(uuid,timestamptz)', 'public.recetario_borrador_descartar(uuid)',
      'public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)', 'public.recetario_local_activar(uuid,text,boolean)',
      'public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)',
      'public.recetario_insumo_guardar(uuid,text,text,text[],boolean)',
      'public.recetario_categoria_guardar(uuid,text,text,integer,boolean)',
      'public._recetario_alergenos_derivados(uuid)', 'public._recetario_huella(uuid)',
      'public._recetario_arbol_error(uuid,text,uuid[])', 'public._recetario_foto_publicada(text)',
      'public._recetario_foto_puede_subir(text)', 'public._recetario_foto_ambito(text)',
      'public._recetario_activa_en(uuid,text[])', 'public._recetario_puede_escribir(text)',
      'public._recetario_mis_areas()', 'public._recetario_mis_locales()',
      'public._recetario_rol()', 'public._recetario_sin_truncate()', 'public._recetario_linea_inmutable()',
      'public._recetario_version_inmutable()', 'public._recetario_unidad(text)',
      'public._recetario_insumo_cambio()', 'public._recetario_linea_unidad()'] loop
    execute format('drop function if exists %s', f);
  end loop;
  -- tablas: solo si TODAS están vacías (una decisión de una persona no se borra)
  v_n := 0;
  foreach t in array array['inv_receta_lineas', 'inv_receta_versiones', 'inv_receta_local', 'inv_recetas',
                           'inv_receta_insumos', 'inv_receta_categorias', 'inv_receta_insumo_cambios'] loop
    if to_regclass('public.' || t) is not null then
      execute format('select %s + count(*) from public.%I', v_n, t) into v_n;
    end if;
  end loop;
  if v_n = 0 then
    drop table if exists public.inv_receta_insumo_cambios;
    drop function if exists public._recetario_solo_inserta();
    foreach t in array array['inv_receta_lineas', 'inv_receta_versiones', 'inv_receta_local', 'inv_recetas',
                             'inv_receta_insumos', 'inv_receta_categorias'] loop
      execute format('drop table if exists public.%I', t);
    end loop;
    drop function if exists public._recetario_alergenos_ok(text[]);
  else
    raise notice '246 rollback: las tablas del recetario tienen % filas de personas: se conservan (sin funciones ni políticas, con RLS: nadie las lee)', v_n;
  end if;
  -- el bucket NO se borra por SQL (storage.protect_delete lo frena a propósito): queda privado y sin políticas (nadie lo
  -- lee ni escribe por la API). Si hay que sacarlo, desde el panel o la API de Storage, y solo si está vacío.
  select count(*) into v_fotos from storage.objects where bucket_id = 'recetario-fotos';
  raise notice '246 rollback: el bucket recetario-fotos queda (privado, sin políticas, % archivos); se borra desde Storage si hace falta', v_fotos;
  if to_regprocedure('public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)') is not null
     or to_regprocedure('public._recetario_mis_locales()') is not null then
    raise exception '246 rollback: quedó alguna función de la 246';
  end if;
end $rb246$;
commit;
