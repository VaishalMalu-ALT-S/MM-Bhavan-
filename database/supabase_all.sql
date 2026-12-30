-- MM Bhavan Restaurant ERP: the complete database in one script.
-- Generated from the numbered files by mm-bhavan-erp/scripts/bundle-sql.mjs. Do not edit by hand: change a numbered file, then run: npm run sql:bundle
-- Paste all of it into the Supabase SQL editor and press Run, once, on an empty database. Running it twice fails on the first object that already exists.
-- Afterwards run "npm run bootstrap" once (it needs PLATFORM_PASSWORD) to create the first platform sign-in.
create table if not exists _migrations(name text primary key, at timestamptz default now());

-- ======================================================== 001_schema.sql
-- MM Bhavan Restaurant ERP: schema (PostgreSQL 15+, also runs on Supabase and PGlite).
-- Source of truth: "MM Bhavan Restaurant ERP Requirements" Draft 0.1. Rule ids are cited in comments.
-- Tenant isolation (BR-ROLE-03, BR-MIS-01): every table carries tenant_id; the application repository
-- layer adds tenant_id (and branch / franchise scope) to every statement. See src/server/scope.ts.
-- Money is numeric(14,2) in rupees. Timestamps are timestamptz (IST is a display concern).

create table if not exists tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,                      -- workspace code typed at sign-in
  name text not null,
  app_name text not null,                         -- AC-SET-01 white label
  logo_url text, primary_color text default '#02553B', accent_color text default '#986F2A',
  bill_header text default '', bill_footer text default 'Thank you. Visit again.',
  prices_tax_inclusive boolean not null default false,        -- BR-POS-05
  rounding text not null default 'rupee' check (rounding in ('none','rupee')),
  service_charge_on boolean not null default false,           -- BR-POS-10
  service_charge_pct numeric(5,2) not null default 0,
  packing_default numeric(8,2) not null default 0,            -- BR-POS-09 order-type default
  negative_stock_allowed boolean not null default true,       -- BR-INV-01
  cash_diff_limit numeric(10,2) not null default 100,         -- BR-SHF-03
  discount_limit_default numeric(5,2) not null default 10,
  reserve_block_size int not null default 200,                -- offline settings
  sync_interval_s int not null default 30,
  loyalty_earn_pct numeric(5,2) not null default 1,           -- Module 7
  loyalty_point_value numeric(6,2) not null default 1,
  loyalty_expiry_days int not null default 365,
  points_same_bill boolean not null default false,            -- BR-CUS-03 (false = cannot redeem on earning bill)
  fy_start_month int not null default 4,
  time_zone text not null default 'Asia/Kolkata', currency text not null default 'INR',
  default_lang text not null default 'en' check (default_lang in ('en','ta','hi')),
  bill_langs text not null default 'en' check (bill_langs in ('en','en+ta','en+hi')),
  plan text not null default 'standard', status text not null default 'active',
  support_access_until timestamptz,                           -- BR-USR-03
  yield_variance_pct numeric(5,2) not null default 5,         -- BR-PRD-02
  po_receipt_tolerance_pct numeric(5,2) not null default 5,   -- BR-PUR-01
  reserve_hold_min int not null default 15,                   -- BR-FLR-04
  seat_wise_ordering boolean not null default false,          -- BR-FLR-01
  e_invoice_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists franchise_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null, owner_name text, agreement_ref text,
  royalty_pct numeric(5,2) not null default 0, marketing_pct numeric(5,2) not null default 0,
  min_monthly numeric(12,2) not null default 0, software_fee numeric(12,2) not null default 0,
  royalty_includes_aggregator boolean not null default true,  -- BR-FIN-01
  customer_data_owner text not null default 'brand' check (customer_data_owner in ('brand','franchisee')), -- BR-CUS-04
  can_add_local_items boolean not null default false,         -- BR-MNU-01
  approved_vendor_only boolean not null default true,         -- BR-PUR-03
  status text not null default 'active'
);

create table if not exists price_lists (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null, region text, channel text, branch_id uuid,
  from_time time, to_time time                                -- time-of-day price lists
);

create table if not exists branches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  franchise_group_id uuid references franchise_groups(id),
  code text not null, name text not null, address text not null default '', state text not null default 'Tamil Nadu',
  region text, gstin text, fssai_no text, fssai_expiry date,
  ownership text not null default 'owned' check (ownership in ('owned','franchise')),
  tax_regime text not null default 'regular' check (tax_regime in ('regular','composition')),   -- BR-POS-04
  gst_rate numeric(5,2) not null default 5,                    -- BR-POS-03 default rate
  price_list_id uuid references price_lists(id),
  open_time time default '06:00', close_time time default '23:00',
  upi_vpa text, upi_merchant_id text, card_terminal text,
  swiggy_store_id text, zomato_store_id text,
  bill_langs text,                                             -- per-branch override of tenant
  status text not null default 'draft' check (status in ('draft','live','closed')),               -- BR-BRN-01/04
  copied_from uuid, created_at timestamptz not null default now(),
  constraint gstin_fmt check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  constraint fssai_fmt check (fssai_no is null or fssai_no ~ '^[0-9]{14}$'),                      -- BR-POS-02
  unique (tenant_id, code)
);
alter table price_lists add constraint price_lists_branch_fk foreign key (branch_id) references branches(id);

