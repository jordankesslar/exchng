import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { SessionProvider } from '@/lib/session';
import { ThemeScript } from '@/lib/theme';
import { PwaRegister } from '@/components/PwaRegister';
import { MainLayout } from '@/components/layout/MainLayout';

// Interface type is Inter (dense tables stay legible at 12-13px); every figure
// is set in JetBrains Mono with tabular figures so price columns line up.
const sans = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Exchange — Trading terminal',
  description: 'Spot, perpetuals and fixed-time duration contracts with live prices.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Exchange',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#0a0a0a',
  width: 'device-width',
  initialScale: 1,
  // The terminal is a fixed app surface; letting it zoom breaks the layout.
  maximumScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: ThemeScript sets the theme class before React
    // hydrates, so the server-rendered <html> never matches on purpose.
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <SessionProvider>
          <MainLayout>{children}</MainLayout>
        </SessionProvider>
        <PwaRegister />
      </body>
    </html>
  );
}
