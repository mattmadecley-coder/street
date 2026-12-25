# Street production fulfillment queue: test-order exclusion (2026-12-25)

Base: 1492aaa6027c31fe77edfcc9a26ba8b11fd1c6d0 (deployed healthy).

## Finding
The real database contained no live paid orders and one sandbox-paid, queued
brand order. countWork() counted brand rows without checking their parent,
so Home and Orders showed "1 to buy" even though the old queue already omitted
the test row. Store alert queries also counted test/nonlive records.

## Fix
- A real order requires BOTH a non-test flag and a live Stripe mode. Parent
  filters run before row limits and exact counts. The queue, Home, Orders
  tabs, live request list, and order alerts agree; unpaid and cancelled or
  returned orders cannot enter the procurement queue.
- Test and ambiguous-mode records (including unpaid test attempts) stay in
  Test orders and retain history. Production displays them as records rather
  than real procurement tasks. Admin fulfillment/refund/delay actions check
  the persisted order mode before a claim or external side effect. Explicit
  test simulation is allowed only on staging, never a live order.
- No migration, cleanup, cancellation, refund, or historical order mutation.

## Verification and rollback
- The exact new PostgREST parent join returned zero real to-buy and zero
  real open requests; the original unfiltered count was one. The Test tab
  query returned two retained records. No customer information was returned.
- Synthetic fixtures cover real and test paid/unpaid orders, inconsistent or
  missing mode flags, cancelled/returned parents, orphaned records, queue
  limits, live operational alerts, and direct admin action rejection.
- Run lint, TypeScript, unit tests, and clean GitHub CI build before merging;
  use the normal Coolify rolling web deployment only after reviewing the
  current live SHA and waiting for other builds to finish. No DB changes.
- Successful encrypted backup 51814856431 at 2026-12-25 16:30 UTC, artifact
  retained. Roll back only the web app to base 1492aaa if necessary.
