import { hasSupabaseCatalog, supabaseRest, supabaseRestPage } from "@/lib/supabase-rest";

/**
 * Products that were given a placeholder category because the AI service could not be reached
 * (out of credits, bad key, outage). The worker tags those with this model name. They are not real
 * classifications, so after the cause is fixed they should simply go through the AI again.
 */
export const FALLBACK_MODEL = "street/broad-fallback-v2";

/**
 * Most products one click can send back to the classifier. Every product re-run costs OpenRouter
 * credits and the worker keeps chaining batches until the queue is empty, so a single click on a
 * large backlog could spend an unbounded amount. The rest stay flagged and can be sent in the next click.
 */
export const REQUEUE_CAP = 500;
const PATCH_CHUNK = 100;

const FILTER = `classification_model=eq.${encodeURIComponent(FALLBACK_MODEL)}&classification_status=eq.needs_review&is_active=eq.true`;

/** Placeholder-classified products, or null when the count could not be read (callers say so instead of showing zero). */
export async function countFallbackProducts(): Promise<number | null> {
  if (!hasSupabaseCatalog()) return 0;
  try {
    const { total } = await supabaseRestPage<{ id: string }>(`products?select=id&${FILTER}`, { from: 0, to: 0 }, { revalidateSeconds: 60 });
    return total;
  } catch (error) {
    console.error("Street placeholder-classification count failed", error);
    return null;
  }
}

/**
 * Puts placeholder-classified products back in the queue, at most REQUEUE_CAP per call.
 * Returns how many were queued and how many placeholder products are still waiting.
 */
export async function requeueFallbackProducts(): Promise<{ queued: number; remaining: number }> {
  if (!hasSupabaseCatalog()) return { queued: 0, remaining: 0 };
  const { data, total } = await supabaseRestPage<{ id: string }>(`products?select=id&${FILTER}&order=id.asc`, { from: 0, to: REQUEUE_CAP - 1 });
  const ids = data.map((row) => row.id);
  for (let i = 0; i < ids.length; i += PATCH_CHUNK) {
    const chunk = ids.slice(i, i + PATCH_CHUNK);
    await supabaseRest(`products?id=in.(${chunk.join(",")})&${FILTER}`, {
      method: "PATCH",
      body: { classification_status: "pending", classification_error: null },
      prefer: "return=minimal",
    });
  }
  return { queued: ids.length, remaining: Math.max(0, total - ids.length) };
}
