'use client';

import React, { useState } from 'react';
import { LogIn, LogOut, LayoutDashboard } from 'lucide-react';
import { useFirebase } from './FirebaseProvider';

export type ActivePortalView = 'home' | 'student' | 'teacher';

interface NavbarProps {
  activeView: ActivePortalView;
  onNavigate: (view: ActivePortalView, sectionId?: string) => void;
  disableNavigation?: boolean;
}

export function Navbar({
  activeView,
  onNavigate,
  disableNavigation = false,
}: NavbarProps) {
  const { user, teacherProfile, isAdmin, signInTeacherWithGoogle, signOutTeacher, authLoading } =
    useFirebase();
  const [logoFailed, setLogoFailed] = useState(false);

  const isApprovedTeacher = Boolean(
    user &&
      teacherProfile &&
      (isAdmin || teacherProfile.approvalStatus === 'approved')
  );

  const handleTeacherAction = async () => {
    if (disableNavigation) return;
    if (isApprovedTeacher) {
      if (activeView === 'teacher') {
        await signOutTeacher();
        onNavigate('home');
      } else {
        onNavigate('teacher');
      }
    } else {
      const outcome = await signInTeacherWithGoogle();
      if (outcome !== 'cancelled') {
        onNavigate('teacher');
      }
    }
  };

  return (
    <header className="sticky top-0 z-40 h-14 md:h-16 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-6">
        <button
          type="button"
          onClick={() => !disableNavigation && onNavigate('home')}
          disabled={disableNavigation}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-default"
        >
          {!logoFailed ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-bogota.png"
                alt="Logo SD BOPKRI Gondolayu"
                width={32}
                height={32}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-8 h-8 rounded-full object-contain border border-slate-200 bg-white p-0.5 shrink-0"
              />
            </>
          ) : (
            <span className="w-8 h-8 rounded-full bg-[#0F2942] text-white text-xs font-semibold flex items-center justify-center shrink-0">
              EB
            </span>
          )}
          <span className="text-base sm:text-lg font-semibold tracking-tight text-slate-900">
            Exambogo
          </span>
        </button>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          <button
            type="button"
            disabled={disableNavigation}
            onClick={() => onNavigate('home')}
            className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              activeView === 'home'
                ? 'text-[#0B4F3C] font-semibold'
                : 'hover:text-slate-900'
            }`}
          >
            Beranda
          </button>
          <button
            type="button"
            disabled={disableNavigation}
            onClick={() => onNavigate('student')}
            className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              activeView === 'student'
                ? 'text-[#0B4F3C] font-semibold'
                : 'hover:text-slate-900'
            }`}
          >
            Ruang Ujian
          </button>
          <button
            type="button"
            disabled={disableNavigation}
            onClick={() => onNavigate('teacher')}
            className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              activeView === 'teacher'
                ? 'text-[#0B4F3C] font-semibold'
                : 'hover:text-slate-900'
            }`}
          >
            Portal Guru
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={disableNavigation || authLoading}
            onClick={handleTeacherAction}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0F2942] hover:bg-[#0B4F3C] text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {isApprovedTeacher ? (
              activeView === 'teacher' ? (
                <>
                  <LogOut className="w-4 h-4" />
                  Keluar Guru
                </>
              ) : (
                <>
                  <LayoutDashboard className="w-4 h-4" />
                  Dashboard Guru
                </>
              )
            ) : (
              <>
                <LogIn className="w-4 h-4" />
                {authLoading ? 'Menghubungkan...' : 'Masuk Guru'}
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
