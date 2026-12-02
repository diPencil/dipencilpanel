/** Seller block for diPencil company invoices (PDF / on-screen). */
export const DIPENCIL_INVOICE_SELLER_NAME = 'Pencil for E-Marketing LLC';

/** Seller name shown on client invoices (Hostinger hosting invoices). */
export const CLIENT_INVOICE_SELLER_NAME = 'Hostinger International Ltd.';

export const DIPENCIL_INVOICE_SELLER_LINES = [
  'EGY: 10 A Hussein Wassef Street,',
  'Al-Masaha Square, Dokki',
  'KSA: Olaya, Akaria Plaza',
  'Gate D, Level 6, Riyadh',
] as const;

export const DIPENCIL_INVOICE_LOGO_SRC = '/pencil-logo.png';

/** Default logo shown on client invoices when no custom invoice logo is saved. */
export const CLIENT_INVOICE_LOGO_SRC = '/hostinger-black.svg';

/** Resolve the invoice logo separately for Pencil internal invoices vs client invoices. */
export function resolveInvoiceLogoSrc(
  isDipencil: boolean,
  company: {
    logo?: string | null;
    invoiceLogo?: string | null;
    dipencilLogo?: string | null;
  },
): string {
  const clean = (val: string | null | undefined) => {
    const trimmed = val?.trim();
    return trimmed && trimmed !== '/logo.png' ? trimmed : null;
  };

  if (isDipencil) {
    return clean(company.dipencilLogo) ?? clean(company.logo) ?? DIPENCIL_INVOICE_LOGO_SRC;
  }
  return clean(company.invoiceLogo) ?? CLIENT_INVOICE_LOGO_SRC;
}