create table if not exists counters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id), branch_id uuid not null references branches(id),
  code text not null, name text not null, bill_prefix text not null,   -- BR-POS-01 prefix per counter
  unique (branch_id, code), unique (branch_id, bill_prefix)
);

create table if not exists devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id), branch_id uuid not null references branches(id),
  counter_id uuid references counters(id),
  kind text not null check (kind in ('pos','captain','kds','printer','drawer','display')),
  name text not null, station text, paper_mm int default 80,
  token_hash text, active boolean not null default true, last_seen timestamptz,
  unique (tenant_id, name)
);

create table if not exists roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  key text not null, name text not null, level text not null check (level in ('platform','tenant','franchise','branch')),
  is_custom boolean not null default false,
  discount_limit_pct numeric(5,2) not null default 0,         -- Module 16 approval limits
  refund_limit numeric(12,2) not null default 0,
  cash_diff_limit numeric(10,2) not null default 0,
  can_approve boolean not null default false,
  permissions jsonb not null default '{}'::jsonb,             -- { "pos":"E", "finance":"F" ... }
  unique (tenant_id, key)
);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants(id),                      -- null = platform staff
  staff_code text not null, name text not null, email text, phone text,
  password_hash text, pin_hash text,                          -- BR-USR-02 PIN personal
  lang text not null default 'en', active boolean not null default true,
  failed_pins int not null default 0, locked_until timestamptz,
  totp_secret text, two_step boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, staff_code)
);

create table if not exists user_roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants(id),
  user_id uuid not null references users(id), role_id uuid not null references roles(id),
  franchise_group_id uuid references franchise_groups(id), branch_id uuid references branches(id),
  unique (user_id, role_id, branch_id, franchise_group_id)
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id), device_id uuid references devices(id),
  created_at timestamptz not null default now(), expires_at timestamptz not null, revoked boolean not null default false
);

-- Audit (BR-ROLE-02, AC-USR-03, BR-SET-01, AC-SET-03). Append only.
create table if not exists audit_logs (
  id bigserial primary key,
  tenant_id uuid, branch_id uuid, user_id uuid, approver_id uuid, device_id uuid,
  action text not null, entity text, entity_id text, reason text,
  old_value jsonb, new_value jsonb, at timestamptz not null default now()
);
create or replace function audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'audit_logs is append only'; end $$;
drop trigger if exists audit_no_change on audit_logs;
create trigger audit_no_change before update or delete on audit_logs for each row execute function audit_immutable();
create index if not exists audit_tenant_at on audit_logs(tenant_id, at desc);

create table if not exists alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null, branch_id uuid,
  kind text not null,   -- void_over_limit, discount_over_limit, cash_short, stock_variance, device_offline, licence_expiry, low_stock, yield_variance, low_rating
  severity text not null default 'warn', message text not null, ref text,
  created_at timestamptz not null default now(), ack_by uuid, ack_at timestamptz,
  unique (tenant_id, kind, ref)
);

-- Menu -------------------------------------------------------------------------------------------
create table if not exists menu_categories (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
  name_en text not null, name_ta text, name_hi text, sort int not null default 0, active boolean not null default true
);
create table if not exists menu_items (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
  category_id uuid references menu_categories(id), short_code text not null,
  name_en text not null, name_ta text, name_hi text, description text, photo text,
  veg boolean not null default true, jain boolean not null default false, allergens text[] default '{}',
  barcode text, tax_rate numeric(5,2) not null default 5, sac text not null default '9963',  -- Module 10
  station text not null default 'meals' check (station in ('dosa','meals','beverages','sweets','none')),
  prep_secs int not null default 300,                          -- BR-KDS-01
  serve_from time, serve_to time,                              -- AC-POS-05
  packing_charge numeric(8,2) not null default 0,
  calories int,
  owner_franchise_id uuid references franchise_groups(id),     -- local item of a franchisee
  approved boolean not null default true,                      -- BR-MNU-01
  active boolean not null default true, created_at timestamptz not null default now(),
  unique (tenant_id, short_code)
);
create table if not exists item_variants (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, item_id uuid not null references menu_items(id),
  name_en text not null, name_ta text, price_delta numeric(10,2) not null default 0, is_addon boolean not null default false
);
create table if not exists price_list_entries (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, price_list_id uuid not null references price_lists(id),
  item_id uuid not null references menu_items(id), price numeric(10,2) not null check (price >= 0),
  effective_from timestamptz not null default now(), published_by uuid,   -- BR-MNU-02
  unique (price_list_id, item_id, effective_from)
);
create table if not exists item_availability (
  tenant_id uuid not null, branch_id uuid not null references branches(id), item_id uuid not null references menu_items(id),
  available boolean not null default true, updated_at timestamptz not null default now(), primary key (branch_id, item_id)
);
create table if not exists todays_pick (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, item_id uuid not null references menu_items(id),
  price numeric(10,2) not null, serve_until time, branch_ids uuid[] default '{}', set_by uuid, set_at timestamptz not null default now(), active boolean not null default true
);

