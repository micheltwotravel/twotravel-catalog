-- Tabla donde los proveedores guardan su formulario 2027
create table if not exists public.supplier_updates_2027 (
  id              uuid primary key default gen_random_uuid(),
  nit             text not null,
  name            text,
  contact         text,
  phone           text,
  email           text,
  city            text,
  rates_changed   boolean default false,
  rate_link       text default '',
  rate_file_name  text default '',
  comments        text default '',
  submitted_at    timestamptz default now(),
  status          text default 'submitted'
);

alter table public.supplier_updates_2027 enable row level security;

-- Acceso público: proveedores pueden insertar/actualizar sin autenticación
create policy "public insert updates" on public.supplier_updates_2027
  for insert with check (true);

create policy "public select updates" on public.supplier_updates_2027
  for select using (true);

create policy "public update updates" on public.supplier_updates_2027
  for update using (true) with check (true);
