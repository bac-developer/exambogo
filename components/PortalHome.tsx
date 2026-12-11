'use client';

import React from 'react';
import Image from 'next/image';
import { ArrowRight, GraduationCap } from 'lucide-react';
import { SCHOOL_NAME } from '@/lib/types';
import heroImg from '@/src/assets/images/hero_exambogo_classroom_1796906659164.jpg';
import crestImg from '@/src/assets/images/badge_bopkri_crest_1796906658807.jpg';

interface PortalHomeProps {
  onOpenStudent: () => void;
  onOpenTeacher: () => void;
}

export function PortalHome({ onOpenStudent, onOpenTeacher }: PortalHomeProps) {
  return (
    <div className="space-y-20 pb-20">
      {/* Minimalist Split Hero */}
      <section className="max-w-6xl mx-auto px-6 pt-12 lg:pt-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <div className="lg:col-span-6 space-y-7">
            <div className="flex items-center gap-3">
              <Image
                src={crestImg}
                alt="Lambang SD BOPKRI Gondolayu"
                width={32}
                height={32}
                unoptimized
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-lg object-cover border border-slate-200"
              />
              <p className="text-xs font-medium tracking-wide text-slate-500">
                {SCHOOL_NAME} · Yogyakarta
              </p>
            </div>

            <div className="space-y-4">
              <h1
                className="text-3xl sm:text-4xl lg:text-[2.75rem] font-semibold tracking-tight text-slate-900 leading-[1.15]"
                style={{ textWrap: 'balance' }}
              >
                Ujian Online Aman &amp; Ramah Anak
              </h1>

              <p className="text-base text-slate-600 leading-relaxed max-w-lg">
                Platform evaluasi belajar resmi SD BOPKRI Gondolayu. Siswa masuk dengan NISN, diawasi otomatis, dan menerima rapor nilai PDF secara instan.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={onOpenStudent}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <GraduationCap className="w-4 h-4" />
                Masuk Ruang Ujian
              </button>

              <button
                type="button"
                onClick={onOpenTeacher}
                className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Portal Guru
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="rounded-2xl overflow-hidden border border-slate-200/80 bg-slate-100 aspect-[4/3] relative">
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
        </div>
      </section>

      {/* Quiet Editorial 3-Pillar Strip */}
      <section className="max-w-6xl mx-auto px-6">
        <div className="border-t border-slate-200/90 pt-10 grid grid-cols-1 md:grid-cols-3 gap-10">
          <div className="space-y-2">
            <p className="text-xs font-mono font-medium text-blue-700 tabular-nums">01</p>
            <h2 className="text-base font-semibold text-slate-900">Masuk Praktis dengan NISN</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Siswa cukup memasukkan NISN dan kode sesi dari guru untuk mengerjakan soal pilihan ganda maupun uraian.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-mono font-medium text-blue-700 tabular-nums">02</p>
            <h2 className="text-base font-semibold text-slate-900">Pengawas &amp; Timer Otomatis</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Mencatat perpindahan tab atau jendela secara otomatis dan menyimpan progres jawaban dengan aman.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-mono font-medium text-blue-700 tabular-nums">03</p>
            <h2 className="text-base font-semibold text-slate-900">Rapor &amp; Rekap PDF Instan</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Nilai pilihan ganda langsung tampil setelah selesai, lengkap dengan rekap nilai kelas siap unduh untuk guru.
            </p>
          </div>
        </div>
      </section>

      {/* Minimalist Two-Column Role Guide */}
      <section id="fitur-aman" className="max-w-6xl mx-auto px-6">
        <div className="bg-white border border-slate-200/90 rounded-2xl p-8 lg:p-12 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-14">
          <div className="space-y-4">
            <p className="text-xs font-medium text-slate-500">Panduan Siswa</p>
            <h2 className="text-xl font-semibold text-slate-900">
              Mulai Ujian dalam Tiga Langkah
            </h2>
            <div className="space-y-3 text-sm text-slate-600 leading-relaxed pt-1">
              <p>
                <span className="font-semibold text-slate-900">Masuk NISN</span> — Isi nomor NISN dan kode sesi yang dibagikan guru kelas.
              </p>
              <p>
                <span className="font-semibold text-slate-900">Kerjakan Tenang</span> — Fokus di halaman ujian selama waktu berjalan agar progres tersimpan.
              </p>
              <p>
                <span className="font-semibold text-slate-900">Unduh Rapor</span> — Lihat skor otomatis dan simpan laporan hasil ujian dalam format PDF.
              </p>
            </div>
          </div>

          <div className="space-y-4 lg:border-l lg:border-slate-200/90 lg:pl-12">
            <p className="text-xs font-medium text-slate-500">Panduan Guru</p>
            <h2 className="text-xl font-semibold text-slate-900">
              Kelola Soal &amp; Penilaian Terpusat
            </h2>
            <div className="space-y-3 text-sm text-slate-600 leading-relaxed pt-1">
              <p>
                <span className="font-semibold text-slate-900">Akses Terverifikasi</span> — Masuk dengan akun Google yang telah disetujui Admin Sekolah.
              </p>
              <p>
                <span className="font-semibold text-slate-900">Bank Soal &amp; Pengawas</span> — Atur soal PG/essay, pantau status siswa, dan koreksi uraian dengan mudah.
              </p>
              <p>
                <span className="font-semibold text-slate-900">Analitik Kelas</span> — Pantau ketuntasan KKM dan unduh rekap nilai seluruh siswa dalam satu klik.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