create table if not exists materials (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
  name text not null, unit text not null,                      -- base unit: kg, l, nos
  purchase_unit text, purchase_factor numeric(12,4) not null default 1,   -- 25 kg bag -> kg
  category text not null default 'raw', perishable boolean not null default false,
  semi_finished boolean not null default false, brand_critical boolean not null default false,
  last_cost numeric(12,4) not null default 0, active boolean not null default true,
  unique (tenant_id, name)
);
create table if not exists recipes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, item_id uuid references menu_items(id),
  material_id uuid references materials(id),                   -- sub-recipe output (batter, sambar)
  version int not null default 1, effective_from timestamptz not null default now(),
  yield_qty numeric(12,4) not null default 1, wastage_pct numeric(5,2) not null default 0, created_by uuid,
  check (item_id is not null or material_id is not null)
);
create table if not exists recipe_lines (
  id uuid primary key default gen_random_uuid(), recipe_id uuid not null references recipes(id),
  material_id uuid not null references materials(id), qty numeric(14,5) not null check (qty > 0)  -- per portion/yield, base unit
);

-- Customers (BR-CUS-01..04) -----------------------------------------------------------------------
create table if not exists customers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
  franchise_group_id uuid references franchise_groups(id),
  phone text not null, name text, email text, birthday date, anniversary date, diet text default 'veg',
  tags text[] default '{}', points int not null default 0, visits int not null default 0, total_spend numeric(14,2) not null default 0,
  consent_marketing boolean not null default false, consent_at timestamptz, opted_out_at timestamptz,  -- BR-CUS-02
  erased_at timestamptz, created_at timestamptz not null default now(),
  unique (tenant_id, phone)
);
create table if not exists customer_addresses (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, customer_id uuid not null references customers(id),
  label text, line text not null, zone text
);
create table if not exists points_ledger (
  id bigserial primary key, tenant_id uuid not null, customer_id uuid not null references customers(id),
  order_id uuid, delta int not null, kind text not null, expires_at timestamptz, at timestamptz not null default now()
);
create table if not exists feedback (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid, order_id uuid, customer_id uuid,
  rating int not null check (rating between 1 and 5), comment text, at timestamptz not null default now()
);

-- Floor -------------------------------------------------------------------------------------------
create table if not exists floor_areas (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null references branches(id),
  name text not null, sort int not null default 0
);
create table if not exists dining_tables (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null references branches(id),
  area_id uuid not null references floor_areas(id), name text not null, seats int not null default 4,
  x int not null default 0, y int not null default 0,
  status text not null default 'free' check (status in ('free','seated','ordered','served','bill_printed','paid','needs_cleaning','reserved')),
  covers int, seated_at timestamptz, captain_id uuid, merged_into uuid,
  unique (branch_id, name)
);
create table if not exists reservations (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, table_id uuid references dining_tables(id),
  name text not null, phone text, guests int not null, at timestamptz not null, status text not null default 'held'
);

-- Shifts (Module 8) -------------------------------------------------------------------------------
create table if not exists shifts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null references branches(id),
  counter_id uuid not null references counters(id), no int not null, cashier_id uuid not null references users(id),
  business_date date not null, opened_at timestamptz not null default now(), closed_at timestamptz,
  status text not null default 'open' check (status in ('open','closed')),
  float_counts jsonb not null default '{}', float_total numeric(12,2) not null default 0,
  expected_cash numeric(12,2), counted_counts jsonb, counted_total numeric(12,2), diff numeric(12,2), diff_reason text, diff_approver uuid,
  z_report jsonb, reopened_by uuid
);
create unique index if not exists one_open_shift_per_counter on shifts(counter_id) where status = 'open';   -- BR-SHF-01
create table if not exists cash_movements (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, shift_id uuid not null references shifts(id),
  kind text not null check (kind in ('cash_in','cash_out','drop','refund','rider_settle')),
  amount numeric(12,2) not null check (amount > 0), reason text not null, by_user uuid, at timestamptz not null default now()
);
create table if not exists day_end (
  tenant_id uuid not null, branch_id uuid not null references branches(id), business_date date not null,
  closed_by uuid, closed_at timestamptz not null default now(), summary jsonb, primary key (branch_id, business_date)
);

