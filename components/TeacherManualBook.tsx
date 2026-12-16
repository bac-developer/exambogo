'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookMarked,
  BookOpen,
  FileDown,
  FileText,
  HelpCircle,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  BOGOTA_LOGO_SRC,
  downloadTeacherManualPdf,
  GeneratedPdfResult,
  ManualBookPdfSection,
} from '@/lib/examUtils';
import { SCHOOL_NAME } from '@/lib/types';

export type ManualTargetTab =
  | 'monitor'
  | 'exams'
  | 'students'
  | 'grades'
  | 'analytics'
  | 'approvals'
  | 'system_monitor';

interface TeacherManualBookProps {
  teacherName: string;
  userEmail: string;
  isAdmin: boolean;
  onNavigateTab: (tab: ManualTargetTab) => void;
  onPreviewPdf: (result: GeneratedPdfResult) => void;
  onExportError: (message: string) => void;
}

interface ManualChapter {
  id: string;
  number: string;
  title: string;
  kicker: string;
  summary: string;
  targetTab?: ManualTargetTab;
  targetLabel?: string;
  adminOnly?: boolean;
  icon: React.ComponentType<{ className?: string }>;
  steps: Array<{
    title: string;
    detail: string;
  }>;
  highlights?: Array<{
    label: string;
    value: string;
  }>;
  note?: string;
}

