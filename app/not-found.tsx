import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-4 shadow-sm">
        <p className="text-xs font-mono font-semibold text-[#0B4F3C]">404</p>
        <h1 className="text-xl font-semibold text-slate-900">Halaman Tidak Ditemukan</h1>
        <p className="text-sm text-slate-600">
          Tautan yang Anda buka tidak tersedia di portal Exambogo SD BOPKRI Gondolayu.
        </p>
        <div className="pt-2">
          <Link
            href="/"
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-[#0F2942] hover:bg-[#0B4F3C] text-white text-sm font-medium transition-colors"
          >
            Kembali ke Beranda
          </Link>
        </div>
      </div>
    </main>
  );
}
