/**
 * Who can do what in the admin. One table, checked both when a page is shown
 * (to hide buttons) and again inside every Server Action (the real gate).
 */
export const ROLES = ["owner", "admin", "editor", "marketing", "analyst", "fulfilment", "support"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, { label: string; description: string }> = {
  owner: { label: "Owner", description: "Everything, including managing the team and permanently deleting data." },
  admin: { label: "Admin", description: "Everything except managing the team and permanent deletion." },
  editor: { label: "Catalog editor", description: "Brands, products and collections. Cannot delete or send emails." },
  marketing: { label: "Marketing", description: "Homepage, brand report drafts, email segments and templates, social and chart notes. Cannot change the catalog or send email." },
  analyst: { label: "Analyst", description: "Read-only access to everything except settings, team and activity." },
  fulfilment: { label: "Fulfilment", description: "Orders only: buy from the brands, enter tracking, flag problems. Cannot refund or change the catalog." },
  support: { label: "Support", description: "Orders and customers: answer buyers, handle returns and refunds up to a set amount. Larger refunds need an admin." },
};

export const PERMISSIONS = [
  "view",
  "catalog.write",
  "catalog.delete",
  "catalog.purge",
  "homepage.write",
  "reports.manage",
  "reports.send",
  "email.write",
  "email.send",
  "analytics.write",
  "settings.write",
  "team.manage",
  "audit.view",
  // Orders hold shoppers' names and addresses, so they are for people who run the store only.
  "orders.view",
  "orders.manage",
  "orders.refund",
  "commerce.write",
  "reviews.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(PERMISSIONS),
  admin: new Set<Permission>(["view", "catalog.write", "catalog.delete", "homepage.write", "reports.manage", "reports.send", "email.write", "email.send", "analytics.write", "settings.write", "audit.view", "orders.view", "orders.manage", "orders.refund", "commerce.write", "reviews.manage"]),
  editor: new Set<Permission>(["view", "catalog.write", "analytics.write"]),
  marketing: new Set<Permission>(["view", "homepage.write", "reports.manage", "email.write", "analytics.write"]),
  analyst: new Set<Permission>(["view"]),
  fulfilment: new Set<Permission>(["view", "orders.view", "orders.manage"]),
  support: new Set<Permission>(["view", "orders.view", "orders.manage", "orders.refund"]),
};

/** The most one refund action may be for a role, in cents. null means no limit. */
export const SUPPORT_REFUND_CAP_CENTS = 10_000;
export function refundCapCents(role: Role | undefined): number | null {
  return role === "support" ? SUPPORT_REFUND_CAP_CENTS : null;
}

export function can(role: Role | undefined, permission: Permission): boolean {
  return Boolean(role && MATRIX[role]?.has(permission));
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/**
 * Two-step sign-in (6-digit authenticator code) is opt-in. It is enabled only when
 * ADMIN_TWO_STEP=on is set explicitly in the app environment. Existing TOTP setup remains
 * available for teams that want it, but no one is forced to enroll by default.
 */
export function twoStepEnabled(): boolean {
  return process.env.ADMIN_TWO_STEP === "on";
}

/** Roles that must use two-step sign-in when it is switched on: anyone who can change the team, settings or send email. */
export function requiresTwoFactor(role: Role): boolean {
  return twoStepEnabled() && (role === "owner" || role === "admin");
}
