'use client';

import React from 'react';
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
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => !disableNavigation && onNavigate('home')}
          disabled={disableNavigation}
          className="text-xl font-bold tracking-tight text-blue-800 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-default"
        >
          Exambogo
        </button>

        {/* Zone 2: Concise single-line nav links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          <button
            type="button"
            disabled={disableNavigation}
            onClick={() => onNavigate('home')}
            className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              activeView === 'home'
                ? 'text-blue-700 underline underline-offset-8 decoration-2'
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
                ? 'text-blue-700 underline underline-offset-8 decoration-2'
                : 'hover:text-slate-900'
            }`}
          >
            Ruang Ujian
          </button>
          <button
            type="button"
            disabled={disableNavigation}
            onClick={() => onNavigate('home', 'fitur-aman')}
            className="whitespace-nowrap shrink-0 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50"
          >
            Pengawas Aman
          </button>
          <button
            type="button"
            disabled={disableNavigation}
            onClick={() => onNavigate('teacher')}
            className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              activeView === 'teacher'
                ? 'text-blue-700 underline underline-offset-8 decoration-2'
                : 'hover:text-slate-900'
            }`}
          >
            Portal Guru
          </button>
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            disabled={disableNavigation || authLoading}
            onClick={handleTeacherAction}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-700 text-white text-sm font-medium hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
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