-- Bill series (BR-POS-01) -------------------------------------------------------------------------
create table if not exists bill_series (
  tenant_id uuid not null, branch_id uuid not null references branches(id), counter_id uuid not null references counters(id),
  fy text not null, next_no int not null default 1, primary key (counter_id, fy)
);
create table if not exists bill_blocks (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, counter_id uuid not null,
  device_id uuid not null references devices(id), fy text not null, from_no int not null, to_no int not null,
  used int[] not null default '{}', status text not null default 'open' check (status in ('open','settled')), at timestamptz not null default now()
);
create table if not exists bill_void_numbers (   -- unused block remainder, keeps the series accounted for
  tenant_id uuid not null, counter_id uuid not null, fy text not null, no int not null, reason text not null,
  primary key (counter_id, fy, no)
);

-- Orders ------------------------------------------------------------------------------------------
create table if not exists orders (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
  branch_id uuid not null references branches(id), counter_id uuid references counters(id), shift_id uuid references shifts(id),
  device_id uuid, channel text not null check (channel in ('dine_in','takeaway','own_delivery','swiggy','zomato')),
  status text not null default 'placed' check (status in ('placed','in_kitchen','ready','served','billed','paid','cancelled','refunded')),  -- BR-ORD-03
  table_id uuid references dining_tables(id), token_no int, customer_id uuid references customers(id), covers int,
  captain_id uuid, cashier_id uuid, offline_id text,           -- AC-POS-02 idempotency
  held boolean not null default false, rush boolean not null default false,
  bill_no text, bill_fy text, bill_seq int, bill_type text check (bill_type in ('tax_invoice','bill_of_supply')),
  subtotal numeric(14,2) not null default 0, discount numeric(14,2) not null default 0, discount_pct numeric(5,2), discount_flat numeric(14,2), remove_service boolean not null default false,
  coupon text, packing numeric(12,2) not null default 0, service_charge numeric(12,2) not null default 0,
  taxable numeric(14,2) not null default 0, cgst numeric(14,2) not null default 0, sgst numeric(14,2) not null default 0,
  platform_tax numeric(14,2) not null default 0,               -- BR-DLV-02 tax collected by platform
  round_off numeric(6,2) not null default 0, total numeric(14,2) not null default 0,
  points_redeemed int not null default 0, points_value numeric(12,2) not null default 0,
  is_advance boolean not null default false, advance_paid numeric(14,2) not null default 0, due_at timestamptz, release_at timestamptz,
  ext_ref text, platform_status text, prep_minutes int, accept_by timestamptz, rider_id uuid, delivery_zone text, delivery_address text, delivery_charge numeric(10,2) not null default 0,
  notes text, cancel_reason text, price_list_id uuid, business_date date not null default current_date,
  created_at timestamptz not null default now(), billed_at timestamptz, paid_at timestamptz,
  unique (tenant_id, offline_id)
);
create unique index if not exists bill_no_unique on orders(branch_id, bill_no) where bill_no is not null;       -- BR-POS-01
create index if not exists orders_branch_date on orders(branch_id, business_date);
create index if not exists orders_tenant_status on orders(tenant_id, status);

