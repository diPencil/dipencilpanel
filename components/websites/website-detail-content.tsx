'use client';

import React, { useEffect, useRef } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useInvoiceData } from '@/context/InvoiceContext';
import { WebsiteForm } from '@/components/websites/website-form';
import { WebsiteDetailsSummary } from '@/components/websites/website-details-summary';
import { Card } from '@/components/ui/card';

export function WebsiteDetailContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params.id as string;
  const isViewMode = searchParams.get('view') === '1';
  const { getWebsite, websites = [], currentCompany, setActiveCompany } = useInvoiceData();
  const website = getWebsite(id);

  // The list pages span all companies, but this page's data is scoped
  // to the active company. When the record belongs to another company,
  // switch the console to that company (once per record) so the page
  // shows its real data instead of "not found".
  const switchRef = useRef<string | null>(null);
  useEffect(() => {
    if (!website) return;
    const inActiveCompany = websites.some((w) => w.id === id);
    if (!inActiveCompany && website.companyId !== currentCompany?.id && switchRef.current !== id) {
      switchRef.current = id;
      setActiveCompany(website.companyId);
    }
  }, [website, websites, id, currentCompany, setActiveCompany]);

  if (!website) {
    return (
      <div className="space-y-6">
        <Card className="p-8 text-center">
          <p className="text-muted-foreground">Website not found</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">
          {isViewMode ? 'Website details' : 'Edit Website'}
        </h1>
        <p className="text-muted-foreground mt-1">
          {isViewMode ? 'Read-only overview - use Edit website to make changes.' : website.name}
        </p>
      </div>

      {isViewMode ? <WebsiteDetailsSummary website={website} /> : <WebsiteForm website={website} />}
    </div>
  );
}
