import { requirePermission } from '@/lib/auth/api-auth';
import type { SessionPayload } from '@/lib/auth/auth';

/**
 * Invoice kinds are separate permission scopes (panel item 3): Client
 * Invoices belong to the `billing` module, Pencil Invoices (diPencil
 * Studio work) to `pencil_invoices`. A future invoice kind gets its own
 * module plus one entry in this resolver; nothing else changes shape.
 */
export type InvoicePermissionModule = 'billing' | 'pencil_invoices';

export function invoiceModuleForKind(
  kind: string | null | undefined,
): InvoicePermissionModule {
  return kind === 'dipencil' ? 'pencil_invoices' : 'billing';
}

/**
 * The invoice kinds a session may view: both, exactly one, or none
 * (an empty array means every invoice read must be refused).
 */
export async function viewableInvoiceKinds(
  session: SessionPayload,
): Promise<Array<'client' | 'dipencil'>> {
  const [billing, pencil] = await Promise.all([
    requirePermission(session, 'billing', 'view'),
    requirePermission(session, 'pencil_invoices', 'view'),
  ]);
  const kinds: Array<'client' | 'dipencil'> = [];
  if (billing.ok) kinds.push('client');
  if (pencil.ok) kinds.push('dipencil');
  return kinds;
}