create table if not exists order_items (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null references orders(id),
  item_id uuid not null references menu_items(id), name text not null, short_code text, veg boolean, qty numeric(8,2) not null check (qty > 0),
  rate numeric(10,2) not null, variant text, addons jsonb default '[]', notes text, tax_rate numeric(5,2) not null default 5, sac text,
  discount numeric(12,2) not null default 0, line_total numeric(14,2) not null default 0,
  station text, prep_secs int, kot_id uuid, kitchen_status text not null default 'unsent' check (kitchen_status in ('unsent','new','started','ready','served')),
  started_at timestamptz, ready_at timestamptz, cancelled boolean not null default false, cancel_reason text, cancelled_after_cooking boolean not null default false,
  recipe_id uuid, unit_cost numeric(12,4)                       -- BR-MNU-03 cost of the bill date
);
create table if not exists kots (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, order_id uuid not null references orders(id),
  no int not null, station text not null, status text not null default 'new' check (status in ('new','started','ready','served')),
  rush boolean not null default false, recalled boolean not null default false, printed boolean not null default false,
  created_at timestamptz not null default now(), ready_at timestamptz, served_at timestamptz
);
create table if not exists order_events (
  id bigserial primary key, tenant_id uuid not null, order_id uuid not null references orders(id),
  user_id uuid, from_status text, to_status text, note text, at timestamptz not null default now()
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, order_id uuid references orders(id),
  shift_id uuid references shifts(id), credit_account_id uuid, advance boolean not null default false,
  mode text not null check (mode in ('cash','upi','card','wallet','credit')),
  amount numeric(14,2) not null check (amount > 0), status text not null default 'confirmed' check (status in ('pending','confirmed','failed','refunded')),
  utr text, provider_ref text, confirmed_by uuid, tendered numeric(14,2), settlement_id uuid, at timestamptz not null default now(),
  check (order_id is not null or credit_account_id is not null)   -- BR-COL-04
);
create table if not exists refunds (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, order_id uuid references orders(id), payment_id uuid references payments(id),
  mode text not null, amount numeric(14,2) not null check (amount > 0), reason text not null, shift_id uuid, approved_by uuid not null, created_by uuid, at timestamptz not null default now()
);
create table if not exists credit_notes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, order_id uuid not null references orders(id),
  no text not null, amount numeric(14,2) not null, reason text not null, approved_by uuid, at timestamptz not null default now(), unique (branch_id, no)
);
create table if not exists credit_accounts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, customer_id uuid references customers(id),
  name text not null, credit_limit numeric(14,2) not null default 0, terms_days int not null default 30, approved_by uuid, active boolean not null default true
);
create table if not exists credit_receipts (    -- payment received against specific bills
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, credit_account_id uuid not null references credit_accounts(id),
  amount numeric(14,2) not null, mode text not null, utr text, allocations jsonb not null default '[]', at timestamptz not null default now(), by_user uuid
);
create table if not exists settlements (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid, provider text not null, settle_date date not null,
  ref text, gross numeric(14,2) not null, fee numeric(14,2) not null default 0, net numeric(14,2) not null, matched boolean not null default false, difference numeric(14,2) not null default 0
);
create table if not exists settlement_lines (
  id uuid primary key default gen_random_uuid(), settlement_id uuid not null references settlements(id), utr text, order_id uuid references orders(id),
  amount numeric(14,2) not null
);
create table if not exists bank_deposits (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, shift_id uuid, business_date date, amount numeric(14,2) not null, bank_ref text, by_user uuid, at timestamptz not null default now()
);

-- Delivery (Module 6) -----------------------------------------------------------------------------
create table if not exists platform_status (
  tenant_id uuid not null, branch_id uuid not null, platform text not null check (platform in ('swiggy','zomato')), store_on boolean not null default true,
  auto_accept boolean not null default false, accept_secs int not null default 180, primary key (branch_id, platform)
);
create table if not exists platform_item_sync (
  id bigserial primary key, tenant_id uuid not null, branch_id uuid not null, item_id uuid not null, platform text not null, available boolean not null, requested_at timestamptz not null default now(), synced_at timestamptz
);
create table if not exists delivery_zones (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, name text not null, charge numeric(8,2) not null default 0, max_km numeric(5,1)
);
create table if not exists deliveries (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null references orders(id), rider_id uuid references users(id),
  status text not null default 'pending' check (status in ('pending','assigned','out','delivered','failed')), cash_to_collect numeric(12,2) not null default 0,
  cash_collected numeric(12,2), settled_shift_id uuid, out_at timestamptz, delivered_at timestamptz
);
create table if not exists order_issues (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, order_id uuid references orders(id),
  kind text not null, detail text, status text not null default 'open', at timestamptz not null default now()
);
create table if not exists aggregator_payouts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, platform text not null, period_from date, period_to date,
  order_value numeric(14,2) not null, commission numeric(14,2) not null default 0, tax_deducted numeric(14,2) not null default 0, net_expected numeric(14,2) not null, net_received numeric(14,2), received_at date
);

-- Inventory (Module 11) ---------------------------------------------------------------------------
create table if not exists stores (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null references branches(id),
  name text not null, kind text not null check (kind in ('main','kitchen','central')), unique (branch_id, name)
);
create table if not exists stock_levels (
  tenant_id uuid not null, store_id uuid not null references stores(id), material_id uuid not null references materials(id),
  qty numeric(16,4) not null default 0, avg_cost numeric(14,4) not null default 0,       -- BR-INV-04
  reorder_level numeric(14,4) not null default 0, par_level numeric(14,4) not null default 0, primary key (store_id, material_id)
);
create table if not exists stock_batches (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, store_id uuid not null references stores(id), material_id uuid not null references materials(id),
  batch_no text, qty numeric(16,4) not null, cost numeric(14,4) not null, received_at timestamptz not null default now(), expiry date
);
create table if not exists stock_moves (
  id bigserial primary key, tenant_id uuid not null, store_id uuid not null references stores(id), material_id uuid not null references materials(id),
  qty numeric(16,4) not null, unit_cost numeric(14,4) not null default 0,
  kind text not null check (kind in ('sale','receipt','issue','transfer_out','transfer_in','wastage','count_adj','production_in','production_out','purchase_return','opening')),
  reason text, ref_type text, ref_id text, by_user uuid, at timestamptz not null default now()
);
create index if not exists stock_moves_ref on stock_moves(ref_type, ref_id);
create table if not exists transfers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, no text not null, from_store uuid not null references stores(id), to_store uuid not null references stores(id),
  status text not null default 'in_transit' check (status in ('in_transit','received','short')), challan text, tax_invoice_id uuid, sent_by uuid, received_by uuid, sent_at timestamptz not null default now(), received_at timestamptz
);
create table if not exists transfer_lines (
  id uuid primary key default gen_random_uuid(), transfer_id uuid not null references transfers(id), material_id uuid not null references materials(id),
  qty_sent numeric(16,4) not null, qty_received numeric(16,4), unit_cost numeric(14,4) not null default 0, batch_id uuid
);
create table if not exists stock_counts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, store_id uuid not null references stores(id), count_date date not null default current_date,
  kind text not null default 'daily', status text not null default 'pending' check (status in ('pending','approved','rejected')), counted_by uuid, approved_by uuid, reason text
);
create table if not exists stock_count_lines (
  id uuid primary key default gen_random_uuid(), count_id uuid not null references stock_counts(id), material_id uuid not null references materials(id),
  expected numeric(16,4) not null, counted numeric(16,4) not null, variance numeric(16,4) not null, value numeric(14,2) not null
);

