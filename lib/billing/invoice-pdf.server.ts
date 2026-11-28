/**
 * Server-side invoice PDF (batch 4, B22). Server-only.
 *
 * Builds a real text-based A4 PDF with jsPDF (already a dependency) from
 * the invoice rows in the database. This deliberately does NOT reuse
 * lib/billing/export-invoice-pdf.ts: that module screenshots the live DOM
 * with html2canvas, which is client-only.
 *
 * jsPDF is loaded with a dynamic import inside the function so it is never
 * bundled into a client chunk. Only text and lines are used, which jsPDF
 * supports in plain Node with no DOM. Money values are coerced with
 * toMoneyNumber (Decimal rule from the money batch) and only completed
 * payments count toward the paid total.
 */

import { prisma } from '@/lib/db/prisma';
import { formatMoney, roundMoney, toMoneyNumber } from '@/lib/billing/money';
import { formatInvoiceDate, formatInvoiceNumber } from '@/lib/core/formatting';
import {
  CLIENT_INVOICE_SELLER_NAME,
  DIPENCIL_INVOICE_SELLER_LINES,
  DIPENCIL_INVOICE_SELLER_NAME,
} from '@/lib/billing/dipencil-invoice-branding';

/** Minimal structural type for the jsPDF calls used here, so this file does
 * not depend on which @types/jspdf version is installed. */
interface JsPdfDoc {
  setFont(fontName: string, fontStyle: string): void;
  setFontSize(size: number): void;
  text(text: string | string[], x: number, y: number, options?: { align?: string }): void;
  splitTextToSize(text: string, maxWidth: number): string[];
  line(x1: number, y1: number, x2: number, y2: number): void;
  addPage(): void;
  output(type: 'arraybuffer'): ArrayBuffer;
  internal: { pageSize: { getWidth(): number; getHeight(): number } };
}

type JsPdfConstructor = new (options: { orientation: string; unit: string; format: string }) => JsPdfDoc;

function formatPlainDate(value: Date): string {
  return formatInvoiceDate(value);
}

