-- M12 · Egresos de mercadería sin proveedor (supplier_id nulo), por mes y por camino de alta.
-- Camino: foto enlazada (documents.linked_movement_id) · adjunto sin documento · alta manual sin foto.
-- Mide: si «deuda por proveedor» es confiable. Decide: D-A2 (spec §7.2, M12).
-- Solo lectura. Conteos y porcentajes; sin proveedores, descripciones ni montos.
select to_char(m.created_at at time zone 'America/Costa_Rica', 'YYYY-MM') as mes,
       case when exists (select 1 from documents d where d.linked_movement_id = m.id) then 'foto_enlazada'
            when jsonb_array_length(coalesce(m.attachments, '[]'::jsonb)) > 0 then 'adjunto_sin_documento'
            else 'manual_sin_foto' end as camino,
       count(*) as egresos,
       count(*) filter (where m.supplier_id is null) as sin_proveedor,
       count(*) filter (where m.supplier_id is null and nullif(btrim(m.supplier_name), '') is not null) as sin_id_pero_con_nombre_texto,
       round(100.0 * count(*) filter (where m.supplier_id is null) / count(*), 1) as pct_sin_proveedor,
       count(*) filter (where m.supplier_id is null and m.status = 'pendiente') as sin_proveedor_pendientes
from cash_movements m
where m.movement_type = 'egreso_mercaderia'
group by 1, 2
order by 1, 2
limit 100;
