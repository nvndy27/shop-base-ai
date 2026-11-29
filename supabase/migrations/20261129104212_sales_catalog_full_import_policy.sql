-- Technical import metadata only. Business name limits remain VARCHAR(200).
begin;
alter table sales.catalog_import_batches
  add column selection_mode text not null default 'PER_CATEGORY'
    check (selection_mode in ('PER_CATEGORY', 'ALL_PRICED')),
  add column name_policy text not null default 'KEEP_SOURCE'
    check (name_policy in ('KEEP_SOURCE', 'SHORTEN_WITH_SOURCE_RETAINED'));
alter table sales.catalog_import_batches alter column products_per_category drop not null;
alter table sales.catalog_import_batches
  drop constraint catalog_import_batches_products_per_category_check;
alter table sales.catalog_import_batches add constraint catalog_import_batches_selection_check check (
  (selection_mode = 'PER_CATEGORY' and products_per_category is not null and products_per_category > 0)
  or (selection_mode = 'ALL_PRICED' and products_per_category is null)
);

-- Explicit course-import naming policy; not used to truncate invalid user input.
-- Original titles remain intact in catalog_import and the imported description.
create function sales.catalog_display_name(source_title text) returns text
language plpgsql immutable strict set search_path = '' as $$
declare
  cleaned text := btrim(regexp_replace(normalize(source_title, NFC), '[[:space:]]+', ' ', 'g'));
  prefix text;
begin
  if char_length(cleaned) <= 200 then return cleaned; end if;
  prefix := btrim(regexp_replace(left(cleaned, 199), '[[:space:]]+[^[:space:]]*$', ''));
  if prefix = '' then prefix := left(cleaned, 199); end if;
  return prefix || '…';
end $$;
revoke all on function sales.catalog_display_name(text) from public, anon, authenticated, service_role;
comment on function sales.catalog_display_name(text) is
  'Course import display-name curation: at most 200 characters with an ellipsis for long source titles. Original title must be retained separately.';
commit;
