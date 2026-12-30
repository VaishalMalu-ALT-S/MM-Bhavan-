-- MM Bhavan Restaurant ERP: core schema
-- Multi-tenant: every business table carries org_id and is protected by row level security.

create extension if not exists pgcrypto;

-- ---------- enums ----------
create type role_key as enum (
  'platform_admin','head_office_admin','franchise_owner','branch_manager','cashier','captain',
  'kitchen_staff','storekeeper','purchase_officer','production_supervisor','accountant','delivery_rider','auditor'
);
create type order_channel as enum ('dine_in','takeaway','own_delivery','swiggy','zomato');
create type order_status as enum ('placed','in_kitchen','ready','served','dispatched','billed','paid','cancelled','refunded');
create type table_status as enum ('free','seated','ordered','served','bill_printed','paid','needs_cleaning','reserved');
create type pay_mode as enum ('cash','upi','card','wallet','credit_account');
create type kot_status as enum ('new','preparing','ready','served','cancelled');
create type shift_status as enum ('open','closed');
create type ownership as enum ('owned','franchise');

-- ---------- tenancy ----------
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  legal_name text,
  created_at timestamptz not null default now()
);

create table branches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  code text not null,
  ownership ownership not null default 'owned',
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  fssai text check (fssai is null or fssai ~ '^[0-9]{14}$'),
  fssai_expiry date,
  tax_regime text not null default 'restaurant_5_no_itc',
  service_charge_pct numeric(5,2) not null default 0,
  address text,
  live boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  org_id uuid references organizations(id) on delete cascade,
  full_name text not null,
  phone text,
  pin_hash text,                        -- 4 to 6 digit PIN for POS and captain app, stored as a hash
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  branch_id uuid references branches(id) on delete cascade,  -- null means all branches
  role role_key not null,
  unique (user_id, branch_id, role)
);

create table role_permissions (
  org_id uuid not null references organizations(id) on delete cascade,
  role role_key not null,
  module text not null,
  level text not null check (level in ('none','view','edit','approve','full')),
  primary key (org_id, role, module)
);

create table approval_limits (
  org_id uuid not null references organizations(id) on delete cascade,
  role role_key not null,
  action text not null,                 -- discount_pct, refund_amount, cash_difference, wastage_amount
  limit_value numeric(12,2) not null,
  primary key (org_id, role, action)
);

-- helper functions used by policies
create or replace function public.current_org() returns uuid
language sql stable security definer set search_path = public as
$$ select org_id from profiles where id = auth.uid() $$;

create or replace function public.has_role(r role_key[]) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from memberships m where m.user_id = auth.uid() and m.role = any(r)) $$;

create or replace function public.can_see_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from memberships m where m.user_id = auth.uid() and (m.branch_id is null or m.branch_id = b)) $$;

-- ---------- menu ----------
create table menu_categories (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  sort int not null default 0
);

create table menu_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  category_id uuid references menu_categories(id),
  short_code text not null,
  name_en text not null,
  name_ta text,
  name_hi text,
  veg boolean not null default true,
  jain_option boolean not null default false,
  allergens text[] not null default '{}',
  sac_code text not null default '9963',
  tax_rate numeric(5,2) not null default 5,
  station text not null default 'dosa_tawa',
  prep_minutes int not null default 8,
  serve_from time,
  serve_to time,
  base_price numeric(10,2) not null check (base_price >= 0),
  photo_url text,
  active boolean not null default true,
  unique (org_id, short_code)
);

create table price_lists (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  channel order_channel,
  branch_id uuid references branches(id),
  effective_from date not null default current_date
);

create table price_list_items (
  price_list_id uuid references price_lists(id) on delete cascade,
  item_id uuid references menu_items(id) on delete cascade,
  price numeric(10,2) not null check (price >= 0),
  primary key (price_list_id, item_id)
);

create table item_availability (
  branch_id uuid references branches(id) on delete cascade,
  item_id uuid references menu_items(id) on delete cascade,
  available boolean not null default true,
  until timestamptz,
  primary key (branch_id, item_id)
);

