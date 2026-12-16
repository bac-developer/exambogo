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
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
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
  BOGOTA_LOGO_SRC,
  downloadStudentReportPdf,
  evaluateSubmissionScores,
  formatTimer,
  GeneratedPdfResult,
  isSafeImageUrl,
  preloadCrestImage,
  QuestionReviewItem,
  resolveQuestionReviewItems,
} from '@/lib/examUtils';
import { PdfPreviewModal } from './PdfPreviewModal';
import { logAppActivity, upsertUserPresence } from '@/lib/activityLogger';
import mascotImg from '@/src/assets/images/mascot_bogo_owl_1796906658120.jpg';
import crestImg from '@/src/assets/images/badge_bopkri_crest_1796906658807.jpg';

type StudentStage = 'login' | 'exam' | 'locked' | 'result';

interface StudentExamPortalProps {
  onExamActiveChange?: (active: boolean) => void;
  prefillNisn?: string;
  prefillCode?: string;
}

interface CachedExamPayload {
  exam: ExamRecord;
  questions: QuestionRecord[];
  cachedAt: number;
}

interface CachedActiveSession {
  stage: 'exam' | 'locked' | 'result';
  student: StudentRecord;
  exam: ExamRecord;
  questions: QuestionRecord[];
  sessionId: string;
  currentIdx: number;
  mcAnswers: Record<string, MCOption>;
  essayAnswers: Record<string, string>;
  flaggedQuestions: Record<string, boolean>;
  remainingSeconds: number;
  warningsCount: number;
  violationEvents: string[];
  submission: SubmissionRecord | null;
  savedAt: number;
}

const ACTIVE_SESSION_STORAGE_KEY = 'exambogo_active_session_v1';
const AUTOSAVE_INTERVAL_MS = 3 * 60 * 1000; // 3 menit sekali sesuai aturan kuota

function getExamCacheKey(examId: string): string {
  return `exambogo_exam_cache_${examId}`;
}

function getCodeMapCacheKey(accessCode: string): string {
  return `exambogo_code_map_${accessCode}`;
}

function readLocalJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function removeLocalKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

