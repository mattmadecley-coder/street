/** Facts about the store that pages and emails repeat. One place so they never disagree. */
export const DEFAULT_SUPPORT_EMAIL = "hello@streetdotcom.com";

/** The support address shoppers see. The admin setting wins; until it is filled in, the public hello@ address is used. */
export function supportAddress(settings: { supportEmail: string }): string {
  return settings.supportEmail.trim() || DEFAULT_SUPPORT_EMAIL;
}
