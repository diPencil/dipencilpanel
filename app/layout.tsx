import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { ThemeProvider } from '@/components/theme-provider'
import { UserProvider } from '@/context/UserContext'
import { prisma } from '@/lib/db/prisma'
import './globals.css'

const geistSans = Geist({ subsets: ['latin'] })
const geistMono = Geist_Mono({ subsets: ['latin'] })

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
    <html lang="en" suppressHydrationWarning>
      <body className={geistSans.className + ' ' + geistMono.className + ' font-sans antialiased'}>
        <ThemeProvider>
          <UserProvider>
            {children}
          </UserProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
