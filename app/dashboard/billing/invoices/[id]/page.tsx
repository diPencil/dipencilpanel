'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useInvoiceData } from '@/context/InvoiceContext';
import { InvoiceDisplay } from '@/components/invoices/invoice-display';
import { InvoiceForm } from '@/components/invoices/invoice-form';
import { RecordPaymentDialog } from '@/components/invoices/record-payment-dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { toast } from 'sonner';
import { exportElementToPdf, invoicePdfFilename } from '@/lib/billing/export-invoice-pdf';
import { formatInvoiceNumber } from '@/lib/core/formatting';
import { ChevronLeft, Printer, Download, Edit, Banknote } from 'lucide-react';

export default function InvoiceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { clients, allClients, allCompanies, company, payments, getInvoice, updateInvoice, getClient } = useInvoiceData();
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isPdfExporting, setIsPdfExporting] = useState(false);
  const [recordPaymentOpen, setRecordPaymentOpen] = useState(false);

  const invoice = getInvoice(params.id as string);

  useEffect(() => {
    if (invoice?.invoiceKind === 'dipencil') {
      router.replace(`/dashboard/billing/dipencil-invoices/${invoice.id}`);
    }
  }, [invoice?.id, invoice?.invoiceKind, router]);

  const invoicePayments = useMemo(
    () => payments.filter((p) => p.invoiceId === invoice?.id),
    [payments, invoice?.id],
  );

  const invoiceCompany = useMemo(
    () => allCompanies.find((c) => c.id === invoice?.companyId) ?? company,
    [allCompanies, invoice?.companyId, company],
  );

  const invoiceClients = useMemo(() => {
    if (!invoice?.companyId) return clients;
    const scoped = allClients.filter((c) => c.companyId === invoice.companyId);
    return scoped.length > 0 ? scoped : clients;
  }, [allClients, clients, invoice?.companyId]);

  if (!invoice) {
    return (
      <div className="space-y-6">
        <Button asChild variant="ghost">
          <Link href="/dashboard/billing/invoices" className="gap-2">
            <ChevronLeft className="h-4 w-4" />
            Back to Invoices
          </Link>
        </Button>
        <div className="rounded-lg border border-border bg-card p-12 text-center">
          <p className="text-muted-foreground">Invoice not found</p>
        </div>
      </div>
    );
  }

  const client = getClient(invoice.clientId);
  if (!client) {
    return (
      <div className="space-y-6">
        <Button asChild variant="ghost">
          <Link href="/dashboard/billing/invoices" className="gap-2">
            <ChevronLeft className="h-4 w-4" />
            Back to Invoices
          </Link>
        </Button>
        <div className="rounded-lg border border-border bg-card p-12 text-center">
          <p className="text-muted-foreground">Client information not found</p>
        </div>
      </div>
    );
  }

  const handleUpdate = async (data: Parameters<typeof updateInvoice>[1]) => {
    setIsLoading(true);
    try {
      const result = await updateInvoice(invoice.id, data);
      if (result.success) {
        toast.success('Invoice updated successfully');
        setIsEditing(false);
      } else {
        toast.error(result.error ?? 'Failed to update invoice');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update invoice');
    } finally {
      setIsLoading(false);
    }
  };

  const handlePrint = () => {
    const el = document.getElementById('invoice-content');
    if (!el) return;

    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) return;

    // Collect all inline styles from the current document
    const styles = Array.from(document.styleSheets)
      .map((sheet) => {
        try {
          return Array.from(sheet.cssRules).map((r) => r.cssText).join('\n');
        } catch {
          return '';
        }
      })
      .join('\n');

    printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title></title>
  <style>
    ${styles}
    @page { margin: 0; size: A4 portrait; }
    body { margin: 0; padding: 0; background: white; }
    #invoice-content { box-shadow: none !important; }
  </style>
</head>
<body>
  ${el.outerHTML}
  <script>
    window.onload = function () {
      window.focus();
      window.print();
      window.onafterprint = function () { window.close(); };
    };
  <\/script>
</body>
</html>`);
    printWindow.document.close();
  };

  const handleDownloadPdf = async () => {
    setIsPdfExporting(true);
    try {
      const formattedNum = formatInvoiceNumber(invoice.number);
      // The PDF is a capture of the on-screen preview element, so the
      // download always matches the preview exactly. The server text
      // PDF is not used for downloads.
      const el = document.getElementById('invoice-content');
      if (!el) {
        toast.error('Invoice content not found.');
        return;
      }
      await exportElementToPdf(el as HTMLElement, invoicePdfFilename(formattedNum));
      toast.success('The invoice was downloaded.');
    } catch (err) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : 'Try again or use Print -> Save as PDF.');
    } finally {
      setIsPdfExporting(false);
    }
  };

  return (
    <div className="space-y-6 print:p-0">
      <div className="flex items-center justify-between no-print">
        <div className="flex items-center gap-4">
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/billing/invoices" className="gap-2">
              <ChevronLeft className="h-4 w-4" />
              Back to Invoices
            </Link>
          </Button>
          <h1 className="text-xl font-bold tracking-tight">Invoice Details</h1>
        </div>

        <div className="flex items-center gap-2">
          {!isEditing && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={handlePrint}
                className="gap-2"
              >
                <Printer className="h-4 w-4" />
                Print
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadPdf}
                disabled={isPdfExporting}
                className="gap-2"
              >
                <Download className="h-4 w-4" />
                {isPdfExporting ? 'Preparing…' : 'Download PDF'}
              </Button>
              {invoice.paymentStatus !== 'paid' && invoice.status !== 'paid' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRecordPaymentOpen(true)}
                  className="gap-2"
                >
                  <Banknote className="h-4 w-4" />
                  Record payment
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsEditing(true)}
                className="gap-2"
              >
                <Edit className="h-4 w-4" />
                Edit
              </Button>
            </>
          )}
        </div>
      </div>

      {isEditing ? (
        <Card className="p-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-bold">Edit Invoice</h2>
          </div>
          <InvoiceForm
            invoice={invoice}
            clients={invoiceClients}
            onSubmit={handleUpdate}
            isLoading={isLoading}
          />
          <div className="flex justify-end mt-6">
            <Button
              variant="ghost"
              onClick={() => setIsEditing(false)}
            >
              Cancel Edit
            </Button>
          </div>
        </Card>
      ) : (
        <div className="w-full overflow-x-auto mb-12 pb-4">
          <style dangerouslySetInnerHTML={{ __html: `
            @media print {
              .no-print { display: none !important; }
              body { background: white !important; }
              main { padding: 0 !important; margin: 0 !important; }
              .fixed { position: static !important; }
            }
          `}} />
          <InvoiceDisplay
            invoice={invoice}
            client={client}
            company={invoiceCompany}
            payments={invoicePayments}
          />
        </div>
      )}

      <RecordPaymentDialog
        invoice={invoice}
        open={recordPaymentOpen}
        onOpenChange={setRecordPaymentOpen}
      />
    </div>
  );
}
