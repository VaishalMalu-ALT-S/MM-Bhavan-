-- Kitchen flow: who took a ticket, calls to the floor or the guest, and stop-cooking alerts.
alter table kots add column if not exists taken_by uuid;
alter table kots add column if not exists taken_at timestamptz;
alter table kots add column if not exists called_at timestamptz;
alter table kots add column if not exists call_count int not null default 0;
alter table kots add column if not exists ack_cancel boolean not null default false;
