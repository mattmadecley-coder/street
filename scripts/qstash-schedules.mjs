#!/usr/bin/env node
/**
 * Creates (or tears down) the QStash Schedules that replace cron.yml's
 * `schedule:` triggers for Street's /api/cron/* endpoints.
 *
 * This is deliberately a standalone, manually-run script rather than
 * something wired into CI or app startup: schedule creation is a one-time
 * (or rare) admin action, not something that should happen on every deploy,
 * and several of these jobs send real customer/brand email -- creating
 * them twice, or at the wrong moment relative to disabling cron.yml, risks
 * duplicate sends. See the cutover plan in claude/ADMIN-REWORK-PLAN.md
 * (or ask in chat) before running this with --apply against production.
 *
 * Plain Node ESM on purpose -- no extra dev dependency (tsx/ts-node) just
 * for a script that gets run a handful of times total.
 *
 * Usage:
 *   QSTASH_TOKEN=... SITE_URL=https://streetdotcom.com node scripts/qstash-schedules.mjs --dry-run
 *   QSTASH_TOKEN=... SITE_URL=https://streetdotcom.com node scripts/qstash-schedules.mjs --apply
 *   QSTASH_TOKEN=... SITE_URL=https://streetdotcom.com node scripts/qstash-schedules.mjs --apply --only=storefront-health
 *   QSTASH_TOKEN=... node scripts/qstash-schedules.mjs --delete
 *   QSTASH_TOKEN=... node scripts/qstash-schedules.mjs --list
 *
 * --dry-run (default if no flag given): prints what would be created, calls no API.
 * --apply: creates/replaces the targeted schedules (safely re-runnable).
 * --delete: removes the targeted schedules by their fixed scheduleId, if present.
 * --list: prints QStash's current full schedule list (any schedule, not just
 *         ours), so you can see exactly what's live before/after a change.
 * --only=<path>[,<path>...]: restricts --apply/--delete/--dry-run to the named
 *         job path(s) (e.g. "storefront-health" or "catalog,classify"), for a
 *         staged cutover instead of all 7 jobs at once. Omit for all jobs.
 */
import { Client } from "@upstash/qstash";

// Mirrors .github/workflows/cron.yml's `schedule:` entries exactly -- same
// cron expressions, same /api/cron/* paths. Keep these two files in sync
// until cron.yml's schedule triggers are removed as part of the cutover.
const JOBS = [
  { id: "street-cron-catalog", path: "catalog", cron: "0 5 * * *", note: "catalog sync" },
  { id: "street-cron-storefront-health", path: "storefront-health", cron: "30 6 * * *", note: "storefront health check" },
  { id: "street-cron-classify", path: "classify", cron: "0 7 * * *", note: "classify" },
  { id: "street-cron-brand-reports", path: "brand-reports", cron: "50 12 * * *", note: "brand report emails" },
  { id: "street-cron-alerts", path: "alerts", cron: "20 13 * * *", note: "alert digest" },
  { id: "street-cron-daily", path: "daily", cron: "30 8 * * *", note: "daily housekeeping: smart collections" },
  { id: "street-cron-frequent", path: "frequent", cron: "*/10 * * * *", note: "bot-burst filter + customer email sends" },
];

function parseArgs() {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const mode = args.has("--apply") ? "apply" : args.has("--delete") ? "delete" : args.has("--list") ? "list" : "dry-run";
  const onlyArg = argv.find((a) => a.startsWith("--only="));
  const only = onlyArg ? new Set(onlyArg.slice("--only=".length).split(",").map((s) => s.trim())) : null;
  if (only) {
    const validPaths = new Set(JOBS.map((j) => j.path));
    for (const path of only) {
      if (!validPaths.has(path)) {
        console.error(`--only names an unknown job path: "${path}". Valid: ${[...validPaths].join(", ")}`);
        process.exit(1);
      }
    }
  }
  return { mode, only };
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required env var ${name}.`);
    process.exit(1);
  }
  return value;
}

async function main() {
  const { mode, only } = parseArgs();
  const jobs = only ? JOBS.filter((j) => only.has(j.path)) : JOBS;
  const token = requireEnv("QSTASH_TOKEN");
  const client = new Client({ token });

  if (mode === "list") {
    const schedules = await client.schedules.list();
    console.log(JSON.stringify(schedules, null, 2));
    return;
  }

  if (mode === "delete") {
    for (const job of jobs) {
      try {
        await client.schedules.delete(job.id);
        console.log(`deleted ${job.id}`);
      } catch (error) {
        console.log(`skip ${job.id}: ${error instanceof Error ? error.message : error}`);
      }
    }
    return;
  }

  const siteUrl = requireEnv("SITE_URL").replace(/\/$/, "");

  if (mode === "dry-run") {
    console.log("Dry run -- no QStash API calls made. Would create/replace:");
    for (const job of jobs) {
      console.log(`  ${job.id}: cron "${job.cron}" -> GET ${siteUrl}/api/cron/${job.path}  (${job.note})`);
    }
    console.log("\nRun with --apply to actually create these on QStash.");
    return;
  }

  // --apply: delete-then-create per job so this is safely re-runnable (QStash's
  // create doesn't document upsert-by-scheduleId semantics, so don't rely on it).
  for (const job of jobs) {
    try {
      await client.schedules.delete(job.id);
    } catch {
      // Didn't exist yet -- fine, this is the first run.
    }
    const destination = `${siteUrl}/api/cron/${job.path}`;
    await client.schedules.create({
      scheduleId: job.id,
      destination,
      cron: job.cron,
      method: "GET",
      retries: 5,
    });
    console.log(`created ${job.id}: cron "${job.cron}" -> GET ${destination}`);
  }
  console.log(`\n${jobs.length} schedule(s) created. Next: disable the matching line(s) in cron.yml's \`schedule:\` list (keep workflow_dispatch) so these don't double-fire.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
