import type { Metadata } from 'next';
import { Outfit, Inter } from 'next/font/google';
import './globals.css';

const outfit = Outfit({
  subsets: ['latin'],
  variable: '--font-outfit',
  weight: ['500', '600', '700'],
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  weight: ['400', '500', '600', '700'],
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL('https://relyvora.com'),
  title: 'Relyvora | Safe payments for online and social commerce',
  description:
    'Buy and sell online with peace of mind. Payments are securely held until the buyer receives their order and confirms delivery with a six\u2011digit code.',
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico' },
    ],
    apple: '/apple-touch-icon.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en-NG"
      className={`${outfit.variable} ${inter.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Set theme class before first paint to prevent flash of wrong theme */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var h = (window.location.hostname || '').toLowerCase();
                  var p = window.location.pathname || '';
                  var isNgApp =
                    h.indexOf('ng.') === 0 ||
                    h.indexOf('staging.') === 0 ||
                    p === '/ng' ||
                    p.indexOf('/ng/') === 0 ||
                    p === '/vendor' ||
                    p.indexOf('/vendor/') === 0 ||
                    p.indexOf('/pay/') === 0 ||
                    p.indexOf('/order/') === 0 ||
                    p === '/admin' ||
                    p.indexOf('/admin/') === 0;
                  if (isNgApp) {
                    document.documentElement.classList.remove('dark');
                    document.documentElement.style.colorScheme = 'light';
                    return;
                  }
                  var stored = localStorage.getItem('relyvora-theme');
                  if (stored === 'dark' || (!stored && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
                    document.documentElement.classList.add('dark');
                    document.documentElement.style.colorScheme = 'dark';
                  } else {
                    document.documentElement.classList.remove('dark');
                    document.documentElement.style.colorScheme = 'light';
                  }
                } catch (e) {}
              })();
            `,
          }}
        />
      </head>
      <body className="antialiased min-h-screen flex flex-col font-sans bg-site text-main selection:bg-accent selection:text-white">
        <a href="#main-content" className="skip-to-content">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
