import type { Metadata } from 'next';
import { Outfit, Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { FirebaseProvider } from '@/components/FirebaseProvider';
import { ErrorBoundary } from '@/components/ErrorBoundary';

const outfit = Outfit({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-outfit',
  display: 'swap',
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jakarta',
  display: 'swap',
});

const jetbrains = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Exambogo — Portal Ujian Online SD BOPKRI Gondolayu',
  description:
    'Portal ujian online resmi SD BOPKRI Gondolayu Yogyakarta dengan pengawas otomatis, login NISN siswa, verifikasi guru Google OAuth, dan laporan PDF.',
  icons: {
    icon: '/logo-bogota.png',
    apple: '/logo-bogota.png',
  },
  openGraph: {
    title: 'Exambogo — Portal Ujian Online SD BOPKRI Gondolayu',
    description:
      'Portal ujian online aman dengan pengawas otomatis dan laporan nilai PDF instan untuk SD BOPKRI Gondolayu.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Exambogo — SD BOPKRI Gondolayu',
    description:
      'Portal ujian online aman ramah anak dengan pengawas otomatis dan laporan nilai PDF instan.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="id"
      className={`${outfit.variable} ${jakarta.variable} ${jetbrains.variable}`}
    >
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#F8FAFC] text-[#0F172A] font-sans antialiased selection:bg-emerald-700 selection:text-white"
      >
        <ErrorBoundary>
          <FirebaseProvider>{children}</FirebaseProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
