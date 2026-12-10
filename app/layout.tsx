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
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Exambogo — Aplikasi Ujian Online SD BOPKRI Gondolayu',
  description:
    'Aplikasi ujian online ramah anak SD BOPKRI Gondolayu dengan pengawas otomatis, login NISN siswa, login Google OAuth guru, sinkronisasi real-time Firebase, analitik nilai, dan ekspor laporan PDF.',
  openGraph: {
    title: 'Exambogo — Aplikasi Ujian Online SD BOPKRI Gondolayu',
    description:
      'Platform ujian online aman dengan pengawas otomatis dan laporan nilai instan untuk SD BOPKRI Gondolayu.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Exambogo — SD BOPKRI Gondolayu',
    description:
      'Aplikasi ujian online aman ramah anak dengan pengawas otomatis dan laporan nilai PDF instan.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="id"
      className={`${outfit.variable} ${jakarta.variable} ${jetbrains.variable}`}
    >
      <body suppressHydrationWarning className="min-h-screen bg-[#F7F9FC] text-slate-900">
        <ErrorBoundary>
          <FirebaseProvider>{children}</FirebaseProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
