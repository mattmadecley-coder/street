-- Two more staff roles for running a store: Fulfilment (buys from the brands, enters tracking)
-- and Support (answers buyers, small refunds). Safe to apply more than once.

alter table public.admin_users drop constraint if exists admin_users_role_check;
alter table public.admin_users
  add constraint admin_users_role_check
  check (role in ('owner', 'admin', 'editor', 'marketing', 'analyst', 'fulfilment', 'support'));
