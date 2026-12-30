-- Uploaded pictures (dish photos, logos). Stored in the database so every server instance serves the same files.
create table if not exists media (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')), bytes int not null check (bytes <= 2097152),
  data bytea not null, by_user uuid, created_at timestamptz not null default now()
);
create index if not exists media_tenant on media(tenant_id);
