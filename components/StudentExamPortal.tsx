'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import Image from 'next/image';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileDown,
  Flag,
  Lock,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { handleFirestoreError, OperationType } from '@/lib/firestoreErrors';
import {
  ExamRecord,
  ExamSessionRecord,
  MCOption,
  OPTION_LETTERS,
  QuestionRecord,
  SCHOOL_NAME,
  StudentRecord,
  SubmissionRecord,
} from '@/lib/types';
import {
  downloadStudentReportPdf,
  evaluateSubmissionScores,
  formatTimer,
} from '@/lib/examUtils';
import mascotImg from '@/src/assets/images/mascot_bogo_owl_1796906658120.jpg';
import crestImg from '@/src/assets/images/badge_bopkri_crest_1796906658807.jpg';

type StudentStage = 'login' | 'exam' | 'locked' | 'result';

interface StudentExamPortalProps {
  onExamActiveChange?: (active: boolean) => void;
  prefillNisn?: string;
  prefillCode?: string;
}

export function StudentExamPortal({
  onExamActiveChange,
  prefillNisn = '',
  prefillCode = '',
}: StudentExamPortalProps) {
  const [stage, setStage] = useState<StudentStage>('login');
  const [nisnInput, setNisnInput] = useState(prefillNisn);
  const [codeInput, setCodeInput] = useState(prefillCode);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [student, setStudent] = useState<StudentRecord | null>(null);
  const [exam, setExam] = useState<ExamRecord | null>(null);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [mcAnswers, setMcAnswers] = useState<Record<string, MCOption>>({});
  const [essayAnswers, setEssayAnswers] = useState<Record<string, string>>({});
  const [flaggedQuestions, setFlaggedQuestions] = useState<Record<string, boolean>>({});

  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [warningsCount, setWarningsCount] = useState(0);
  const [violationEvents, setViolationEvents] = useState<string[]>([]);
  const [proctorModalMsg, setProctorModalMsg] = useState<string | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [submission, setSubmission] = useState<SubmissionRecord | null>(null);

  const lastViolationTsRef = useRef<number>(0);
  const remainingRef = useRef<number>(0);
  const answeredCountRef = useRef<number>(0);
  const warningsRef = useRef<number>(0);
  const stageRef = useRef<StudentStage>('login');
  const isSubmittingRef = useRef<boolean>(false);

  useEffect(() => {
    stageRef.current = stage;
    onExamActiveChange?.(stage === 'exam' || stage === 'locked');
  }, [stage, onExamActiveChange]);

  const totalAnswered = questions.reduce((acc, q) => {
    if (q.type === 'mc') return acc + (mcAnswers[q.id] ? 1 : 0);
    return acc + (essayAnswers[q.id]?.trim() ? 1 : 0);
  }, 0);

  useEffect(() => {
    remainingRef.current = remainingSeconds;
  }, [remainingSeconds]);

  useEffect(() => {
    answeredCountRef.current = totalAnswered;
  }, [totalAnswered]);

  useEffect(() => {
    warningsRef.current = warningsCount;
  }, [warningsCount]);

  // Real-time listener on active exam_session (allows remote lock/unlock by Teacher)
  useEffect(() => {
    if (!sessionId || (stage !== 'exam' && stage !== 'locked')) return;
    const sessionPath = `exam_sessions/${sessionId}`;
    const unsubscribe = onSnapshot(
      doc(db, 'exam_sessions', sessionId),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as ExamSessionRecord;
        if (data.status === 'locked' && stageRef.current !== 'locked') {
          setStage('locked');
        } else if (
          (data.status === 'in_progress' || data.status === 'flagged') &&
          stageRef.current === 'locked'
        ) {
          setWarningsCount(data.warningsCount);
          setStage('exam');
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, sessionPath);
      }
    );
    return unsubscribe;
  }, [sessionId, stage]);

  // Real-time listener on student's submission so essay scores from teacher appear immediately
  useEffect(() => {
    if (stage !== 'result' || !sessionId) return;
    const subPath = `submissions/${sessionId}`;
    const unsubscribe = onSnapshot(
      doc(db, 'submissions', sessionId),
      (snap) => {
        if (snap.exists()) {
          setSubmission(snap.data() as SubmissionRecord);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, subPath);
      }
    );
    return unsubscribe;
  }, [stage, sessionId]);

  const handleSubmitExam = useCallback(async () => {
    if (!student || !exam || !sessionId || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setSubmitting(true);
    setConfirmSubmitOpen(false);

    try {
      const evaluation = await evaluateSubmissionScores(exam.id, questions, mcAnswers);
      const totalDuration = exam.durationMinutes * 60;
      const usedSeconds = Math.max(0, totalDuration - remainingRef.current);

      const cleanEssayAnswers: Record<string, string> = {};
      for (const q of questions) {
        if (q.type === 'essay') {
          cleanEssayAnswers[q.id] = (essayAnswers[q.id] || '').slice(0, 2000);
        }
      }

      const submissionPayload = {
        submissionId: sessionId,
        examId: exam.id,
        examTitle: exam.title,
        subject: exam.subject,
        studentNisn: student.nisn,
        studentName: student.nama,
        studentKelas: student.kelas,
        teacherId: exam.teacherId,
        mcAnswers,
        essayAnswers: cleanEssayAnswers,
        essayScores: {},
        mcScore: evaluation.mcScore,
        mcMaxScore: evaluation.mcMaxScore,
        essayScore: 0,
        essayMaxScore: evaluation.essayMaxScore,
        finalScore: evaluation.finalScore,
        gradingStatus: evaluation.hasEssay ? 'needs_essay_review' : 'auto_graded',
        warningsCount: warningsRef.current,
        violationEvents: violationEvents.slice(0, 20),
        durationUsedSeconds: usedSeconds,
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'submissions', sessionId), submissionPayload);
      batch.update(doc(db, 'exam_sessions', sessionId), {
        status: 'submitted',
        warningsCount: warningsRef.current,
        lastViolationReason: violationEvents[violationEvents.length - 1] || '',
        answeredCount: answeredCountRef.current,
        remainingSeconds: remainingRef.current,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setSubmission({
        ...(submissionPayload as unknown as SubmissionRecord),
      });
      setStage('result');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `submissions/${sessionId}`);
    } finally {
      setSubmitting(false);
      isSubmittingRef.current = false;
    }
  }, [student, exam, sessionId, questions, mcAnswers, essayAnswers, violationEvents]);

  // Countdown timer
  useEffect(() => {
    if (stage !== 'exam') return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void handleSubmitExam();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage, handleSubmitExam]);

  // Periodic heartbeat sync every 15 seconds (quota-friendly)
  useEffect(() => {
    if (stage !== 'exam' || !sessionId) return;
    const interval = window.setInterval(() => {
      if (stageRef.current !== 'exam') return;
      updateDoc(doc(db, 'exam_sessions', sessionId), {
        answeredCount: answeredCountRef.current,
        remainingSeconds: remainingRef.current,
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('Heartbeat sync skipped:', err);
      });
    }, 15000);
    return () => window.clearInterval(interval);
  }, [stage, sessionId]);

  // Auto-Proctor (Pengawas Otomatis)
  const recordProctorViolation = useCallback(
    async (reason: string) => {
      if (stageRef.current !== 'exam' || !exam || !sessionId || isSubmittingRef.current) return;
      const now = Date.now();
      if (now - lastViolationTsRef.current < 1800) return;
      lastViolationTsRef.current = now;

      const timeLabel = new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const entry = `[${timeLabel}] ${reason}`.slice(0, 180);
      const nextCount = warningsRef.current + 1;
      const nextStatus = nextCount >= exam.maxWarnings ? 'locked' : 'flagged';

      setWarningsCount(nextCount);
      setViolationEvents((prev) => [...prev.slice(-19), entry]);

      if (nextStatus === 'locked') {
        setProctorModalMsg(null);
        setStage('locked');
      } else {
        setProctorModalMsg(
          `${reason}. Peringatan ke-${nextCount} dari batas maksimal ${exam.maxWarnings} kali.`
        );
      }

      try {
        await updateDoc(doc(db, 'exam_sessions', sessionId), {
          status: nextStatus,
          warningsCount: nextCount,
          lastViolationReason: entry,
          answeredCount: answeredCountRef.current,
          remainingSeconds: remainingRef.current,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${sessionId}`);
      }
    },
    [exam, sessionId]
  );

  useEffect(() => {
    if (stage !== 'exam') return;

    const onVisibilityChange = () => {
      if (document.hidden) {
        void recordProctorViolation('Meninggalkan tab atau jendela ujian');
      }
    };

    const onWindowBlur = () => {
      void recordProctorViolation('Fokus layar berpindah ke jendela lain');
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['c', 'v', 'x', 'p', 'u'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        void recordProctorViolation('Mencoba menyalin atau mencetak halaman ujian');
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [stage, recordProctorViolation]);

  const handleStudentLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNisn = nisnInput.trim();
    const cleanCode = codeInput.trim().toUpperCase();

    if (!/^[0-9]{8,20}$/.test(cleanNisn)) {
      setLoginError('NISN harus berupa 8–20 digit angka tanpa spasi.');
      return;
    }
    if (!/^[A-Z0-9\-]{4,16}$/.test(cleanCode)) {
      setLoginError('Kode sesi ujian harus 4–16 karakter huruf besar atau angka.');
      return;
    }

    setLoginLoading(true);
    setLoginError(null);

    try {
      const stuSnap = await getDoc(doc(db, 'students', cleanNisn));
      if (!stuSnap.exists() || !(stuSnap.data() as StudentRecord).active) {
        setLoginError('NISN tidak terdaftar atau belum aktif. Hubungi Bapak/Ibu Guru.');
        return;
      }
      const studentData = stuSnap.data() as StudentRecord;

      const codeSnap = await getDoc(doc(db, 'exam_codes', cleanCode));
      if (!codeSnap.exists()) {
        setLoginError('Kode sesi ujian tidak ditemukan. Periksa kembali kode dari guru.');
        return;
      }
      const codeData = codeSnap.data() as { examId: string; status: string };
      if (codeData.status !== 'active') {
        setLoginError('Sesi ujian ini belum dibuka atau sudah ditutup oleh guru.');
        return;
      }

      const examSnap = await getDoc(doc(db, 'exams', codeData.examId));
      if (!examSnap.exists()) {
        setLoginError('Data ujian tidak ditemukan.');
        return;
      }
      const examData = examSnap.data() as ExamRecord;
      if (examData.status !== 'active') {
        setLoginError('Ujian sedang tidak aktif.');
        return;
      }

      const detSessionId = `${examData.id}__${studentData.nisn}`;
      setStudent(studentData);
      setExam(examData);
      setSessionId(detSessionId);

      // Check if already submitted
      const subSnap = await getDoc(doc(db, 'submissions', detSessionId));
      if (subSnap.exists()) {
        setSubmission(subSnap.data() as SubmissionRecord);
        setStage('result');
        return;
      }

      // Fetch questions
      const qSnap = await getDocs(
        query(
          collection(db, 'exams', examData.id, 'questions'),
          orderBy('order', 'asc'),
          limit(100)
        )
      );
      const loadedQuestions = qSnap.docs.map((d) => d.data() as QuestionRecord);
      if (loadedQuestions.length === 0) {
        setLoginError('Soal untuk ujian ini belum tersedia. Hubungi Bapak/Ibu Guru.');
        return;
      }
      setQuestions(loadedQuestions);

      // Check existing proctor session
      const existingSessionSnap = await getDoc(doc(db, 'exam_sessions', detSessionId));
      if (existingSessionSnap.exists()) {
        const sess = existingSessionSnap.data() as ExamSessionRecord;
        setWarningsCount(sess.warningsCount);
        setRemainingSeconds(sess.remainingSeconds > 0 ? sess.remainingSeconds : examData.durationMinutes * 60);
        if (sess.status === 'locked') {
          setStage('locked');
          return;
        }
        setStage('exam');
      } else {
        const initSeconds = examData.durationMinutes * 60;
        setWarningsCount(0);
        setRemainingSeconds(initSeconds);
        await setDoc(doc(db, 'exam_sessions', detSessionId), {
          sessionId: detSessionId,
          examId: examData.id,
          examTitle: examData.title,
          accessCode: examData.accessCode,
          studentNisn: studentData.nisn,
          studentName: studentData.nama,
          studentKelas: studentData.kelas,
          teacherId: examData.teacherId,
          status: 'in_progress',
          warningsCount: 0,
          lastViolationReason: '',
          answeredCount: 0,
          totalQuestions: loadedQuestions.length,
          remainingSeconds: initSeconds,
          startedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setStage('exam');
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
        setLoginError('NISN atau kode sesi belum aktif / belum tersedia di database.');
      } else {
        setLoginError('Gagal memuat ruang ujian. Periksa koneksi internet Anda.');
      }
    } finally {
      setLoginLoading(false);
    }
  };

  if (stage === 'login') {
    return (
      <section className="max-w-5xl mx-auto px-6 py-10">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Visual Welcome */}
          <div className="lg:col-span-5 bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-200 p-8 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 bg-white shrink-0">
                  <Image
                    src={crestImg}
                    alt="Lambang SD BOPKRI Gondolayu"
                    width={48}
                    height={48}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">{SCHOOL_NAME}</p>
                  <h2 className="text-lg font-semibold text-slate-900">Ruang Ujian Siswa</h2>
                </div>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                Masukkan NISN dan Kode Sesi dari Bapak atau Ibu Guru untuk memulai ujian dengan tenang dan jujur.
              </p>
            </div>

            <div className="flex items-center gap-4 pt-4 border-t border-slate-200">
              <div className="w-20 h-20 rounded-2xl overflow-hidden border border-amber-200 bg-amber-50 shrink-0">
                <Image
                  src={mascotImg}
                  alt="Bogo si Burung Hantu Exambogo"
                  width={80}
                  height={80}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="text-xs text-slate-600 space-y-1">
                <p className="font-semibold text-slate-900">Pesan Pengawas Aman</p>
                <p>Tetap di halaman ujian selama waktu berjalan agar progres tersimpan otomatis.</p>
              </div>
            </div>
          </div>

          {/* Right Form */}
          <div className="lg:col-span-7 p-8 lg:p-10">
            <form onSubmit={handleStudentLogin} className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Masuk dengan NISN</h1>
                <p className="text-sm text-slate-500 mt-1">
                  Gunakan 10 digit NISN dan kode sesi aktif dari guru kelas.
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="student-nisn"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    NISN Siswa
                  </label>
                  <input
                    id="student-nisn"
                    type="text"
                    inputMode="numeric"
                    value={nisnInput}
                    onChange={(e) => setNisnInput(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="Contoh: 0123456789"
                    maxLength={20}
                    className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono tabular-nums text-base focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="exam-access-code"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Kode Sesi Ujian
                  </label>
                  <input
                    id="exam-access-code"
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9\-]/g, ''))}
                    placeholder="Contoh: MTK6A1"
                    maxLength={16}
                    className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono uppercase text-base tracking-wider focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    required
                  />
                </div>
              </div>

              {loginError && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setNisnInput('0123456789');
                    setCodeInput('MTK6A1');
                    setLoginError(null);
                  }}
                  className="text-xs font-medium text-blue-700 hover:underline text-left cursor-pointer"
                >
                  Isi contoh uji coba (NISN 0123456789 · MTK6A1)
                </button>

                <button
                  type="submit"
                  disabled={loginLoading}
                  className="inline-flex items-center justify-center gap-2 px-6 h-12 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <UserCheck className="w-4 h-4" />
                  {loginLoading ? 'Memeriksa Data...' : 'Mulai Ujian'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>
    );
  }

  if (stage === 'locked' && exam && student) {
    return (
      <section className="max-w-xl mx-auto px-6 py-12">
        <div className="bg-white border border-red-200 rounded-2xl p-8 text-center space-y-5">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600">
            <Lock className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-bold text-slate-900">Sesi Ujian Dikunci Pengawas</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Halo <span className="font-semibold text-slate-900">{student.nama}</span>, sistem mendeteksi batas peringatan perpindahan layar ({warningsCount}/{exam.maxWarnings}) telah tercapai.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
            <p className="font-semibold text-slate-800">Langkah Selanjutnya</p>
            <p>
              Silakan angkat tangan atau hubungi Bapak/Ibu Guru. Layar ini akan otomatis terbuka kembali saat guru mengizinkan dari Dashboard Guru.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (stage === 'result' && submission && exam) {
    const passed = submission.finalScore >= exam.passingGrade;
    return (
      <section className="max-w-3xl mx-auto px-6 py-10 space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl overflow-hidden border border-amber-200 bg-amber-50 shrink-0">
                <Image
                  src={mascotImg}
                  alt="Mascot Exambogo"
                  width={64}
                  height={64}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {SCHOOL_NAME} · Laporan Nilai Instan
                </p>
                <h1 className="text-2xl font-bold text-slate-900">{submission.studentName}</h1>
                <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                  NISN {submission.studentNisn} · Kelas {submission.studentKelas} · {submission.subject}
                </p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <p className="text-xs text-slate-500">Nilai Sementara / Akhir</p>
              <p className="text-4xl font-bold font-mono tabular-nums text-blue-700">
                {submission.finalScore}
              </p>
              <div className="inline-flex items-center gap-1.5 text-xs font-medium mt-1">
                {submission.gradingStatus === 'needs_essay_review' ? (
                  <span className="inline-flex items-center gap-1 text-amber-700">
                    <Clock className="w-3.5 h-3.5" />
                    Menunggu Koreksi Essay Guru
                  </span>
                ) : passed ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Tuntas (KKM {exam.passingGrade})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-700">
                    <Sparkles className="w-3.5 h-3.5" />
                    Terus Semangat Belajar (KKM {exam.passingGrade})
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Pilihan Ganda</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {submission.mcScore} / {submission.mcMaxScore}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">Dinilai otomatis</p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Soal Essay</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {submission.essayMaxScore > 0
                  ? `${submission.essayScore} / ${submission.essayMaxScore}`
                  : 'Tidak ada'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {submission.gradingStatus === 'needs_essay_review'
                  ? 'Akan diperbarui otomatis setelah dikoreksi'
                  : 'Penilaian essay selesai'}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Catatan Pengawas</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {submission.warningsCount}x
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {submission.warningsCount === 0 ? 'Ujian berjalan jujur & aman' : 'Peringatan pindah tab'}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setStage('login');
                setStudent(null);
                setExam(null);
                setSubmission(null);
                setQuestions([]);
                setMcAnswers({});
                setEssayAnswers({});
                setNisnInput('');
                setCodeInput('');
              }}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Selesai & Kembali
            </button>

            <button
              type="button"
              onClick={() => downloadStudentReportPdf(submission, exam.passingGrade, crestImg.src)}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors cursor-pointer"
            >
              <FileDown className="w-4 h-4" />
              Unduh Laporan PDF
            </button>
          </div>
        </div>
      </section>
    );
  }

  // Active Exam Screen
  const currentQ = questions[currentIdx];
  if (!exam || !student || !currentQ) return null;

  const isLowTime = remainingSeconds <= 300;
  const isCriticalTime = remainingSeconds <= 60;

  return (
    <section
      onContextMenu={(e) => e.preventDefault()}
      onCopy={(e) => {
        e.preventDefault();
        void recordProctorViolation('Mencoba menyalin teks soal');
      }}
      className="max-w-6xl mx-auto px-6 py-6 select-none space-y-6"
    >
      {/* Top Exam Status Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {student.nama} · NISN {student.nisn} · Kelas {student.kelas}
          </p>
          <h1 className="text-lg font-bold text-slate-900">{exam.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-medium ${
              warningsCount === 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            {warningsCount === 0 ? (
              <ShieldCheck className="w-4 h-4" />
            ) : (
              <ShieldAlert className="w-4 h-4" />
            )}
            <span>
              Pengawas: {warningsCount}/{exam.maxWarnings} Peringatan
            </span>
          </div>

          <div
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl border font-mono tabular-nums text-base font-bold ${
              isCriticalTime
                ? 'bg-red-50 border-red-300 text-red-700'
                : isLowTime
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>{formatTimer(remainingSeconds)}</span>
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Question Card */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div className="flex items-center gap-2 text-sm text-slate-600">
              <span className="font-bold text-slate-900">
                Soal {currentIdx + 1} dari {questions.length}
              </span>
              <span aria-hidden="true">·</span>
              <span>{currentQ.type === 'mc' ? 'Pilihan Ganda' : 'Uraian / Essay'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{currentQ.points} poin</span>
            </div>

            <button
              type="button"
              onClick={() =>
                setFlaggedQuestions((prev) => ({
                  ...prev,
                  [currentQ.id]: !prev[currentQ.id],
                }))
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                flaggedQuestions[currentQ.id]
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
              {flaggedQuestions[currentQ.id] ? 'Ditandai Ragu' : 'Tandai Ragu'}
            </button>
          </div>

          <p className="text-lg leading-relaxed text-slate-900 font-medium">
            {currentQ.prompt}
          </p>

          {currentQ.type === 'mc' ? (
            <div className="space-y-3">
              {currentQ.options.map((optText, idx) => {
                const letter = OPTION_LETTERS[idx];
                if (!letter) return null;
                const isSelected = mcAnswers[currentQ.id] === letter;
                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() =>
                      setMcAnswers((prev) => ({ ...prev, [currentQ.id]: letter }))
                    }
                    className={`w-full min-h-[54px] px-4 py-3.5 rounded-xl border text-left flex items-center gap-4 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50 border-blue-600 text-blue-950'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono font-bold text-sm shrink-0 ${
                        isSelected
                          ? 'bg-blue-700 text-white'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {letter}
                    </span>
                    <span className="text-base leading-snug">{optText}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor={`essay-${currentQ.id}`}
                className="block text-sm font-medium text-slate-700"
              >
                Tulis jawabanmu dengan rapi dan jelas:
              </label>
              <textarea
                id={`essay-${currentQ.id}`}
                rows={6}
                maxLength={2000}
                value={essayAnswers[currentQ.id] || ''}
                onChange={(e) =>
                  setEssayAnswers((prev) => ({ ...prev, [currentQ.id]: e.target.value }))
                }
                placeholder="Ketik jawaban uraianmu di sini..."
                className="w-full p-4 rounded-xl border border-slate-300 bg-white text-slate-900 text-base leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 select-text"
              />
              <p className="text-xs text-slate-500 text-right font-mono tabular-nums">
                {(essayAnswers[currentQ.id] || '').length} / 2000 karakter
              </p>
            </div>
          )}

          <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-200">
            <button
              type="button"
              disabled={currentIdx === 0}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-default"
            >
              <ChevronLeft className="w-4 h-4" />
              Sebelumnya
            </button>

            {currentIdx < questions.length - 1 ? (
              <button
                type="button"
                onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-blue-700 text-white text-sm font-medium hover:bg-blue-800 transition-colors cursor-pointer"
              >
                Selanjutnya
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" />
                Kumpulkan Ujian
              </button>
            )}
          </div>
        </div>

        {/* Question Map & Submit Deck */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Navigasi Nomor Soal</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {totalAnswered} dari {questions.length} soal sudah dijawab
            </p>
          </div>

          <div className="grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isCurrent = idx === currentIdx;
              const isAnswered =
                q.type === 'mc' ? Boolean(mcAnswers[q.id]) : Boolean(essayAnswers[q.id]?.trim());
              const isFlagged = Boolean(flaggedQuestions[q.id]);

              let btnStyle = 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100';
              if (isFlagged) {
                btnStyle = 'bg-amber-50 border-amber-300 text-amber-800';
              } else if (isAnswered) {
                btnStyle = 'bg-emerald-50 border-emerald-300 text-emerald-800';
              }
              if (isCurrent) {
                btnStyle = 'bg-blue-700 border-blue-700 text-white';
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`h-10 rounded-xl border font-mono tabular-nums text-sm font-semibold transition-colors cursor-pointer ${btnStyle}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-2 text-xs text-slate-600">
            <div className="flex items-center justify-between">
              <span>Biru: Sedang dibuka</span>
              <span>Hijau: Terjawab</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Kuning: Ragu-ragu</span>
              <span>Abu: Belum diisi</span>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => setConfirmSubmitOpen(true)}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            Selesai & Kumpulkan
          </button>
        </aside>
      </div>

      {/* Proctor Warning Modal */}
      {proctorModalMsg && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-amber-200 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-amber-700">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <h3 className="text-lg font-bold text-slate-900">Peringatan Pengawas Otomatis</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{proctorModalMsg}</p>
            <button
              type="button"
              onClick={() => setProctorModalMsg(null)}
              className="w-full py-2.5 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 transition-colors cursor-pointer"
            >
              Saya Mengerti, Lanjutkan Ujian
            </button>
          </div>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {confirmSubmitOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Kumpulkan Jawaban Sekarang?</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Kamu sudah menjawab <span className="font-semibold text-slate-900">{totalAnswered}</span> dari{' '}
              <span className="font-semibold text-slate-900">{questions.length}</span> soal. Setelah dikumpulkan, jawaban tidak bisa diubah lagi.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitExam()}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Menyimpan...' : 'Ya, Kumpulkan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