-- ---------- floor ----------
create table floors (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches(id) on delete cascade,
  name text not null,
  sort int not null default 0
);

create table dining_tables (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches(id) on delete cascade,
  floor_id uuid references floors(id) on delete set null,
  label text not null,
  seats int not null default 4,
  status table_status not null default 'free',
  captain_id uuid references auth.users(id),
  unique (branch_id, label)
);

-- ---------- customers ----------
create table customers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  phone text not null,
  name text,
  birthday date,
  anniversary date,
  food_pref text,
  marketing_consent boolean not null default false,
  points int not null default 0 check (points >= 0),
  credit_limit numeric(12,2),
  credit_approved boolean not null default false,
  unique (org_id, phone)
);

-- ---------- shifts ----------
create table shifts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches(id) on delete cascade,
  counter text not null,
  cashier_id uuid not null references auth.users(id),
  status shift_status not null default 'open',
  opening_float numeric(10,2) not null default 0,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  counted_cash numeric(12,2),
  expected_cash numeric(12,2),
  difference numeric(12,2),
  difference_approved_by uuid references auth.users(id)
);
-- one open shift per counter
create unique index one_open_shift_per_counter on shifts (branch_id, counter) where status = 'open';

create table cash_movements (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references shifts(id) on delete cascade,
  kind text not null check (kind in ('in','out','drop')),
  amount numeric(10,2) not null check (amount > 0),
  reason text not null,
  by_user uuid references auth.users(id),
  at timestamptz not null default now()
);

-- ---------- orders ----------
create table bill_series (
  branch_id uuid not null references branches(id) on delete cascade,
  fy text not null,                     -- e.g. 25-26
  last_no int not null default 0,
  primary key (branch_id, fy)
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references branches(id) on delete cascade,
  channel order_channel not null,
  status order_status not null default 'placed',
  table_id uuid references dining_tables(id),
  customer_id uuid references customers(id),
  shift_id uuid references shifts(id),
  token_no int,
  bill_no text,                          -- assigned on billing, never reused
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  service_charge numeric(12,2) not null default 0,
  cgst numeric(12,2) not null default 0,
  sgst numeric(12,2) not null default 0,
  round_off numeric(6,2) not null default 0,
  total numeric(12,2) not null default 0,
  offline_id uuid unique,                -- client generated id so offline retries never duplicate
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (branch_id, bill_no)
);
create index orders_branch_status on orders (branch_id, status, created_at desc);

create table order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  item_id uuid not null references menu_items(id),
  name text not null,
  qty numeric(8,2) not null check (qty > 0),
  unit_price numeric(10,2) not null,
  note text,
  cancelled boolean not null default false,
  cancel_reason text
);

create table kots (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  branch_id uuid not null references branches(id) on delete cascade,
  station text not null,
  no int not null,
  status kot_status not null default 'new',
  rush boolean not null default false,
  created_at timestamptz not null default now(),
  ready_at timestamptz
);

create table kot_items (
  kot_id uuid references kots(id) on delete cascade,
  order_item_id uuid references order_items(id) on delete cascade,
  primary key (kot_id, order_item_id)
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  mode pay_mode not null,
  amount numeric(12,2) not null check (amount > 0),
  reference text,                        -- UPI UTR, card slip, wallet ref
  confirmed boolean not null default false,   -- UPI is true only after provider confirmation or manager UTR check
  confirmed_by uuid references auth.users(id),
  shift_id uuid references shifts(id),
  at timestamptz not null default now()
);

-- ---------- inventory ----------
create table stores (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches(id) on delete cascade,
  name text not null
);

create table materials (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  unit text not null,
  par numeric(12,3) not null default 0,
  reorder_at numeric(12,3) not null default 0,
  track_expiry boolean not null default false
);

create table stock_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete cascade,
  material_id uuid not null references materials(id),
  qty numeric(12,3) not null,            -- positive in, negative out
  kind text not null check (kind in ('receipt','sale','wastage','transfer_out','transfer_in','count_adjust')),
  reason text,
  batch text,
  expiry date,
  by_user uuid references auth.users(id),
  at timestamptz not null default now()
);