function sortQuestions(list: QuestionRecord[]): QuestionRecord[] {
  return list.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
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

  const [checkingLock, setCheckingLock] = useState(false);
  const [refreshingGrade, setRefreshingGrade] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [submission, setSubmission] = useState<SubmissionRecord | null>(null);
  const [reviewItems, setReviewItems] = useState<QuestionReviewItem[]>([]);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<GeneratedPdfResult | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const lastViolationTsRef = useRef<number>(0);
  const remainingRef = useRef<number>(0);
  const answeredCountRef = useRef<number>(0);
  const warningsRef = useRef<number>(0);
  const stageRef = useRef<StudentStage>('login');
  const isSubmittingRef = useRef<boolean>(false);
  const mcAnswersRef = useRef<Record<string, MCOption>>({});
  const essayAnswersRef = useRef<Record<string, string>>({});
  const questionsRef = useRef<QuestionRecord[]>([]);

  useEffect(() => {
    preloadCrestImage(BOGOTA_LOGO_SRC);
  }, []);

  useEffect(() => {
    if (
      stage !== 'result' ||
      !submission ||
      submission.gradingStatus === 'needs_essay_review' ||
      !exam ||
      questions.length === 0
    ) {
      return;
    }
    let cancelled = false;
    void resolveQuestionReviewItems(exam.id, questions, submission).then((items) => {
      if (!cancelled) {
        setReviewItems(items);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [stage, submission, exam, questions]);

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

  useEffect(() => {
    mcAnswersRef.current = mcAnswers;
  }, [mcAnswers]);

  useEffect(() => {
    essayAnswersRef.current = essayAnswers;
  }, [essayAnswers]);

  useEffect(() => {
    questionsRef.current = questions;
  }, [questions]);

  const persistSessionToLocalStorage = useCallback(
    (overrides?: Partial<CachedActiveSession>) => {
      const targetStage = overrides?.stage ?? stageRef.current;
      if (targetStage === 'login') return;
      const activeStudent = overrides?.student ?? student;
      const activeExam = overrides?.exam ?? exam;
      const activeSessionId = overrides?.sessionId ?? sessionId;
      if (!activeStudent || !activeExam || !activeSessionId) return;

      const payload: CachedActiveSession = {
        stage: targetStage as 'exam' | 'locked' | 'result',
        student: activeStudent,
        exam: activeExam,
        questions: overrides?.questions ?? questionsRef.current,
        sessionId: activeSessionId,
        currentIdx: overrides?.currentIdx ?? currentIdx,
        mcAnswers: overrides?.mcAnswers ?? mcAnswersRef.current,
        essayAnswers: overrides?.essayAnswers ?? essayAnswersRef.current,
        flaggedQuestions: overrides?.flaggedQuestions ?? flaggedQuestions,
        remainingSeconds: overrides?.remainingSeconds ?? remainingRef.current,
        warningsCount: overrides?.warningsCount ?? warningsRef.current,
        violationEvents: overrides?.violationEvents ?? violationEvents,
        submission: overrides?.submission !== undefined ? overrides.submission : submission,
        savedAt: Date.now(),
      };
      writeLocalJson(ACTIVE_SESSION_STORAGE_KEY, payload);
    },
    [student, exam, sessionId, currentIdx, flaggedQuestions, violationEvents, submission]
  );

  // Restore active exam session from localStorage on page refresh (0 Firestore reads)
  useEffect(() => {
    if (prefillNisn || prefillCode) return;
    const timer = window.setTimeout(() => {
      const saved = readLocalJson<CachedActiveSession>(ACTIVE_SESSION_STORAGE_KEY);
      if (!saved || !saved.student || !saved.exam || !saved.sessionId) return;
      if (saved.stage !== 'result' && (!Array.isArray(saved.questions) || saved.questions.length === 0)) {
        return;
      }

      setStudent(saved.student);
      setExam(saved.exam);
      setQuestions(saved.questions || []);
      setSessionId(saved.sessionId);
      setCurrentIdx(saved.currentIdx || 0);
      setMcAnswers(saved.mcAnswers || {});
      setEssayAnswers(saved.essayAnswers || {});
      setFlaggedQuestions(saved.flaggedQuestions || {});
      setRemainingSeconds(saved.remainingSeconds || 0);
      setWarningsCount(saved.warningsCount || 0);
      setViolationEvents(saved.violationEvents || []);
      setSubmission(saved.submission || null);
      setStage(saved.stage);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [prefillNisn, prefillCode]);

  // Persist local answers/flags/page to localStorage immediately on change
  useEffect(() => {
    if (stage === 'login') return;
    persistSessionToLocalStorage();
  }, [stage, currentIdx, mcAnswers, essayAnswers, flaggedQuestions, warningsCount, violationEvents, submission, persistSessionToLocalStorage]);

  const buildCleanEssayAnswers = useCallback(
    (sourceQuestions: QuestionRecord[], sourceEssays: Record<string, string>) => {
      const cleanEssayAnswers: Record<string, string> = {};
      for (const q of sourceQuestions) {
        if (q.type === 'essay') {
          cleanEssayAnswers[q.id] = (sourceEssays[q.id] || '').slice(0, 2000);
        }
      }
      return cleanEssayAnswers;
    },
    []
  );

  const handleSubmitExam = useCallback(async () => {
    if (!student || !exam || !sessionId || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setSubmitting(true);
    setConfirmSubmitOpen(false);

    try {
      const currentQuestions = questionsRef.current;
      const currentMc = mcAnswersRef.current;
      const cleanEssayAnswers = buildCleanEssayAnswers(currentQuestions, essayAnswersRef.current);

      const evaluation = await evaluateSubmissionScores(exam.id, currentQuestions, currentMc);
      const totalDuration = exam.durationMinutes * 60;
      const usedSeconds = Math.max(0, totalDuration - remainingRef.current);

      const submissionPayload = {
        submissionId: sessionId,
        examId: exam.id,
        examTitle: exam.title,
        subject: exam.subject,
        studentNisn: student.nisn,
        studentName: student.nama,
        studentKelas: student.kelas,
        teacherId: exam.teacherId,
        mcAnswers: currentMc,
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
        mcAnswers: currentMc,
        essayAnswers: cleanEssayAnswers,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      void upsertUserPresence({
        userType: 'student',
        actorId: student.nisn,
        displayName: student.nama,
        kelas: student.kelas,
        status: 'offline',
        currentView: `Selesai Ujian: ${exam.title}`,
        examId: exam.id,
        examTitle: exam.title,
        teacherId: exam.teacherId,
      });
      void logAppActivity({
        category: 'grade',
        severity: 'info',
        action: 'Siswa Mengirim Jawaban Ujian',
        actorType: 'student',
        actorId: student.nisn,
        actorName: student.nama,
        actorKelas: student.kelas,
        targetId: sessionId,
        targetLabel: `${exam.title} (Skor Awal: ${evaluation.finalScore})`,
        details: `Selesai dalam ${Math.max(1, Math.round(usedSeconds / 60))} mnt · Peringatan: ${warningsRef.current}x · Status: ${evaluation.hasEssay ? 'Perlu Koreksi Essay' : 'Otomatis'}.`,
        teacherId: exam.teacherId,
      });

      const localSubmission: SubmissionRecord = {
        submissionId: sessionId,
        examId: exam.id,
        examTitle: exam.title,
        subject: exam.subject,
        studentNisn: student.nisn,
        studentName: student.nama,
        studentKelas: student.kelas,
        teacherId: exam.teacherId,
        mcAnswers: currentMc,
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
      };

      setSubmission(localSubmission);
      setStage('result');
      persistSessionToLocalStorage({
        stage: 'result',
        submission: localSubmission,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `submissions/${sessionId}`);
    } finally {
      setSubmitting(false);
      isSubmittingRef.current = false;
    }
  }, [student, exam, sessionId, violationEvents, buildCleanEssayAnswers, persistSessionToLocalStorage]);

  // Countdown timer (saves remainingSeconds to localStorage every 5s cleanly)
  useEffect(() => {
    if (stage !== 'exam') return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        const nextVal = prev - 1;
        if (nextVal <= 0) {
          window.clearInterval(timer);
          void handleSubmitExam();
          return 0;
        }
        if (nextVal % 5 === 0) {
          remainingRef.current = nextVal;
          persistSessionToLocalStorage({ remainingSeconds: nextVal });
        }
        return nextVal;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage, handleSubmitExam, persistSessionToLocalStorage]);

  // Quota-saving 3-minute autosave to Firestore (180,000 ms) — no 15s polling or onSnapshot
  useEffect(() => {
    if (stage !== 'exam' || !sessionId || !student || !exam) return;
    const interval = window.setInterval(() => {
      if (stageRef.current !== 'exam') return;
      const cleanEssays = buildCleanEssayAnswers(questionsRef.current, essayAnswersRef.current);
      setDoc(
        doc(db, 'exam_sessions', sessionId),
        {
          answeredCount: answeredCountRef.current,
          remainingSeconds: remainingRef.current,
          mcAnswers: mcAnswersRef.current,
          essayAnswers: cleanEssays,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch((err) => {
        console.warn('Autosave 3 menit dilewati:', err);
      });
      void upsertUserPresence({
        userType: 'student',
        actorId: student.nisn,
        displayName: student.nama,
        kelas: student.kelas,
        status: 'in_exam',
        currentView: `Mengerjakan (${answeredCountRef.current}/${questionsRef.current.length})`,
        examId: exam.id,
        examTitle: exam.title,
        teacherId: exam.teacherId,
      });
    }, AUTOSAVE_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [stage, sessionId, student, exam, buildCleanEssayAnswers]);

  // Auto-Proctor (Pengawas Otomatis): keeps local state immediate, only writes Firestore when locked
  // (or batched with 3-min autosave / final submit for non-locking warnings to conserve Spark Plan writes)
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
        try {
          const cleanEssays = buildCleanEssayAnswers(questionsRef.current, essayAnswersRef.current);
          await updateDoc(doc(db, 'exam_sessions', sessionId), {
            status: 'locked',
            warningsCount: nextCount,
            lastViolationReason: entry,
            answeredCount: answeredCountRef.current,
            remainingSeconds: remainingRef.current,
            mcAnswers: mcAnswersRef.current,
            essayAnswers: cleanEssays,
            updatedAt: serverTimestamp(),
          });
          if (student) {
            void upsertUserPresence({
              userType: 'student',
              actorId: student.nisn,
              displayName: student.nama,
              kelas: student.kelas,
              status: 'in_exam',
              currentView: 'Sesi Terkunci Pengawas',
              examId: exam.id,
              examTitle: exam.title,
              teacherId: exam.teacherId,
            });
            void logAppActivity({
              category: 'proctor',
              severity: 'critical',
              action: 'Sesi Siswa Terkunci Otomatis',
              actorType: 'student',
              actorId: student.nisn,
              actorName: student.nama,
              actorKelas: student.kelas,
              targetId: sessionId,
              targetLabel: `${exam.title} (${exam.accessCode})`,
              details: `Pelanggaran ke-${nextCount}/${exam.maxWarnings}: ${reason}`,
              teacherId: exam.teacherId,
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${sessionId}`);
        }
      } else {
        setProctorModalMsg(
          `${reason}. Peringatan ke-${nextCount} dari batas maksimal ${exam.maxWarnings} kali.`
        );
        if (student) {
          void logAppActivity({
            category: 'proctor',
            severity: 'warning',
            action: 'Peringatan Pengawas Siswa',
            actorType: 'student',
            actorId: student.nisn,
            actorName: student.nama,
            actorKelas: student.kelas,
            targetId: sessionId,
            targetLabel: `${exam.title} (${exam.accessCode})`,
            details: `Peringatan ke-${nextCount}/${exam.maxWarnings}: ${reason}`,
            teacherId: exam.teacherId,
          });
        }
      }
    },
    [exam, sessionId, student, buildCleanEssayAnswers]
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

  const handleCheckUnlockStatus = async () => {
    if (!sessionId || checkingLock) return;
    setCheckingLock(true);
    setStatusMessage(null);
    try {
      const snap = await getDoc(doc(db, 'exam_sessions', sessionId));
      if (!snap.exists()) {
        setStatusMessage('Data sesi tidak ditemukan.');
        return;
      }
      const data = snap.data() as ExamSessionRecord;
      if (data.status === 'submitted') {
        const subSnap = await getDoc(doc(db, 'submissions', sessionId));
        if (subSnap.exists()) {
          setSubmission(subSnap.data() as SubmissionRecord);
          setStage('result');
        }
        return;
      }
      if (data.status === 'in_progress' || data.status === 'flagged') {
        setWarningsCount(data.warningsCount);
        setStage('exam');
      } else {
        setStatusMessage('Sesi masih terkunci. Silakan minta Bapak/Ibu Guru membuka kunci.');
      }
    } catch {
      setStatusMessage('Gagal memeriksa status kunci. Periksa koneksi internet.');
    } finally {
      setCheckingLock(false);
    }
  };

  const handleRefreshGrade = async () => {
    if (!sessionId || refreshingGrade) return;
    setRefreshingGrade(true);
    setStatusMessage(null);
    setPdfError(null);
    try {
      const subSnap = await getDoc(doc(db, 'submissions', sessionId));
      if (subSnap.exists()) {
        const latest = subSnap.data() as SubmissionRecord;
        setSubmission(latest);
        persistSessionToLocalStorage({ submission: latest });
        if (latest.gradingStatus === 'needs_essay_review') {
          setStatusMessage('Nilai essay masih menunggu koreksi semua soal oleh guru.');
        } else {
          setStatusMessage(
            'Semua soal essay telah selesai dikoreksi guru. PDF hasil nilai beserta soal dan jawaban Benar/Salah siap diunduh.'
          );
        }
      }
    } catch {
      setStatusMessage('Gagal memperbarui nilai terbaru.');
    } finally {
      setRefreshingGrade(false);
    }
  };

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

    setReviewItems([]);
    setStatusMessage(null);
    setPdfError(null);

    // Check matching active session already in localStorage
    const cachedActive = readLocalJson<CachedActiveSession>(ACTIVE_SESSION_STORAGE_KEY);
    if (
      cachedActive &&
      cachedActive.student?.nisn === cleanNisn &&
      cachedActive.exam?.accessCode === cleanCode &&
      (cachedActive.stage === 'result' || cachedActive.questions?.length > 0)
    ) {
      let resolvedSub = cachedActive.submission || null;
      if (
        cachedActive.stage === 'result' &&
        cachedActive.sessionId &&
        resolvedSub?.gradingStatus === 'needs_essay_review'
      ) {
        try {
          const latestSnap = await getDoc(doc(db, 'submissions', cachedActive.sessionId));
          if (latestSnap.exists()) {
            resolvedSub = latestSnap.data() as SubmissionRecord;
          }
        } catch {
          // Keep cached submission on offline error
        }
      }
      setStudent(cachedActive.student);
      setExam(cachedActive.exam);
      setQuestions(cachedActive.questions || []);
      setSessionId(cachedActive.sessionId);
      setCurrentIdx(cachedActive.currentIdx || 0);
      setMcAnswers(cachedActive.mcAnswers || {});
      setEssayAnswers(cachedActive.essayAnswers || {});
      setFlaggedQuestions(cachedActive.flaggedQuestions || {});
      setRemainingSeconds(cachedActive.remainingSeconds || 0);
      setWarningsCount(cachedActive.warningsCount || 0);
      setViolationEvents(cachedActive.violationEvents || []);
      setSubmission(resolvedSub);
      setStage(cachedActive.stage);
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

      const cachedCodeMap = readLocalJson<{ examId: string; status: string }>(
        getCodeMapCacheKey(cleanCode)
      );
      let targetExamId = cachedCodeMap?.examId || '';
      if (!targetExamId) {
        const codeSnap = await getDoc(doc(db, 'exam_codes', cleanCode));
        if (!codeSnap.exists()) {
          setLoginError('Kode sesi ujian tidak ditemukan. Periksa kembali kode dari guru.');
          return;
        }
        const codeData = codeSnap.data() as { examId: string; status: string };
        if (codeData.status !== 'active' && codeData.status !== 'closed') {
          setLoginError('Sesi ujian ini belum dibuka oleh guru.');
          return;
        }
        targetExamId = codeData.examId;
        if (codeData.status === 'active') {
          writeLocalJson(getCodeMapCacheKey(cleanCode), {
            examId: targetExamId,
            status: codeData.status,
          });
        }
      }

      // 1-Read exam + questions from localStorage cache OR single Firestore doc `exams/{examId}`
      let examData: ExamRecord | null = null;
      let loadedQuestions: QuestionRecord[] = [];
      const cachedExam = readLocalJson<CachedExamPayload>(getExamCacheKey(targetExamId));
      if (
        cachedExam &&
        (cachedExam.exam?.status === 'active' || cachedExam.exam?.status === 'closed') &&
        Array.isArray(cachedExam.questions) &&
        cachedExam.questions.length > 0
      ) {
        examData = cachedExam.exam;
        loadedQuestions = sortQuestions(cachedExam.questions);
      } else {
        const examSnap = await getDoc(doc(db, 'exams', targetExamId));
        if (!examSnap.exists()) {
          removeLocalKey(getCodeMapCacheKey(cleanCode));
          setLoginError('Data ujian tidak ditemukan.');
          return;
        }
        examData = examSnap.data() as ExamRecord;
        if (examData.status !== 'active' && examData.status !== 'closed') {
          setLoginError('Ujian sedang tidak aktif.');
          return;
        }

        if (Array.isArray(examData.questions) && examData.questions.length > 0) {
          loadedQuestions = sortQuestions(examData.questions);
        } else {
          // Legacy fallback if an older exam hasn't embedded its questions array yet
          const qSnap = await getDocs(
            query(
              collection(db, 'exams', examData.id, 'questions'),
              orderBy('order', 'asc'),
              limit(100)
            )
          );
          loadedQuestions = sortQuestions(qSnap.docs.map((d) => d.data() as QuestionRecord));
        }

        if (loadedQuestions.length === 0) {
          setLoginError('Soal untuk ujian ini belum tersedia. Hubungi Bapak/Ibu Guru.');
          return;
        }

        writeLocalJson(getExamCacheKey(examData.id), {
          exam: examData,
          questions: loadedQuestions,
          cachedAt: Date.now(),
        });
      }

      const detSessionId = `${examData.id}__${studentData.nisn}`;

      // Check if already submitted (students can always view & download results even if exam is closed)
      const subSnap = await getDoc(doc(db, 'submissions', detSessionId));
      if (subSnap.exists()) {
        const existingSub = subSnap.data() as SubmissionRecord;
        setStudent(studentData);
        setExam(examData);
        setQuestions(loadedQuestions);
        setSessionId(detSessionId);
        setSubmission(existingSub);
        setStage('result');
        persistSessionToLocalStorage({
          stage: 'result',
          student: studentData,
          exam: examData,
          questions: loadedQuestions,
          sessionId: detSessionId,
          submission: existingSub,
        });
        return;
      }

      if (examData.status !== 'active') {
        setLoginError('Sesi ujian ini belum dibuka atau sudah ditutup oleh guru.');
        return;
      }

      setStudent(studentData);
      setExam(examData);
      setQuestions(loadedQuestions);
      setSessionId(detSessionId);

      // Check existing proctor session
      const existingSessionSnap = await getDoc(doc(db, 'exam_sessions', detSessionId));
      if (existingSessionSnap.exists()) {
        const sess = existingSessionSnap.data() as ExamSessionRecord;
        const initMc = sess.mcAnswers || {};
        const initEssay = sess.essayAnswers || {};
        const initWarnings = sess.warningsCount || 0;
        const initSeconds =
          sess.remainingSeconds > 0 ? sess.remainingSeconds : examData.durationMinutes * 60;
        const nextStage: 'exam' | 'locked' = sess.status === 'locked' ? 'locked' : 'exam';

        setMcAnswers(initMc);
        setEssayAnswers(initEssay);
        setWarningsCount(initWarnings);
        setRemainingSeconds(initSeconds);
        setStage(nextStage);

        void upsertUserPresence({
          userType: 'student',
          actorId: studentData.nisn,
          displayName: studentData.nama,
          kelas: studentData.kelas,
          status: 'in_exam',
          currentView:
            nextStage === 'locked'
              ? 'Sesi Terkunci Pengawas'
              : `Melanjutkan: ${examData.title}`,
          examId: examData.id,
          examTitle: examData.title,
          teacherId: examData.teacherId,
        });
        void logAppActivity({
          category: 'proctor',
          severity: nextStage === 'locked' ? 'warning' : 'info',
          action: 'Siswa Melanjutkan Sesi Ujian',
          actorType: 'student',
          actorId: studentData.nisn,
          actorName: studentData.nama,
          actorKelas: studentData.kelas,
          targetId: detSessionId,
          targetLabel: `${examData.title} (${examData.accessCode})`,
          details: `Melanjutkan sesi (${loadedQuestions.length} soal, peringatan: ${initWarnings}x).`,
          teacherId: examData.teacherId,
        });

        persistSessionToLocalStorage({
          stage: nextStage,
          student: studentData,
          exam: examData,
          questions: loadedQuestions,
          sessionId: detSessionId,
          mcAnswers: initMc,
          essayAnswers: initEssay,
          remainingSeconds: initSeconds,
          warningsCount: initWarnings,
        });
      } else {
        const initSeconds = examData.durationMinutes * 60;
        setMcAnswers({});
        setEssayAnswers({});
        setFlaggedQuestions({});
        setWarningsCount(0);
        setViolationEvents([]);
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
          mcAnswers: {},
          essayAnswers: {},
          startedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        void upsertUserPresence({
          userType: 'student',
          actorId: studentData.nisn,
          displayName: studentData.nama,
          kelas: studentData.kelas,
          status: 'in_exam',
          currentView: `Mengerjakan: ${examData.title}`,
          examId: examData.id,
          examTitle: examData.title,
          teacherId: examData.teacherId,
        });
        void logAppActivity({
          category: 'proctor',
          severity: 'info',
          action: 'Siswa Memulai Ujian Baru',
          actorType: 'student',
          actorId: studentData.nisn,
          actorName: studentData.nama,
          actorKelas: studentData.kelas,
          targetId: detSessionId,
          targetLabel: `${examData.title} (${examData.accessCode})`,
          details: `Siswa masuk ruang ujian (${loadedQuestions.length} soal, durasi ${examData.durationMinutes} mnt).`,
          teacherId: examData.teacherId,
        });

        setStage('exam');
        persistSessionToLocalStorage({
          stage: 'exam',
          student: studentData,
          exam: examData,
          questions: loadedQuestions,
          sessionId: detSessionId,
          mcAnswers: {},
          essayAnswers: {},
          flaggedQuestions: {},
          remainingSeconds: initSeconds,
          warningsCount: 0,
          violationEvents: [],
        });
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

  const handleDownloadStudentPdf = async () => {
    if (!submission || !exam || downloadingPdf) return;
    if (submission.gradingStatus === 'needs_essay_review') {
      setPdfError(
        'Lembar hasil nilai PDF baru dapat diunduh setelah semua soal essay selesai dikoreksi oleh Bapak/Ibu Guru.'
      );
      return;
    }

    setDownloadingPdf(true);
    setPdfError(null);
    try {
      await preloadCrestImage(BOGOTA_LOGO_SRC);
      let activeQuestions = questions;
      if (activeQuestions.length === 0) {
        if (Array.isArray(exam.questions) && exam.questions.length > 0) {
          activeQuestions = sortQuestions(exam.questions);
        } else {
          const examSnap = await getDoc(doc(db, 'exams', exam.id));
          if (examSnap.exists()) {
            const freshExam = examSnap.data() as ExamRecord;
            if (Array.isArray(freshExam.questions) && freshExam.questions.length > 0) {
              activeQuestions = sortQuestions(freshExam.questions);
            }
          }
          if (activeQuestions.length === 0) {
            const qSnap = await getDocs(
              query(
                collection(db, 'exams', exam.id, 'questions'),
                orderBy('order', 'asc'),
                limit(100)
              )
            );
            activeQuestions = sortQuestions(qSnap.docs.map((d) => d.data() as QuestionRecord));
          }
        }
        if (activeQuestions.length > 0) {
          setQuestions(activeQuestions);
        }
      }
      const items =
        reviewItems.length > 0
          ? reviewItems
          : await resolveQuestionReviewItems(exam.id, activeQuestions, submission);
      if (reviewItems.length === 0 && items.length > 0) {
        setReviewItems(items);
      }
      const result = downloadStudentReportPdf(
        submission,
        exam.passingGrade,
        BOGOTA_LOGO_SRC,
        items
      );
      setPdfPreview(result);
    } catch (error) {
      console.error('Gagal membuat PDF siswa:', error);
      setPdfError('Gagal membuat dokumen PDF rapor siswa. Silakan coba lagi.');
    } finally {
      setDownloadingPdf(false);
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
                    unoptimized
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
                  unoptimized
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
              Silakan angkat tangan atau hubungi Bapak/Ibu Guru. Setelah guru membuka kunci dari Dashboard Guru, tekan tombol di bawah untuk melanjutkan ujian.
            </p>
          </div>

          {statusMessage && (
            <p className="text-xs font-medium text-amber-700">{statusMessage}</p>
          )}

          <button
            type="button"
            disabled={checkingLock}
            onClick={() => void handleCheckUnlockStatus()}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${checkingLock ? 'animate-spin' : ''}`} />
            {checkingLock ? 'Memeriksa...' : 'Periksa Status Kunci'}
          </button>
        </div>
      </section>
    );
  }

  if (stage === 'result' && submission && exam) {
    const isWaitingEssay = submission.gradingStatus === 'needs_essay_review';
    const passed = submission.finalScore >= exam.passingGrade;
    const mcItems = reviewItems.filter((item) => item.type === 'mc');
    const mcCorrectCount = mcItems.filter((item) => item.status === 'correct').length;

    return (
      <section className="max-w-4xl mx-auto px-6 py-10 space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl overflow-hidden border border-amber-200 bg-amber-50 shrink-0">
                <Image
                  src={mascotImg}
                  alt="Mascot Exambogo"
                  width={64}
                  height={64}
                  unoptimized
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {SCHOOL_NAME} · Lembar Hasil Ujian
                </p>
                <h1 className="text-2xl font-bold text-slate-900">{submission.studentName}</h1>
                <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                  NISN {submission.studentNisn} · Kelas {submission.studentKelas} · {submission.subject}
                </p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <p className="text-xs text-slate-500">
                {isWaitingEssay ? 'Nilai Sementara' : 'Nilai Akhir'}
              </p>
              <p className="text-4xl font-bold font-mono tabular-nums text-blue-700">
                {submission.finalScore}
              </p>
              <div className="inline-flex items-center gap-1.5 text-xs font-medium mt-1">
                {isWaitingEssay ? (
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
              <p className="text-xs text-slate-500 mt-0.5">
                {mcItems.length > 0
                  ? `${mcCorrectCount} benar · ${mcItems.length - mcCorrectCount} salah`
                  : 'Dinilai otomatis'}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Soal Essay</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {submission.essayMaxScore > 0
                  ? `${submission.essayScore} / ${submission.essayMaxScore}`
                  : 'Tidak ada'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {isWaitingEssay
                  ? 'Menunggu semua essay dikoreksi guru'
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

          {isWaitingEssay ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-amber-900">
                <p className="font-semibold text-sm">
                  Download PDF Hasil Ujian Terkunci Hingga Essay Dikoreksi
                </p>
                <p className="leading-relaxed">
                  Ujian ini memiliki soal essay yang sedang diperiksa oleh Bapak/Ibu Guru. Setelah semua soal essay selesai dikoreksi, tekan tombol{' '}
                  <span className="font-semibold">Perbarui Status Koreksi Essay</span> di bawah untuk membuka unduhan PDF siap cetak berisi nilai akhir, soal, serta hasil jawaban benar dan salah.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-emerald-900">
                <p className="font-semibold text-sm">
                  Lembar Nilai &amp; Pembahasan Siap Diunduh (PDF Siap Cetak A4)
                </p>
                <p className="leading-relaxed">
                  Seluruh penilaian telah selesai. Anda dapat langsung mengunduh atau mencetak lembar hasil ujian lengkap dengan daftar soal, jawaban Anda, kunci jawaban, dan status Benar/Salah.
                </p>
              </div>
            </div>
          )}

          {statusMessage && (
            <p className="text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5">
              {statusMessage}
            </p>
          )}

          {pdfError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {pdfError}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                removeLocalKey(ACTIVE_SESSION_STORAGE_KEY);
                setStage('login');
                setStudent(null);
                setExam(null);
                setSubmission(null);
                setReviewItems([]);
                setQuestions([]);
                setMcAnswers({});
                setEssayAnswers({});
                setFlaggedQuestions({});
                setNisnInput('');
                setCodeInput('');
                setPdfPreview(null);
                setStatusMessage(null);
                setPdfError(null);
              }}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Selesai &amp; Kembali
            </button>

            <div className="w-full sm:w-auto flex flex-wrap items-center gap-2.5">
              {isWaitingEssay && (
                <button
                  type="button"
                  disabled={refreshingGrade}
                  onClick={() => void handleRefreshGrade()}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-sm font-semibold hover:bg-amber-100 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshingGrade ? 'animate-spin' : ''}`} />
                  Perbarui Status Koreksi Essay
                </button>
              )}

              <button
                type="button"
                disabled={isWaitingEssay || downloadingPdf}
                onClick={() => void handleDownloadStudentPdf()}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  isWaitingEssay
                    ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                    : 'bg-blue-700 text-white hover:bg-blue-800 cursor-pointer disabled:opacity-60'
                }`}
              >
                {isWaitingEssay ? (
                  <>
                    <Lock className="w-4 h-4" />
                    PDF Menunggu Koreksi Essay
                  </>
                ) : (
                  <>
                    <Printer className="w-4 h-4" />
                    <FileDown className="w-4 h-4" />
                    {downloadingPdf ? 'Menyiapkan PDF...' : 'Unduh / Cetak PDF Nilai + Soal'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {!isWaitingEssay && reviewItems.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Rincian Soal &amp; Hasil Jawaban (Benar / Salah)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tinjauan per nomor soal yang sama dengan isi file PDF hasil ujian siap cetak.
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-600">
                Total {reviewItems.length} Soal
              </span>
            </div>

            <div className="space-y-4">
              {reviewItems.map((item) => {
                const isCorrect = item.status === 'correct';
                const isPartial = item.status === 'partial';
                const badgeStyle = isCorrect
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : isPartial
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-red-50 text-red-700 border-red-200';

                return (
                  <div
                    key={item.questionId}
                    className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-700 text-white text-xs font-bold font-mono">
                          {item.order}
                        </span>
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          {item.type === 'mc' ? 'Pilihan Ganda' : 'Essay'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono font-semibold text-slate-700">
                          Skor: {item.earnedPoints} / {item.maxPoints}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-semibold ${badgeStyle}`}
                        >
                          {isCorrect ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : isPartial ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          {item.statusLabel}
                        </span>
                      </div>
                    </div>

                    <p className="text-sm text-slate-900 font-medium whitespace-pre-wrap leading-relaxed">
                      {item.prompt}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-1">
                        <p className="font-semibold text-slate-500">Jawaban Anda</p>
                        <p
                          className={`font-medium whitespace-pre-wrap ${
                            isCorrect
                              ? 'text-emerald-700'
                              : isPartial
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {item.studentAnswerText}
                        </p>
                      </div>
                      <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-1">
                        <p className="font-semibold text-slate-500">
                          {item.type === 'mc' ? 'Kunci Jawaban Benar' : 'Pedoman / Penilaian'}
                        </p>
                        <p className="font-medium text-slate-800 whitespace-pre-wrap">
                          {item.correctAnswerText}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <PdfPreviewModal pdf={pdfPreview} onClose={() => setPdfPreview(null)} />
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

          {isSafeImageUrl(currentQ.imageUrl) && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={currentQ.imageUrl}
                alt={`Ilustrasi soal nomor ${currentIdx + 1}`}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="max-h-72 w-auto rounded-lg object-contain"
              />
            </div>
          )}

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
            Selesai &amp; Kumpulkan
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
