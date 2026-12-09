create extension if not exists pgcrypto with schema extensions;

create type public.shop_status as enum ('pending', 'approved', 'rejected');
create type public.order_status as enum (
  'pending_payment',
  'paid',
  'payment_failed',
  'expired',
  'refund_pending',
  'refunded',
  'cancelled',
  'completed'
);
create type public.delivery_status as enum (
  'awaiting_quote',
  'quoted',
  'dispatched',
  'delivered'
);
create type public.vendor_fulfillment_status as enum (
  'new',
  'preparing',
  'ready'
);
create type public.payout_status as enum ('pending', 'paid');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text not null default '',
  phone text not null default '',
  role text not null default 'customer' check (role in ('customer', 'admin')),
  created_at timestamptz not null default now()
);

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  category text not null,
  description text not null default '',
  phone text not null default '',
  region text not null,
  city text not null,
  status public.shop_status not null default 'pending',
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  description text not null default '',
  category text not null,
  price_pesewas integer not null check (price_pesewas between 1 and 100000000),
  image_url text not null default '',
  stock integer not null default 0 check (stock between 0 and 1000000),
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles (id),
  customer_email text not null,
  customer_name text not null,
  phone text not null,
  region text not null,
  city text not null,
  neighborhood text not null default '',
  delivery_address text not null,
  delivery_instructions text not null default '',
  currency text not null default 'GHS' check (currency = 'GHS'),
  subtotal_pesewas bigint not null check (subtotal_pesewas > 0),
  commission_pesewas bigint not null check (commission_pesewas >= 0),
  delivery_fee_pesewas bigint,
  status public.order_status not null default 'pending_payment',
  delivery_state public.delivery_status not null default 'awaiting_quote',
  payment_reference text not null unique,
  paystack_transaction_id text unique,
  refund_amount_pesewas bigint,
  refund_requested_at timestamptz,
  refund_reference text,
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  paid_at timestamptz,
  dispatch_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  customer_id uuid not null references public.profiles (id),
  product_id uuid not null references public.products (id),
  shop_id uuid not null references public.shops (id),
  product_name text not null,
  quantity integer not null check (quantity between 1 and 1000),
  unit_price_pesewas integer not null check (unit_price_pesewas > 0),
  line_total_pesewas bigint not null check (line_total_pesewas > 0),
  commission_pesewas bigint not null check (commission_pesewas >= 0),
  vendor_due_pesewas bigint not null check (vendor_due_pesewas >= 0),
  fulfillment_state public.vendor_fulfillment_status not null default 'new',
  payout_state public.payout_status not null default 'pending',
  payout_reference text not null default '',
  paid_out_at timestamptz,
  created_at timestamptz not null default now()
);

create index shops_owner_id_idx on public.shops (owner_id);
create index products_shop_available_idx on public.products (shop_id, is_available);
create index orders_customer_created_idx on public.orders (customer_id, created_at desc);
create index orders_status_expiry_idx on public.orders (status, expires_at);
create index order_items_shop_order_idx on public.order_items (shop_id, order_id);
create index order_items_customer_order_idx on public.order_items (customer_id, order_id);

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger products_set_updated_at
before update on public.products
for each row execute function public.set_updated_at();

create trigger orders_set_updated_at
before update on public.orders
for each row execute function public.set_updated_at();

create function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'display_name', '')
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

create trigger auth_user_created
after insert on auth.users
for each row execute function public.create_profile_for_new_user();

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
  );
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to anon, authenticated;

alter table public.profiles enable row level security;
alter table public.shops enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

grant select on public.profiles to authenticated;
grant update (display_name, phone) on public.profiles to authenticated;
grant select on public.shops to anon, authenticated;
grant insert (owner_id, name, slug, category, description, phone, region, city)
  on public.shops to authenticated;
grant update (name, slug, category, description, phone, region, city)
  on public.shops to authenticated;
grant select on public.products to anon, authenticated;
grant insert (shop_id, name, description, category, price_pesewas, image_url, stock, is_available)
  on public.products to authenticated;
grant update (name, description, category, price_pesewas, image_url, stock, is_available)
  on public.products to authenticated;
