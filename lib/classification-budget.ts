import { supabaseRest } from "@/lib/supabase-rest";

/**
 * Per-run spend guard for AI classification. The state lives in the database (see
 * supabase/migrations/20261209_classification_run_budget.sql for the exact semantics), so it holds across
 * serverless invocations, retries and overlapping workers.
 *
 * unit = one product sent to the AI. run = a chain of batches; it ends, and the budget resets, after
 * RUN_IDLE_SECONDS with nothing granted. Budget 0 pauses classification.
 */
export const DEFAULT_RUN_BUDGET = 400;
export const DEFAULT_RUN_IDLE_SECONDS = 3600;
export const MIN_RUN_IDLE_SECONDS = 60;

export type BudgetGrant = {
  /** How many of the requested products may be sent to the AI now. */
  granted: number;
  used: number;
  budget: number;
  runId: number | null;
  /** True when no more units can be granted in this run: the chain must stop. */
  exhausted: boolean;
  /** True when the same batch id had already been reserved (a retry); nothing more was charged. */
  replayed: boolean;
  /** True when the database could not answer. The guard fails closed: nothing is granted. */
  unavailable: boolean;
};

function readInt(name: string, fallback: number, min: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= min ? parsed : fallback;
}

/** STREET_CLASSIFIER_RUN_BUDGET: products one run may send to the AI (0 pauses classification). */
export function runBudget(): number {
  return readInt("STREET_CLASSIFIER_RUN_BUDGET", DEFAULT_RUN_BUDGET, 0);
}

/** STREET_CLASSIFIER_RUN_IDLE_SECONDS: how long with nothing granted before a run is over (minimum 60). */
export function runIdleSeconds(): number {
  return readInt("STREET_CLASSIFIER_RUN_IDLE_SECONDS", DEFAULT_RUN_IDLE_SECONDS, MIN_RUN_IDLE_SECONDS);
}

type ReserveRow = { granted?: unknown; used?: unknown; budget?: unknown; run_id?: unknown; exhausted?: unknown; replayed?: unknown };

function toInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/**
 * Asks for `want` units under `batchId`. Fails closed: if the database cannot answer (or the migration
 * has not been applied) nothing is granted and `unavailable` is true, so no AI request is made.
 */
export async function reserveClassificationBudget(batchId: string, want: number): Promise<BudgetGrant> {
  const budget = runBudget();
  try {
    const row = await supabaseRest<ReserveRow>("rpc/reserve_classification_budget", {
      method: "POST",
      body: { p_batch: batchId, p_want: Math.max(0, Math.floor(want)), p_budget: budget, p_idle_seconds: runIdleSeconds() },
      noStore: true,
    });
    const granted = Math.min(Math.max(0, toInt(row?.granted)), Math.max(0, Math.floor(want)));
    return {
      granted,
      used: toInt(row?.used),
      budget: toInt(row?.budget, budget),
      runId: row?.run_id == null ? null : toInt(row.run_id),
      exhausted: row?.exhausted === true,
      replayed: row?.replayed === true,
      unavailable: false,
    };
  } catch (error) {
    console.error("Street classification budget unavailable; sending nothing to the AI", error);
    return { granted: 0, used: 0, budget, runId: null, exhausted: true, replayed: false, unavailable: true };
  }
}

/**
 * Gives back reserved units that were not sent to the AI. Absolute per batch id, so calling it twice is
 * harmless. Best effort: if it fails the run simply stays charged for them, which is the safe direction.
 */
export async function releaseClassificationBudget(batchId: string, unused: number): Promise<void> {
  if (unused <= 0) return;
  try {
    await supabaseRest("rpc/release_classification_budget", {
      method: "POST",
      body: { p_batch: batchId, p_unused: Math.floor(unused) },
      noStore: true,
    });
  } catch (error) {
    console.error("Street classification budget refund failed (the run stays charged)", error);
  }
}
