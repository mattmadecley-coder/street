-- Street resale pricing (dropship store). Additive and safe to apply more than once.
-- Apply to street_staging first; production only after the cutover sign-off.
--
-- Brand prices stay untouched in products.price / product_variants.price. The price Street shows and charges
-- is stored next to them in street_price / street_compare_at_price so filters, sorting, search and checkout
-- all read one number. Precedence: per-item price (products.street_price_override), then the brand's markup
-- (brands.markup_pct), then the global markup (commerce_settings 'markup_pct', default 20). Nearest cent.
-- A per-item price applies to every variant of that product.

create table if not exists public.commerce_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.commerce_settings enable row level security;
revoke all on table public.commerce_settings from public, anon, authenticated;
grant select, insert, update, delete on public.commerce_settings to service_role;
insert into public.commerce_settings (key, value) values ('markup_pct', '20'::jsonb) on conflict (key) do nothing;

alter table public.brands add column if not exists markup_pct numeric(6,2)
  check (markup_pct is null or (markup_pct >= 0 and markup_pct <= 200));
alter table public.products add column if not exists street_price_override numeric(12,2)
  check (street_price_override is null or street_price_override > 0);
alter table public.products add column if not exists street_price numeric(12,2);
alter table public.products add column if not exists street_compare_at_price numeric(12,2);
alter table public.product_variants add column if not exists street_price numeric(12,2);
alter table public.product_variants add column if not exists street_compare_at_price numeric(12,2);

create or replace function public.street_global_markup() returns numeric
language sql stable set search_path = public as $$
  select coalesce((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric
                               when jsonb_typeof(value) = 'string' and (value #>> '{}') ~ '^[0-9]+(\.[0-9]+)?$' then (value #>> '{}')::numeric end
                   from public.commerce_settings where key = 'markup_pct'), 20);
$$;

create or replace function public.street_apply_markup(p_price numeric, p_pct numeric) returns numeric
language sql immutable as $$
  select case when p_price is null then null else round(p_price * (1 + p_pct / 100.0), 2) end;
$$;

-- Fills street_price / street_compare_at_price for a product row (runs before insert and before update).
create or replace function public.products_street_price_trigger() returns trigger
language plpgsql set search_path = public as $$
declare pct numeric; marked numeric;
begin
  select b.markup_pct into pct from public.brands b where b.id = new.brand_id;
  pct := coalesce(pct, public.street_global_markup());
  new.street_price := coalesce(new.street_price_override, public.street_apply_markup(new.price, pct));
  marked := public.street_apply_markup(new.compare_at_price, pct);
  new.street_compare_at_price := case when marked is not null and marked > new.street_price then marked else null end;
  return new;
end $$;

drop trigger if exists products_a_street_price on public.products;
create trigger products_a_street_price before insert or update on public.products
  for each row execute function public.products_street_price_trigger();

create or replace function public.variants_street_price_trigger() returns trigger
language plpgsql set search_path = public as $$
declare pct numeric; ov numeric; marked numeric;
begin
  select p.street_price_override, b.markup_pct into ov, pct
    from public.products p join public.brands b on b.id = p.brand_id where p.id = new.product_id;
  pct := coalesce(pct, public.street_global_markup());
  new.street_price := coalesce(ov, public.street_apply_markup(new.price, pct));
  marked := public.street_apply_markup(new.compare_at_price, pct);
  new.street_compare_at_price := case when marked is not null and marked > new.street_price then marked else null end;
  return new;
end $$;

drop trigger if exists product_variants_a_street_price on public.product_variants;
create trigger product_variants_a_street_price before insert or update on public.product_variants
  for each row execute function public.variants_street_price_trigger();

-- Re-pricing a product must not make it look "new": only touch updated_at when something other than the
-- derived Street price changed. (Runs after products_a_street_price, which sorts first.)
create or replace function public.products_touch_updated_at() returns trigger language plpgsql as $$
begin
  if (to_jsonb(new) - 'street_price' - 'street_compare_at_price' - 'updated_at')
     = (to_jsonb(old) - 'street_price' - 'street_compare_at_price' - 'updated_at') then
    new.updated_at := old.updated_at;
  else
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at before update on public.products
  for each row execute function public.products_touch_updated_at();

-- Recomputes Street prices for one brand (or every brand). Call after the markup or a brand/item price changes.
create or replace function public.street_reprice(p_brand uuid default null) returns jsonb
language plpgsql set search_path = public set statement_timeout = '600s' as $$
declare n_products bigint; n_variants bigint;
begin
  update public.products p set street_price_override = p.street_price_override where p_brand is null or p.brand_id = p_brand;
  get diagnostics n_products = row_count;
  update public.product_variants v set price = v.price from public.products p
    where p.id = v.product_id and (p_brand is null or p.brand_id = p_brand);
  get diagnostics n_variants = row_count;
  return jsonb_build_object('products', n_products, 'variants', n_variants);
end $$;

revoke all on function public.street_reprice(uuid) from public, anon, authenticated;
grant execute on function public.street_reprice(uuid) to service_role;

create index if not exists products_street_price_idx on public.products (street_price);

select public.street_reprice(null);

-- Ranked search now filters on the Street price (what the shopper sees).
create or replace function search_products_ranked(
  p_tsquery text, p_brand text default null, p_group text default null, p_category text default null,
  p_type text default null, p_detail text default null, p_color text default null, p_size text default null,
  p_in_stock_only boolean default true, p_min numeric default null, p_max numeric default null, p_limit integer default 1000
) returns table(id uuid, brand_slug text, rank real)
language sql stable as $$
  select p.id, b.slug as brand_slug, ts_rank(p.search_vector, query) as rank
  from products p
  join brands b on b.id = p.brand_id
  cross join to_tsquery('simple', p_tsquery) as query
  where p.is_active = true and p.is_hidden = false and p.search_vector @@ query
    and (p_brand is null or b.slug = p_brand)
    and (p_group is null or p.street_group = p_group)
    and (p_category is null or p.street_category = p_category)
    and (p_type is null or p.street_type = p_type)
    and (p_detail is null or p.street_detail = p_detail)
    and (p_color is null or p.colors @> array[p_color])
    and (p_size is null or p.sizes @> array[p_size])
    and (p_in_stock_only = false or p.stock_status = 'in_stock')
    and (p_min is null or coalesce(p.street_price, p.price) >= p_min)
    and (p_max is null or coalesce(p.street_price, p.price) <= p_max)
  order by rank desc
  limit p_limit;
$$;

grant execute on function search_products_ranked to anon, authenticated, service_role;
notify pgrst, 'reload schema';
