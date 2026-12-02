import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { SessionProvider } from '@/lib/session';
import { ThemeScript } from '@/lib/theme';
import { brandCss } from '@/lib/brandColor';
import { serverBrand } from '@/lib/brandServer';
import { PwaRegister } from '@/components/PwaRegister';
import { MainLayout } from '@/components/layout/MainLayout';
import { BrandTheme } from '@/components/layout/BrandTheme';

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

/**
 * The title, description and install name are the operator's, not ours.
 *
 * Reading them here rather than hardcoding is the difference between a rename
 * in the staff console taking effect everywhere and taking effect only inside
 * the app shell. When the API cannot be reached the literals below stand in.
 */
export async function generateMetadata(): Promise<Metadata> {
  const brand = await serverBrand();
  const name = brand?.name ?? 'Exchange';
  return {
    title: `${name} — Trading terminal`,
    description:
      brand?.tagline || 'Spot, perpetuals and fixed-time duration contracts with live prices.',
    manifest: '/manifest.webmanifest',
    appleWebApp: {
      capable: true,
      title: name,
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
}

export const viewport: Viewport = {
  themeColor: '#0a0a0a',
  width: 'device-width',
  initialScale: 1,
  // The terminal is a fixed app surface; letting it zoom breaks the layout.
  maximumScale: 1,
  viewportFit: 'cover',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Rendered into the document so the brand palette is in effect on the first
  // frame. BrandTheme keeps it current afterwards.
  const brand = await serverBrand();
  const css = brand ? brandCss(brand.primaryColor, brand.accentColor) : '';

  return (
    // suppressHydrationWarning: ThemeScript sets the theme class before React
    // hydrates, so the server-rendered <html> never matches on purpose.
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <ThemeScript />
        {css && <style id="brand-theme" dangerouslySetInnerHTML={{ __html: css }} />}
      </head>
      <body>
        <SessionProvider>
          <BrandTheme />
          <MainLayout>{children}</MainLayout>
        </SessionProvider>
        <PwaRegister />
      </body>
    </html>
  );
}