export async function generateInvoicePdfBuffer(invoiceId: string, companyId: string): Promise<Buffer> {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: {
      client: true,
      items: true,
      payments: { where: { status: 'completed' } },
      company: {
        select: {
          name: true,
          email: true,
          phone: true,
          address: true,
          vatNumber: true,
          clientSellerName: true,
          dipencilSellerName: true,
          dipencilSellerLines: true,
          dipencilFooterLeft: true,
          dipencilFooterRight: true,
        },
      },
    },
  });
  if (!invoice) throw new Error('Invoice not found');

  const { jsPDF } = (await import('jspdf')) as unknown as { jsPDF: JsPdfConstructor };
  const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  const right = pageWidth - margin;
  let y = 18;

  const ensureSpace = (needed: number): void => {
    if (y + needed > pageHeight - 15) {
      doc.addPage();
      y = 18;
    }
  };

  const currency = invoice.currency || 'USD';
  const isDipencil = invoice.invoiceKind === 'dipencil';
  // Client invoice seller name comes from the stored clientSellerName setting (Hostinger by default); it never follows the master company name.
  // Pencil invoices use the stored Pencil seller name and address lines instead.
  const companyName = isDipencil
    ? invoice.company.dipencilSellerName?.trim() || DIPENCIL_INVOICE_SELLER_NAME
    : invoice.company.clientSellerName?.trim() || CLIENT_INVOICE_SELLER_NAME;
  const formattedNumber = formatInvoiceNumber(invoice.number);
  const subtotalExVat = roundMoney(toMoneyNumber(invoice.subtotal) - toMoneyNumber(invoice.discountAmount));
  const discountAmount = toMoneyNumber(invoice.discountAmount);
  const vatAmount = toMoneyNumber(invoice.vatAmount);
  const total = toMoneyNumber(invoice.total);
  const paid = roundMoney(
    invoice.payments.reduce((sum, p) => sum + toMoneyNumber(p.amount), 0),
  );
  const isPaid = invoice.paymentStatus === 'paid' || invoice.status === 'paid';
  const amountDue = isPaid ? 0 : Math.max(0, roundMoney(total - paid));
  const statusText = isPaid ? 'PAID' : invoice.paymentStatus === 'partial' ? 'PARTIALLY PAID' : invoice.status === 'overdue' ? 'OVERDUE' : 'UNPAID';

  // Header: company + invoice title.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('INVOICE', margin, y);
  doc.setFontSize(11);
  doc.text(companyName, right, y - 6, { align: 'right' });
  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const companyLines = isDipencil
    ? [
        ...(invoice.company.dipencilSellerLines
          ? invoice.company.dipencilSellerLines.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
          : [...DIPENCIL_INVOICE_SELLER_LINES]),
      ]
    : [
        ...(invoice.company.address ? invoice.company.address.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : []),
        ...(invoice.company.email ? [invoice.company.email] : []),
        ...(invoice.company.phone ? [invoice.company.phone] : []),
        ...(invoice.company.vatNumber ? [`VAT Reg #: ${invoice.company.vatNumber}`] : []),
      ];
  for (const line of companyLines) {
    doc.text(line, right, y, { align: 'right' });
    y += 5;
  }
  y += 4;
  doc.line(margin, y, right, y);
  y += 8;

  // Invoice meta + billed to.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Invoice # ${formattedNumber}`, margin, y);
  doc.text(statusText, right, y, { align: 'right' });
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Issued: ${formatPlainDate(invoice.issueDate)}`, margin, y);
  y += 5;
  doc.text(`Due: ${formatPlainDate(invoice.dueDate)}`, margin, y);
  y += 5;
  if (invoice.nextBillingDate) {
    doc.text(`Next billing date: ${formatPlainDate(invoice.nextBillingDate)}`, margin, y);
    y += 5;
  }
  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.text('Billed to', margin, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  // Pencil invoices bill the counterparty, not the hidden internal client;
  // the internal client's contact details are never printed on them.
  const billedToName =
    isDipencil && invoice.counterpartyName?.trim() ? invoice.counterpartyName.trim() : invoice.client.name;
  const billedToAddress =
    isDipencil && invoice.counterpartyAddress?.trim() ? invoice.counterpartyAddress : invoice.client.address;
  const hideInternalContact = isDipencil && (invoice.client.email?.includes('internal.dipencil') ?? false);
  doc.text(billedToName, margin, y);
  y += 5;
  for (const line of (billedToAddress || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    doc.text(line, margin, y);
    y += 5;
  }
  if (!hideInternalContact && invoice.client.email) {
    doc.text(invoice.client.email, margin, y);
    y += 5;
  }
  if (!hideInternalContact && invoice.client.phone) {
    doc.text(invoice.client.phone, margin, y);
    y += 5;
  }
  y += 4;

  // Items table.
  const colDesc = margin;
  const colQty = 118;
  const colUnit = 138;
  const colDisc = 158;
  const colTotal = right;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Description', colDesc, y);
  doc.text('Qty', colQty, y, { align: 'right' });
  doc.text('Unit price', colUnit, y, { align: 'right' });
  doc.text('Discount', colDisc, y, { align: 'right' });
  doc.text('Line total', colTotal, y, { align: 'right' });
  y += 3;
  doc.line(margin, y, right, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  for (const item of invoice.items) {
    const qty = item.quantity || 1;
    const unitPrice = toMoneyNumber(item.price);
    const discountPct = toMoneyNumber(item.discount);
    const gross = qty * unitPrice;
    const lineTotal = roundMoney(gross - (discountPct ? gross * (discountPct / 100) : 0));
    const descLines = doc.splitTextToSize(item.description || '', 95);
    ensureSpace(descLines.length * 5 + 3);
    doc.text(descLines, colDesc, y);
    doc.text(String(qty), colQty, y, { align: 'right' });
    doc.text(formatMoney(unitPrice, currency), colUnit, y, { align: 'right' });
    doc.text(discountPct > 0 ? `${discountPct}%` : '-', colDisc, y, { align: 'right' });
    doc.text(formatMoney(lineTotal, currency), colTotal, y, { align: 'right' });
    y += descLines.length * 5 + 3;
  }
  doc.line(margin, y, right, y);
  y += 8;

  // Totals, right aligned.
  const totalRow = (label: string, value: string, bold: boolean): void => {
    ensureSpace(7);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 12 : 10);
    doc.text(label, 130, y, { align: 'right' });
    doc.text(value, colTotal, y, { align: 'right' });
    doc.setFontSize(10);
    y += 6;
  };
  totalRow('Subtotal (excl. tax)', formatMoney(subtotalExVat, currency), false);
  if (discountAmount > 0) totalRow('Discount', formatMoney(discountAmount, currency), false);
  totalRow('VAT / Taxes', formatMoney(vatAmount, currency), false);
  totalRow('Total', formatMoney(total, currency), true);
  if (paid > 0) totalRow('Payments', `(${formatMoney(paid, currency)})`, false);
  totalRow(`Amount due (${currency})`, formatMoney(amountDue, currency), true);

  if (invoice.notes) {
    y += 6;
    ensureSpace(12);
    doc.setFont('helvetica', 'bold');
    doc.text('Notes', margin, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    const noteLines = doc.splitTextToSize(invoice.notes, contentWidth);
    for (const line of noteLines) {
      ensureSpace(6);
      doc.text(line, margin, y);
      y += 5;
    }
  }

  y += 8;
  ensureSpace(6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('This is a computer-generated invoice.', margin, y);
  if (isDipencil) {
    for (const footerText of [invoice.company.dipencilFooterLeft, invoice.company.dipencilFooterRight]) {
      if (!footerText?.trim()) continue;
      for (const line of doc.splitTextToSize(footerText, contentWidth)) {
        y += 5;
        ensureSpace(6);
        doc.text(line, margin, y);
      }
    }
  }

  return Buffer.from(doc.output('arraybuffer'));
}
