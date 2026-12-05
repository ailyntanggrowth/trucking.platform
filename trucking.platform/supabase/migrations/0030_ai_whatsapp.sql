-- Torre de Control conectada a WhatsApp (4 dic 2026). Solo tablas y columnas
-- NUEVAS: no cambia cargas, choferes ni salarios. Solo el servidor las toca
-- (RLS activo sin políticas).

-- De qué mensaje de WhatsApp salió cada aviso (el índice único evita repetirlo
-- si el mensajero lo manda dos veces).
alter table ai_inbox add column if not exists wa_group_id text not null default '';
alter table ai_inbox add column if not exists wa_message_id text;
alter table ai_inbox add column if not exists wa_sender text not null default '';
create unique index if not exists ai_inbox_wa_message on ai_inbox (company_id, wa_message_id) where wa_message_id is not null;

-- Interruptor general: apagado, no se mira ningún mensaje.
create table if not exists ai_wa_settings (
  company_id uuid primary key references companies(id) on delete cascade,
  enabled boolean not null default false,
  enabled_at timestamptz not null default now()
);
alter table ai_wa_settings enable row level security;

-- Solo los grupos encendidos aquí se leen, y solo desde que se encendieron.
create table if not exists ai_wa_groups (
  company_id uuid not null references companies(id) on delete cascade,
  group_id text not null,
  name text not null default '',
  enabled boolean not null default false,
  activated_at timestamptz not null default now(),
  primary key (company_id, group_id)
);
alter table ai_wa_groups enable row level security;

-- Cómo les dicen en el grupo. Aparte de drivers.card_alias, que usa Combustible.
create table if not exists ai_nicknames (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  nickname text not null,
  driver_id uuid not null references drivers(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (company_id, nickname)
);
alter table ai_nicknames enable row level security;

insert into ai_nicknames (company_id, nickname, driver_id)
select d.company_id, n.nickname, d.id
from (values ('Chino', 'ALVARO VAZQUEZ'), ('Carlos 2', 'Carlos González')) as n(nickname, driver_name)
join drivers d on d.name = n.driver_name and d.company_id = '00000000-0000-0000-0000-000000000001'
on conflict do nothing;
