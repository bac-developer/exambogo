'use client';

import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, X } from 'lucide-react';
import { Navbar, ActivePortalView } from '@/components/Navbar';
import { PortalHome } from '@/components/PortalHome';
import { StudentExamPortal } from '@/components/StudentExamPortal';
import { TeacherDashboard } from '@/components/TeacherDashboard';
import { useFirebase } from '@/components/FirebaseProvider';
import { SCHOOL_NAME } from '@/lib/types';

export default function HomePage() {
  const [activeView, setActiveView] = useState<ActivePortalView>('home');
  const [examInProgress, setExamInProgress] = useState(false);
  const [prefillNisn, setPrefillNisn] = useState('');
  const [prefillCode, setPrefillCode] = useState('');
  const { user, authError, clearAuthError } = useFirebase();

  const handleNavigate = (view: ActivePortalView, sectionId?: string) => {
    if (examInProgress) return;
    setActiveView(view);
    if (sectionId) {
      window.setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleQuickTestStudent = (nisn: string, code: string) => {
    setPrefillNisn(nisn);
    setPrefillCode(code);
    setActiveView('student');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <Navbar
        activeView={activeView}
        onNavigate={handleNavigate}
        disableNavigation={examInProgress}
      />

      {authError && activeView !== 'teacher' && (
        <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 pt-4">
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
            <button
              type="button"
              onClick={clearAuthError}
              className="text-red-600 hover:text-red-800 cursor-pointer"
              aria-label="Tutup peringatan login"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 flex flex-col">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeView}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="flex-1 flex flex-col"
          >
            {activeView === 'home' && (
              <PortalHome
                onOpenStudent={() => handleNavigate('student')}
                onOpenTeacher={() => handleNavigate('teacher')}
              />
            )}
            {activeView === 'student' && (
              <StudentExamPortal
                key={`${prefillNisn}-${prefillCode}`}
                onExamActiveChange={setExamInProgress}
                prefillNisn={prefillNisn}
                prefillCode={prefillCode}
              />
            )}
            {activeView === 'teacher' && (
              <TeacherDashboard
                key={user?.uid || 'guest'}
                onQuickTestStudent={handleQuickTestStudent}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className="border-t border-slate-200/80 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <p>
            © {new Date().getFullYear()} Exambogo · {SCHOOL_NAME}, Yogyakarta
          </p>
          <p>Portal Ujian Online &amp; Evaluasi Belajar Sekolah</p>
        </div>
      </footer>
    </div>
  );
}
