import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import { CookieConsentBanner } from '@/components/CookieConsentBanner';
import { MobileDock } from '@/components/MobileDock';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
});

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0e0c0b' };

export const metadata: Metadata = {
  title: 'MesaFlow · by WOW Systems — Plataforma Omnichannel para Restaurantes',
  description:
    'MesaFlow by WOW Systems: cardápio digital, pedidos na mesa via QR, cozinha KDS em tempo real, entregas com GPS, PDV desktop offline e gestão financeira DRE.',
  manifest: '/manifest.json',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={jakarta.variable}>
      <body className="min-h-screen font-sans antialiased selection:bg-orange-500/30 selection:text-orange-200">
        {children}
        <MobileDock />
        <CookieConsentBanner />
      </body>
    </html>
  );
}
