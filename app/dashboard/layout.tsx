'use client';

import React, { Suspense, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useUser } from '@/context/UserContext';
import { Sidebar, MobileSidebar } from '@/components/layout/sidebar';
import { Header } from '@/components/layout/header';
import { SidebarProvider, useSidebar } from '@/context/SidebarContext';
import { ConfirmationProvider, useConfirmation } from '@/context/ConfirmationContext';
import { InvoiceProvider } from '@/context/InvoiceContext';
import { DynamicHeadBranding } from '@/components/layout/dynamic-head-branding';
import { cn } from '@/lib/core/utils';
import { Toaster } from '@/components/ui/sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

function ConfirmationDialog() {
  const { isOpen, options, confirmAction, cancelAction } = useConfirmation();
  if (!options) return null;
  return (
    <Dialog open={isOpen} onOpenChange={(v) => { if (!v) cancelAction(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{options.title}</DialogTitle>
          {options.description && (
            <DialogDescription className="pt-1">{options.description}</DialogDescription>
          )}
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={cancelAction}>{options.cancelText ?? 'Cancel'}</Button>
          <Button variant={options.variant === 'destructive' ? 'destructive' : 'default'} onClick={confirmAction}>
            {options.confirmText ?? 'Confirm'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Panel item ب: page guard. A signed-in user whose role cannot view a
// section is bounced to the dashboard instead of landing on a page whose
// data the server (correctly) refuses to serve. Account settings stay
// reachable for everyone - they are the user's own account, not a module.
const ROUTE_MODULES: Array<{ prefix: string; module: string }> = [
  { prefix: '/dashboard/billing/dipencil-invoices', module: 'pencil_invoices' },
  { prefix: '/dashboard/management/companies', module: 'companies' },
  { prefix: '/dashboard/management/users', module: 'users' },
  { prefix: '/dashboard/management/roles', module: 'roles' },
  { prefix: '/dashboard/websites', module: 'websites' },
  { prefix: '/dashboard/mobile-apps', module: 'mobile_apps' },
  { prefix: '/dashboard/domains', module: 'domains' },
  { prefix: '/dashboard/hosting', module: 'hosting' },
  { prefix: '/dashboard/emails', module: 'emails' },
  { prefix: '/dashboard/vps', module: 'vps' },
  { prefix: '/dashboard/resources', module: 'dashboard' },
  { prefix: '/dashboard/clients', module: 'clients' },
  { prefix: '/dashboard/billing', module: 'billing' },
  { prefix: '/dashboard/settings', module: 'companies' },
];

function RouteGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { can, isLoading } = useUser();

  const isAccountPage = pathname.startsWith('/dashboard/settings/account');
  const rule = isAccountPage
    ? undefined
    : ROUTE_MODULES.find(
        (r) => pathname === r.prefix || pathname.startsWith(r.prefix + '/'),
      );
  const isDashboardHome = pathname === '/dashboard';
  const denied =
    !isLoading &&
    ((rule !== undefined && !can(rule.module, 'view')) ||
      (isDashboardHome && !can('dashboard', 'view')));

  useEffect(() => {
    if (denied && !isDashboardHome) {
      router.replace('/dashboard');
    }
  }, [denied, isDashboardHome, router]);

  if (isLoading) return null;
  if (denied) {
    return isDashboardHome ? (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        You do not have access to any section yet. Please ask an administrator
        to update your role.
      </div>
    ) : null;
  }
  return <>{children}</>;
}

function DashboardContent({ children }: { children: React.ReactNode }) {
  const { isFolded } = useSidebar();

  return (
    <div className="flex h-screen bg-background text-foreground overflow-hidden selection:bg-primary/10">
      <Suspense fallback={<div className="w-20 lg:w-64 bg-card border-r border-border h-full shrink-0" />}>
        <MobileSidebar />
        <Sidebar />
      </Suspense>
      
      {/* 
          Main Content Area 
          Always fills the remaining screen width
          left margin changes based on sidebar collapsed state
      */}
      <main 
        className={cn(
          "flex-1 flex flex-col h-full overflow-hidden transition-all duration-300 ease-in-out",
          isFolded ? "lg:ml-20" : "lg:ml-64"
        )}
      >
        <Header />
        
        <div className="flex-1 overflow-y-auto overflow-x-hidden">
          {/* Content Wrapper (Full Width Fluid Layout) */}
          <div className="p-4 sm:p-6 lg:p-8 xl:p-10 w-full animate-in fade-in slide-in-from-bottom-2 duration-500">
            <RouteGuard>{children}</RouteGuard>
          </div>
        </div>
      </main>
      
      <Toaster position="top-right" expand={false} richColors />
      <ConfirmationDialog />
      <DynamicHeadBranding />
    </div>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <InvoiceProvider>
      <ConfirmationProvider>
        <SidebarProvider>
          <DashboardContent>{children}</DashboardContent>
        </SidebarProvider>
      </ConfirmationProvider>
    </InvoiceProvider>
  );
}
