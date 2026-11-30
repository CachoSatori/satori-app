-- P2 · bitácora TEMPORAL de pos_ndf_tickets (docs/specs/SPEC-pos-cuenta-al-pagarse.md §5, P2–P4).
-- SOLO STAGING (ref hwiatgicyyqyezqwldia). NO es migración: no va a supabase/migrations ni al ledger.
-- Se borra con p2_bitacora_borrar.sql después de 2 servicios completos.
--
-- Qué guarda: una fila por INSERT de factura y por UPDATE que cambie estado, total_crc, fecha_registra o
-- fecha_cierra (el agente reescribe cada ~75 s las R/X sin cambios: esas relecturas NO se guardan).
-- Nunca frena la ingesta: si la bitácora falla, el trigger avisa (WARNING) y el upsert sigue.

begin;
set local lock_timeout = '5s';

-- Guarda: aborta si esta base NO es staging. Identificador del clúster de staging leído el 30-nov-2026.
do $$
begin
  if (select system_identifier::text from pg_control_system()) <> '7642734024280108049' then
    raise exception 'P2: esta base no es staging (hwiatgic…). No se crea nada.';
  end if;
  -- Sin el agente de staging subiendo, la prueba no sirve.
  if (select max(ingested_at) from public.pos_ndf_tickets) < now() - interval '10 minutes' then
    raise exception 'P2: staging no recibe datos del PoS en vivo. No se crea nada.';
  end if;
end $$;

create table public.tmp_p2_bitacora (
  id              bigint generated always as identity primary key,
  op              text        not null,            -- INSERT | UPDATE
  local           text        not null,
  numero_factura  text        not null,
  estado_viejo    text,
  estado_nuevo    text,
  total_viejo     numeric,
  total_nuevo     numeric,
  fecha_registra  timestamptz,
  fecha_cierra    timestamptz,
  visto_en        timestamptz not null default now()
);
create index tmp_p2_bitacora_fact on public.tmp_p2_bitacora (local, numero_factura, id);

-- Sin acceso desde la API: RLS sin políticas + sin grants. Solo postgres / service_role.
alter table public.tmp_p2_bitacora enable row level security;
revoke all on public.tmp_p2_bitacora from public, anon, authenticated;

create function public.tmp_p2_bitacora_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $f$
begin
  begin
    if tg_op = 'INSERT' then
      insert into public.tmp_p2_bitacora (op, local, numero_factura, estado_nuevo, total_nuevo, fecha_registra, fecha_cierra)
      values ('INSERT', new.local, new.numero_factura, new.estado, new.total_crc, new.fecha_registra, new.fecha_cierra);
    else
      insert into public.tmp_p2_bitacora (op, local, numero_factura, estado_viejo, estado_nuevo, total_viejo, total_nuevo,
                                          fecha_registra, fecha_cierra)
      values ('UPDATE', new.local, new.numero_factura, old.estado, new.estado, old.total_crc, new.total_crc,
              new.fecha_registra, new.fecha_cierra);
    end if;
  exception when others then
    raise warning 'P2 bitácora: no se anotó % % (%)', new.local, new.numero_factura, sqlerrm;
  end;
  return null;
end $f$;
revoke all on function public.tmp_p2_bitacora_trg() from public, anon, authenticated;

create trigger tmp_p2_bitacora_ins after insert on public.pos_ndf_tickets
  for each row execute function public.tmp_p2_bitacora_trg();
create trigger tmp_p2_bitacora_upd after update on public.pos_ndf_tickets
  for each row
  when (old.estado is distinct from new.estado or old.total_crc is distinct from new.total_crc
        or old.fecha_registra is distinct from new.fecha_registra or old.fecha_cierra is distinct from new.fecha_cierra)
  execute function public.tmp_p2_bitacora_trg();

-- Foto inicial: las R vivas al crear, para saber cuáles ya existían (no cuentan para la latencia).
insert into public.tmp_p2_bitacora (op, local, numero_factura, estado_nuevo, total_nuevo, fecha_registra, fecha_cierra)
select 'FOTO', t.local, t.numero_factura, t.estado, t.total_crc, t.fecha_registra, t.fecha_cierra
  from public.pos_ndf_tickets t where t.estado = 'R';

commit;

select 'P2 bitácora creada' as ok, now() at time zone 'America/Costa_Rica' as hora_cr,
       (select count(*) from public.tmp_p2_bitacora where op = 'FOTO') as r_en_foto;