-- Purchase (Module 12) ----------------------------------------------------------------------------
create table if not exists vendors (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, name text not null, gstin text, fssai_no text, fssai_expiry date,
  payment_terms_days int not null default 15, food_vendor boolean not null default true, approved boolean not null default true, active boolean not null default true,
  constraint v_fssai check (fssai_no is null or fssai_no ~ '^[0-9]{14}$')
);
create table if not exists vendor_rates (
  vendor_id uuid not null references vendors(id), material_id uuid not null references materials(id), rate numeric(14,4) not null, primary key (vendor_id, material_id)
);
create table if not exists indents (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, store_id uuid references stores(id), no text not null,
  status text not null default 'draft' check (status in ('draft','submitted','approved','rejected','ordered')), raised_by uuid, approved_by uuid, needed_by date, at timestamptz not null default now()
);
create table if not exists indent_lines (
  id uuid primary key default gen_random_uuid(), indent_id uuid not null references indents(id), material_id uuid not null references materials(id), qty numeric(16,4) not null, suggested numeric(16,4)
);
create table if not exists purchase_orders (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid, store_id uuid references stores(id), vendor_id uuid not null references vendors(id), no text not null,
  status text not null default 'issued' check (status in ('draft','issued','part_received','received','closed','cancelled')), indent_ids uuid[] default '{}', sent_via text, created_by uuid, at timestamptz not null default now(),
  unique (tenant_id, no)
);
create table if not exists po_lines (
  id uuid primary key default gen_random_uuid(), po_id uuid not null references purchase_orders(id), material_id uuid not null references materials(id), qty numeric(16,4) not null, rate numeric(14,4) not null, received numeric(16,4) not null default 0
);
create table if not exists grns (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, po_id uuid not null references purchase_orders(id), store_id uuid not null references stores(id), no text not null,
  received_by uuid, approved_excess_by uuid, at timestamptz not null default now()
);
create table if not exists grn_lines (
  id uuid primary key default gen_random_uuid(), grn_id uuid not null references grns(id), material_id uuid not null references materials(id),
  qty_accepted numeric(16,4) not null, qty_short numeric(16,4) not null default 0, qty_rejected numeric(16,4) not null default 0, rate numeric(14,4) not null, expiry date, batch_no text
);
create table if not exists supplier_invoices (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, vendor_id uuid not null references vendors(id), po_id uuid references purchase_orders(id), grn_id uuid references grns(id),
  inv_no text not null, inv_date date not null, amount numeric(14,2) not null, expected_amount numeric(14,2), difference numeric(14,2) not null default 0,
  status text not null default 'matched' check (status in ('matched','held','approved','paid')), approved_by uuid, due_date date, paid_at timestamptz,
  unique (vendor_id, inv_no)
);
create table if not exists debit_notes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, vendor_id uuid not null references vendors(id), grn_id uuid, amount numeric(14,2) not null, reason text not null, at timestamptz not null default now()
);

-- Production (Module 13) --------------------------------------------------------------------------
create table if not exists production_plans (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, store_id uuid not null references stores(id), plan_date date not null,
  material_id uuid not null references materials(id), qty numeric(16,4) not null, sources jsonb not null default '{}', status text not null default 'planned', unique (store_id, plan_date, material_id)
);
create table if not exists production_batches (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, store_id uuid not null references stores(id), plan_id uuid references production_plans(id),
  batch_no text not null, material_id uuid not null references materials(id), expected_yield numeric(16,4) not null, actual_yield numeric(16,4),
  variance_pct numeric(7,2), made_at timestamptz, use_by timestamptz, status text not null default 'open' check (status in ('open','made','closed')),
  qc jsonb, qc_signed_by uuid, cost numeric(14,2), unit_cost numeric(14,4), unique (tenant_id, batch_no)
);
create table if not exists batch_inputs (
  id uuid primary key default gen_random_uuid(), batch_id uuid not null references production_batches(id), material_id uuid not null references materials(id), qty numeric(16,4) not null, unit_cost numeric(14,4) not null
);

