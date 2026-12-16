-- FIVE STAR (16 dic 2026, pedido de la dueña): el petróleo de cada recorrido
-- de los choferes de Lázaro se pone A MANO (ella lo saca de otra aplicación,
-- en bruto). La clave es el chofer + el día en que salió de FL. Solo lo usa
-- el código de Five Star (lib/fivestar/trip-fuel-actions.ts); M&A no la lee.
-- Aplicar manualmente en el SQL Editor de Supabase, igual que las anteriores.

create table if not exists fivestar_trip_fuel (
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null references drivers(id) on delete cascade,
  trip_start date not null,
  fuel_amount numeric(12,2) not null check (fuel_amount >= 0),
  updated_at timestamptz not null default now(),
  primary key (company_id, driver_id, trip_start)
);
alter table fivestar_trip_fuel enable row level security;
