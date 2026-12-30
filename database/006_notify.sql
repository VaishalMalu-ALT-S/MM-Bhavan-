-- Guest messages (SMS or WhatsApp). Off until a branch turns it on in the seating rules.
alter table floor_rules add column if not exists notify_channel text not null default 'off' check (notify_channel in ('off','sms','whatsapp'));
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null,
  channel text not null check (channel in ('sms','whatsapp')), to_phone text not null, template text not null, body text not null,
  status text not null default 'queued' check (status in ('queued','sent','failed')),
  attempts int not null default 0, error text, ref text, provider_id text,
  created_at timestamptz not null default now(), sent_at timestamptz
);
create index if not exists notifications_branch_at on notifications(branch_id, created_at desc);
create index if not exists notifications_retry on notifications(status, attempts) where status <> 'sent';
