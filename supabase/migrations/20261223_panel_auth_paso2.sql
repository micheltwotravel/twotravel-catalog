-- PASO 2 — correr DESPUÉS de publicar el código y comprobar que el login funciona.
-- Cierra panel_users a la clave pública. No borra datos.
-- Para deshacer: grant select, insert, update, delete on public.panel_users to anon;
--                alter table public.panel_users disable row level security;
alter table public.panel_users enable row level security;
revoke all on public.panel_users from public, anon, authenticated;
grant all on public.panel_users to service_role;

-- Las cuatro primeras columnas deben salir en false y "vistas" vacía
select
  has_table_privilege('anon', 'public.panel_users', 'select') as anon_lee,
  has_table_privilege('anon', 'public.panel_users', 'insert') as anon_crea,
  has_table_privilege('anon', 'public.panel_users', 'update') as anon_cambia,
  has_table_privilege('anon', 'public.panel_users', 'delete') as anon_borra,
  (select string_agg(view_name, ', ') from information_schema.view_table_usage
    where table_schema = 'public' and table_name = 'panel_users') as vistas;
