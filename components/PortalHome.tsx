'use client';

import React from 'react';
import Image from 'next/image';
import {
  BarChart3,
  BookOpenCheck,
  Clock,
  FileDown,
  GraduationCap,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { SCHOOL_NAME } from '@/lib/types';
import heroImg from '@/src/assets/images/hero_exambogo_classroom_1796906659164.jpg';
import crestImg from '@/src/assets/images/badge_bopkri_crest_1796906658807.jpg';

interface PortalHomeProps {
  onOpenStudent: () => void;
  onOpenTeacher: () => void;
}

export function PortalHome({ onOpenStudent, onOpenTeacher }: PortalHomeProps) {
  return (
    <div className="space-y-16 pb-16">
      {/* Hero Split */}
      <section className="max-w-7xl mx-auto px-6 pt-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-8 lg:p-10 flex flex-col justify-between gap-8">
            <div className="space-y-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 shrink-0">
                  <Image
                    src={crestImg}
                    alt="Lambang SD BOPKRI Gondolayu"
                    width={40}
                    height={40}
                    unoptimized
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <p className="text-xs font-medium text-slate-500">
                  {SCHOOL_NAME} · Yogyakarta
                </p>
              </div>

              <h1
                className="text-3xl sm:text-4xl lg:text-[2.6rem] font-bold tracking-tight text-slate-900 leading-[1.15]"
                style={{ textWrap: 'balance' }}
              >
                Ujian Online Aman &amp; Ramah Anak untuk Siswa SD BOPKRI Gondolayu
              </h1>

              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                Exambogo membantu siswa mengerjakan soal pilihan ganda dan uraian dengan nyaman menggunakan NISN, dilengkapi pengawas otomatis, timer sesi, sinkronisasi real-time Firebase, serta rapor nilai PDF instan.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenStudent}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors cursor-pointer"
              >
                <GraduationCap className="w-4 h-4" />
                Masuk Ruang Ujian Siswa
              </button>
              <button
                type="button"
                onClick={onOpenTeacher}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Users className="w-4 h-4 text-blue-700" />
                Portal Guru (Google)
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 min-h-[300px] relative">
            <Image
              src={heroImg}
              alt="Siswa SD BOPKRI Gondolayu mengerjakan ujian menggunakan tablet di ruang kelas"
              fill
              priority
              unoptimized
              referrerPolicy="no-referrer"
              className="object-cover"
            />
          </div>
        </div>
      </section>

      {/* 4-Column Feature Strip */}
      <section className="max-w-7xl mx-auto px-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2.5">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Pengawas Otomatis</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Mendeteksi perpindahan tab, kehilangan fokus jendela, dan mencatat peringatan langsung ke layar guru.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Bank Soal PG &amp; Essay</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Mendukung soal pilihan ganda terenkripsi hash jawaban dan soal uraian dengan rubrik koreksi guru.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
              <Clock className="w-5 h-5" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Timer &amp; Sinkron Real-Time</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Timer hitung mundur per sesi otomatis tersinkron ke seluruh perangkat melalui Firebase Firestore.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2.5">
            <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-800">
              <FileDown className="w-5 h-5" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Analitik &amp; Laporan PDF</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Nilai pilihan ganda muncul instan dan dapat diunduh sebagai rapor individu maupun rekap kelas berformat PDF.
            </p>
          </div>
        </div>
      </section>

      {/* Panduan Pengawas Aman & Alur Penggunaan */}
      <section id="fitur-aman" className="max-w-7xl mx-auto px-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-2 gap-10">
          <div className="space-y-4">
            <p className="text-xs font-semibold text-blue-700">Untuk Siswa SD BOPKRI</p>
            <h2 className="text-2xl font-bold text-slate-900">
              Alur Mengerjakan Ujian dengan NISN
            </h2>
            <ol className="space-y-3 text-sm text-slate-600 leading-relaxed">
              <li>
                <span className="font-semibold text-slate-900">01. Masuk dengan NISN:</span>{' '}
                Masukkan nomor NISN dan Kode Sesi yang dibagikan guru kelas.
              </li>
              <li>
                <span className="font-semibold text-slate-900">02. Kerjakan Soal dengan Tenang:</span>{' '}
                Pilih jawaban A, B, C, D atau ketik uraian essay dengan navigasi nomor yang mudah dibaca.
              </li>
              <li>
                <span className="font-semibold text-slate-900">03. Lihat Nilai &amp; Unduh Rapor:</span>{' '}
                Setelah selesai atau waktu habis, skor pilihan ganda langsung tampil beserta tombol unduh PDF.
              </li>
            </ol>
          </div>

          <div className="space-y-4 lg:border-l lg:border-slate-200 lg:pl-10">
            <p className="text-xs font-semibold text-blue-700">Untuk Bapak &amp; Ibu Guru</p>
            <h2 className="text-2xl font-bold text-slate-900">
              Manajemen Kelas &amp; Pengawasan Langsung
            </h2>
            <ol className="space-y-3 text-sm text-slate-600 leading-relaxed">
              <li>
                <span className="font-semibold text-slate-900">01. Login Google OAuth &amp; Verifikasi Admin:</span>{' '}
                Akses aman menggunakan akun Google resmi sekolah yang telah disetujui Admin untuk mengelola ujian dan daftar NISN siswa.
              </li>
              <li>
                <span className="font-semibold text-slate-900">02. Monitor Progres &amp; Pengawas:</span>{' '}
                Pantau sisa waktu, jumlah soal terjawab, dan peringatan pindah tab setiap siswa secara real-time.
              </li>
              <li className="flex items-start gap-2">
                <BarChart3 className="w-4 h-4 text-blue-700 shrink-0 mt-1" />
                <span>
                  <span className="font-semibold text-slate-900">03. Koreksi Essay &amp; Analitik PDF:</span>{' '}
                  Nilai essay langsung memperbarui skor siswa dan rekap ketuntasan KKM kelas siap cetak PDF.
                </span>
              </li>
            </ol>
          </div>
        </div>
      </section>
    </div>
  );
}
