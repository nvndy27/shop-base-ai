-- A loopback image URL is only valid on a developer machine. 20261213100000 accepted it on every database.
-- The local setup script inserts the flag row; hosted databases have none, so they refuse such URLs.
-- Recovery: drop trigger assets_local_url on commerce.assets, then the function and table below.
begin;
create table private.local_asset_urls (enabled boolean primary key check (enabled));
alter table private.local_asset_urls enable row level security;
revoke all on private.local_asset_urls from public, anon, authenticated, service_role;

create function private.reject_local_asset_url() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.public_url like 'http://%' and not exists (select 1 from private.local_asset_urls) then
    raise exception using errcode = '22023', message = 'INVALID_INPUT';
  end if;
  return new;
end $$;
revoke all on function private.reject_local_asset_url() from public, anon, authenticated, service_role;
create trigger assets_local_url before insert or update of public_url on commerce.assets
  for each row execute function private.reject_local_asset_url();
commit;