grant delete on public.products to authenticated;
grant select on public.orders, public.order_items to authenticated;
grant update (delivery_state, delivery_fee_pesewas, dispatch_note)
  on public.orders to authenticated;
grant update (fulfillment_state)
  on public.order_items to authenticated;

create policy "Profiles are visible to their owner and admins"
on public.profiles for select to authenticated
using ((select auth.uid()) = id or (select public.is_admin()));

create policy "Owners can read their shop and shoppers see approved shops"
on public.shops for select to anon, authenticated
using (
  status = 'approved'
  or owner_id = (select auth.uid())
  or (select public.is_admin())
);

create policy "Users can apply to sell"
on public.shops for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and status = 'pending'
);

create policy "Shop owners can edit shop details"
on public.shops for update to authenticated
using (owner_id = (select auth.uid()) or (select public.is_admin()))
with check (owner_id = (select auth.uid()) or (select public.is_admin()));

create policy "Available products from approved shops are public"
on public.products for select to anon, authenticated
using (
  (
    is_available
    and exists (
      select 1 from public.shops s
      where s.id = shop_id and s.status = 'approved'
    )
  )
  or exists (
    select 1 from public.shops s
    where s.id = shop_id and s.owner_id = (select auth.uid())
  )
  or (select public.is_admin())
);

create policy "Approved shop owners can manage their products"
on public.products for insert to authenticated
with check (
  exists (
    select 1 from public.shops s
    where s.id = shop_id
      and s.owner_id = (select auth.uid())
      and s.status = 'approved'
  )
);

create policy "Approved shop owners can update their products"
on public.products for update to authenticated
using (
  exists (
    select 1 from public.shops s
    where s.id = shop_id
      and (s.owner_id = (select auth.uid()) or (select public.is_admin()))
      and (s.status = 'approved' or (select public.is_admin()))
  )
)
with check (
  exists (
    select 1 from public.shops s
    where s.id = shop_id
      and (s.owner_id = (select auth.uid()) or (select public.is_admin()))
      and (s.status = 'approved' or (select public.is_admin()))
  )
);

create policy "Shop owners can remove their products"
on public.products for delete to authenticated
using (
  exists (
    select 1 from public.shops s
    where s.id = shop_id
      and (s.owner_id = (select auth.uid()) or (select public.is_admin()))
      and (s.status = 'approved' or (select public.is_admin()))
  )
);

create policy "Customers, vendors, and admins can read relevant orders"
on public.orders for select to authenticated
using (
  customer_id = (select auth.uid())
  or (select public.is_admin())
  or exists (
    select 1 from public.order_items oi
    join public.shops s on s.id = oi.shop_id
    where oi.order_id = id and s.owner_id = (select auth.uid())
  )
);

create policy "Admins can manage order dispatch"
on public.orders for update to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

create policy "Customers, vendors, and admins can read relevant order items"
on public.order_items for select to authenticated
using (
  customer_id = (select auth.uid())
  or (select public.is_admin())
  or exists (
    select 1 from public.shops s
    where s.id = shop_id and s.owner_id = (select auth.uid())
  )
);

create policy "Vendors can update fulfillment for their items"
on public.order_items for update to authenticated
using (
  exists (
    select 1 from public.shops s
    where s.id = shop_id and s.owner_id = (select auth.uid())
  )
  or (select public.is_admin())
)
with check (
  exists (
    select 1 from public.shops s
    where s.id = shop_id and s.owner_id = (select auth.uid())
  )
  or (select public.is_admin())
);