-- ---------- audit ----------
create table audit_log (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  branch_id uuid,
  user_id uuid,
  action text not null,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);

-- audit rows can be added but never changed or removed
create or replace function public.audit_immutable() returns trigger language plpgsql as
$$ begin raise exception 'audit_log is append only'; end $$;
create trigger audit_no_update before update or delete on audit_log
  for each row execute function public.audit_immutable();

-- ---------- billing rules in the database ----------
-- next bill number per branch and financial year, race safe
create or replace function public.next_bill_no(p_branch uuid) returns text
language plpgsql security definer set search_path = public as
$$
declare
  y int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  m int := extract(month from (now() at time zone 'Asia/Kolkata'))::int;
  fy text := case when m >= 4 then lpad((y % 100)::text,2,'0') || '-' || lpad(((y+1) % 100)::text,2,'0')
                  else lpad(((y-1) % 100)::text,2,'0') || '-' || lpad((y % 100)::text,2,'0') end;
  n int;
begin
  insert into bill_series(branch_id, fy, last_no) values (p_branch, fy, 1)
  on conflict (branch_id, fy) do update set last_no = bill_series.last_no + 1
  returning last_no into n;
  return 'MB/' || fy || '/' || lpad(n::text, 4, '0');
end $$;

-- a paid order cannot be edited, and paid orders must be fully covered by confirmed payments
create or replace function public.guard_paid_order() returns trigger language plpgsql as
$$
declare covered numeric;
begin
  if new.status = 'paid' then
    select coalesce(sum(amount),0) into covered from payments where order_id = new.id and confirmed;
    if covered < new.total then
      raise exception 'order % is not fully paid by confirmed payments (% of %)', new.id, covered, new.total;
    end if;
  end if;
  if old.status = 'paid' and new.status not in ('paid','refunded') then
    raise exception 'a paid order cannot be reopened';
  end if;
  return new;
end $$;
create trigger orders_guard before update on orders for each row execute function public.guard_paid_order();

-- ---------- row level security ----------
alter table organizations enable row level security;
alter table branches enable row level security;
alter table profiles enable row level security;
alter table memberships enable row level security;
alter table role_permissions enable row level security;
alter table approval_limits enable row level security;
alter table menu_categories enable row level security;
alter table menu_items enable row level security;
alter table price_lists enable row level security;
alter table price_list_items enable row level security;
alter table item_availability enable row level security;
alter table floors enable row level security;
alter table dining_tables enable row level security;
alter table customers enable row level security;
alter table shifts enable row level security;
alter table cash_movements enable row level security;
alter table bill_series enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
alter table kots enable row level security;
alter table kot_items enable row level security;
alter table payments enable row level security;
alter table stores enable row level security;
alter table materials enable row level security;
alter table stock_movements enable row level security;
alter table audit_log enable row level security;

-- org scoped tables
create policy org_read on organizations for select using (id = current_org());
create policy org_rows on branches for select using (org_id = current_org() and can_see_branch(id));
create policy org_manage_branches on branches for all using (org_id = current_org() and has_role(array['head_office_admin','franchise_owner','platform_admin']::role_key[]))
  with check (org_id = current_org());
create policy own_profile on profiles for select using (id = auth.uid() or org_id = current_org());
create policy own_profile_update on profiles for update using (id = auth.uid());
create policy members_read on memberships for select using (org_id = current_org());
create policy members_admin on memberships for all using (org_id = current_org() and has_role(array['head_office_admin','platform_admin']::role_key[])) with check (org_id = current_org());
create policy perms_read on role_permissions for select using (org_id = current_org());
create policy perms_admin on role_permissions for all using (org_id = current_org() and has_role(array['head_office_admin','platform_admin']::role_key[])) with check (org_id = current_org());
create policy limits_read on approval_limits for select using (org_id = current_org());
create policy limits_admin on approval_limits for all using (org_id = current_org() and has_role(array['head_office_admin','platform_admin']::role_key[])) with check (org_id = current_org());

