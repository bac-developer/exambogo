'use client';

import React, { useState } from 'react';
import {
  ArrowRight,
  GraduationCap,
  LayoutDashboard,
  ShieldCheck,
  FileText,
  X,
  CheckCircle2,
} from 'lucide-react';
import { SCHOOL_NAME } from '@/lib/types';

interface PortalHomeProps {
  onOpenStudent: () => void;
  onOpenTeacher: () => void;
}

type GuideType = 'proctor' | 'pdf' | null;

export function PortalHome({ onOpenStudent, onOpenTeacher }: PortalHomeProps) {
  const [logoError, setLogoError] = useState(false);
  const [activeGuide, setActiveGuide] = useState<GuideType>(null);

  return (
    <section className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
      <div className="max-w-5xl w-full mx-auto bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Identity Panel — Navy to Emerald gradient matching bogacen.vercel.app */}
        <div className="lg:col-span-5 bg-gradient-to-br from-[#0F2942] via-[#133857] to-[#0B4F3C] p-8 sm:p-10 text-white flex flex-col items-center justify-center text-center">
          <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-white p-2.5 shadow-md ring-4 ring-white/15 flex items-center justify-center mb-6">
            {!logoError ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo-bogota.png"
                  alt="Logo Resmi SD BOPKRI Gondolayu"
                  width={120}
                  height={120}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoError(true)}
                  className="w-full h-full object-contain rounded-full"
                />
              </>
            ) : (
              <span className="text-2xl font-bold text-[#0F2942]">BG</span>
            )}
          </div>

          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Exambogo
          </h1>
          <p className="text-sm font-medium text-emerald-200/95 mt-1.5">
            {SCHOOL_NAME} Yogyakarta
          </p>
          <p className="text-sm text-slate-200/85 leading-relaxed mt-4 max-w-xs">
            Portal ujian online resmi sekolah yang sederhana, aman dengan pengawas otomatis, dan terintegrasi laporan nilai PDF.
          </p>
        </div>

        {/* Right Quick Access Grid — 4 Clean Interactive Cards */}
        <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Akses Cepat</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pilih layanan ujian sesuai peran Anda
              </p>
            </div>
            <span className="text-xs font-medium text-slate-400">4 layanan</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-6">
            <button
              type="button"
              onClick={onOpenStudent}
              className="group text-left p-5 rounded-2xl border border-slate-200/90 bg-slate-50/40 hover:bg-white hover:border-[#0B4F3C]/40 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#0F2942]/10 text-[#0F2942] group-hover:bg-[#0F2942] group-hover:text-white transition-colors flex items-center justify-center shrink-0">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-[#0B4F3C] group-hover:translate-x-0.5 transition-all" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Ruang Ujian Siswa
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Masuk menggunakan NISN dan kode sesi dari guru untuk mengerjakan ujian.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenTeacher}
              className="group text-left p-5 rounded-2xl border border-slate-200/90 bg-slate-50/40 hover:bg-white hover:border-[#0B4F3C]/40 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#0B4F3C]/10 text-[#0B4F3C] group-hover:bg-[#0B4F3C] group-hover:text-white transition-colors flex items-center justify-center shrink-0">
                  <LayoutDashboard className="w-5 h-5" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-[#0B4F3C] group-hover:translate-x-0.5 transition-all" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Portal Guru &amp; Pengawas
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Kelola bank soal, verifikasi pengawas, dan koreksi hasil ujian siswa.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveGuide('proctor')}
              className="group text-left p-5 rounded-2xl border border-slate-200/90 bg-slate-50/40 hover:bg-white hover:border-[#0B4F3C]/40 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-[#0F2942] group-hover:text-white transition-colors flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-[#0B4F3C] group-hover:translate-x-0.5 transition-all" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Panduan Pengawas Aman
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Informasi mode layar fokus, penyimpanan jawaban berkala, dan timer otomatis.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveGuide('pdf')}
              className="group text-left p-5 rounded-2xl border border-slate-200/90 bg-slate-50/40 hover:bg-white hover:border-[#0B4F3C]/40 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-[#0B4F3C] group-hover:text-white transition-colors flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-[#0B4F3C] group-hover:translate-x-0.5 transition-all" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Laporan &amp; Rekap PDF
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Unduh bukti nilai individual siswa maupun rekap nilai kelas secara langsung.
                </p>
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* Lightweight Guide Dialog */}
      {activeGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="guide-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveGuide(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 shadow-xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="guide-modal-title" className="text-base font-semibold text-slate-900">
                  {activeGuide === 'proctor'
                    ? 'Panduan Pengawas & Keamanan Ujian'
                    : 'Laporan Nilai & Rekap PDF'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{SCHOOL_NAME}</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveGuide(null)}
                aria-label="Tutup panduan"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeGuide === 'proctor' ? (
              <ul className="space-y-3 text-sm text-slate-600">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0B4F3C] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-slate-900">Simpan Otomatis:</strong> Setiap pilihan jawaban tersimpan aman di perangkat dan dikirim otomatis ke server.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0B4F3C] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-slate-900">Pengawas Tab:</strong> Perpindahan tab atau jendela selama ujian tercatat otomatis untuk guru pengawas.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0B4F3C] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-slate-900">Verifikasi Guru:</strong> Akun guru baru wajib disetujui Admin Sekolah sebelum dapat mengakses bank soal.
                  </span>
                </li>
              </ul>
            ) : (
              <ul className="space-y-3 text-sm text-slate-600">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0B4F3C] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-slate-900">Rapor Siswa:</strong> Setelah menekan tombol selesai, siswa dapat langsung melihat skor dan mengunduh PDF hasil ujian.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0B4F3C] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-slate-900">Rekap Kelas Guru:</strong> Guru dapat mengunduh rekap nilai seluruh peserta ujian lengkap dengan status ketuntasan KKM.
                  </span>
                </li>
              </ul>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setActiveGuide(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = activeGuide;
                  setActiveGuide(null);
                  if (target === 'proctor') {
                    onOpenStudent();
                  } else {
                    onOpenTeacher();
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#0F2942] hover:bg-[#0B4F3C] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {activeGuide === 'proctor' ? 'Buka Ruang Ujian' : 'Buka Portal Guru'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
