-- PASO 1 — correr ANTES de publicar el código. Solo agrega cosas; no cambia ni borra datos.
-- Límite de intentos de PIN por cuenta.
create table if not exists public.panel_login_attempts (
  email text primary key,
  attempts int not null default 0,
  window_start timestamptz not null default now()
);
alter table public.panel_login_attempts enable row level security;
revoke all on public.panel_login_attempts from anon, authenticated;
grant all on public.panel_login_attempts to service_role;

-- Cuenta un intento en una sola operación (sirve aunque lleguen muchos a la vez)
create or replace function public.panel_pin_attempt(p_email text, p_max int, p_minutes int)
returns boolean language sql as $$
  insert into public.panel_login_attempts as a (email, attempts) values (p_email, 1)
  on conflict (email) do update set
    attempts = case when a.window_start < now() - make_interval(mins => p_minutes) then 1 else a.attempts + 1 end,
    window_start = case when a.window_start < now() - make_interval(mins => p_minutes) then now() else a.window_start end
  returning attempts <= p_max;
$$;
revoke all on function public.panel_pin_attempt(text, int, int) from public, anon, authenticated;
grant execute on function public.panel_pin_attempt(text, int, int) to service_role;

select 'paso 1 listo' as resultado;
