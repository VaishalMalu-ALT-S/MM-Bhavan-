-- Seating rules, joined tables, booking buffers and an automatic table time log.
create table if not exists floor_rules (
  branch_id uuid primary key references branches(id), tenant_id uuid not null,
  buffer_min int not null default 15 check (buffer_min between 0 and 120),        -- gap kept between two parties on one table
  grace_min int not null default 15 check (grace_min between 5 and 120),          -- a booking is released this long after its time
  paid_to_clean_min int not null default 3 check (paid_to_clean_min between 0 and 60),
  auto_free_min int not null default 0 check (auto_free_min between 0 and 120),   -- 0 means staff mark a cleaned table free
  max_join int not null default 3 check (max_join between 1 and 6),
  max_days_ahead int not null default 60 check (max_days_ahead between 1 and 365),
  open_hour int not null default 7 check (open_hour between 0 and 23),
  close_hour int not null default 23 check (close_hour between 1 and 24),
  dur_small int not null default 45, dur_mid int not null default 60, dur_large int not null default 75, dur_group int not null default 100
);
alter table reservations add column if not exists duration_min int;
alter table reservations add column if not exists table_ids jsonb;
alter table reservations add column if not exists seated_at timestamptz;
alter table reservations add column if not exists note text;
alter table dining_tables add column if not exists joinable boolean not null default true;
create index if not exists reservations_branch_at on reservations(branch_id, at);

create table if not exists table_log (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null,
  table_id uuid not null, status text not null, covers int, at timestamptz not null default now()
);
create index if not exists table_log_table_at on table_log(table_id, at);

-- Every status change is logged automatically, and joined tables follow the table they are joined to.
create or replace function table_status_changed() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status then
    insert into table_log(tenant_id, branch_id, table_id, status, covers) values (new.tenant_id, new.branch_id, new.id, new.status, new.covers);
    if new.status = 'free' then
      update dining_tables set status='free', covers=null, seated_at=null, merged_into=null where merged_into = new.id;
    else
      update dining_tables set status=new.status, seated_at=new.seated_at where merged_into = new.id;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists table_status_log on dining_tables;
create trigger table_status_log after update of status on dining_tables for each row execute function table_status_changed();
