-- Walk-in waiting list.
create table if not exists waitlist (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null references branches(id),
  no int not null,                                   -- token number, restarts every day
  business_date date not null,
  name text not null, phone text, guests int not null check (guests between 1 and 60), note text,
  status text not null default 'waiting' check (status in ('waiting','notified','seated','left','no_show')),
  joined_at timestamptz not null default now(), notified_at timestamptz, seated_at timestamptz, ended_at timestamptz,
  table_ids jsonb,                                   -- the tables held for a guest who was called
  quote_min int,                                     -- wait promised when they joined
  by_user uuid
);
create index if not exists waitlist_branch_status on waitlist(branch_id, status, joined_at);
create unique index if not exists waitlist_token on waitlist(branch_id, business_date, no);
