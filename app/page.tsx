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
  const { authError, clearAuthError } = useFirebase();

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
    <div className="min-h-screen flex flex-col bg-[#F7F9FC] text-slate-900">
      <Navbar
        activeView={activeView}
        onNavigate={handleNavigate}
        disableNavigation={examInProgress}
      />

      {authError && activeView !== 'teacher' && (
        <div className="max-w-7xl w-full mx-auto px-6 pt-4">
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

      <main className="flex-1">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeView}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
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
              <TeacherDashboard onQuickTestStudent={handleQuickTestStudent} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <p>
            © {new Date().getFullYear()} Exambogo · {SCHOOL_NAME}, Yogyakarta
          </p>
          <p>Ujian Online Aman dengan Pengawas Otomatis &amp; Laporan Nilai PDF</p>
        </div>
      </footer>
    </div>
  );
}
