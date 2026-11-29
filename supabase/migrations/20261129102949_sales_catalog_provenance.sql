-- Technical provenance for explicitly declared course imports, not business tables.
-- No source catalog, account, price or stock is changed by this migration.
-- Recovery: disable the import entry point and forward-fix; retain provenance.
begin;

create table sales.catalog_import_batches (
  id uuid primary key default gen_random_uuid(),
  batch_key text not null unique,
  dataset_key text not null references catalog_import.datasets(dataset_key) on delete restrict,
  warehouse_id uuid not null references sales.warehouses(id) on delete restrict,
  purpose text not null check (purpose = 'COURSE_DEMO'),
  usd_to_vnd numeric(12,4) not null check (usd_to_vnd > 0 and usd_to_vnd <> 'NaN'::numeric),
  rounding_vnd integer not null check (rounding_vnd > 0),
  products_per_category integer not null check (products_per_category > 0),
  expected_products integer not null check (expected_products > 0),
  imported_at timestamptz not null default now()
);
create index catalog_import_batches_dataset_idx on sales.catalog_import_batches(dataset_key);
create index catalog_import_batches_warehouse_idx on sales.catalog_import_batches(warehouse_id);

create table sales.product_catalog_sources (
  product_id uuid primary key references sales.products(id) on delete restrict,
  batch_id uuid not null references sales.catalog_import_batches(id) on delete restrict,
  dataset_key text not null,
  source_id text not null,
  source_price_usd numeric(18,4) not null
    check (source_price_usd > 0 and source_price_usd <> 'NaN'::numeric),
  initial_price_vnd numeric(14,0) not null check (initial_price_vnd > 0),
  imported_at timestamptz not null default now(),
  unique (dataset_key, source_id),
  foreign key (dataset_key, source_id)
    references catalog_import.products(dataset_key, source_id) on delete restrict
);
create index product_catalog_sources_batch_idx on sales.product_catalog_sources(batch_id);

alter table sales.catalog_import_batches enable row level security;
alter table sales.product_catalog_sources enable row level security;
revoke all on sales.catalog_import_batches, sales.product_catalog_sources
  from public, anon, authenticated, service_role;

comment on table sales.catalog_import_batches is
  'Technical provenance of explicitly declared COURSE_DEMO imports. Rate is a fixed academic assumption, not a current FX quote or approved retail pricing.';
comment on table sales.product_catalog_sources is
  'Source linkage and initial price snapshot. Replaying an import never refreshes live sales prices, names or inventory.';

commit;
