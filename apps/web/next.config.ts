import type { NextConfig } from 'next';

const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333';
const isProd = process.env.NODE_ENV === 'production';
const forceHttps = process.env.ENABLE_HSTS === 'true';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), usb=(), payment=(), geolocation=(self)' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  ...(forceHttps
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }]
    : []),
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      isProd ? "script-src 'self' https://accounts.google.com/gsi/client 'unsafe-inline'" : "script-src 'self' https://accounts.google.com/gsi/client 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' https://accounts.google.com/gsi/style 'unsafe-inline'",
      "img-src 'self' data: https:",
      `connect-src 'self' https://accounts.google.com/gsi/ ${apiOrigin}`,
      "font-src 'self' data: https://fonts.gstatic.com",
      "frame-src 'self' https://accounts.google.com/gsi/ https://www.openstreetmap.org",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      ...(forceHttps ? ['upgrade-insecure-requests'] : []),
    ].join('; '),
  },
];

const nextConfig: NextConfig = {
  transpilePackages: ['@food-saas/shared'],
  poweredByHeader: false,
  async rewrites() {
    const backend = process.env.INTERNAL_API_URL ?? 'http://127.0.0.1:3333';
    return [
      {
        source: '/api/v1/:path*',
        destination: `${backend}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
