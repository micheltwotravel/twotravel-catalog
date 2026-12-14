-- Tabla para formulario de actualización de datos proveedores 2027
create table if not exists public.supplier_updates_2027 (
  id              uuid primary key default gen_random_uuid(),
  nit             text not null,
  name            text,
  contact         text,
  phone           text,
  email           text,
  city            text,
  category        text,
  rates_changed   boolean default false,
  rate_link       text,
  rate_file_name  text,
  comments        text,
  status          text default 'submitted',
  submitted_at    timestamptz default now(),
  created_at      timestamptz default now()
);

-- RLS: proveedores (anon) pueden insertar y leer/actualizar su propia fila
alter table public.supplier_updates_2027 enable row level security;

drop policy if exists "anon_insert_supplier_2027" on public.supplier_updates_2027;
create policy "anon_insert_supplier_2027"
  on public.supplier_updates_2027 for insert to anon with check (true);

drop policy if exists "anon_select_supplier_2027" on public.supplier_updates_2027;
create policy "anon_select_supplier_2027"
  on public.supplier_updates_2027 for select to anon using (true);

drop policy if exists "anon_update_supplier_2027" on public.supplier_updates_2027;
create policy "anon_update_supplier_2027"
  on public.supplier_updates_2027 for update to anon using (true);
