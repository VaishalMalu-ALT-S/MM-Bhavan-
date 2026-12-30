-- Expenses are never erased. A mistaken one is voided with a reason and drops out of every total.
alter table expenses add column if not exists voided_at timestamptz;
alter table expenses add column if not exists void_reason text;
alter table expenses add column if not exists voided_by uuid;