create policy menu_cat_read on menu_categories for select using (org_id = current_org());
create policy menu_cat_write on menu_categories for all using (org_id = current_org() and has_role(array['head_office_admin','branch_manager']::role_key[])) with check (org_id = current_org());
create policy menu_read on menu_items for select using (org_id = current_org());
create policy menu_write on menu_items for all using (org_id = current_org() and has_role(array['head_office_admin','branch_manager']::role_key[])) with check (org_id = current_org());
create policy pl_read on price_lists for select using (org_id = current_org());
create policy pl_write on price_lists for all using (org_id = current_org() and has_role(array['head_office_admin']::role_key[])) with check (org_id = current_org());
create policy pli_read on price_list_items for select using (exists (select 1 from price_lists l where l.id = price_list_id and l.org_id = current_org()));
create policy pli_write on price_list_items for all using (exists (select 1 from price_lists l where l.id = price_list_id and l.org_id = current_org()) and has_role(array['head_office_admin']::role_key[]));

-- branch scoped tables
create policy avail_rw on item_availability for all using (can_see_branch(branch_id) and exists (select 1 from branches b where b.id = branch_id and b.org_id = current_org()))
  with check (can_see_branch(branch_id));
create policy floors_rw on floors for all using (can_see_branch(branch_id) and exists (select 1 from branches b where b.id = branch_id and b.org_id = current_org())) with check (can_see_branch(branch_id));
create policy tables_rw on dining_tables for all using (can_see_branch(branch_id) and exists (select 1 from branches b where b.id = branch_id and b.org_id = current_org())) with check (can_see_branch(branch_id));
create policy customers_rw on customers for all using (org_id = current_org()) with check (org_id = current_org());
create policy shifts_rw on shifts for all using (can_see_branch(branch_id) and exists (select 1 from branches b where b.id = branch_id and b.org_id = current_org())) with check (can_see_branch(branch_id));
create policy cash_rw on cash_movements for all using (exists (select 1 from shifts s where s.id = shift_id and can_see_branch(s.branch_id))) with check (exists (select 1 from shifts s where s.id = shift_id and can_see_branch(s.branch_id)));
create policy series_read on bill_series for select using (can_see_branch(branch_id));
create policy orders_rw on orders for all using (org_id = current_org() and can_see_branch(branch_id)) with check (org_id = current_org() and can_see_branch(branch_id));
create policy oi_rw on order_items for all using (exists (select 1 from orders o where o.id = order_id and o.org_id = current_org() and can_see_branch(o.branch_id))) with check (exists (select 1 from orders o where o.id = order_id and o.org_id = current_org() and can_see_branch(o.branch_id)));
create policy kots_rw on kots for all using (can_see_branch(branch_id) and exists (select 1 from branches b where b.id = branch_id and b.org_id = current_org())) with check (can_see_branch(branch_id));
create policy kotitems_rw on kot_items for all using (exists (select 1 from kots k where k.id = kot_id and can_see_branch(k.branch_id))) with check (exists (select 1 from kots k where k.id = kot_id and can_see_branch(k.branch_id)));
create policy pay_rw on payments for all using (exists (select 1 from orders o where o.id = order_id and o.org_id = current_org() and can_see_branch(o.branch_id))) with check (exists (select 1 from orders o where o.id = order_id and o.org_id = current_org() and can_see_branch(o.branch_id)));
create policy stores_rw on stores for all using (can_see_branch(branch_id) and exists (select 1 from branches b where b.id = branch_id and b.org_id = current_org())) with check (can_see_branch(branch_id));
create policy materials_rw on materials for all using (org_id = current_org()) with check (org_id = current_org());
create policy stock_rw on stock_movements for all using (exists (select 1 from stores s where s.id = store_id and can_see_branch(s.branch_id))) with check (exists (select 1 from stores s where s.id = store_id and can_see_branch(s.branch_id)));
create policy audit_read on audit_log for select using (org_id = current_org() and has_role(array['head_office_admin','franchise_owner','branch_manager','auditor','platform_admin']::role_key[]));
create policy audit_insert on audit_log for insert with check (org_id = current_org());

-- realtime for kitchen, floor and orders
alter publication supabase_realtime add table kots, dining_tables, orders;
