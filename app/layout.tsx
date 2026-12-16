import type { Metadata } from 'next';
import './globals.css';
import { FirebaseProvider } from '@/components/FirebaseProvider';
import { ErrorBoundary } from '@/components/ErrorBoundary';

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
    <html lang="id">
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