create function public.release_expired_checkouts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with expired as (
    update public.orders
    set status = 'expired'
    where status = 'pending_payment'
      and expires_at <= now()
    returning id
  ),
  quantities as (
    select oi.product_id, sum(oi.quantity)::integer as quantity
    from public.order_items oi
    join expired e on e.id = oi.order_id
    group by oi.product_id
  )
  update public.products p
  set stock = p.stock + quantities.quantity
  from quantities
  where p.id = quantities.product_id;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create function public.create_checkout_order(
  p_customer_id uuid,
  p_items jsonb,
  p_customer_name text,
  p_phone text,
  p_region text,
  p_city text,
  p_neighborhood text,
  p_delivery_address text,
  p_delivery_instructions text default ''
)
returns table (order_id uuid, payment_reference text, amount_pesewas bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid := p_customer_id;
  v_customer_email text;
  v_item record;
  v_product public.products%rowtype;
  v_shop_status public.shop_status;
  v_order_id uuid := gen_random_uuid();
  v_reference text := 'SD-' || upper(replace(gen_random_uuid()::text, '-', ''));
  v_subtotal bigint := 0;
  v_commission bigint := 0;
  v_line_total bigint;
  v_line_commission bigint;
  v_items jsonb := '[]'::jsonb;
  v_open_orders integer;
begin
  if current_setting('request.jwt.claim.role', true) <> 'service_role' then
    raise exception 'Checkout orders must be created by the verified payment service';
  end if;
  select email into v_customer_email
  from public.profiles
  where id = v_customer_id;
  if v_customer_id is null or coalesce(v_customer_email, '') = '' then
    raise exception 'A verified customer email is required for checkout';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
      or jsonb_array_length(p_items) > 30 then
    raise exception 'Choose between 1 and 30 products';
  end if;
  if length(trim(coalesce(p_customer_name, ''))) < 2
      or length(trim(coalesce(p_phone, ''))) < 7
      or length(trim(coalesce(p_region, ''))) = 0
      or length(trim(coalesce(p_city, ''))) = 0
      or length(trim(coalesce(p_delivery_address, ''))) < 6 then
    raise exception 'Complete the delivery contact and address fields';
  end if;

  perform 1
  from public.profiles
  where id = v_customer_id
  for update;
  select count(*) into v_open_orders
  from public.orders
  where customer_id = v_customer_id
    and status = 'pending_payment'
    and expires_at > now();
  if v_open_orders >= 3 then
    raise exception 'Finish or wait for an existing checkout before starting another';
  end if;

  perform public.release_expired_checkouts();

  for v_item in
    select items.product_id, sum(items.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as items(product_id uuid, quantity integer)
    group by items.product_id
  loop
    if v_item.quantity is null or v_item.quantity < 1 or v_item.quantity > 1000 then
      raise exception 'Product quantity is outside the allowed range';
    end if;

    select p.* into v_product
    from public.products p
    where p.id = v_item.product_id
    for update;

    if not found or not v_product.is_available or v_product.stock < v_item.quantity then
      raise exception 'A selected product is no longer available in that quantity';
    end if;

    select s.status into v_shop_status
    from public.shops s
    where s.id = v_product.shop_id;

    if v_shop_status <> 'approved' then
      raise exception 'A selected shop is not currently taking orders';
    end if;

    v_line_total := v_product.price_pesewas::bigint * v_item.quantity;
    v_line_commission := round(v_line_total * 0.15)::bigint;
    v_subtotal := v_subtotal + v_line_total;
    v_commission := v_commission + v_line_commission;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_product.id,
      'shop_id', v_product.shop_id,
      'product_name', v_product.name,
      'quantity', v_item.quantity,
      'unit_price_pesewas', v_product.price_pesewas,
      'line_total_pesewas', v_line_total,
      'commission_pesewas', v_line_commission,
      'vendor_due_pesewas', v_line_total - v_line_commission
    ));

    update public.products
    set stock = stock - v_item.quantity
    where id = v_product.id;
  end loop;

  insert into public.orders (
    id, customer_id, customer_email, customer_name, phone, region, city,
    neighborhood, delivery_address, delivery_instructions, subtotal_pesewas,
    commission_pesewas, payment_reference
  )
  values (
    v_order_id, v_customer_id, v_customer_email, trim(p_customer_name), trim(p_phone),
    trim(p_region), trim(p_city), trim(coalesce(p_neighborhood, '')),
    trim(p_delivery_address), trim(coalesce(p_delivery_instructions, '')),
    v_subtotal, v_commission, v_reference
  );

  insert into public.order_items (
    order_id, customer_id, product_id, shop_id, product_name, quantity,
    unit_price_pesewas, line_total_pesewas, commission_pesewas, vendor_due_pesewas
  )
  select
    v_order_id,
    v_customer_id,
    (item ->> 'product_id')::uuid,
    (item ->> 'shop_id')::uuid,
    item ->> 'product_name',
    (item ->> 'quantity')::integer,
    (item ->> 'unit_price_pesewas')::integer,
    (item ->> 'line_total_pesewas')::bigint,
    (item ->> 'commission_pesewas')::bigint,
    (item ->> 'vendor_due_pesewas')::bigint
  from jsonb_array_elements(v_items) item;

  return query select v_order_id, v_reference, v_subtotal;