const CHAPTERS: ManualChapter[] = [
  {
    id: 'persiapan-akses',
    number: '01',
    title: 'Alur Kerja Cepat, Profil Guru & Isolasi Data',
    kicker: 'Fondasi Akun · Profil & Filter Kelas',
    summary:
      'Memahami alur penggunaan Exambogo dari persiapan hingga evaluasi hasil ujian, serta pengelolaan profil dan cakupan kelas mengajar Anda.',
    icon: BookMarked,
    steps: [
      {
        title: 'Verifikasi Akun & Isolasi Data per Guru',
        detail:
          'Setiap guru masuk memakai akun Google yang telah disetujui Admin Sekolah. Daftar NISN siswa, sesi ujian, bank soal, monitor pengawas, dan database nilai tersimpan terpisah khusus untuk akun Anda agar tidak tertukar dengan kelas guru lain.',
      },
      {
        title: 'Atur Profil & Kelas Mengajar Saya (1.1 – 6.2)',
        detail:
          'Klik tombol Edit Profil di bagian atas dashboard untuk memperbarui nama tampilan, nama instansi, dan kelas mengajar utama Anda. Anda juga dapat langsung mengganti Kelas Mengajar Saya atau menyaring tampilan seluruh tab melalui dropdown Pilihan Kelas Dashboard (1.1 – 6.2).',
      },
      {
        title: 'Urutan Kerja Ujian yang Disarankan',
        detail:
          'Daftarkan NISN siswa di tab Daftar NISN Siswa → Buat Sesi Ujian & isi Bank Soal di tab Ujian & Bank Soal → Ubah status ujian menjadi Aktif dan bagikan Kode Sesi → Pantau jalannya ujian di tab Monitor Pengawas → Koreksi essay & unduh rapor/analitik di tab Koreksi & Nilai serta Analitik & PDF.',
      },
      {
        title: 'Penyegaran Data Hemat Kuota',
        detail:
          'Dashboard tidak melakukan pemuatan otomatis terus-menerus agar ringan dan hemat kuota. Gunakan tombol Segarkan Data di header atas kapan saja Anda ingin menarik data pengerjaan atau nilai terbaru dari server.',
      },
    ],
    note:
      'Jika Anda menggunakan filter kelas tertentu (misalnya Kelas 6.1), form tambah siswa dan pembuatan ujian baru akan otomatis menyesuaikan kelas pilihan tersebut.',
  },
  {
    id: 'kelola-siswa',
    number: '02',
    title: 'Mengelola Daftar NISN Siswa (Satuan & Import CSV/Excel)',
    kicker: 'Tab Daftar NISN Siswa · Persiapan Peserta',
    summary:
      'Mendaftarkan siswa secara satuan maupun massal melalui file CSV atau Excel agar siswa dapat masuk ke Ruang Ujian menggunakan NISN.',
    targetTab: 'students',
    targetLabel: 'Buka Daftar NISN Siswa',
    icon: Users,
    steps: [
      {
        title: 'Daftarkan Siswa Secara Satuan',
        detail:
          'Isi formulir Daftarkan Siswa (NISN) dengan NISN 8–20 digit angka, Nama Lengkap Siswa, dan pilihan Kelas (1.1 – 6.2), lalu klik Simpan Data Siswa.',
      },
      {
        title: 'Import Massal dari File CSV atau Excel (.xlsx / .xls)',
        detail:
          'Unduh Template Excel atau Template CSV pada kotak Import Data Siswa Massal. Isi kolom NISN, Nama Lengkap, Kelas, dan Status (Aktif / Nonaktif), kemudian unggah kembali file tersebut melalui area Pilih File Siswa.',
      },
      {
        title: 'Menjaga Angka Nol di Depan NISN',
        detail:
          'Pastikan kolom NISN di Excel menggunakan format Text (sudah disiapkan pada Template Excel bawaan) agar angka nol di awal NISN seperti 0123456789 tidak terhapus otomatis.',
      },
      {
        title: 'Edit Data, Ubah Status Aktif, atau Hapus Siswa',
        detail:
          'Gunakan kotak pencarian untuk mencari nama atau NISN. Klik status Aktif/Nonaktif untuk mengizinkan atau menonaktifkan sementara akses login siswa, klik ikon pensil untuk mengedit nama/kelas, atau ikon tempat sampah untuk menghapus siswa.',
      },
    ],
    highlights: [
      { label: 'Format File Didukung', value: '.csv, .xlsx, .xls' },
      { label: 'Kolom Wajib Siswa', value: 'NISN, Nama Lengkap, Kelas, Status' },
      { label: 'Panjang NISN Valid', value: '8 – 20 digit angka' },
    ],
    note:
      'Apabila muncul keterangan bahwa NISN sudah terdaftar di akun guru lain, pastikan siswa tersebut memang belum dikelola oleh guru kelas paralel/lain sebelum mengganti data.',
  },
  {
    id: 'sesi-bank-soal',
    number: '03',
    title: 'Membuat Sesi Ujian & Menyusun Bank Soal',
    kicker: 'Tab Ujian & Bank Soal · PG & Essay',
    summary:
      'Mengatur jadwal sesi ujian, Kode Sesi, KKM, batas pelanggaran pengawas, serta menyusun soal Pilihan Ganda dan Essay secara manual maupun import massal.',
    targetTab: 'exams',
    targetLabel: 'Buka Ujian & Bank Soal',
    icon: BookOpen,
    steps: [
      {
        title: 'Buat Sesi Ujian Baru',
        detail:
          'Isi Judul Ujian, Mata Pelajaran, Kelas (1.1 – 6.2), Kode Sesi unik (huruf kapital & angka, contoh: MTK6A1), Durasi (5–240 menit), KKM (0–100), dan Batas Peringatan pengawas (1–10 kali), lalu klik Buat Sesi Ujian.',
      },
      {
        title: 'Kelola Status Ujian (Draft, Aktif, Ditutup)',
        detail:
          'Gunakan dropdown status di Daftar Sesi Ujian: pilih Draft saat masih menyusun soal, ubah ke Aktif ketika siswa siap mengerjakan dengan Kode Sesi, dan pilih Ditutup untuk menghentikan akses login ujian baru.',
      },
      {
        title: 'Tambah Soal Manual (Pilihan Ganda & Essay)',
        detail:
          'Klik nama ujian di Daftar Sesi Ujian untuk membuka Bank Soal. Pilih tab Pilihan Ganda (isi pertanyaan, opsi A–D, kunci jawaban benar, bobot poin) atau Essay / Uraian (isi pertanyaan, rubrik pedoman koreksi guru, dan bobot poin maksimal). Anda juga dapat menyertakan URL gambar soal (https://... atau path lokal /...).',
      },
      {
        title: 'Import Soal Massal (CSV / Excel)',
        detail:
          'Unduh Template Excel atau Template CSV di panel Import Soal Massal. Isi kolom Tipe (PG / Essay), Pertanyaan, Opsi A–D, Kunci (A–D untuk PG), Poin, Rubrik, dan Gambar, lalu unggah untuk menambahkan seluruh soal sekaligus ke ujian terpilih.',
      },
      {
        title: 'Menghapus Soal atau Sesi Ujian',
        detail:
          'Setiap soal memiliki tombol hapus di sisi kanan, dan setiap item pada Daftar Sesi Ujian memiliki tombol tempat sampah untuk menghapus sesi beserta seluruh soal di bank soalnya melalui dialog konfirmasi.',
      },
    ],
    highlights: [
      { label: 'Kolom Import Soal', value: 'Tipe, Pertanyaan, Opsi A–D, Kunci, Poin, Rubrik, Gambar' },
      { label: 'Tipe Soal', value: 'PG (otomatis) & Essay (koreksi guru)' },
      { label: 'Rentang Durasi & KKM', value: '5–240 menit · KKM 0–100' },
    ],
    note:
      'Kunci jawaban Pilihan Ganda disimpan secara aman terpisah dan di-hash, sehingga siswa tidak dapat melihat kunci selama ujian berlangsung.',
  },
  {
    id: 'monitor-pengawas',
    number: '04',
    title: 'Pengawasan Ujian (Monitor Pengawas)',
    kicker: 'Tab Monitor Pengawas · Keamanan & Kunci Sesi',
    summary:
      'Memantau progres pengerjaan siswa, sisa waktu, pelanggaran fokus layar, serta membuka atau mengunci sesi ujian siswa secara terkendali.',
    targetTab: 'monitor',
    targetLabel: 'Buka Monitor Pengawas',
    icon: Activity,
    steps: [
      {
        title: 'Pemantauan Progres & Autosave 3 Menit',
        detail:
          'Saat siswa mengerjakan ujian, sistem menyimpan progres jawaban di perangkat siswa secara instan dan menyinkronkan ke server setiap 3 menit. Klik Perbarui Tabel atau Segarkan Data untuk melihat jumlah soal terjawab dan sisa waktu terbaru.',
      },
      {
        title: 'Deteksi Pelanggaran Pengawas Otomatis',
        detail:
          'Ruang Ujian Siswa mendeteksi perpindahan tab browser, berpindah aplikasi, keluar dari mode layar penuh, maupun percobaan klik kanan/copy-paste. Setiap pelanggaran menambah hitungan peringatan siswa.',
      },
      {
        title: 'Arti Status Siswa di Tabel Monitor',
        detail:
          'Aman berarti ujian berjalan normal; Peringatan menandakan siswa pernah keluar layar namun belum melewati batas; Terkunci berarti jumlah pelanggaran mencapai batas maksimal (atau dikunci manual); Selesai berarti jawaban sudah dikirim.',
      },
      {
        title: 'Tindakan Buka Kunci, Kunci Manual & Reset',
        detail:
          'Jika layar siswa terkunci dan siswa telah melapor ke guru, klik Buka Kunci agar siswa dapat melanjutkan pengerjaan. Anda juga dapat menekan Kunci untuk menghentikan sementara sesi siswa atau Reset untuk mengembalikan hitungan peringatan ke 0.',
      },
    ],
    note:
      'Setelah guru menekan Buka Kunci di Monitor Pengawas, minta siswa menekan tombol Cek Status Kunci / Lanjutkan Ujian pada layar perangkatnya.',
  },
  {
    id: 'koreksi-nilai-pdf',
    number: '05',
    title: 'Koreksi Essay, Database Nilai & Unduh Lembar Hasil PDF',
    kicker: 'Tab Koreksi & Nilai · Penilaian & Rapor Siswa',
    summary:
      'Mengoreksi jawaban uraian/essay siswa, menerbitkan nilai akhir skala 100, serta mengunduh rapor per siswa lengkap dengan rincian jawaban benar/salah.',
    targetTab: 'grades',
    targetLabel: 'Buka Koreksi & Nilai',
    icon: FileText,
    steps: [
      {
        title: 'Penilaian Otomatis Pilihan Ganda & Status Koreksi',
        detail:
          'Nilai Pilihan Ganda langsung terhitung saat siswa menekan Kirim Jawaban. Jika ujian hanya berisi PG, status langsung Otomatis / Selesai. Jika memuat soal Essay, status nilai tercatat sebagai Perlu Koreksi Essay.',
      },
      {
        title: 'Langkah Mengoreksi Jawaban Essay',
        detail:
          'Klik tombol Koreksi Essay pada baris siswa yang menunggu penilaian. Tinjau pertanyaan, pedoman rubrik guru, serta jawaban siswa, masukkan skor antara 0 hingga bobot poin maksimal tiap soal, lalu klik Simpan Nilai & Terbitkan.',
      },
      {
        title: 'Aturan Unduh Lembar Hasil PDF Siswa (Benar / Salah)',
        detail:
          'Siswa dapat mengunduh langsung Lembar Hasil PDF siap cetak (berisi nilai akhir, skor PG, skor essay, serta rincian tiap soal dengan status Benar/Salah) dari Ruang Ujian Siswa HANYA setelah seluruh soal Essay pada ujian tersebut selesai dikoreksi dan diterbitkan oleh guru.',
      },
      {
        title: 'Unduh Rekap Nilai (Excel / PDF) & Hapus Data Nilai',
        detail:
          'Guru dapat mengunduh PDF tiap siswa kapan saja dari kolom aksi, mengunduh Rekap Nilai Excel (.xlsx) maupun Rekap Nilai PDF sesuai filter ujian melalui tombol Unduh Rekap Nilai Excel / Unduh Rekap Nilai PDF, atau menghapus data nilai satuan maupun massal (Hapus Semua Nilai) apabila diperlukan ujian ulang.',
      },
    ],
    note:
      'Menghapus data nilai siswa juga akan mereset sesi pengerjaan siswa tersebut pada ujian terkait sehingga siswa dapat login untuk mengerjakan ulang jika dibutuhkan.',
  },
  {
    id: 'analitik-excel-pdf',
    number: '06',
    title: 'Analitik Kelas & Ekspor Rekap Format Excel / PDF',
    kicker: 'Tab Analitik & PDF · Evaluasi & Pelaporan',
    summary:
      'Melihat rata-rata kelas, persentase ketuntasan KKM, sebaran rentang nilai, serta mengunduh laporan resmi dalam format Excel (.xlsx) dan PDF.',
    targetTab: 'analytics',
    targetLabel: 'Buka Analitik & PDF',
    icon: BarChart3,
    steps: [
      {
        title: 'Pilih Ujian untuk Dianalisis',
        detail:
          'Pilih sesi ujian pada dropdown Pilih Ujian di tab Analitik & PDF. Data yang ditampilkan mengikuti Pilihan Kelas Dashboard di header atas.',
      },
      {
        title: 'Membaca Ringkasan Statistik & Distribusi Nilai',
        detail:
          'Empat kartu utama menampilkan Rata-Rata Nilai Kelas, Ketuntasan KKM, Nilai Tertinggi, dan Kejujuran Ujian (0 Peringatan). Grafik Distribusi Rentang Nilai (0–49, 50–69, 70–84, 85–100) membantu memetakan siswa yang membutuhkan remedial atau pengayaan.',
      },
      {
        title: 'Unduh Rekap Analitik Format Excel (.xlsx)',
        detail:
          'Klik Unduh Rekap Analitik Excel untuk mendapatkan file .xlsx dengan 3 lembar kerja siap olah: Ringkasan Analitik (statistik & distribusi), Detail Nilai Peserta (NISN berformat teks aman, skor PG, skor essay, nilai akhir, KKM, status kelulusan, durasi, waktu submit), dan Rekap per Ujian.',
      },
      {
        title: 'Unduh Rekap Analitik Format PDF Siap Cetak',
        detail:
          'Klik Unduh Rekap Analitik PDF untuk membuka pratinjau sekaligus mengunduh laporan resmi berlogo sekolah siap cetak atau dibagikan.',
      },
    ],
  },
  {
    id: 'ruang-siswa',
    number: '07',
    title: 'Alur Ruang Ujian Siswa (Untuk Sosialisasi ke Kelas)',
    kicker: 'Portal Siswa · Persiapan & Pengumpulan',
    summary:
      'Panduan ringkas cara siswa masuk, mengerjakan soal, mengelola tanda ragu-ragu, hingga mengunduh Lembar Hasil Nilai PDF setelah selesai dikoreksi.',
    icon: Users,
    steps: [
      {
        title: 'Masuk dengan NISN & Kode Sesi',
        detail:
          'Siswa membuka menu Ruang Siswa, memasukkan NISN yang sudah aktif di akun guru serta Kode Sesi ujian (huruf kapital), lalu klik Mulai Ujian.',
      },
      {
        title: 'Navigasi Soal & Tombol Ragu-Ragu',
        detail:
          'Siswa dapat berpindah nomor secara bebas melalui daftar nomor soal, menandai soal yang ingin dicek ulang dengan tombol Ragu-ragu, serta memantau sisa waktu pada timer di bagian atas.',
      },
      {
        title: 'Mengirim Jawaban & Memeriksa Hasil',
        detail:
          'Setelah selesai, siswa menekan Kirim Jawaban dan mengonfirmasi pengiriman. Jika masih ada soal Essay yang menunggu koreksi, siswa dapat menekan Perbarui Status Nilai nanti atau masuk ulang dengan NISN & Kode Sesi yang sama untuk langsung mengunduh Lembar Hasil PDF setelah guru menerbitkan nilai.',
      },
    ],
    note:
      'Ingatkan siswa untuk tidak berpindah tab, meminimalkan jendela browser, atau menutup mode layar penuh selama ujian berlangsung agar sesi tidak terkunci otomatis.',
  },
  {
    id: 'panduan-superadmin',
    number: '08',
    title: 'Menu Khusus Superadmin Sekolah',
    kicker: 'Hak Akses Superadmin · Verifikasi & Simulasi',
    summary:
      'Fitur pengelolaan akun guru, pengeditan profil seluruh pengguna, penyiapan data contoh, serta uji coba ruang siswa yang hanya tersedia bagi Superadmin.',
    targetTab: 'approvals',
    targetLabel: 'Buka Kelola User & Profil',
    adminOnly: true,
    icon: ShieldCheck,
    steps: [
      {
        title: 'Verifikasi Pendaftaran Akun Guru Baru',
        detail:
          'Setiap guru baru yang mendaftar lewat Google berstatus Menunggu Verifikasi. Buka tab Kelola User & Profil untuk menekan Setujui Akun agar guru tersebut dapat masuk, Tolak untuk membatasi akses, atau Hapus jika akun tidak diperlukan.',
      },
      {
        title: 'Edit Profil Semua Pengguna Terdaftar',
        detail:
          'Superadmin dapat menekan tombol Edit Profil pada setiap baris pengguna di tab Kelola User & Profil untuk mengubah Nama Lengkap, Sekolah/Instansi, Kelas Mengajar (1.1 – 6.2), dan Status Verifikasi akun guru.',
      },
      {
        title: 'Siapkan Data Contoh Akun Ini & Uji Coba Ruang Siswa',
        detail:
          'Di header atas dashboard Superadmin tersedia tombol Siapkan Data Contoh Akun Ini (untuk mengisi contoh siswa, ujian, soal PG & Essay ke akun Anda sebagai simulasi/pelatihan) serta tombol Uji Coba Ruang Siswa untuk langsung membuka Portal Siswa dengan NISN dan Kode Sesi terisi otomatis.',
      },
      {
        title: 'Pantau User Online & Log Aktivitas Lengkap',
        detail:
          'Tab User Online & Log hanya dapat dilihat oleh Superadmin. Di sini Superadmin dapat memantau guru, superadmin, dan siswa yang sedang online/mengerjakan ujian secara real-time, meninjau seluruh riwayat aktivitas sistem (login, pengelolaan siswa/soal, pengawas, koreksi nilai, hingga ekspor), serta mengunduh laporan log ke Excel.',
      },
    ],
  },
  {
    id: 'pemecahan-masalah',
    number: '09',
    title: 'Pemecahan Masalah & Pertanyaan Umum (FAQ)',
    kicker: 'Troubleshooting · Solusi Cepat Kendala Lapangan',
    summary:
      'Daftar kendala yang paling sering ditemui saat persiapan maupun pelaksanaan ujian beserta langkah penyelesaiannya.',
    icon: HelpCircle,
    steps: [
      {
        title: 'Siswa gagal masuk atau muncul pesan NISN / Kode Sesi tidak ditemukan',
        detail:
          'Periksa tiga hal: (1) NISN sudah terdaftar di Daftar NISN Siswa pada akun guru yang sama dengan pembuat ujian, (2) status siswa adalah Aktif, dan (3) status sesi ujian sudah diubah dari Draft menjadi Aktif.',
      },
      {
        title: 'Tombol Unduh PDF Hasil di layar siswa belum aktif / masih terkunci',
        detail:
          'Ujian tersebut memiliki soal Essay yang statusnya masih Perlu Koreksi Essay. Buka tab Koreksi & Nilai, koreksi seluruh soal Essay siswa tersebut, lalu klik Simpan Nilai & Terbitkan. Setelah itu minta siswa menekan Perbarui Status Nilai.',
      },
      {
        title: 'Progres siswa atau nilai terbaru belum terlihat di Monitor / Nilai',
        detail:
          'Sinkronisasi otomatis berjalan tiap 3 menit untuk menjaga kestabilan dan kuota. Tekan tombol Segarkan Data di bagian atas dashboard untuk memuat data terbaru secara langsung.',
      },
      {
        title: 'Upload file CSV/Excel siswa atau soal gagal / angka 0 depan NISN hilang',
        detail:
          'Pastikan ekstensi file adalah .csv, .xlsx, atau .xls dan gunakan Template Excel/CSV bawaan agar susunan header kolom sesuai serta kolom NISN tetap berformat Text.',
      },
      {
        title: 'Layar siswa terkunci di tengah ujian karena pelanggaran pengawas',
        detail:
          'Buka tab Monitor Pengawas → temukan nama siswa berstatus Terkunci → klik Buka Kunci (atau Reset peringatan bila perlu) → arahkan siswa menekan tombol cek status kunci di layar ujiannya.',
      },
    ],
  },
];