-- Finance (Module 14) -----------------------------------------------------------------------------
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, category text not null, amount numeric(14,2) not null check (amount > 0),
  spent_on date not null, doc_ref text not null, note text, by_user uuid, at timestamptz not null default now()
);
create table if not exists finance_periods (
  tenant_id uuid not null, month text not null, locked boolean not null default false, locked_by uuid, locked_at timestamptz, reopened_by uuid, reopen_reason text, primary key (tenant_id, month)
);
create table if not exists royalty_statements (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, franchise_group_id uuid not null references franchise_groups(id), branch_id uuid,
  month text not null, net_sales numeric(14,2) not null, royalty numeric(14,2) not null, marketing numeric(14,2) not null, software_fee numeric(14,2) not null, minimum_applied boolean not null default false,
  total numeric(14,2) not null, status text not null default 'draft' check (status in ('draft','approved','invoiced','paid')), invoice_no text, paid numeric(14,2) not null default 0, approved_by uuid,
  unique (franchise_group_id, branch_id, month)
);
create table if not exists tax_invoices (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, no text not null, kind text not null check (kind in ('dispatch','royalty','b2b')),
  buyer_name text, buyer_gstin text, taxable numeric(14,2) not null, cgst numeric(14,2) not null default 0, sgst numeric(14,2) not null default 0, igst numeric(14,2) not null default 0,
  irn text, ref_id text, at timestamptz not null default now(), unique (tenant_id, no)
);

-- Platform, settings, messaging, reporting --------------------------------------------------------
create table if not exists integrations (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, kind text not null, name text not null, secret_enc text, secret_hint text, active boolean not null default true,   -- BR-SET-03
  unique (tenant_id, kind, name)
);
create table if not exists message_templates (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, kind text not null, channel text not null default 'whatsapp', body text not null, unique (tenant_id, kind, channel)
);
create table if not exists outbox (
  id bigserial primary key, tenant_id uuid not null, channel text not null, to_addr text, kind text not null, body text not null, status text not null default 'queued', at timestamptz not null default now(), sent_at timestamptz
);
create table if not exists saved_views (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, user_id uuid not null, scope text not null, name text not null, filters jsonb not null default '{}'
);
create table if not exists dpdp_requests (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, customer_id uuid not null, kind text not null check (kind in ('erase','export')), status text not null default 'done', at timestamptz not null default now(), by_user uuid
);
create table if not exists i18n_labels (
  tenant_id uuid, lang text not null, key text not null, value text not null, primary key (lang, key)
);

-- Guards ------------------------------------------------------------------------------------------
-- A paid bill cannot be edited (BR-POS-06) and must be fully covered by confirmed payments (BR-COL-02).
create or replace function guard_paid_order() returns trigger language plpgsql as $$
declare covered numeric;
begin
  if tg_op = 'UPDATE' and old.status = 'paid' and (new.total <> old.total or new.subtotal <> old.subtotal or new.discount <> old.discount or new.bill_no is distinct from old.bill_no) then
    raise exception 'paid bill % cannot be edited', old.bill_no;
  end if;
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') then
    select coalesce(sum(amount),0) into covered from payments where order_id = new.id and status = 'confirmed';
    if covered < new.total then raise exception 'order % is not fully paid (confirmed % of %)', new.id, covered, new.total; end if;
  end if;
  return new;
end $$;
drop trigger if exists orders_guard on orders;
create trigger orders_guard before update on orders for each row execute function guard_paid_order();

-- Closed shift figures are locked (BR-SHF-04).
create or replace function guard_closed_shift() returns trigger language plpgsql as $$
begin
  if old.status = 'closed' and new.status = 'closed' and (new.counted_total is distinct from old.counted_total or new.expected_cash is distinct from old.expected_cash or new.float_total <> old.float_total) then
    raise exception 'closed shift is locked';
  end if;
  return new;
end $$;
drop trigger if exists shifts_guard on shifts;
create trigger shifts_guard before update on shifts for each row execute function guard_closed_shift();

-- Closed branch is read-only (BR-BRN-04).
create or replace function guard_closed_branch() returns trigger language plpgsql as $$
declare st text;
begin
  select status into st from branches where id = new.branch_id;
  if st = 'closed' then raise exception 'branch is closed and read-only'; end if;
  return new;
end $$;
drop trigger if exists orders_branch_guard on orders;
create trigger orders_branch_guard before insert on orders for each row execute function guard_closed_branch();

