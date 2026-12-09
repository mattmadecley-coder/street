import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

// Baseline (audit F1): these rules flag patterns that already exist in the code and cannot be rewritten safely in
// a lint-only change (React 19 compiler-style checks, `any` in the MCP and admin code, a deliberate full-page link
// on the public Fit Wars page). They are warnings, and `npm run lint` fails if the warning count grows past
// LINT_MAX_WARNINGS in package.json, so new code cannot add more. Lower that number as findings are fixed.
const baselineWarnings = {
  "react-hooks/set-state-in-effect": "warn",
  "react-hooks/purity": "warn",
  "react-hooks/immutability": "warn",
  "@typescript-eslint/no-explicit-any": "warn",
  "@next/next/no-html-link-for-pages": "warn",
};

const config = [
  ...coreWebVitals,
  ...typescript,
  { rules: baselineWarnings },
  {
    // Tests run with Node's built-in runner and start with a deliberate `// @ts-nocheck` header.
    files: ["tests/**"],
    rules: {
      "@typescript-eslint/ban-ts-comment": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    ignores: [".next/**", "node_modules/**", "out/**", "public/**", "next-env.d.ts", "coverage/**", "supabase/**", "scripts/**", "hq/**", ".worktrees/**"],
  },
];

export default config;