export function TeacherManualBook({
  teacherName,
  userEmail,
  isAdmin,
  onNavigateTab,
  onPreviewPdf,
  onExportError,
}: TeacherManualBookProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeChapterId, setActiveChapterId] = useState<string>(CHAPTERS[0].id);

  const visibleChapters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CHAPTERS.filter((ch) => {
      if (!q) return true;
      const haystack = [
        ch.number,
        ch.title,
        ch.kicker,
        ch.summary,
        ch.note || '',
        ...ch.steps.map((s) => `${s.title} ${s.detail}`),
        ...(ch.highlights || []).map((h) => `${h.label} ${h.value}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [searchQuery]);

  const handleJumpToChapter = (chapterId: string) => {
    setActiveChapterId(chapterId);
    if (searchQuery.trim()) {
      setSearchQuery('');
    }
    window.setTimeout(() => {
      const el = document.getElementById(`manual-bab-${chapterId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const handleDownloadManualPdf = () => {
    try {
      const pdfSections: ManualBookPdfSection[] = CHAPTERS.map((ch) => ({
        number: `Bab ${ch.number}`,
        title: ch.adminOnly ? `${ch.title} (Khusus Superadmin)` : ch.title,
        summary: ch.summary,
        steps: ch.steps.map((s) => `${s.title}: ${s.detail}`),
        note: ch.note,
      }));
      const result = downloadTeacherManualPdf(
        teacherName,
        isAdmin,
        pdfSections,
        BOGOTA_LOGO_SRC
      );
      onPreviewPdf(result);
    } catch (error) {
      console.error('Gagal membuat PDF Manual Book:', error);
      onExportError('Gagal membuat file PDF Manual Book. Silakan coba lagi.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner Manual Book */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{SCHOOL_NAME}</span>
              <span aria-hidden="true">·</span>
              <span>Panduan Lengkap Guru &amp; Pengawas</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{CHAPTERS.length} Bab Terstruktur</span>
            </div>
            <h2 className="text-2xl font-bold text-slate-900 text-balance">
              Manual Book Penggunaan Aplikasi Exambogo
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Referensi lengkap alur persiapan peserta NISN, penyusunan soal manual maupun CSV/Excel, pengawasan ujian, koreksi essay, hingga ekspor rapor PDF dan analitik Excel untuk akun{' '}
              <span className="font-medium text-slate-800">{userEmail}</span>.
            </p>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleDownloadManualPdf}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0B4F3C] text-white text-sm font-semibold hover:bg-[#093E30] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileDown className="w-4 h-4" />
              Unduh Manual Book PDF
            </button>
          </div>
        </div>

        {/* Pencarian Panduan */}
        <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-xl">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari panduan (contoh: NISN, Excel, Essay, Terkunci, KKM, PDF)..."
              className="w-full h-10 pl-10 pr-9 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                aria-label="Hapus kata kunci pencarian manual"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            Menampilkan {visibleChapters.length} dari {CHAPTERS.length} bab panduan
          </p>
        </div>
      </div>

      {/* Layout 2 Kolom: Daftar Isi + Materi Lengkap */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sidebar Daftar Isi */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">Daftar Isi Panduan</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pilih bab untuk langsung menuju bagian terkait.
            </p>
          </div>

          <nav aria-label="Daftar isi manual book" className="space-y-1">
            {CHAPTERS.map((ch) => {
              const Icon = ch.icon;
              const isActive = activeChapterId === ch.id && !searchQuery.trim();
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => handleJumpToChapter(ch.id)}
                  className={`w-full flex items-start gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-blue-50 text-blue-800'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isActive ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold leading-snug">
                      <span className="font-mono tabular-nums mr-1.5">{ch.number}.</span>
                      {ch.title}
                    </p>
                    {ch.adminOnly && (
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Khusus Superadmin
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Ringkasan Format Template Spreadsheet */}
          <div className="pt-4 border-t border-slate-200 space-y-2.5">
            <h4 className="text-xs font-bold text-slate-900">Ringkasan Kolom Import</h4>
            <div className="space-y-2 text-xs text-slate-600 leading-relaxed">
              <div>
                <p className="font-semibold text-slate-800">File Data Siswa (.csv / .xlsx)</p>
                <p className="font-mono text-[11px] text-slate-600 mt-0.5">
                  NISN | Nama Lengkap | Kelas | Status
                </p>
              </div>
              <div className="pt-2 border-t border-slate-100">
                <p className="font-semibold text-slate-800">File Bank Soal (.csv / .xlsx)</p>
                <p className="font-mono text-[11px] text-slate-600 mt-0.5">
                  Tipe | Pertanyaan | Opsi A–D | Kunci | Poin | Rubrik | Gambar
                </p>
              </div>
            </div>
          </div>
        </aside>

        {/* Konten Bab Manual Book */}
        <div className="lg:col-span-8 space-y-6">
          {visibleChapters.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800">
                Tidak ada bab panduan yang cocok dengan &ldquo;{searchQuery}&rdquo;.
              </p>
              <p className="text-xs text-slate-500">
                Coba gunakan kata kunci lain seperti NISN, Essay, Kode Sesi, Excel, atau Pengawas.
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Tampilkan Semua Bab
              </button>
            </div>
          ) : (
            visibleChapters.map((ch) => {
              const canJumpToTab = ch.targetTab && (!ch.adminOnly || isAdmin);

              return (
                <article
                  key={ch.id}
                  id={`manual-bab-${ch.id}`}
                  className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 scroll-mt-24"
                >
                  {/* Header Bab */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono tabular-nums font-semibold text-blue-700">
                          Bab {ch.number}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ch.kicker}</span>
                        {ch.adminOnly && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-amber-700">
                              {isAdmin ? 'Aktif di Akun Anda' : 'Khusus Superadmin'}
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-lg font-bold text-slate-900">
                        {ch.number}. {ch.title}
                      </h3>
                      <p className="text-sm text-slate-600 leading-relaxed pt-0.5">
                        {ch.summary}
                      </p>
                    </div>

                    {canJumpToTab && ch.targetTab && ch.targetLabel && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab(ch.targetTab as ManualTargetTab)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>{ch.targetLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Daftar Langkah */}
                  <ol className="divide-y divide-slate-200">
                    {ch.steps.map((step, idx) => (
                      <li
                        key={step.title}
                        className="py-3.5 first:pt-0 last:pb-0 flex items-start gap-3.5"
                      >
                        <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-700 text-xs font-mono tabular-nums font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <div className="space-y-1">
                          <h4 className="text-sm font-semibold text-slate-900">
                            {step.title}
                          </h4>
                          <p className="text-sm text-slate-600 leading-relaxed">
                            {step.detail}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>

                  {/* Ringkasan Spesifikasi (jika ada) */}
                  {ch.highlights && ch.highlights.length > 0 && (
                    <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {ch.highlights.map((item) => (
                        <div key={item.label} className="space-y-0.5">
                          <p className="text-xs text-slate-500">{item.label}</p>
                          <p className="text-xs font-semibold text-slate-800 leading-snug">
                            {item.value}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Catatan Penting */}
                  {ch.note && (
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                      <span className="font-semibold text-slate-900">Catatan: </span>
                      {ch.note}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
