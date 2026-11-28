/**
 * HTML escaping for values interpolated into email HTML.
 *
 * Canonical home for the copies previously duplicated across the email
 * builders and previews (and app/actions/billing/invoice-email.ts, which
 * still carries its own local copy as a follow-up swap). Escapes &, <, >
 * and double quotes, in that order; single quotes are left as-is,
 * matching every previous copy byte for byte.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
