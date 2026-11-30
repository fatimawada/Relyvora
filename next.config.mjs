import { assertPaymentsModeConsistency } from './lib/paymentsModeCheck.mjs';

/** @type {import('next').NextConfig} */
const baseConfig = {
  reactStrictMode: true,
  env: {
    ANCHOR_BRAND_APPROVED:
      process.env.ANCHOR_BRAND_APPROVED ??
      process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED ??
      'false',
    LAUNCH_STATUS:
      process.env.LAUNCH_STATUS ??
      process.env.NEXT_PUBLIC_LAUNCH_STATUS ??
      'launching',
  },
  experimental: {
    cpus: 1,
    workerThreads: false,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        ],
      },
    ];
  },
};

export default function nextConfig() {
  // Fail the build immediately if PAYMENTS_MODE and NEXT_PUBLIC_PAYMENTS_MODE disagree.
  assertPaymentsModeConsistency(process.env);
  return baseConfig;
}
