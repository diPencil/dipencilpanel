/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  images: {
    unoptimized: true,
  },
  // jspdf (via fflate) spawns a Node worker from a dynamically built path,
  // which Turbopack cannot statically resolve ("Can't resolve <dynamic>").
  // That broke every page whose import chain reaches lib/billing/invoice-pdf.server.ts
  // (the invoices pages, through the invoice email action). Keep jspdf out of
  // the server bundle so Node requires it at runtime, where the worker call works.
  serverExternalPackages: ['jspdf'],
}

export default nextConfig
