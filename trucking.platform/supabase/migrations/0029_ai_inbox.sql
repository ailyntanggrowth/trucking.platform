-- Torre de Control (4 dic 2026): bandeja del asistente de IA. Cada documento que
-- la IA lee queda aquí: si está claro se anota la carga y queda como 'added'; si
-- falta algo, 'review' hasta que la dueña lo complete. No cambia ninguna tabla
-- existente. Solo el servidor (service role) la toca.

create table if not exists ai_inbox (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  created_at timestamptz not null default now(),
  source text not null default 'subida',
  kind text not null default 'load' check (kind in ('load', 'cancel')),
  status text not null check (status in ('review', 'added', 'duplicate', 'cancelled', 'dismissed')),
  file_path text not null default '',
  file_name text not null default '',
  message_text text not null default '',
  extracted jsonb not null default '{}'::jsonb,
  reasons jsonb not null default '[]'::jsonb,
  load_id uuid,
  resolved_at timestamptz
);
create index if not exists ai_inbox_company_status on ai_inbox (company_id, status, created_at desc);
alter table ai_inbox enable row level security;

insert into storage.buckets (id, name, public)
values ('ai-documents', 'ai-documents', false)
on conflict (id) do nothing;
