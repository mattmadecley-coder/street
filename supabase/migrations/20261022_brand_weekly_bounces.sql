-- Weekly brand reports and bounce tracking.
--
-- 1. Brand reports become weekly: a new kind 'weekly' (Monday to Sunday, Eastern). Existing 'daily' and
--    'recap' rows are kept as history.
-- 2. When a brand's address bounces, brand_contacts remembers which address bounced and when. Reports
--    are not built or sent to that same address again; saving a different address clears it.
--
-- Safe to apply more than once.

alter table public.brand_report_emails drop constraint if exists brand_report_emails_kind_check;
alter table public.brand_report_emails
  add constraint brand_report_emails_kind_check check (kind in ('daily', 'recap', 'weekly', 'monthly'));

alter table public.brand_contacts
  add column if not exists email_bounced_at timestamptz,
  add column if not exists bounced_email text,
  add column if not exists bounce_reason text;

-- Catch up on bounces that already happened: if a brand's most recent bounced report went to the address
-- still on file, mark it. (A brand whose address has since changed is left alone.)
update public.brand_contacts c
set email_bounced_at = b.bounced_at,
    bounced_email = lower(b.to_email),
    bounce_reason = coalesce(c.bounce_reason, 'Bounced before bounce tracking was added')
from (
  select distinct on (brand_id) brand_id, to_email, bounced_at
  from public.brand_report_emails
  where bounced_at is not null and to_email is not null
  order by brand_id, bounced_at desc
) b
where c.brand_id = b.brand_id
  and c.email_bounced_at is null
  and lower(c.contact_email) = lower(b.to_email);

notify pgrst, 'reload schema';