end;
$$;

create function public.confirm_paystack_payment(
  p_payment_reference text,
  p_transaction_id text,
  p_amount_pesewas bigint,
  p_currency text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if coalesce(p_amount_pesewas, 0) <= 0 or coalesce(trim(p_transaction_id), '') = '' then
    return 'invalid_payment';
  end if;

  select * into v_order
  from public.orders
  where payment_reference = p_payment_reference
  for update;

  if not found then
    return 'not_found';
  end if;

  if v_order.status = 'paid' then
    return 'already_paid';
  end if;

  if v_order.status = 'pending_payment'
      and v_order.expires_at > now()
      and v_order.subtotal_pesewas = p_amount_pesewas
      and p_currency = 'GHS' then
    update public.orders
    set status = 'paid',
        paystack_transaction_id = p_transaction_id,
        paid_at = now()
    where id = v_order.id;
    return 'paid';
  end if;

  if v_order.status = 'pending_payment' then
    update public.products p
    set stock = p.stock + oi.quantity
    from public.order_items oi
    where oi.order_id = v_order.id
      and p.id = oi.product_id;
  end if;

  if v_order.status in ('pending_payment', 'expired', 'payment_failed') then
    update public.orders
    set status = 'refund_pending',
        paystack_transaction_id = p_transaction_id,
        refund_amount_pesewas = p_amount_pesewas,
        paid_at = now()
    where id = v_order.id;
    return 'refund_pending';
  end if;

  return 'already_handled';
end;
$$;

create function public.fail_paystack_payment(p_payment_reference text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order
  from public.orders
  where payment_reference = p_payment_reference
  for update;

  if not found or v_order.status <> 'pending_payment' then
    return false;
  end if;

  update public.products p
  set stock = p.stock + oi.quantity
  from public.order_items oi
  where oi.order_id = v_order.id
    and p.id = oi.product_id;

  update public.orders
  set status = 'payment_failed'
  where id = v_order.id;

  return true;
end;
$$;

create function public.admin_review_shop(
  p_shop_id uuid,
  p_status public.shop_status
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Administrator access is required';
  end if;
  if p_status = 'pending' then
    raise exception 'A reviewed shop cannot be returned to pending';
  end if;
  update public.shops
  set status = p_status
  where id = p_shop_id;
  if not found then
    raise exception 'Shop not found';
  end if;
end;
$$;

create function public.admin_update_delivery(
  p_order_id uuid,
  p_delivery_state public.delivery_status,
  p_delivery_fee_pesewas bigint,
  p_dispatch_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Administrator access is required';
  end if;
  if p_delivery_fee_pesewas is not null and p_delivery_fee_pesewas < 0 then
    raise exception 'Delivery fee cannot be negative';
  end if;
  if p_delivery_state = 'quoted' and p_delivery_fee_pesewas is null then
    raise exception 'A delivery quote needs a fee';
  end if;
  update public.orders
  set delivery_state = p_delivery_state,
      delivery_fee_pesewas = p_delivery_fee_pesewas,
      dispatch_note = left(coalesce(p_dispatch_note, ''), 1000)
  where id = p_order_id
    and status in ('paid', 'completed');
  if not found then
    raise exception 'Paid order not found';
  end if;
end;
$$;

create function public.admin_record_vendor_payout(
  p_order_item_id uuid,
  p_payout_state public.payout_status,
  p_payout_reference text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Administrator access is required';
  end if;
  if p_payout_state = 'paid' and length(trim(coalesce(p_payout_reference, ''))) < 3 then
    raise exception 'Enter the transfer reference for a completed payout';
  end if;
  update public.order_items oi
  set payout_state = p_payout_state,
      payout_reference = case when p_payout_state = 'paid' then trim(p_payout_reference) else '' end,
      paid_out_at = case when p_payout_state = 'paid' then now() else null end
  from public.orders o
  where oi.id = p_order_item_id
    and o.id = oi.order_id
    and o.status in ('paid', 'completed');
  if not found then
    raise exception 'Paid order item not found';
  end if;
end;
$$;

create function public.admin_complete_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Administrator access is required';
  end if;
  update public.orders
  set status = 'completed'
  where id = p_order_id and status = 'paid';
  if not found then
    raise exception 'Paid order not found';
  end if;
end;
$$;

create function public.claim_paystack_refund(p_payment_reference text)
returns table (transaction_id text, amount_pesewas bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  update public.orders
  set refund_requested_at = now()
  where payment_reference = p_payment_reference
    and status = 'refund_pending'
    and refund_requested_at is null
    and paystack_transaction_id is not null
    and refund_amount_pesewas is not null
  returning paystack_transaction_id, refund_amount_pesewas;
end;
$$;

create function public.confirm_paystack_refund(
  p_payment_reference text,
  p_refund_reference text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders
  set status = 'refunded',
      refund_reference = left(trim(p_refund_reference), 120)
  where payment_reference = p_payment_reference
    and status = 'refund_pending';
  return found;
end;
$$;

create function public.admin_confirm_refund(
  p_payment_reference text,
  p_refund_reference text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Administrator access is required';
  end if;
  if length(trim(coalesce(p_refund_reference, ''))) < 3 then
    raise exception 'Enter the Paystack refund reference';
  end if;
  if not (select public.confirm_paystack_refund(p_payment_reference, p_refund_reference)) then
    raise exception 'Refund-pending order not found';
  end if;
end;
$$;

revoke all on function public.release_expired_checkouts() from public, anon, authenticated;
revoke all on function public.create_checkout_order(uuid, jsonb, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.confirm_paystack_payment(text, text, bigint, text) from public, anon, authenticated;
revoke all on function public.fail_paystack_payment(text) from public, anon, authenticated;
grant execute on function public.create_checkout_order(uuid, jsonb, text, text, text, text, text, text, text) to service_role;
grant execute on function public.confirm_paystack_payment(text, text, bigint, text) to service_role;
grant execute on function public.fail_paystack_payment(text) to service_role;
revoke all on function public.admin_review_shop(uuid, public.shop_status) from public, anon;
revoke all on function public.admin_update_delivery(uuid, public.delivery_status, bigint, text) from public, anon;
revoke all on function public.admin_record_vendor_payout(uuid, public.payout_status, text) from public, anon;
revoke all on function public.admin_complete_order(uuid) from public, anon;
grant execute on function public.admin_review_shop(uuid, public.shop_status) to authenticated;
grant execute on function public.admin_update_delivery(uuid, public.delivery_status, bigint, text) to authenticated;
grant execute on function public.admin_record_vendor_payout(uuid, public.payout_status, text) to authenticated;
grant execute on function public.admin_complete_order(uuid) to authenticated;
revoke all on function public.claim_paystack_refund(text) from public, anon, authenticated;
revoke all on function public.confirm_paystack_refund(text, text) from public, anon, authenticated;
revoke all on function public.admin_confirm_refund(text, text) from public, anon;
grant execute on function public.claim_paystack_refund(text) to service_role;
grant execute on function public.confirm_paystack_refund(text, text) to service_role;
grant execute on function public.admin_confirm_refund(text, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'swift-products',
  'swift-products',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

create policy "Anyone can view approved product images"
on storage.objects for select to anon, authenticated
using (bucket_id = 'swift-products');

create policy "Shop owners can upload product images"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'swift-products'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Shop owners can replace their product images"
on storage.objects for update to authenticated
using (
  bucket_id = 'swift-products'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'swift-products'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Shop owners can delete their product images"
on storage.objects for delete to authenticated
using (
  bucket_id = 'swift-products'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
