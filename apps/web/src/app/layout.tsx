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

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#09090b' };

export const metadata: Metadata = {
  title: 'Food SaaS — Cardápio Digital & Gestão para Hamburguerias e Restaurantes',
  description:
    'Plataforma completa de alimentação com cardápio digital, checkout Pix, acompanhamento GPS em tempo real, KDS e PDV.',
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