-- Bill series: gap-free allocation (BR-POS-01). Online counters take one number; offline devices reserve a block.
create or replace function next_bill_no(p_counter uuid, p_fy text, p_count int default 1) returns int language plpgsql as $$
declare first_no int; b uuid; t uuid;
begin
  select branch_id, tenant_id into b, t from counters where id = p_counter;
  insert into bill_series(tenant_id, branch_id, counter_id, fy, next_no) values (t, b, p_counter, p_fy, 1) on conflict do nothing;
  update bill_series set next_no = next_no + p_count where counter_id = p_counter and fy = p_fy returning next_no - p_count into first_no;
  return first_no;
end $$;
insert into _migrations(name) values ('001_schema.sql') on conflict do nothing;

-- ======================================================== 002_media.sql
-- Uploaded pictures (dish photos, logos). Stored in the database so every server instance serves the same files.
create table if not exists media (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')), bytes int not null check (bytes <= 2097152),
  data bytea not null, by_user uuid, created_at timestamptz not null default now()
);
create index if not exists media_tenant on media(tenant_id);
insert into _migrations(name) values ('002_media.sql') on conflict do nothing;

-- ======================================================== 003_seating.sql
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
insert into _migrations(name) values ('003_seating.sql') on conflict do nothing;

-- ======================================================== 004_layout.sql
-- Floor layout editor: tables keep a position once a manager has placed them.
alter table dining_tables add column if not exists placed boolean not null default false;
alter table floor_areas add column if not exists height int not null default 380 check (height between 240 and 1600);
insert into _migrations(name) values ('004_layout.sql') on conflict do nothing;

-- ======================================================== 005_waitlist.sql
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
insert into _migrations(name) values ('005_waitlist.sql') on conflict do nothing;

-- ======================================================== 006_notify.sql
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
insert into _migrations(name) values ('006_notify.sql') on conflict do nothing;

-- ======================================================== 007_crud.sql
-- Expenses are never erased. A mistaken one is voided with a reason and drops out of every total.
alter table expenses add column if not exists voided_at timestamptz;
alter table expenses add column if not exists void_reason text;
alter table expenses add column if not exists voided_by uuid;
insert into _migrations(name) values ('007_crud.sql') on conflict do nothing;

-- ======================================================== 008_kds.sql
-- Kitchen flow: who took a ticket, calls to the floor or the guest, and stop-cooking alerts.
alter table kots add column if not exists taken_by uuid;
alter table kots add column if not exists taken_at timestamptz;
alter table kots add column if not exists called_at timestamptz;
alter table kots add column if not exists call_count int not null default 0;
alter table kots add column if not exists ack_cancel boolean not null default false;
insert into _migrations(name) values ('008_kds.sql') on conflict do nothing;

-- ======================================================== 009_kds_manager.sql
-- Branch managers can work the kitchen screen (take, start, ready, call, recall), not only watch it.
update roles set permissions = jsonb_set(permissions, '{kds}', '"E"') where key = 'branch_manager' and not is_custom and permissions->>'kds' = 'V';
insert into _migrations(name) values ('009_kds_manager.sql') on conflict do nothing;

-- ======================================================== 010_cook_role.sql
-- Separates "cook" (start and finish dishes) from "supervise" (watch the kitchen, mark urgent, bring back).
-- Cooks are kitchen staff. Managers supervise. Waiters and cashiers can see ready orders and serve them.
update roles set permissions = permissions || '{"cook":"E"}'::jsonb where key='kitchen' and not is_custom;
update roles set permissions = permissions || '{"cook":"F"}'::jsonb where key='head_office' and not is_custom;
update roles set permissions = permissions || '{"cook":"V"}'::jsonb where key='auditor' and not is_custom;
update roles set permissions = permissions || '{"kds":"V"}'::jsonb where key in ('cashier','captain') and not is_custom and coalesce(permissions->>'kds','')='';
-- Existing custom roles that could change the kitchen screen keep working as cooks.
update roles set permissions = permissions || '{"cook":"E"}'::jsonb where is_custom and permissions->>'kds' in ('E','A','F') and coalesce(permissions->>'cook','')='';
-- Kitchen sections are no longer limited to four fixed names.
alter table menu_items drop constraint if exists menu_items_station_check;
insert into _migrations(name) values ('010_cook_role.sql') on conflict do nothing;

-- ======================================================== 011_supabase_security.sql
-- Lock the tables away from Supabase's public web API.
-- The app talks to the database only from the server with its own connection, so the browser-facing roles
-- ("anon" and "authenticated") get no access. Row level security is switched on with no policies as a second lock.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon;
    revoke all on all sequences in schema public from anon;
    revoke all on all functions in schema public from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema public from authenticated;
    revoke all on all sequences in schema public from authenticated;
    revoke all on all functions in schema public from authenticated;
  end if;
end $$;
insert into _migrations(name) values ('011_supabase_security.sql') on conflict do nothing;
