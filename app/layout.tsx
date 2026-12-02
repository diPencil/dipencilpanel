import type { Metadata } from 'next'
import { Montserrat, Geist_Mono } from 'next/font/google'
import { ThemeProvider } from '@/components/theme-provider'
import { UserProvider } from '@/context/UserContext'
import { prisma } from '@/lib/db/prisma'
import './globals.css'

const montserrat = Montserrat({
  subsets: ['latin'],
  variable: '--font-montserrat',
})
const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
})

const FALLBACK_TITLE = 'diPencil Panel · Hosting & System Provider'

export async function generateMetadata(): Promise<Metadata> {
  let title = FALLBACK_TITLE
  try {
    const company = await prisma.company.findFirst({
      select: { projectName: true },
    })
    const name = company?.projectName?.trim()
    if (name) title = name
  } catch {
    // Any DB failure falls back to the static title; never throw.
  }
  return {
    title,
    description: 'Professional invoice management dashboard',
    generator: 'v0.app',
    icons: {
      icon: '/favicon.png',
      shortcut: '/favicon.png',
      apple: '/favicon.png',
    },
  }
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      className={`${montserrat.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <body className="font-sans antialiased">
        <ThemeProvider>
          <UserProvider>
            {children}
          </UserProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
