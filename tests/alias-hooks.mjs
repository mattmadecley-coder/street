// Lets Node's test runner resolve the project's "@/..." import alias (see tsconfig paths).
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function resolve(specifier, context, nextResolve) {
  // Tests never talk to a real database: the REST client is replaced by an in-memory stand-in.
  if (specifier === "@/lib/supabase-rest") {
    return nextResolve(pathToFileURL(path.join(root, "tests", "fakes", "supabase-rest.ts")).href, context);
  }
  // Opt-in stubs for the network-facing source modules, used by the catalog sync run test only (it imports lib/catalog-store.ts?sync-stubs).
  if (context.parentURL?.includes("?sync-stubs") && specifier === "@/lib/source-import") return nextResolve(pathToFileURL(path.join(root, "tests", "fakes", "source-import.ts")).href, context);
  if (context.parentURL?.includes("?sync-stubs") && specifier === "@/lib/storefront-health") return nextResolve(pathToFileURL(path.join(root, "tests", "fakes", "storefront-health.ts")).href, context);
  // Next ships CommonJS entry points without file extensions, which Node's ESM resolver will not guess.
  if (["next/server", "next/headers", "next/cache", "next/navigation"].includes(specifier)) return nextResolve(`${specifier}.js`, context);
  if (specifier.startsWith("@/")) {
    const base = path.join(root, specifier.slice(2));
    const candidates = [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx"), base];
    for (const candidate of candidates) {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return nextResolve(pathToFileURL(candidate).href, context);
      }
    }
  }
  // Relative imports without a file extension (as next.config.ts must write them: TypeScript
  // and Next resolve them, Node's ESM resolver does not) fall back to a .ts or .tsx sibling.
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !path.extname(specifier) && context.parentURL?.startsWith("file:")) {
    const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    for (const candidate of [`${base}.ts`, `${base}.tsx`]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) return nextResolve(pathToFileURL(candidate).href, context);
    }
  }
  return nextResolve(specifier, context);
}
