'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookMarked,
  BookOpen,
  CheckCircle2,
  Clock,
  Database,
  Download,
  FileDown,
  FileSpreadsheet,
  FileText,
  Lock,
  LogIn,
  MonitorCheck,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useFirebase } from './FirebaseProvider';
import { handleFirestoreError, OperationType } from '@/lib/firestoreErrors';
import {
  ActivityLogCategory,
  ActivityLogSeverity,
  AnswerKeyRecord,
  CLASS_OPTIONS,
  ExamRecord,
  ExamSessionRecord,
  ExamStatus,
  isSuperAdminEmail,
  MCOption,
  OPTION_LETTERS,
  QuestionRecord,
  QuestionType,
  SCHOOL_NAME,
  StudentRecord,
  SubmissionRecord,
  SUPER_ADMIN_EMAILS,
  TeacherApprovalStatus,
  TeacherProfile,
} from '@/lib/types';
import {
  BOGOTA_LOGO_SRC,
  computeFinalScore,
  downloadAllGradesRecapPdf,
  downloadClassAnalyticsPdf,
  downloadStudentReportPdf,
  formatTimer,
  GeneratedPdfResult,
  hashMcAnswer,
  isSafeImageUrl,
  preloadCrestImage,
  resolveQuestionReviewItems,
} from '@/lib/examUtils';
import { seedSampleSchoolData } from '@/lib/seedData';
import {
  downloadAllGradesRecapExcel,
  downloadClassAnalyticsExcel,
  downloadQuestionTemplate,
  downloadStudentTemplate,
  ImportRowError,
  parseQuestionsFile,
  parseStudentsFile,
} from '@/lib/spreadsheetImport';
import { logAppActivity, upsertUserPresence } from '@/lib/activityLogger';
import { PdfPreviewModal } from './PdfPreviewModal';
import { SuperadminMonitoringPanel } from './SuperadminMonitoringPanel';
import { TeacherManualBook } from './TeacherManualBook';

type TeacherTab =
  | 'monitor'
  | 'exams'
  | 'students'
  | 'grades'
  | 'analytics'
  | 'approvals'
  | 'system_monitor'
  | 'manual';

interface TeacherDashboardProps {
  onQuickTestStudent?: (nisn: string, accessCode: string) => void;
}

function sortQuestions(list: QuestionRecord[]): QuestionRecord[] {
  return list.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function sanitizeQuestionForFirestore(
  q: QuestionRecord,
  fallbackTeacherId: string
): QuestionRecord {
  return {
    id: q.id,
    examId: q.examId,
    order: Number(q.order) || 1,
    type: q.type === 'essay' ? 'essay' : 'mc',
    prompt: (q.prompt || '').trim().slice(0, 2000),
    imageUrl: typeof q.imageUrl === 'string' ? q.imageUrl.trim().slice(0, 500) : '',
    options: Array.isArray(q.options) ? q.options.map((o) => String(o ?? '')) : [],
    points: Math.min(100, Math.max(1, Number(q.points) || 10)),
    answerHash: typeof q.answerHash === 'string' ? q.answerHash : '',
    rubric:
      q.type === 'essay' && typeof q.rubric === 'string'
        ? q.rubric.trim().slice(0, 500)
        : '',
    teacherId: q.teacherId || fallbackTeacherId,
    createdAt: q.createdAt ?? Timestamp.now(),
  };
}

function mergeQuestionLists(
  embedded: QuestionRecord[],
  subcollection: QuestionRecord[],
  fallbackTeacherId: string
): QuestionRecord[] {
  const byId = new Map<string, QuestionRecord>();
  for (const q of subcollection) {
    if (q?.id) {
      byId.set(q.id, sanitizeQuestionForFirestore(q, fallbackTeacherId));
    }
  }
  for (const q of embedded) {
    if (q?.id) {
      byId.set(q.id, sanitizeQuestionForFirestore(q, fallbackTeacherId));
    }
  }
  return sortQuestions(Array.from(byId.values()));
}

export function TeacherDashboard({ onQuickTestStudent }: TeacherDashboardProps) {
  const {
    user,
    teacherProfile,
    isAdmin,
    authReady,
    authLoading,
    authError,
    authNotice,
    signInTeacherWithGoogle,
    updateTeacherClass,
    updateOwnProfile,
  } = useFirebase();

  const [activeTab, setActiveTab] = useState<TeacherTab>('monitor');
  const [dashboardKelasFilter, setDashboardKelasFilter] = useState<string>('all');
  const [savingTeacherKelas, setSavingTeacherKelas] = useState(false);
  const [teacherKelasSaved, setTeacherKelasSaved] = useState(false);

  const [exams, setExams] = useState<ExamRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [sessions, setSessions] = useState<ExamSessionRecord[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [teachersList, setTeachersList] = useState<TeacherProfile[]>([]);

  const [refreshingData, setRefreshingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = useState<GeneratedPdfResult | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [analyticsExportNotice, setAnalyticsExportNotice] = useState<string | null>(null);
  const [gradeExportNotice, setGradeExportNotice] = useState<string | null>(null);

  // Selected Exam for Question Bank editing
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [examQuestions, setExamQuestions] = useState<QuestionRecord[]>([]);
  const [answerKeys, setAnswerKeys] = useState<Record<string, MCOption>>({});
  const [loadingQuestions, setLoadingQuestions] = useState(false);

  // Create Exam Form
  const [newExamTitle, setNewExamTitle] = useState('');
  const [newExamSubject, setNewExamSubject] = useState('');
  const [newExamKelas, setNewExamKelas] = useState('1.1');
  const [newExamCode, setNewExamCode] = useState('');
  const [newExamDuration, setNewExamDuration] = useState(45);
  const [newExamKkm, setNewExamKkm] = useState(75);
  const [newExamMaxWarnings, setNewExamMaxWarnings] = useState(3);
  const [creatingExam, setCreatingExam] = useState(false);

  // Add Question Form
  const [qType, setQType] = useState<QuestionType>('mc');
  const [qPrompt, setQPrompt] = useState('');
  const [qImageUrl, setQImageUrl] = useState('');
  const [qOptA, setQOptA] = useState('');
  const [qOptB, setQOptB] = useState('');
  const [qOptC, setQOptC] = useState('');
  const [qOptD, setQOptD] = useState('');
  const [qCorrect, setQCorrect] = useState<MCOption>('A');
  const [qPoints, setQPoints] = useState(20);
  const [qRubric, setQRubric] = useState('');
  const [questionError, setQuestionError] = useState<string | null>(null);
  const [savingQuestion, setSavingQuestion] = useState(false);

  // Add Student Form
  const [stuNisn, setStuNisn] = useState('');
  const [stuNama, setStuNama] = useState('');
  const [stuKelas, setStuKelas] = useState('1.1');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentError, setStudentError] = useState<string | null>(null);
  const [studentSuccess, setStudentSuccess] = useState<string | null>(null);
  const [savingStudent, setSavingStudent] = useState(false);

  // Teacher Register Class Selection
  const [registerKelas, setRegisterKelas] = useState('1.1');

  // Grading Filter & Essay Modal
  const [gradeFilterExamId, setGradeFilterExamId] = useState<string>('all');
  const [gradingSubmission, setGradingSubmission] = useState<SubmissionRecord | null>(null);
  const [gradingQuestions, setGradingQuestions] = useState<QuestionRecord[]>([]);
  const [essayScoreDraft, setEssayScoreDraft] = useState<Record<string, number>>({});
  const [savingGrade, setSavingGrade] = useState(false);

  // Analytics Filter
  const [analyticsExamId, setAnalyticsExamId] = useState<string>('');

  // Teacher Approval Action Busy UID
  const [busyTeacherUid, setBusyTeacherUid] = useState<string | null>(null);

  // Edit Profil Modal (Self & Superadmin All Users)
  const [editingProfileTarget, setEditingProfileTarget] = useState<TeacherProfile | null>(null);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [profileSchoolDraft, setProfileSchoolDraft] = useState('');
  const [profileKelasDraft, setProfileKelasDraft] = useState('');
  const [profileStatusDraft, setProfileStatusDraft] = useState<TeacherApprovalStatus>('approved');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // Edit Student Modal
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [editStudentName, setEditStudentName] = useState('');
  const [editStudentKelas, setEditStudentKelas] = useState('1.1');
  const [editStudentError, setEditStudentError] = useState<string | null>(null);
  const [savingEditStudent, setSavingEditStudent] = useState(false);

  // Bulk Upload CSV / Excel (Students & Questions)
  const [importingStudents, setImportingStudents] = useState(false);
  const [studentImportFeedback, setStudentImportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    rowErrors?: ImportRowError[];
  } | null>(null);

  const [importingQuestions, setImportingQuestions] = useState(false);
  const [questionImportFeedback, setQuestionImportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    rowErrors?: ImportRowError[];
  } | null>(null);

  // Delete Confirmation Modal (Sesi Ujian & Database Nilai)
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'exam'; exam: ExamRecord }
    | { kind: 'submission'; submission: SubmissionRecord }
    | { kind: 'all_submissions'; items: SubmissionRecord[]; label: string }
    | null
  >(null);
  const [deletingItem, setDeletingItem] = useState(false);

  const lastPresencePingRef = useRef<{ at: number; view: string }>({ at: 0, view: '' });

  const uid = user?.uid;
  const isVerified = Boolean(user?.emailVerified);
  const isApprovedTeacher = Boolean(
    teacherProfile?.uid &&
      (isAdmin || teacherProfile.approvalStatus === 'approved')
  );

  const recordTeacherLog = useCallback(
    (params: {
      category: ActivityLogCategory;
      severity?: ActivityLogSeverity;
      action: string;
      targetId?: string;
      targetLabel?: string;
      details?: string;
    }) => {
      if (!user) return;
      void logAppActivity({
        category: params.category,
        severity: params.severity || 'info',
        action: params.action,
        actorType: isAdmin ? 'superadmin' : 'teacher',
        actorId: user.uid,
        actorName: teacherProfile?.displayName || user.displayName || 'Guru SD BOPKRI',
        actorEmail: user.email || '',
        actorKelas: teacherProfile?.kelas || '',
        targetId: params.targetId || '',
        targetLabel: params.targetLabel || '',
        details: params.details || '',
        teacherId: user.uid,
      });
    },
    [user, isAdmin, teacherProfile]
  );

  useEffect(() => {
    preloadCrestImage(BOGOTA_LOGO_SRC);
  }, []);

  // Presence heartbeat untuk Guru & Superadmin terverifikasi (hemat kuota: tiap 2 menit saat tab aktif)
  useEffect(() => {
    if (!authReady || !uid || !isVerified || !isApprovedTeacher) return;

    const tabLabelMap: Record<TeacherTab, string> = {
      monitor: 'Monitor Pengawas',
      exams: 'Ujian & Bank Soal',
      students: 'Daftar NISN Siswa',
      grades: 'Koreksi & Nilai',
      analytics: 'Analitik & PDF',
      approvals: 'Kelola User & Profil',
      system_monitor: 'Pantau User Online & Log',
      manual: 'Manual Book',
    };
    const currentView = `Dashboard ${isAdmin ? 'Superadmin' : 'Guru'} · ${tabLabelMap[activeTab]}`;
    const displayName = teacherProfile?.displayName || user?.displayName || 'Guru SD BOPKRI';
    const userEmail = user?.email || '';
    const userKelas = teacherProfile?.kelas || '';

    const pushPresence = (force: boolean) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      const elapsed = now - lastPresencePingRef.current.at;
      const viewChanged = lastPresencePingRef.current.view !== currentView;
      if (!force && lastPresencePingRef.current.at > 0 && elapsed < 25000 && !viewChanged) {
        return;
      }
      if (!force && viewChanged && elapsed < 12000 && lastPresencePingRef.current.at > 0) {
        return;
      }
      lastPresencePingRef.current = { at: now, view: currentView };
      void upsertUserPresence({
        userType: isAdmin ? 'superadmin' : 'teacher',
        actorId: uid,
        displayName,
        email: userEmail,
        kelas: userKelas,
        status: 'online',
        currentView,
        teacherId: uid,
      });
    };

    pushPresence(lastPresencePingRef.current.at === 0);

    const intervalId = window.setInterval(() => {
      pushPresence(true);
    }, 120000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        pushPresence(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    authReady,
    uid,
    isVerified,
    isApprovedTeacher,
    isAdmin,
    activeTab,
    teacherProfile?.displayName,
    teacherProfile?.kelas,
    user?.displayName,
    user?.email,
  ]);

  // Client-side data fetch (strictly scoped per user UID; getDocs only, zero onSnapshot)
  const fetchDashboardData = useCallback(async () => {
    if (!authReady || !uid || !isVerified || !isApprovedTeacher) return;

    const examsQ = query(collection(db, 'exams'), where('teacherId', '==', uid), limit(100));
    const studentsQ = query(collection(db, 'students'), where('teacherId', '==', uid), limit(200));
    const sessionsQ = query(
      collection(db, 'exam_sessions'),
      where('teacherId', '==', uid),
      limit(150)
    );
    const submissionsQ = query(
      collection(db, 'submissions'),
      where('teacherId', '==', uid),
      limit(200)
    );

    try {
      const [examsSnap, studentsSnap, sessionsSnap, submissionsSnap] = await Promise.all([
        getDocs(examsQ),
        getDocs(studentsQ),
        getDocs(sessionsQ),
        getDocs(submissionsQ),
      ]);

      const examsList = examsSnap.docs.map((d) => d.data() as ExamRecord);
      setExams(examsList);
      setSelectedExamId((prev) =>
        examsList.some((e) => e.id === prev) ? prev : examsList[0]?.id || ''
      );
      setAnalyticsExamId((prev) =>
        examsList.some((e) => e.id === prev) ? prev : examsList[0]?.id || ''
      );

      setStudents(studentsSnap.docs.map((d) => d.data() as StudentRecord));
      setSessions(sessionsSnap.docs.map((d) => d.data() as ExamSessionRecord));
      setSubmissions(submissionsSnap.docs.map((d) => d.data() as SubmissionRecord));

      if (isAdmin) {
        const teachersSnap = await getDocs(query(collection(db, 'teachers'), limit(100)));
        setTeachersList(teachersSnap.docs.map((d) => d.data() as TeacherProfile));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'teacher_dashboard');
    }
  }, [authReady, uid, isVerified, isAdmin, isApprovedTeacher]);

  const fetchAuthoritativeExamQuestions = useCallback(
    async (
      examId: string,
      ownerUid: string
    ): Promise<{ questions: QuestionRecord[]; embeddedCount: number }> => {
      const [examSnap, qSnap] = await Promise.all([
        getDoc(doc(db, 'exams', examId)),
        getDocs(
          query(
            collection(db, 'exams', examId, 'questions'),
            where('teacherId', '==', ownerUid),
            limit(100)
          )
        ),
      ]);

      const freshExam = examSnap.exists() ? (examSnap.data() as ExamRecord) : null;
      const embedded = Array.isArray(freshExam?.questions) ? freshExam.questions : [];
      const subDocs = qSnap.docs.map((d) => d.data() as QuestionRecord);
      const merged = mergeQuestionLists(embedded, subDocs, ownerUid);

      return { questions: merged, embeddedCount: embedded.length };
    },
    []
  );

  const loadSelectedExamDetails = useCallback(
    async (examId: string, isCancelled?: () => boolean) => {
      if (!authReady || !uid || !isVerified || !isApprovedTeacher || !examId) {
        return;
      }

      setLoadingQuestions(true);
      try {
        const { questions: mergedQ, embeddedCount } = await fetchAuthoritativeExamQuestions(
          examId,
          uid
        );

        // Self-heal if subcollection contains recovered questions missing from embedded array
        if (mergedQ.length > embeddedCount) {
          try {
            await updateDoc(doc(db, 'exams', examId), {
              questionCount: mergedQ.length,
              questions: mergedQ,
              updatedAt: serverTimestamp(),
            });
            setExams((prev) =>
              prev.map((ex) =>
                ex.id === examId
                  ? { ...ex, questionCount: mergedQ.length, questions: mergedQ }
                  : ex
              )
            );
          } catch {
            // Non-fatal sync error; state still displays merged questions
          }
        }

        const keyMap: Record<string, MCOption> = {};
        try {
          const kSnap = await getDocs(
            query(
              collection(db, 'exams', examId, 'answer_keys'),
              where('teacherId', '==', uid),
              limit(100)
            )
          );
          for (const docSnap of kSnap.docs) {
            const data = docSnap.data() as AnswerKeyRecord;
            if (data.correctOption) {
              keyMap[data.questionId] = data.correctOption;
            }
          }
        } catch (keyErr) {
          console.warn('Gagal memuat kunci jawaban ujian:', keyErr);
        }

        if (!isCancelled?.()) {
          setExamQuestions(mergedQ);
          setAnswerKeys(keyMap);
        }
      } catch (error) {
        if (!isCancelled?.()) {
          setQuestionError('Gagal memuat daftar soal ujian. Coba klik Segarkan Data.');
          console.error(`Gagal memuat soal exams/${examId}:`, error);
        }
      } finally {
        if (!isCancelled?.()) {
          setLoadingQuestions(false);
        }
      }
    },
    [authReady, uid, isVerified, isApprovedTeacher, fetchAuthoritativeExamQuestions]
  );

  const handleManualRefresh = async () => {
    setRefreshingData(true);
    try {
      await fetchDashboardData();
      if (selectedExamId) {
        await loadSelectedExamDetails(selectedExamId);
      }
    } finally {
      setRefreshingData(false);
    }
  };

  useEffect(() => {
    if (!authReady || !uid || !isVerified || !isApprovedTeacher) return;
    const timer = window.setTimeout(() => {
      void fetchDashboardData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authReady, uid, isVerified, isApprovedTeacher, fetchDashboardData]);

  // Load questions & answer keys whenever selectedExamId changes
  useEffect(() => {
    if (!authReady || !uid || !isVerified || !isApprovedTeacher || !selectedExamId) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadSelectedExamDetails(selectedExamId, () => cancelled);
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authReady, uid, isVerified, isApprovedTeacher, selectedExamId, loadSelectedExamDetails]);

  const handleSeedSample = async () => {
    if (!user || !isAdmin || seeding) return;
    setSeeding(true);
    setSeedMessage(null);
    try {
      const preferredKelas =
        dashboardKelasFilter !== 'all'
          ? dashboardKelasFilter
          : teacherProfile?.kelas || '1.1';
      const res = await seedSampleSchoolData(
        user.uid,
        teacherProfile?.displayName || user.displayName || 'Guru SD BOPKRI',
        preferredKelas
      );
      setSelectedExamId(res.examId);
      setAnalyticsExamId(res.examId);
      await fetchDashboardData();
      await loadSelectedExamDetails(res.examId);
      setSeedMessage(
        `Berhasil memuat data contoh akun Anda (Kelas ${preferredKelas}): Ujian Matematika (${res.accessCode}) & 3 NISN siswa (${res.sampleNisns.join(', ')}).`
      );
      recordTeacherLog({
        category: 'system',
        action: 'Muat Data Contoh Akun',
        targetId: res.examId,
        targetLabel: res.accessCode,
        details: `Memuat data contoh kelas ${preferredKelas} dengan ${res.sampleNisns.length} siswa sampel.`,
      });
    } finally {
      setSeeding(false);
    }
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cleanCode = newExamCode.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '');
    if (newExamTitle.trim().length < 3 || cleanCode.length < 4) return;

    setCreatingExam(true);
    const examId = `exam_${Date.now()}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'exams', examId), {
        id: examId,
        title: newExamTitle.trim().slice(0, 140),
        subject: newExamSubject.trim().slice(0, 60) || 'Umum',
        kelas: newExamKelas.trim().slice(0, 20) || '1.1',
        accessCode: cleanCode,
        durationMinutes: Math.min(240, Math.max(5, Number(newExamDuration) || 30)),
        passingGrade: Math.min(100, Math.max(0, Number(newExamKkm) || 70)),
        maxWarnings: Math.min(10, Math.max(1, Number(newExamMaxWarnings) || 3)),
        status: 'active' as ExamStatus,
        questionCount: 0,
        questions: [],
        teacherId: user.uid,
        teacherName: (teacherProfile?.displayName || user.displayName || 'Guru').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'exam_codes', cleanCode), {
        accessCode: cleanCode,
        examId,
        status: 'active',
        teacherId: user.uid,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setExamQuestions([]);
      setAnswerKeys({});
      setSelectedExamId(examId);
      recordTeacherLog({
        category: 'exam',
        action: 'Buat Sesi Ujian Baru',
        targetId: examId,
        targetLabel: `${newExamTitle.trim().slice(0, 80)} (${cleanCode})`,
        details: `Mapel ${newExamSubject.trim() || 'Umum'} · Kelas ${newExamKelas.trim() || '1.1'} · Durasi ${Math.min(240, Math.max(5, Number(newExamDuration) || 30))} mnt.`,
      });
      setNewExamTitle('');
      setNewExamSubject('');
      setNewExamCode('');
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `exams/${examId}`);
    } finally {
      setCreatingExam(false);
    }
  };

  const handleToggleExamStatus = async (exam: ExamRecord, nextStatus: ExamStatus) => {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'exams', exam.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'exam_codes', exam.accessCode), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      recordTeacherLog({
        category: 'exam',
        action:
          nextStatus === 'active'
            ? 'Aktifkan Sesi Ujian'
            : nextStatus === 'closed'
              ? 'Tutup Sesi Ujian'
              : 'Kembalikan Ujian ke Draft',
        targetId: exam.id,
        targetLabel: `${exam.title} (${exam.accessCode})`,
        details: `Status sesi berubah menjadi "${nextStatus}".`,
      });
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `exams/${exam.id}`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingItem) return;
    setDeletingItem(true);

    try {
      if (deleteTarget.kind === 'exam') {
        const exam = deleteTarget.exam;
        const examOwnerUid = exam.teacherId || uid || '';
        const [qSnap, kSnap, codeSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'exams', exam.id, 'questions'),
              where('teacherId', '==', examOwnerUid),
              limit(200)
            )
          ),
          getDocs(
            query(
              collection(db, 'exams', exam.id, 'answer_keys'),
              where('teacherId', '==', examOwnerUid),
              limit(200)
            )
          ),
          getDoc(doc(db, 'exam_codes', exam.accessCode)),
        ]);

        const subRefs = [...qSnap.docs.map((d) => d.ref), ...kSnap.docs.map((d) => d.ref)];
        const CHUNK_SIZE = 400;
        for (let i = 0; i < subRefs.length; i += CHUNK_SIZE) {
          const batch = writeBatch(db);
          for (const ref of subRefs.slice(i, i + CHUNK_SIZE)) {
            batch.delete(ref);
          }
          await batch.commit();
        }

        const parentBatch = writeBatch(db);
        parentBatch.delete(doc(db, 'exams', exam.id));
        if (codeSnap.exists()) {
          parentBatch.delete(doc(db, 'exam_codes', exam.accessCode));
        }
        await parentBatch.commit();

        if (selectedExamId === exam.id) {
          setSelectedExamId('');
          setExamQuestions([]);
          setAnswerKeys({});
        }
        setDeleteTarget(null);
        setSeedMessage(`Sesi ujian "${exam.title}" beserta bank soalnya berhasil dihapus.`);
        recordTeacherLog({
          category: 'exam',
          severity: 'warning',
          action: 'Hapus Sesi Ujian & Bank Soal',
          targetId: exam.id,
          targetLabel: `${exam.title} (${exam.accessCode})`,
          details: `Menghapus sesi ujian kelas ${exam.kelas} beserta seluruh soal dan kunci jawaban terkait.`,
        });
        await fetchDashboardData();
        return;
      }

      if (deleteTarget.kind === 'submission') {
        const sub = deleteTarget.submission;
        const batch = writeBatch(db);
        batch.delete(doc(db, 'submissions', sub.submissionId));
        if (sessions.some((s) => s.sessionId === sub.submissionId)) {
          batch.delete(doc(db, 'exam_sessions', sub.submissionId));
        }
        await batch.commit();

        setDeleteTarget(null);
        setSeedMessage(`Nilai ujian "${sub.studentName}" (${sub.examTitle}) berhasil dihapus.`);
        recordTeacherLog({
          category: 'grade',
          severity: 'warning',
          action: 'Hapus Nilai Siswa',
          targetId: sub.submissionId,
          targetLabel: `${sub.studentName} · ${sub.examTitle}`,
          details: `Menghapus rekaman nilai siswa NISN ${sub.studentNisn} (skor ${sub.finalScore}).`,
        });
        await fetchDashboardData();
        return;
      }

      if (deleteTarget.kind === 'all_submissions') {
        const items = deleteTarget.items;
        const sessionIds = new Set(sessions.map((s) => s.sessionId));
        const CHUNK_SIZE = 200;
        for (let i = 0; i < items.length; i += CHUNK_SIZE) {
          const chunk = items.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const sub of chunk) {
            batch.delete(doc(db, 'submissions', sub.submissionId));
            if (sessionIds.has(sub.submissionId)) {
              batch.delete(doc(db, 'exam_sessions', sub.submissionId));
            }
          }
          await batch.commit();
        }

        setDeleteTarget(null);
        setSeedMessage(`${items.length} data nilai berhasil dihapus.`);
        recordTeacherLog({
          category: 'grade',
          severity: 'critical',
          action: 'Hapus Massal Database Nilai',
          targetId: deleteTarget.label,
          targetLabel: deleteTarget.label,
          details: `Menghapus ${items.length} baris nilai siswa sekaligus.`,
        });
        await fetchDashboardData();
      }
    } catch (error) {
      const targetPath =
        deleteTarget.kind === 'exam'
          ? `exams/${deleteTarget.exam.id}`
          : deleteTarget.kind === 'submission'
            ? `submissions/${deleteTarget.submission.submissionId}`
            : 'submissions';
      handleFirestoreError(error, OperationType.DELETE, targetPath);
    } finally {
      setDeletingItem(false);
    }
  };

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedExamId || qPrompt.trim().length < 3) return;

    const cleanImageUrl = qImageUrl.trim().slice(0, 500);
    if (cleanImageUrl && !isSafeImageUrl(cleanImageUrl)) {
      setQuestionError('URL gambar harus diawali https:// atau path relatif / (maksimal 500 karakter).');
      return;
    }

    setQuestionError(null);
    setSavingQuestion(true);
    const qId = `q_${Date.now()}`;

    try {
      const targetExam = exams.find((ex) => ex.id === selectedExamId);
      const ownerId = targetExam?.teacherId || user.uid;

      const { questions: currentQuestions } = await fetchAuthoritativeExamQuestions(
        selectedExamId,
        ownerId
      );
      if (currentQuestions.length >= 100) {
        setQuestionError('Maksimal 100 soal per sesi ujian.');
        return;
      }

      const order = currentQuestions.length + 1;

      const options =
        qType === 'mc'
          ? [
              qOptA.trim() || 'Pilihan A',
              qOptB.trim() || 'Pilihan B',
              qOptC.trim() || 'Pilihan C',
              qOptD.trim() || 'Pilihan D',
            ]
          : [];
      const answerHash =
        qType === 'mc' ? await hashMcAnswer(selectedExamId, qId, qCorrect) : '';

      const newEmbeddedQuestion = sanitizeQuestionForFirestore(
        {
          id: qId,
          examId: selectedExamId,
          order,
          type: qType,
          prompt: qPrompt.trim().slice(0, 2000),
          imageUrl: cleanImageUrl,
          options,
          points: Math.min(100, Math.max(1, Number(qPoints) || 10)),
          answerHash,
          rubric: qType === 'essay' ? qRubric.trim().slice(0, 500) : '',
          teacherId: ownerId,
          createdAt: Timestamp.now(),
        },
        ownerId
      );

      const nextEmbeddedQuestions = [...currentQuestions, newEmbeddedQuestion];

      const batch = writeBatch(db);
      batch.set(doc(db, 'exams', selectedExamId, 'questions', qId), {
        ...newEmbeddedQuestion,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'exams', selectedExamId, 'answer_keys', qId), {
        questionId: qId,
        examId: selectedExamId,
        correctOption: qType === 'mc' ? qCorrect : '',
        teacherId: ownerId,
      });
      batch.update(doc(db, 'exams', selectedExamId), {
        questionCount: nextEmbeddedQuestions.length,
        questions: nextEmbeddedQuestions,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setExamQuestions(nextEmbeddedQuestions);
      setExams((prev) =>
        prev.map((ex) =>
          ex.id === selectedExamId
            ? {
                ...ex,
                questionCount: nextEmbeddedQuestions.length,
                questions: nextEmbeddedQuestions,
              }
            : ex
        )
      );
      if (qType === 'mc') {
        setAnswerKeys((prev) => ({ ...prev, [qId]: qCorrect }));
      }

      recordTeacherLog({
        category: 'exam',
        action: 'Tambah Soal Ujian',
        targetId: selectedExamId,
        targetLabel: `${targetExam?.title || selectedExamId} · No. ${order}`,
        details: `Tipe ${qType === 'mc' ? 'Pilihan Ganda' : 'Essay'} · Bobot ${newEmbeddedQuestion.points} poin.`,
      });
      setQPrompt('');
      setQImageUrl('');
      setQOptA('');
      setQOptB('');
      setQOptC('');
      setQOptD('');
      setQRubric('');
    } catch (error) {
      setQuestionError('Gagal menyimpan soal ke database. Silakan coba lagi.');
      handleFirestoreError(error, OperationType.CREATE, `exams/${selectedExamId}/questions/${qId}`);
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleDeleteQuestion = async (q: QuestionRecord) => {
    try {
      const ownerId = q.teacherId || user?.uid || '';
      const { questions: currentQuestions } = await fetchAuthoritativeExamQuestions(
        q.examId,
        ownerId
      );
      const nextEmbeddedQuestions = currentQuestions
        .filter((item) => item.id !== q.id)
        .map((item, idx) =>
          sanitizeQuestionForFirestore({ ...item, order: idx + 1 }, ownerId)
        );

      const batch = writeBatch(db);
      batch.delete(doc(db, 'exams', q.examId, 'questions', q.id));
      batch.delete(doc(db, 'exams', q.examId, 'answer_keys', q.id));
      batch.update(doc(db, 'exams', q.examId), {
        questionCount: nextEmbeddedQuestions.length,
        questions: nextEmbeddedQuestions,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setExamQuestions(nextEmbeddedQuestions);
      setExams((prev) =>
        prev.map((ex) =>
          ex.id === q.examId
            ? {
                ...ex,
                questionCount: nextEmbeddedQuestions.length,
                questions: nextEmbeddedQuestions,
              }
            : ex
        )
      );
      setAnswerKeys((prev) => {
        const copy = { ...prev };
        delete copy[q.id];
        return copy;
      });
      recordTeacherLog({
        category: 'exam',
        severity: 'warning',
        action: 'Hapus Soal Ujian',
        targetId: q.examId,
        targetLabel: `Soal No. ${q.order} (${q.id})`,
        details: `Menghapus soal dari bank soal ujian; sisa soal sekarang ${nextEmbeddedQuestions.length}.`,
      });
    } catch (error) {
      setQuestionError('Gagal menghapus soal. Silakan coba lagi.');
      handleFirestoreError(error, OperationType.DELETE, `exams/${q.examId}/questions/${q.id}`);
    }
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setStudentError('Sesi login guru belum siap. Silakan muat ulang halaman.');
      return;
    }

    const cleanNisn = stuNisn.trim().replace(/[^0-9]/g, '');
    const cleanNama = stuNama.trim().slice(0, 100);
    const cleanKelas = stuKelas.trim().slice(0, 20) || '1.1';

    if (!/^[0-9]{8,20}$/.test(cleanNisn)) {
      setStudentError('NISN wajib berupa 8–20 digit angka tanpa spasi.');
      setStudentSuccess(null);
      return;
    }
    if (cleanNama.length < 2) {
      setStudentError('Nama lengkap siswa minimal 2 karakter.');
      setStudentSuccess(null);
      return;
    }

    setStudentError(null);
    setStudentSuccess(null);
    setSavingStudent(true);
    try {
      const localMatch = students.find((s) => s.nisn === cleanNisn);
      if (localMatch) {
        await updateDoc(doc(db, 'students', cleanNisn), {
          nama: cleanNama,
          kelas: cleanKelas,
          active: true,
          updatedAt: serverTimestamp(),
        });
        setStudents((prev) =>
          prev.map((s) =>
            s.nisn === cleanNisn
              ? { ...s, nama: cleanNama, kelas: cleanKelas, active: true }
              : s
          )
        );
        setStuNisn('');
        setStuNama('');
        setStudentSuccess(`Data siswa "${cleanNama}" (${cleanNisn}) berhasil diperbarui.`);
        recordTeacherLog({
          category: 'student',
          action: 'Perbarui Data Siswa',
          targetId: cleanNisn,
          targetLabel: `${cleanNama} (${cleanNisn})`,
          details: `Memperbarui data siswa pada kelas ${cleanKelas}.`,
        });
        await fetchDashboardData();
        return;
      }

      let existingSnap = null;
      try {
        existingSnap = await getDoc(doc(db, 'students', cleanNisn));
      } catch (readErr) {
        const readMsg = readErr instanceof Error ? readErr.message : String(readErr);
        if (readMsg.includes('permission') || readMsg.includes('PERMISSION_DENIED')) {
          setStudentError(
            `NISN ${cleanNisn} sudah terdaftar oleh akun guru lain. Gunakan NISN yang berbeda.`
          );
          return;
        }
        throw readErr;
      }

      if (existingSnap.exists()) {
        const ownerId = existingSnap.data()?.teacherId;
        if (ownerId && ownerId !== user.uid && !isAdmin) {
          setStudentError(
            `NISN ${cleanNisn} sudah terdaftar oleh akun guru lain. Gunakan NISN yang berbeda.`
          );
          return;
        }
        await updateDoc(doc(db, 'students', cleanNisn), {
          nama: cleanNama,
          kelas: cleanKelas,
          active: true,
          updatedAt: serverTimestamp(),
        });
        setStudentSuccess(`Data siswa "${cleanNama}" (${cleanNisn}) berhasil diperbarui.`);
        recordTeacherLog({
          category: 'student',
          action: 'Perbarui Data Siswa',
          targetId: cleanNisn,
          targetLabel: `${cleanNama} (${cleanNisn})`,
          details: `Memperbarui data siswa pada kelas ${cleanKelas}.`,
        });
      } else {
        await setDoc(doc(db, 'students', cleanNisn), {
          nisn: cleanNisn,
          nama: cleanNama,
          kelas: cleanKelas,
          active: true,
          teacherId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setStudents((prev) => [
          ...prev,
          {
            nisn: cleanNisn,
            nama: cleanNama,
            kelas: cleanKelas,
            active: true,
            teacherId: user.uid,
          },
        ]);
        setStudentSuccess(`Data siswa "${cleanNama}" (${cleanNisn}) berhasil disimpan.`);
        recordTeacherLog({
          category: 'student',
          action: 'Tambah Data Siswa',
          targetId: cleanNisn,
          targetLabel: `${cleanNama} (${cleanNisn})`,
          details: `Menambahkan siswa baru untuk kelas ${cleanKelas}.`,
        });
      }

      setStuNisn('');
      setStuNama('');
      await fetchDashboardData();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
        setStudentError(
          'Gagal menyimpan: NISN sudah dimiliki akun guru lain atau akun belum terverifikasi sebagai guru aktif.'
        );
      } else {
        setStudentError('Gagal menyimpan data siswa ke database. Silakan coba lagi.');
      }
      console.error(`Gagal menyimpan students/${cleanNisn}:`, error);
    } finally {
      setSavingStudent(false);
    }
  };

  const handleToggleStudentActive = async (stu: StudentRecord) => {
    try {
      await updateDoc(doc(db, 'students', stu.nisn), {
        active: !stu.active,
        updatedAt: serverTimestamp(),
      });
      recordTeacherLog({
        category: 'student',
        action: stu.active ? 'Nonaktifkan Akun Siswa' : 'Aktifkan Akun Siswa',
        targetId: stu.nisn,
        targetLabel: `${stu.nama} (${stu.nisn})`,
        details: `Status keaktifan siswa diubah menjadi ${!stu.active ? 'Aktif' : 'Nonaktif'}.`,
      });
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `students/${stu.nisn}`);
    }
  };

  const handleDeleteStudent = async (nisn: string) => {
    try {
      const targetStu = students.find((s) => s.nisn === nisn);
      await deleteDoc(doc(db, 'students', nisn));
      recordTeacherLog({
        category: 'student',
        severity: 'warning',
        action: 'Hapus Data Siswa',
        targetId: nisn,
        targetLabel: targetStu ? `${targetStu.nama} (${nisn})` : nisn,
        details: `Menghapus siswa dari daftar NISN kelas ${targetStu?.kelas || '-'}.`,
      });
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `students/${nisn}`);
    }
  };

  const handleUploadStudentsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;

    setImportingStudents(true);
    setStudentImportFeedback(null);
    try {
      const fallbackKelas =
        dashboardKelasFilter !== 'all'
          ? dashboardKelasFilter
          : stuKelas || teacherProfile?.kelas || '1.1';
      const parsed = await parseStudentsFile(file, fallbackKelas);

      if (parsed.rows.length === 0) {
        setStudentImportFeedback({
          type: 'error',
          message: 'Tidak ada baris data siswa valid yang dapat diimpor dari file tersebut.',
          rowErrors: parsed.errors.slice(0, 8),
        });
        return;
      }

      const ownStudentsMap = new Map(students.map((s) => [s.nisn, s]));
      const conflictErrors: ImportRowError[] = [...parsed.errors];
      const operations: Array<{
        type: 'create' | 'update';
        row: (typeof parsed.rows)[number];
      }> = [];

      const unknownRows = parsed.rows.filter((r) => !ownStudentsMap.has(r.nisn));
      const existingChecks = await Promise.all(
        unknownRows.map(async (row) => {
          try {
            const snap = await getDoc(doc(db, 'students', row.nisn));
            return { row, snap, conflict: false };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const isPerm = msg.includes('permission') || msg.includes('PERMISSION_DENIED');
            return { row, snap: null, conflict: isPerm };
          }
        })
      );
      const remoteCheckMap = new Map(existingChecks.map((item) => [item.row.nisn, item]));

      for (const row of parsed.rows) {
        if (ownStudentsMap.has(row.nisn)) {
          operations.push({ type: 'update', row });
          continue;
        }
        const remoteCheck = remoteCheckMap.get(row.nisn);
        if (remoteCheck?.conflict) {
          conflictErrors.push({
            rowNumber: row.rowNumber,
            message: `NISN ${row.nisn} (${row.nama}) sudah terdaftar oleh akun guru lain.`,
          });
          continue;
        }
        const remoteSnap = remoteCheck?.snap;
        if (remoteSnap && remoteSnap.exists()) {
          const ownerId = remoteSnap.data()?.teacherId;
          if (ownerId && ownerId !== user.uid && !isAdmin) {
            conflictErrors.push({
              rowNumber: row.rowNumber,
              message: `NISN ${row.nisn} (${row.nama}) sudah terdaftar oleh akun guru lain.`,
            });
            continue;
          }
          operations.push({ type: 'update', row });
        } else {
          operations.push({ type: 'create', row });
        }
      }

      if (operations.length === 0) {
        setStudentImportFeedback({
          type: 'error',
          message: 'Semua baris siswa gagal divalidasi atau bentrok dengan akun lain.',
          rowErrors: conflictErrors.slice(0, 8),
        });
        return;
      }

      const CHUNK_SIZE = 400;
      for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
        const chunk = operations.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(db, 'students', op.row.nisn);
          if (op.type === 'update') {
            batch.update(ref, {
              nama: op.row.nama,
              kelas: op.row.kelas,
              active: op.row.active,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(ref, {
              nisn: op.row.nisn,
              nama: op.row.nama,
              kelas: op.row.kelas,
              active: op.row.active,
              teacherId: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }

      await fetchDashboardData();
      setStudentImportFeedback({
        type: 'success',
        message: `Berhasil mengimpor ${operations.length} data siswa dari "${file.name}".${
          conflictErrors.length > 0 ? ` (${conflictErrors.length} baris dilewati)` : ''
        }`,
        rowErrors: conflictErrors.slice(0, 8),
      });
      recordTeacherLog({
        category: 'student',
        action: 'Impor Massal Data Siswa',
        targetLabel: file.name,
        details: `Berhasil mengimpor ${operations.length} siswa (${conflictErrors.length} baris dilewati).`,
      });
    } catch (error) {
      setStudentImportFeedback({
        type: 'error',
        message:
          error instanceof Error && !error.message.startsWith('{')
            ? error.message
            : 'Gagal mengimpor file siswa. Periksa format CSV/Excel Anda.',
      });
    } finally {
      setImportingStudents(false);
    }
  };

  const handleUploadQuestionsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user || !selectedExamId) return;

    setImportingQuestions(true);
    setQuestionImportFeedback(null);
    try {
      const parsed = await parseQuestionsFile(file);
      if (parsed.rows.length === 0) {
        setQuestionImportFeedback({
          type: 'error',
          message: 'Tidak ada baris soal valid yang dapat diimpor dari file tersebut.',
          rowErrors: parsed.errors.slice(0, 8),
        });
        return;
      }

      const targetExam = exams.find((ex) => ex.id === selectedExamId);
      const ownerId = targetExam?.teacherId || user.uid;
      const { questions: currentQuestions } = await fetchAuthoritativeExamQuestions(
        selectedExamId,
        ownerId
      );

      if (currentQuestions.length + parsed.rows.length > 100) {
        setQuestionImportFeedback({
          type: 'error',
          message: `Maksimal 100 soal per ujian (saat ini ${currentQuestions.length} soal, file berisi ${parsed.rows.length} soal valid).`,
        });
        return;
      }

      const baseTime = Date.now();

      const addedQuestions: QuestionRecord[] = [];
      const addedKeys: Record<string, MCOption> = {};
      const batch = writeBatch(db);

      for (let i = 0; i < parsed.rows.length; i += 1) {
        const row = parsed.rows[i];
        const qId = `q_${baseTime}_${i}`;
        const order = currentQuestions.length + i + 1;
        const answerHash =
          row.type === 'mc' && row.correctOption
            ? await hashMcAnswer(selectedExamId, qId, row.correctOption)
            : '';

        const newQuestion = sanitizeQuestionForFirestore(
          {
            id: qId,
            examId: selectedExamId,
            order,
            type: row.type,
            prompt: row.prompt,
            imageUrl: row.imageUrl,
            options: row.options,
            points: row.points,
            answerHash,
            rubric: row.type === 'essay' ? row.rubric : '',
            teacherId: ownerId,
            createdAt: Timestamp.now(),
          },
          ownerId
        );

        addedQuestions.push(newQuestion);
        if (row.type === 'mc' && row.correctOption) {
          addedKeys[qId] = row.correctOption;
        }

        batch.set(doc(db, 'exams', selectedExamId, 'questions', qId), {
          ...newQuestion,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(db, 'exams', selectedExamId, 'answer_keys', qId), {
          questionId: qId,
          examId: selectedExamId,
          correctOption: row.type === 'mc' ? row.correctOption : '',
          teacherId: ownerId,
        });
      }

      const mergedQuestions = [...currentQuestions, ...addedQuestions];
      batch.update(doc(db, 'exams', selectedExamId), {
        questionCount: mergedQuestions.length,
        questions: mergedQuestions,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setExamQuestions(mergedQuestions);
      setExams((prev) =>
        prev.map((ex) =>
          ex.id === selectedExamId
            ? {
                ...ex,
                questionCount: mergedQuestions.length,
                questions: mergedQuestions,
              }
            : ex
        )
      );
      setAnswerKeys((prev) => ({ ...prev, ...addedKeys }));

      setQuestionImportFeedback({
        type: 'success',
        message: `Berhasil mengimpor ${addedQuestions.length} soal dari "${file.name}".${
          parsed.errors.length > 0 ? ` (${parsed.errors.length} baris dilewati)` : ''
        }`,
        rowErrors: parsed.errors.slice(0, 8),
      });
      recordTeacherLog({
        category: 'exam',
        action: 'Impor Massal Soal Ujian',
        targetId: selectedExamId,
        targetLabel: `${targetExam?.title || selectedExamId} · ${file.name}`,
        details: `Berhasil mengimpor ${addedQuestions.length} soal (${parsed.errors.length} baris dilewati).`,
      });
    } catch (error) {
      setQuestionImportFeedback({
        type: 'error',
        message:
          error instanceof Error && !error.message.startsWith('{')
            ? error.message
            : 'Gagal mengimpor file soal. Periksa format CSV/Excel Anda.',
      });
    } finally {
      setImportingQuestions(false);
    }
  };

  const handleSessionProctorAction = async (
    sess: ExamSessionRecord,
    action: 'lock' | 'unlock' | 'reset_warnings'
  ) => {
    try {
      await updateDoc(doc(db, 'exam_sessions', sess.sessionId), {
        status:
          action === 'lock'
            ? 'locked'
            : action === 'unlock'
              ? 'in_progress'
              : 'in_progress',
        warningsCount: action === 'reset_warnings' ? 0 : sess.warningsCount,
        lastViolationReason:
          action === 'reset_warnings'
            ? 'Peringatan direset oleh Guru'
            : action === 'unlock'
              ? 'Kunci dibuka oleh Guru'
              : 'Dikunci oleh Guru',
        updatedAt: serverTimestamp(),
      });
      recordTeacherLog({
        category: 'proctor',
        severity: action === 'lock' ? 'warning' : 'info',
        action:
          action === 'lock'
            ? 'Guru Mengunci Sesi Siswa'
            : action === 'unlock'
              ? 'Guru Membuka Kunci Sesi'
              : 'Guru Mereset Peringatan Siswa',
        targetId: sess.sessionId,
        targetLabel: `${sess.studentName} (${sess.studentNisn})`,
        details: `Ujian "${sess.examTitle}" · aksi pengawas: ${action}.`,
      });
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `exam_sessions/${sess.sessionId}`);
    }
  };

  const openEssayGradingModal = async (sub: SubmissionRecord) => {
    setGradingSubmission(sub);
    setEssayScoreDraft(sub.essayScores || {});
    try {
      const targetExam = exams.find((ex) => ex.id === sub.examId);
      if (targetExam && Array.isArray(targetExam.questions) && targetExam.questions.length > 0) {
        setGradingQuestions(targetExam.questions.filter((q) => q.type === 'essay'));
        return;
      }

      const qSnap = await getDocs(
        query(
          collection(db, 'exams', sub.examId, 'questions'),
          where('teacherId', '==', sub.teacherId || user?.uid || ''),
          limit(100)
        )
      );
      setGradingQuestions(
        sortQuestions(qSnap.docs.map((d) => d.data() as QuestionRecord)).filter(
          (q) => q.type === 'essay'
        )
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `exams/${sub.examId}/questions`);
    }
  };

  const handleSaveEssayGrades = async () => {
    if (!gradingSubmission) return;
    setSavingGrade(true);
    try {
      let essayTotal = 0;
      const normalizedEssayScores: Record<string, number> = { ...(gradingSubmission.essayScores || {}) };
      for (const q of gradingQuestions) {
        const val = Math.min(q.points, Math.max(0, Number(essayScoreDraft[q.id]) || 0));
        normalizedEssayScores[q.id] = val;
        essayTotal += val;
      }
      const nextFinal = computeFinalScore(
        gradingSubmission.mcScore,
        gradingSubmission.mcMaxScore,
        essayTotal,
        gradingSubmission.essayMaxScore
      );

      await updateDoc(doc(db, 'submissions', gradingSubmission.submissionId), {
        essayScores: normalizedEssayScores,
        essayScore: essayTotal,
        finalScore: nextFinal,
        gradingStatus: 'completed',
        updatedAt: serverTimestamp(),
      });
      recordTeacherLog({
        category: 'grade',
        action: 'Koreksi & Terbitkan Nilai Essay',
        targetId: gradingSubmission.submissionId,
        targetLabel: `${gradingSubmission.studentName} · ${gradingSubmission.examTitle}`,
        details: `Nilai Essay ${essayTotal}/${gradingSubmission.essayMaxScore} · Nilai Akhir ${nextFinal}.`,
      });
      setGradingSubmission(null);
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `submissions/${gradingSubmission.submissionId}`
      );
    } finally {
      setSavingGrade(false);
    }
  };

  const handleUpdateTeacherApproval = async (
    targetTeacher: TeacherProfile,
    nextStatus: TeacherApprovalStatus
  ) => {
    if (!user || !isAdmin || isSuperAdminEmail(targetTeacher.email)) return;
    setBusyTeacherUid(targetTeacher.uid);
    try {
      await updateDoc(doc(db, 'teachers', targetTeacher.uid), {
        approvalStatus: nextStatus,
        reviewedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      recordTeacherLog({
        category: 'auth',
        severity: nextStatus === 'rejected' ? 'warning' : 'info',
        action:
          nextStatus === 'approved'
            ? 'Superadmin Setujui Akun Guru'
            : nextStatus === 'rejected'
              ? 'Superadmin Tolak Akun Guru'
              : 'Superadmin Ubah Status Akun Guru',
        targetId: targetTeacher.uid,
        targetLabel: `${targetTeacher.displayName} (${targetTeacher.email})`,
        details: `Status verifikasi akun diubah menjadi "${nextStatus}".`,
      });
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `teachers/${targetTeacher.uid}`);
    } finally {
      setBusyTeacherUid(null);
    }
  };

  const handleDeleteTeacherAccount = async (targetTeacher: TeacherProfile) => {
    if (!user || !isAdmin || targetTeacher.uid === user.uid || isSuperAdminEmail(targetTeacher.email)) {
      return;
    }
    setBusyTeacherUid(targetTeacher.uid);
    try {
      await deleteDoc(doc(db, 'teachers', targetTeacher.uid));
      recordTeacherLog({
        category: 'auth',
        severity: 'critical',
        action: 'Superadmin Hapus Akun Guru',
        targetId: targetTeacher.uid,
        targetLabel: `${targetTeacher.displayName} (${targetTeacher.email})`,
        details: `Akun guru dihapus permanen oleh Superadmin.`,
      });
      await fetchDashboardData();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `teachers/${targetTeacher.uid}`);
    } finally {
      setBusyTeacherUid(null);
    }
  };

  const openEditProfileModal = (target: TeacherProfile) => {
    setEditingProfileTarget(target);
    setProfileNameDraft(target.displayName || '');
    setProfileSchoolDraft(target.schoolName || SCHOOL_NAME);
    setProfileKelasDraft(target.kelas || '');
    setProfileStatusDraft(
      isSuperAdminEmail(target.email) ? 'approved' : target.approvalStatus || 'pending'
    );
    setProfileError(null);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editingProfileTarget) return;

    const cleanName = profileNameDraft.trim().slice(0, 120);
    const cleanSchool = profileSchoolDraft.trim().slice(0, 120);
    const cleanKelas = profileKelasDraft.trim().slice(0, 20);

    if (cleanName.length < 2) {
      setProfileError('Nama lengkap minimal 2 karakter.');
      return;
    }
    if (cleanSchool.length < 2) {
      setProfileError('Nama sekolah minimal 2 karakter.');
      return;
    }

    const isEditingSelf = editingProfileTarget.uid === user.uid;
    if (!isEditingSelf && !isAdmin) {
      setProfileError('Hanya Superadmin yang dapat mengubah profil pengguna lain.');
      return;
    }

    setSavingProfile(true);
    setProfileError(null);
    try {
      if (isEditingSelf) {
        await updateOwnProfile({
          displayName: cleanName,
          schoolName: cleanSchool,
          kelas: cleanKelas,
        });
      } else {
        const isTargetSuperAdmin = isSuperAdminEmail(editingProfileTarget.email);
        await updateDoc(doc(db, 'teachers', editingProfileTarget.uid), {
          displayName: cleanName,
          schoolName: cleanSchool,
          kelas: cleanKelas,
          ...(isTargetSuperAdmin
            ? {}
            : {
                approvalStatus: profileStatusDraft,
                reviewedBy: user.uid,
              }),
          updatedAt: serverTimestamp(),
        });
      }
      setEditingProfileTarget(null);
      setSeedMessage(
        isEditingSelf
          ? 'Profil Anda berhasil diperbarui.'
          : `Profil ${cleanName} berhasil diperbarui.`
      );
      recordTeacherLog({
        category: 'profile',
        action: isEditingSelf ? 'Perbarui Profil Sendiri' : 'Superadmin Edit Profil Pengguna',
        targetId: editingProfileTarget.uid,
        targetLabel: `${cleanName} (${editingProfileTarget.email})`,
        details: `Sekolah: ${cleanSchool} · Kelas: ${cleanKelas || '-'}`,
      });
      await fetchDashboardData();
    } catch (error) {
      if (error instanceof Error && !error.message.startsWith('{')) {
        setProfileError(error.message);
      } else {
        setProfileError('Gagal menyimpan perubahan profil. Silakan coba lagi.');
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const openEditStudentModal = (stu: StudentRecord) => {
    setEditingStudent(stu);
    setEditStudentName(stu.nama);
    setEditStudentKelas(stu.kelas || '1.1');
    setEditStudentError(null);
  };

  const handleSaveStudentEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    const cleanName = editStudentName.trim().slice(0, 100);
    const cleanKelas = editStudentKelas.trim().slice(0, 20);
    if (cleanName.length < 2) {
      setEditStudentError('Nama lengkap siswa minimal 2 karakter.');
      return;
    }
    if (!cleanKelas) {
      setEditStudentError('Kelas siswa wajib dipilih.');
      return;
    }

    setSavingEditStudent(true);
    setEditStudentError(null);
    try {
      await updateDoc(doc(db, 'students', editingStudent.nisn), {
        nama: cleanName,
        kelas: cleanKelas,
        updatedAt: serverTimestamp(),
      });
      recordTeacherLog({
        category: 'student',
        action: 'Edit Data Siswa',
        targetId: editingStudent.nisn,
        targetLabel: `${cleanName} (${editingStudent.nisn})`,
        details: `Memperbarui nama dan kelas siswa ke ${cleanKelas}.`,
      });
      setEditingStudent(null);
      setSeedMessage(`Data siswa ${cleanName} berhasil diperbarui.`);
      await fetchDashboardData();
    } catch (error) {
      setEditStudentError('Gagal menyimpan perubahan data siswa. Silakan coba lagi.');
      console.error(`Gagal memperbarui students/${editingStudent.nisn}:`, error);
    } finally {
      setSavingEditStudent(false);
    }
  };

  const handleDownloadSingleStudentPdf = async (sub: SubmissionRecord, kkm: number) => {
    setPdfError(null);
    try {
      await preloadCrestImage(BOGOTA_LOGO_SRC);
      const targetExam = exams.find((ex) => ex.id === sub.examId);
      let questionList: QuestionRecord[] =
        targetExam && Array.isArray(targetExam.questions) && targetExam.questions.length > 0
          ? sortQuestions(targetExam.questions)
          : [];

      if (questionList.length === 0) {
        const qSnap = await getDocs(
          query(
            collection(db, 'exams', sub.examId, 'questions'),
            where('teacherId', '==', sub.teacherId || user?.uid || ''),
            limit(100)
          )
        );
        questionList = sortQuestions(qSnap.docs.map((d) => d.data() as QuestionRecord));
      }

      const reviewItems = await resolveQuestionReviewItems(sub.examId, questionList, sub);
      const result = downloadStudentReportPdf(sub, kkm, BOGOTA_LOGO_SRC, reviewItems);
      setPdfPreview(result);
      recordTeacherLog({
        category: 'export',
        action: 'Unduh PDF Rapor Siswa',
        targetId: sub.submissionId,
        targetLabel: `${sub.studentName} · ${sub.examTitle}`,
        details: `Mencetak laporan hasil individual siswa (${sub.studentNisn}).`,
      });
    } catch (error) {
      console.error('Gagal mengunduh PDF siswa:', error);
      setPdfError('Gagal membuat file PDF rapor siswa. Silakan coba lagi.');
    }
  };

  const handleDashboardClassChange = (nextClass: string) => {
    setDashboardKelasFilter(nextClass);
    const matchingExams =
      nextClass === 'all' ? exams : exams.filter((e) => e.kelas === nextClass);
    const nextExamId = matchingExams[0]?.id || '';
    if (!nextExamId) {
      setExamQuestions([]);
      setAnswerKeys({});
    }
    setSelectedExamId(nextExamId);
    setAnalyticsExamId(nextExamId);
    setGradeFilterExamId('all');
    if (nextClass !== 'all') {
      setStuKelas(nextClass);
      setNewExamKelas(nextClass);
    }
  };

  const handleTeacherProfileClassChange = async (nextClass: string) => {
    setSavingTeacherKelas(true);
    setTeacherKelasSaved(false);
    try {
      await updateTeacherClass(nextClass);
      if (nextClass) {
        setStuKelas(nextClass);
        setNewExamKelas(nextClass);
      }
      recordTeacherLog({
        category: 'profile',
        action: 'Ubah Kelas Mengajar',
        targetLabel: nextClass ? `Kelas ${nextClass}` : 'Semua Kelas',
        details: `Wali kelas diubah menjadi ${nextClass || 'Semua Kelas'}.`,
      });
      setTeacherKelasSaved(true);
      window.setTimeout(() => setTeacherKelasSaved(false), 2000);
    } finally {
      setSavingTeacherKelas(false);
    }
  };

  const classFilteredExams = useMemo(() => {
    if (dashboardKelasFilter === 'all') return exams;
    return exams.filter((e) => e.kelas === dashboardKelasFilter);
  }, [exams, dashboardKelasFilter]);

  const classFilteredStudents = useMemo(() => {
    if (dashboardKelasFilter === 'all') return students;
    return students.filter((s) => s.kelas === dashboardKelasFilter);
  }, [students, dashboardKelasFilter]);

  const classFilteredSessions = useMemo(() => {
    if (dashboardKelasFilter === 'all') return sessions;
    return sessions.filter(
      (s) =>
        s.studentKelas === dashboardKelasFilter ||
        exams.find((e) => e.id === s.examId)?.kelas === dashboardKelasFilter
    );
  }, [sessions, exams, dashboardKelasFilter]);

  const classFilteredSubmissions = useMemo(() => {
    if (dashboardKelasFilter === 'all') return submissions;
    return submissions.filter(
      (s) =>
        s.studentKelas === dashboardKelasFilter ||
        exams.find((e) => e.id === s.examId)?.kelas === dashboardKelasFilter
    );
  }, [submissions, exams, dashboardKelasFilter]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return classFilteredStudents;
    return classFilteredStudents.filter(
      (s) =>
        s.nisn.includes(q) ||
        s.nama.toLowerCase().includes(q) ||
        s.kelas.toLowerCase().includes(q)
    );
  }, [classFilteredStudents, studentSearch]);

  const filteredSubmissions = useMemo(() => {
    if (gradeFilterExamId === 'all') return classFilteredSubmissions;
    return classFilteredSubmissions.filter((s) => s.examId === gradeFilterExamId);
  }, [classFilteredSubmissions, gradeFilterExamId]);

  const selectedAnalyticsExam = useMemo(
    () =>
      classFilteredExams.find((e) => e.id === analyticsExamId) ||
      classFilteredExams[0] ||
      null,
    [classFilteredExams, analyticsExamId]
  );

  const analyticsStats = useMemo(() => {
    const targetList = selectedAnalyticsExam
      ? classFilteredSubmissions.filter((s) => s.examId === selectedAnalyticsExam.id)
      : classFilteredSubmissions;
    const total = targetList.length;
    const avg =
      total > 0
        ? Math.round((targetList.reduce((acc, s) => acc + s.finalScore, 0) / total) * 10) / 10
        : 0;
    const highest = total > 0 ? Math.max(...targetList.map((s) => s.finalScore)) : 0;
    const kkm = selectedAnalyticsExam?.passingGrade ?? 75;
    const passed = targetList.filter((s) => s.finalScore >= kkm).length;
    const passRate = total > 0 ? Math.round((passed / total) * 100) : 0;
    const cleanProctor = targetList.filter((s) => s.warningsCount === 0).length;

    const buckets = [
      { label: '0 – 49', count: targetList.filter((s) => s.finalScore < 50).length },
      { label: '50 – 69', count: targetList.filter((s) => s.finalScore >= 50 && s.finalScore < 70).length },
      { label: '70 – 84', count: targetList.filter((s) => s.finalScore >= 70 && s.finalScore < 85).length },
      { label: '85 – 100', count: targetList.filter((s) => s.finalScore >= 85).length },
    ];
    const maxBucket = Math.max(1, ...buckets.map((b) => b.count));

    return { targetList, total, avg, highest, passed, passRate, cleanProctor, buckets, maxBucket };
  }, [classFilteredSubmissions, selectedAnalyticsExam]);

  const pendingTeachers = useMemo(
    () =>
      teachersList.filter(
        (t) =>
          !isSuperAdminEmail(t.email) &&
          (!t.approvalStatus || t.approvalStatus === 'pending')
      ),
    [teachersList]
  );

  const handleDownloadAllGradesPdf = () => {
    setPdfError(null);
    try {
      const selectedFilterExam =
        gradeFilterExamId === 'all'
          ? null
          : classFilteredExams.find((e) => e.id === gradeFilterExamId) || null;
      const filterTitle = selectedFilterExam
        ? selectedFilterExam.title
        : dashboardKelasFilter !== 'all'
          ? `Semua Ujian Kelas ${dashboardKelasFilter}`
          : 'Semua Ujian';
      const teacherName = teacherProfile?.displayName || user?.displayName || 'Guru SD BOPKRI';
      const result = downloadAllGradesRecapPdf(
        filteredSubmissions,
        classFilteredExams,
        teacherName,
        filterTitle,
        BOGOTA_LOGO_SRC
      );
      setPdfPreview(result);
      recordTeacherLog({
        category: 'export',
        action: 'Unduh Rekap Nilai PDF',
        targetLabel: filterTitle,
        details: `Mengekspor rekap nilai PDF sebanyak ${filteredSubmissions.length} siswa.`,
      });
    } catch (error) {
      console.error('Gagal mengunduh rekap nilai PDF:', error);
      setPdfError('Gagal membuat file PDF rekap nilai. Silakan coba lagi.');
    }
  };

  const handleDownloadAllGradesExcel = () => {
    setPdfError(null);
    setGradeExportNotice(null);
    try {
      const selectedFilterExam =
        gradeFilterExamId === 'all'
          ? null
          : classFilteredExams.find((e) => e.id === gradeFilterExamId) || null;
      const filterTitle = selectedFilterExam
        ? selectedFilterExam.title
        : dashboardKelasFilter !== 'all'
          ? `Semua Ujian Kelas ${dashboardKelasFilter}`
          : 'Semua Ujian';
      const teacherName = teacherProfile?.displayName || user?.displayName || 'Guru SD BOPKRI';
      const fileName = downloadAllGradesRecapExcel({
        submissions: filteredSubmissions,
        exams: classFilteredExams,
        teacherName,
        filterTitle,
      });
      setGradeExportNotice(`Rekap nilai Excel (${fileName}) berhasil dibuat dan diunduh.`);
      recordTeacherLog({
        category: 'export',
        action: 'Unduh Rekap Nilai Excel',
        targetLabel: fileName,
        details: `Mengekspor rekap nilai Excel (${filterTitle}) sebanyak ${filteredSubmissions.length} siswa.`,
      });
    } catch (error) {
      console.error('Gagal mengunduh rekap nilai Excel:', error);
      setPdfError('Gagal membuat file Excel rekap nilai. Silakan coba lagi.');
    }
  };

  const handleDownloadAnalyticsPdf = () => {
    setPdfError(null);
    try {
      if (selectedAnalyticsExam) {
        const result = downloadClassAnalyticsPdf(
          selectedAnalyticsExam,
          analyticsStats.targetList,
          BOGOTA_LOGO_SRC
        );
        setPdfPreview(result);
        recordTeacherLog({
          category: 'export',
          action: 'Unduh Rekap Analitik PDF',
          targetId: selectedAnalyticsExam.id,
          targetLabel: selectedAnalyticsExam.title,
          details: `Mengekspor analitik kelas PDF untuk ${analyticsStats.targetList.length} siswa.`,
        });
      } else {
        const teacherName = teacherProfile?.displayName || user?.displayName || 'Guru SD BOPKRI';
        const result = downloadAllGradesRecapPdf(
          classFilteredSubmissions,
          classFilteredExams,
          teacherName,
          'Rekap Analitik Nilai',
          BOGOTA_LOGO_SRC
        );
        setPdfPreview(result);
        recordTeacherLog({
          category: 'export',
          action: 'Unduh Rekap Analitik PDF',
          targetLabel: 'Rekap Analitik Nilai',
          details: `Mengekspor analitik PDF sebanyak ${classFilteredSubmissions.length} baris nilai.`,
        });
      }
    } catch (error) {
      console.error('Gagal mengunduh rekap analitik PDF:', error);
      setPdfError('Gagal membuat file PDF analitik kelas. Silakan coba lagi.');
    }
  };

  const handleDownloadAnalyticsExcel = () => {
    setPdfError(null);
    setAnalyticsExportNotice(null);
    try {
      const teacherName = teacherProfile?.displayName || user?.displayName || 'Guru SD BOPKRI';
      const filterTitle = selectedAnalyticsExam
        ? selectedAnalyticsExam.title
        : dashboardKelasFilter !== 'all'
          ? `Rekap Analitik Kelas ${dashboardKelasFilter}`
          : 'Rekap Analitik Semua Ujian';

      const fileName = downloadClassAnalyticsExcel({
        exam: selectedAnalyticsExam,
        exams: classFilteredExams,
        submissions: analyticsStats.targetList,
        summary: analyticsStats,
        teacherName,
        filterTitle,
      });
      setAnalyticsExportNotice(`Rekap analitik Excel (${fileName}) berhasil dibuat dan diunduh.`);
      recordTeacherLog({
        category: 'export',
        action: 'Unduh Rekap Analitik Excel',
        targetLabel: fileName,
        details: `Mengekspor analitik Excel (${filterTitle}) sebanyak ${analyticsStats.targetList.length} siswa.`,
      });
    } catch (error) {
      console.error('Gagal mengunduh rekap analitik Excel:', error);
      setPdfError('Gagal membuat file Excel rekap analitik. Silakan coba lagi.');
    }
  };

  if (!authReady) {
    return (
      <section className="max-w-4xl mx-auto px-6 py-16 text-center text-sm text-slate-500">
        Memeriksa sesi Google Guru...
      </section>
    );
  }

  if (!user || !user.emailVerified || !isApprovedTeacher) {
    return (
      <section className="max-w-xl mx-auto px-6 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-6 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500">{SCHOOL_NAME}</p>
            <h1 className="text-2xl font-bold text-slate-900">Portal Guru &amp; Pengawas</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Masuk menggunakan akun Google resmi Anda. Setiap pendaftaran atau login akun Google guru baru wajib diverifikasi Admin Sekolah sebelum dapat melanjutkan masuk ke dashboard.
            </p>
          </div>

          {authNotice ? (
            <div
              className={`p-4 rounded-xl border text-left space-y-1 ${
                authNotice.type === 'pending'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-bold">
                {authNotice.type === 'pending' ? (
                  <Clock className="w-4 h-4 shrink-0 text-amber-700" />
                ) : (
                  <ShieldAlert className="w-4 h-4 shrink-0 text-red-700" />
                )}
                <span>{authNotice.title}</span>
              </div>
              <p className="text-xs leading-relaxed">{authNotice.message}</p>
            </div>
          ) : (
            authError && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
                {authError}
              </div>
            )
          )}

          <div className="text-left space-y-1.5">
            <label
              htmlFor="teacher-register-kelas"
              className="block text-xs font-medium text-slate-700"
            >
              Pilih Kelas (Saat Register Guru / Wali Kelas)
            </label>
            <select
              id="teacher-register-kelas"
              value={registerKelas}
              onChange={(e) => setRegisterKelas(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {CLASS_OPTIONS.map((cls) => (
                <option key={cls} value={cls}>
                  Kelas {cls}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={authLoading}
            onClick={() => void signInTeacherWithGoogle(registerKelas)}
            className="w-full inline-flex items-center justify-center gap-2.5 h-12 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <LogIn className="w-4 h-4" />
            {authLoading ? 'Memeriksa Verifikasi Admin...' : 'Masuk / Daftar Guru dengan Google'}
          </button>

          <p className="text-xs text-slate-500">
            Superadmin: <span className="font-mono">{SUPER_ADMIN_EMAILS.join(' · ')}</span>
          </p>
        </div>
      </section>
    );
  }

  const tabs: Array<{
    id: TeacherTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'monitor', label: 'Monitor Pengawas', icon: Activity },
    { id: 'exams', label: 'Ujian & Bank Soal', icon: BookOpen },
    { id: 'students', label: 'Daftar NISN Siswa', icon: Users },
    { id: 'grades', label: 'Koreksi & Nilai', icon: FileText },
    { id: 'analytics', label: 'Analitik & PDF', icon: BarChart3 },
  ];

  if (isAdmin) {
    tabs.push(
      {
        id: 'approvals',
        label: 'Kelola User & Profil',
        icon: UserCheck,
        badge: pendingTeachers.length > 0 ? pendingTeachers.length : undefined,
      },
      {
        id: 'system_monitor',
        label: 'User Online & Log',
        icon: MonitorCheck,
      }
    );
  }

  tabs.push({
    id: 'manual',
    label: 'Manual Book',
    icon: BookMarked,
  });

  return (
    <section className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      {/* Header Summary + Pilihan Kelas 1.1 – 6.2 */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{SCHOOL_NAME}</span>
              {teacherProfile?.kelas && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#0B4F3C]">
                    Kelas {teacherProfile.kelas}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{isAdmin ? 'Superadmin Sekolah' : 'Guru Terverifikasi'}</span>
              <span aria-hidden="true">·</span>
              <span>{user.email}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">
              Selamat Datang, {teacherProfile?.displayName || user.displayName}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() =>
                openEditProfileModal(
                  teacherProfile || {
                    uid: user.uid,
                    displayName: user.displayName || 'Guru SD BOPKRI',
                    email: user.email || '',
                    schoolName: SCHOOL_NAME,
                    kelas: '',
                    approvalStatus: 'approved',
                    reviewedBy: user.uid,
                  }
                )
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <Pencil className="w-4 h-4 text-[#0B4F3C]" />
              Edit Profil
            </button>

            <button
              type="button"
              disabled={refreshingData}
              onClick={() => void handleManualRefresh()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 text-blue-700 ${refreshingData ? 'animate-spin' : ''}`} />
              {refreshingData ? 'Menyegarkan...' : 'Segarkan Data'}
            </button>

            {isAdmin && (
              <>
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void handleSeedSample()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Database className="w-4 h-4 text-blue-700" />
                  {seeding ? 'Menyiapkan Data...' : 'Siapkan Data Contoh Akun Ini'}
                </button>

                {onQuickTestStudent && (
                  <button
                    type="button"
                    onClick={() =>
                      onQuickTestStudent(
                        classFilteredStudents[0]?.nisn || students[0]?.nisn || '0123456789',
                        classFilteredExams[0]?.accessCode || exams[0]?.accessCode || 'MTK6A1'
                      )
                    }
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 transition-colors cursor-pointer"
                  >
                    Uji Coba Ruang Siswa
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Pilihan Kelas 1.1 – 6.2 langsung di Dashboard Guru */}
        <div className="pt-4 border-t border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="dashboard-kelas-filter"
              className="text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              Pilihan Kelas Dashboard (1.1 – 6.2):
            </label>
            <select
              id="dashboard-kelas-filter"
              value={dashboardKelasFilter}
              onChange={(e) => handleDashboardClassChange(e.target.value)}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              <option value="all">Semua Kelas (1.1 – 6.2)</option>
              {CLASS_OPTIONS.map((cls) => (
                <option key={cls} value={cls}>
                  Kelas {cls}
                </option>
              ))}
            </select>
            <span className="text-xs text-slate-500">
              Data siswa, nilai, &amp; bank soal terpisah khusus akun Anda ({user.email})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="teacher-profile-kelas-select"
              className="text-xs font-medium text-slate-600 whitespace-nowrap"
            >
              Kelas Mengajar Saya:
            </label>
            <select
              id="teacher-profile-kelas-select"
              disabled={savingTeacherKelas}
              value={teacherProfile?.kelas || ''}
              onChange={(e) => void handleTeacherProfileClassChange(e.target.value)}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer disabled:opacity-60"
            >
              <option value="">Pilih Kelas (1.1 – 6.2)</option>
              {CLASS_OPTIONS.map((cls) => (
                <option key={cls} value={cls}>
                  Kelas {cls}
                </option>
              ))}
            </select>
            {teacherKelasSaved && (
              <span className="text-xs font-semibold text-emerald-700">Tersimpan</span>
            )}
          </div>
        </div>
      </div>

      {/* Pending Admin Approvals Alert Banner */}
      {isAdmin && pendingTeachers.length > 0 && activeTab !== 'approvals' && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-900">
            <Clock className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Terdapat <span className="font-bold">{pendingTeachers.length} akun Google guru</span> menunggu persetujuan Admin sebelum dapat login.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('approvals')}
            className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 cursor-pointer"
          >
            Tinjau Verifikasi Akun
          </button>
        </div>
      )}

      {seedMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center justify-between gap-3">
          <span>{seedMessage}</span>
          <button
            type="button"
            onClick={() => setSeedMessage(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            aria-label="Tutup pesan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {pdfError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-center justify-between gap-3">
          <span>{pdfError}</span>
          <button
            type="button"
            onClick={() => setPdfError(null)}
            className="text-red-700 hover:text-red-900 cursor-pointer"
            aria-label="Tutup pesan error PDF"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500">Sesi Ujian Aktif</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {classFilteredExams.filter((e) => e.status === 'active').length} / {classFilteredExams.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500">Siswa Terdaftar (NISN)</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {classFilteredStudents.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500">Sedang Mengerjakan</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {classFilteredSessions.filter((s) => s.status === 'in_progress' || s.status === 'flagged').length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500">Nilai Masuk</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {classFilteredSubmissions.length}
          </p>
        </div>
      </div>

      {/* Segmented Workspace Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-slate-200/70 rounded-xl w-fit">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-mono">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PROCTOR MONITOR */}
      {activeTab === 'monitor' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Pengawasan Sesi Ujian Siswa
              </h2>
              <p className="text-xs text-slate-500">
                Data disinkronkan tiap autosave 3 menit dan dapat diperbarui kapan saja dengan tombol Segarkan Data.
              </p>
            </div>
            <button
              type="button"
              disabled={refreshingData}
              onClick={() => void handleManualRefresh()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingData ? 'animate-spin' : ''}`} />
              Perbarui Tabel
            </button>
          </div>

          {classFilteredSessions.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700">
                Belum ada siswa yang sedang mengerjakan ujian
                {dashboardKelasFilter !== 'all' ? ` untuk Kelas ${dashboardKelasFilter}` : ''}.
              </p>
              <p className="text-xs text-slate-500">
                Bagikan Kode Sesi kepada siswa, lalu klik Segarkan Data untuk melihat progres mereka.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Siswa</th>
                    <th className="py-3 px-4">Ujian</th>
                    <th className="py-3 px-4">Progres</th>
                    <th className="py-3 px-4">Sisa Waktu</th>
                    <th className="py-3 px-4">Pengawas</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {classFilteredSessions.map((sess) => (
                    <tr key={sess.sessionId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900">{sess.studentName}</p>
                        <p className="text-xs text-slate-500 font-mono tabular-nums">
                          NISN {sess.studentNisn} · Kelas {sess.studentKelas}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="text-slate-800 font-medium">{sess.examTitle}</p>
                        <p className="text-xs text-slate-500 font-mono">{sess.accessCode}</p>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-slate-700">
                        {sess.answeredCount} / {sess.totalQuestions}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-slate-700">
                        {formatTimer(sess.remainingSeconds)}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-mono tabular-nums text-xs font-semibold text-slate-800">
                          {sess.warningsCount} peringatan
                        </p>
                        {sess.lastViolationReason && (
                          <p className="text-xs text-slate-500 truncate max-w-[200px]">
                            {sess.lastViolationReason}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        {sess.status === 'submitted' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Selesai
                          </span>
                        )}
                        {sess.status === 'in_progress' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Aman
                          </span>
                        )}
                        {sess.status === 'flagged' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Peringatan
                          </span>
                        )}
                        {sess.status === 'locked' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                            <Lock className="w-3.5 h-3.5" />
                            Terkunci
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                        {sess.status === 'locked' ? (
                          <button
                            type="button"
                            onClick={() => void handleSessionProctorAction(sess, 'unlock')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 cursor-pointer"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            Buka Kunci
                          </button>
                        ) : sess.status !== 'submitted' ? (
                          <button
                            type="button"
                            onClick={() => void handleSessionProctorAction(sess, 'lock')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 cursor-pointer"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            Kunci
                          </button>
                        ) : null}
                        {sess.warningsCount > 0 && sess.status !== 'submitted' && (
                          <button
                            type="button"
                            onClick={() => void handleSessionProctorAction(sess, 'reset_warnings')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: EXAMS & QUESTION BANK */}
      {activeTab === 'exams' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Create & List Exams */}
          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={handleCreateExam}
              className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
            >
              <h2 className="text-base font-bold text-slate-900">Buat Sesi Ujian Baru</h2>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Judul Ujian
                  </label>
                  <input
                    type="text"
                    required
                    value={newExamTitle}
                    onChange={(e) => setNewExamTitle(e.target.value)}
                    placeholder="Contoh: PTS Bahasa Indonesia Kelas 6"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mata Pelajaran
                    </label>
                    <input
                      type="text"
                      required
                      value={newExamSubject}
                      onChange={(e) => setNewExamSubject(e.target.value)}
                      placeholder="Bahasa Indonesia"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-exam-kelas"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Kelas
                    </label>
                    <select
                      id="new-exam-kelas"
                      required
                      value={newExamKelas}
                      onChange={(e) => setNewExamKelas(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {CLASS_OPTIONS.map((cls) => (
                        <option key={cls} value={cls}>
                          Kelas {cls}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Kode Sesi
                    </label>
                    <input
                      type="text"
                      required
                      value={newExamCode}
                      onChange={(e) =>
                        setNewExamCode(e.target.value.toUpperCase().replace(/[^A-Z0-9\-]/g, ''))
                      }
                      placeholder="IND6A1"
                      maxLength={16}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Durasi (Menit)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={240}
                      value={newExamDuration}
                      onChange={(e) => setNewExamDuration(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      KKM (0–100)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={newExamKkm}
                      onChange={(e) => setNewExamKkm(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Batas Peringatan
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={newExamMaxWarnings}
                      onChange={(e) => setNewExamMaxWarnings(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
              </div>
              <button
                type="submit"
                disabled={creatingExam}
                className="w-full inline-flex items-center justify-center gap-2 h-10 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                {creatingExam ? 'Menyimpan...' : 'Buat Sesi Ujian'}
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Daftar Sesi Ujian
                {dashboardKelasFilter !== 'all' ? ` (Kelas ${dashboardKelasFilter})` : ''}
              </h3>
              {classFilteredExams.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Belum ada ujian dibuat
                  {dashboardKelasFilter !== 'all' ? ` untuk Kelas ${dashboardKelasFilter}` : ''}.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {classFilteredExams.map((ex) => {
                    const isSel = ex.id === selectedExamId;
                    return (
                      <div
                        key={ex.id}
                        className={`p-3.5 rounded-xl border transition-colors ${
                          isSel
                            ? 'bg-blue-50/60 border-blue-400'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedExamId(ex.id);
                              setQuestionImportFeedback(null);
                            }}
                            className="text-left flex-1 cursor-pointer"
                          >
                            <p className="text-sm font-semibold text-slate-900">{ex.title}</p>
                            <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                              Kelas {ex.kelas} · Kode: {ex.accessCode} · {ex.durationMinutes} mnt · {ex.questionCount} soal
                            </p>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <select
                              value={ex.status}
                              onChange={(e) =>
                                void handleToggleExamStatus(ex, e.target.value as ExamStatus)
                              }
                              aria-label="Ubah status ujian"
                              className="h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 cursor-pointer"
                            >
                              <option value="active">Aktif</option>
                              <option value="draft">Draft</option>
                              <option value="closed">Ditutup</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: 'exam', exam: ex })}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              aria-label={`Hapus sesi ujian ${ex.title}`}
                              title="Hapus sesi ujian"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Question Bank for Selected Exam */}
          <div className="lg:col-span-7 space-y-6">
            {!selectedExamId ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
                Pilih atau buat ujian di sebelah kiri untuk mengelola Bank Soal Pilihan Ganda &amp; Essay.
              </div>
            ) : (
              <>
                <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                        <FileSpreadsheet className="w-4 h-4 text-[#0B4F3C]" />
                        Import Soal Massal (CSV / Excel)
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        Unggah banyak soal PG &amp; Essay sekaligus (.csv, .xlsx, .xls) ke ujian terpilih.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => downloadQuestionTemplate('xlsx')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-[#0B4F3C]" />
                        Template Excel
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadQuestionTemplate('csv')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-blue-700" />
                        Template CSV
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Kolom: <span className="font-mono text-slate-700">Tipe (PG/Essay), Pertanyaan, Opsi A, Opsi B, Opsi C, Opsi D, Kunci (A-D), Poin, Rubrik, Gambar</span>.
                  </p>

                  <label
                    className={`flex items-center justify-center gap-2.5 w-full h-11 px-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:border-slate-400 transition-colors ${
                      importingQuestions || loadingQuestions
                        ? 'opacity-60 pointer-events-none'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Upload className="w-4 h-4 text-blue-700" />
                    <span>
                      {importingQuestions
                        ? 'Membaca & Menyimpan Soal...'
                        : loadingQuestions
                          ? 'Memuat Bank Soal...'
                          : 'Pilih File Soal (.csv, .xlsx, .xls)'}
                    </span>
                    <input
                      type="file"
                      accept=".csv,.xlsx,.xls"
                      disabled={importingQuestions || loadingQuestions}
                      onChange={(e) => void handleUploadQuestionsFile(e)}
                      className="sr-only"
                    />
                  </label>

                  {questionImportFeedback && (
                    <div
                      className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                        questionImportFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      <p className="font-semibold">{questionImportFeedback.message}</p>
                      {questionImportFeedback.rowErrors &&
                        questionImportFeedback.rowErrors.length > 0 && (
                          <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                            {questionImportFeedback.rowErrors.map((err, idx) => (
                              <li key={idx}>
                                Baris {err.rowNumber}: {err.message}
                              </li>
                            ))}
                          </ul>
                        )}
                    </div>
                  )}
                </div>

                <form
                  onSubmit={handleAddQuestion}
                  className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-slate-900">
                      Tambah Soal ke Bank Soal
                    </h2>
                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setQType('mc')}
                        className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                          qType === 'mc'
                            ? 'bg-white text-blue-800 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Pilihan Ganda
                      </button>
                      <button
                        type="button"
                        onClick={() => setQType('essay')}
                        className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                          qType === 'essay'
                            ? 'bg-white text-blue-800 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Essay / Uraian
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Pertanyaan Soal
                    </label>
                    <textarea
                      rows={3}
                      required
                      value={qPrompt}
                      onChange={(e) => setQPrompt(e.target.value)}
                      placeholder="Tuliskan pertanyaan dengan bahasa yang jelas untuk siswa..."
                      className="w-full p-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      URL Gambar Soal (Opsional)
                    </label>
                    <input
                      type="text"
                      maxLength={500}
                      value={qImageUrl}
                      onChange={(e) => setQImageUrl(e.target.value)}
                      placeholder="https://... atau /gambar-soal.png"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  {qType === 'mc' ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          required
                          value={qOptA}
                          onChange={(e) => setQOptA(e.target.value)}
                          placeholder="Pilihan A"
                          className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
                        />
                        <input
                          type="text"
                          required
                          value={qOptB}
                          onChange={(e) => setQOptB(e.target.value)}
                          placeholder="Pilihan B"
                          className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
                        />
                        <input
                          type="text"
                          required
                          value={qOptC}
                          onChange={(e) => setQOptC(e.target.value)}
                          placeholder="Pilihan C"
                          className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
                        />
                        <input
                          type="text"
                          required
                          value={qOptD}
                          onChange={(e) => setQOptD(e.target.value)}
                          placeholder="Pilihan D"
                          className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Kunci Jawaban Benar
                          </label>
                          <select
                            value={qCorrect}
                            onChange={(e) => setQCorrect(e.target.value as MCOption)}
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm font-medium"
                          >
                            {OPTION_LETTERS.map((l) => (
                              <option key={l} value={l}>
                                Jawaban {l}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Bobot Poin
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={qPoints}
                            onChange={(e) => setQPoints(Number(e.target.value))}
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Rubrik / Pedoman Koreksi Guru
                        </label>
                        <input
                          type="text"
                          value={qRubric}
                          onChange={(e) => setQRubric(e.target.value)}
                          placeholder="Kata kunci penilaian untuk guru..."
                          className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Bobot Poin Maksimal
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={qPoints}
                          onChange={(e) => setQPoints(Number(e.target.value))}
                          className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  )}

                  {questionError && (
                    <p className="text-xs font-medium text-red-700">{questionError}</p>
                  )}

                  <button
                    type="submit"
                    disabled={savingQuestion || loadingQuestions}
                    className="inline-flex items-center gap-2 px-5 h-10 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer disabled:opacity-60"
                  >
                    <Plus className="w-4 h-4" />
                    {savingQuestion
                      ? 'Menyimpan...'
                      : loadingQuestions
                        ? 'Memuat Soal...'
                        : 'Simpan Soal'}
                  </button>
                </form>

                <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                  <h3 className="text-sm font-bold text-slate-900">
                    Daftar Soal Tersimpan ({examQuestions.length})
                  </h3>
                  {loadingQuestions && examQuestions.length === 0 ? (
                    <p className="text-xs text-slate-500">Memuat daftar soal dari database...</p>
                  ) : examQuestions.length === 0 ? (
                    <p className="text-xs text-slate-500">Belum ada soal pada ujian ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-200">
                      {examQuestions.map((q, idx) => (
                        <div key={q.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
                          <div className="flex items-start justify-between gap-4">
                            <div className="space-y-1">
                              <p className="text-xs text-slate-500">
                                Soal {idx + 1} · {q.type === 'mc' ? 'Pilihan Ganda' : 'Essay'} ·{' '}
                                <span className="font-mono tabular-nums">{q.points} poin</span>
                                {q.type === 'mc' && answerKeys[q.id] && (
                                  <>
                                    {' '}
                                    ·{' '}
                                    <span className="font-semibold text-emerald-700">
                                      Kunci: {answerKeys[q.id]}
                                    </span>
                                  </>
                                )}
                              </p>
                              <p className="text-sm font-medium text-slate-900">{q.prompt}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDeleteQuestion(q)}
                              className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              aria-label="Hapus soal"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                          {isSafeImageUrl(q.imageUrl) && (
                            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 w-fit">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={q.imageUrl}
                                alt={`Gambar soal ${idx + 1}`}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="max-h-36 w-auto rounded object-contain"
                              />
                            </div>
                          )}
                          {q.type === 'mc' && (
                            <div className="grid grid-cols-2 gap-1.5 text-xs text-slate-600">
                              {q.options.map((opt, i) => (
                                <p key={i}>
                                  <span className="font-mono font-semibold">{OPTION_LETTERS[i]}.</span>{' '}
                                  {opt}
                                </p>
                              ))}
                            </div>
                          )}
                          {q.type === 'essay' && q.rubric && (
                            <p className="text-xs text-slate-500">Rubrik: {q.rubric}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: STUDENTS NISN REGISTRY */}
      {activeTab === 'students' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-6">
            <form
              onSubmit={handleAddStudent}
              className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
            >
              <h2 className="text-base font-bold text-slate-900">Daftarkan Siswa (NISN)</h2>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    NISN (8–20 digit angka)
                  </label>
                  <input
                    type="text"
                    required
                    value={stuNisn}
                    onChange={(e) => setStuNisn(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="0123456799"
                    maxLength={20}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Lengkap Siswa
                  </label>
                  <input
                    type="text"
                    required
                    value={stuNama}
                    onChange={(e) => setStuNama(e.target.value)}
                    placeholder="Contoh: Nadia Kusuma"
                    maxLength={100}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="register-student-kelas"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Kelas (1.1 – 6.2)
                  </label>
                  <select
                    id="register-student-kelas"
                    required
                    value={stuKelas}
                    onChange={(e) => setStuKelas(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {CLASS_OPTIONS.map((cls) => (
                      <option key={cls} value={cls}>
                        Kelas {cls}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {studentError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {studentError}
                </div>
              )}
              {studentSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {studentSuccess}
                </div>
              )}
              <button
                type="submit"
                disabled={savingStudent}
                className="w-full inline-flex items-center justify-center gap-2 h-10 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                {savingStudent ? 'Menyimpan...' : 'Simpan Data Siswa'}
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#0B4F3C]" />
                  Upload Data Siswa (CSV / Excel)
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Impor daftar NISN siswa sekaligus dari file .csv, .xlsx, atau .xls.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadStudentTemplate('xlsx', stuKelas)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0B4F3C]" />
                  Template Excel
                </button>
                <button
                  type="button"
                  onClick={() => downloadStudentTemplate('csv', stuKelas)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-blue-700" />
                  Template CSV
                </button>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Kolom: <span className="font-mono text-slate-700">NISN, Nama Lengkap, Kelas (1.1–6.2), Status (Aktif/Nonaktif)</span>.
              </p>

              <label
                className={`flex items-center justify-center gap-2 w-full h-11 px-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:border-slate-400 transition-colors ${
                  importingStudents ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                }`}
              >
                <Upload className="w-4 h-4 text-blue-700" />
                <span>
                  {importingStudents
                    ? 'Mengimpor Data Siswa...'
                    : 'Pilih File Siswa (.csv, .xlsx, .xls)'}
                </span>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  disabled={importingStudents}
                  onChange={(e) => void handleUploadStudentsFile(e)}
                  className="sr-only"
                />
              </label>

              {studentImportFeedback && (
                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                    studentImportFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  <p className="font-semibold">{studentImportFeedback.message}</p>
                  {studentImportFeedback.rowErrors &&
                    studentImportFeedback.rowErrors.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                        {studentImportFeedback.rowErrors.map((err, idx) => (
                          <li key={idx}>
                            Baris {err.rowNumber}: {err.message}
                          </li>
                        ))}
                      </ul>
                    )}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-slate-900">
                Daftar Siswa Terdaftar ({filteredStudents.length})
              </h2>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Cari NISN, nama, atau kelas..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            {filteredStudents.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Belum ada data siswa yang cocok.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">NISN</th>
                      <th className="py-3 px-4">Nama Lengkap</th>
                      <th className="py-3 px-4">Kelas</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredStudents.map((stu) => (
                      <tr key={stu.nisn} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-800">
                          {stu.nisn}
                        </td>
                        <td className="py-3 px-4 text-slate-900 font-medium">{stu.nama}</td>
                        <td className="py-3 px-4 text-slate-600">{stu.kelas}</td>
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => void handleToggleStudentActive(stu)}
                            className={`text-xs font-semibold cursor-pointer ${
                              stu.active ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {stu.active ? 'Aktif' : 'Nonaktif'}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right space-x-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditStudentModal(stu)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-700 hover:bg-blue-50 cursor-pointer"
                            aria-label="Edit data siswa"
                            title="Edit data siswa"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteStudent(stu.nisn)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            aria-label="Hapus siswa"
                            title="Hapus siswa"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: GRADES & ESSAY SCORING */}
      {activeTab === 'grades' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Database Nilai &amp; Koreksi Essay
              </h2>
              <p className="text-xs text-slate-500">
                Nilai pilihan ganda dihitung otomatis; essay dapat dikoreksi dan langsung diunduh sebagai rapor maupun rekap PDF.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={gradeFilterExamId}
                onChange={(e) => setGradeFilterExamId(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-700"
              >
                <option value="all">Semua Ujian</option>
                {classFilteredExams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} (Kelas {ex.kelas})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleDownloadAllGradesExcel}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Unduh Rekap Nilai Excel
              </button>

              <button
                type="button"
                onClick={handleDownloadAllGradesPdf}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                Unduh Rekap Nilai PDF
              </button>

              {filteredSubmissions.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setDeleteTarget({
                      kind: 'all_submissions',
                      items: filteredSubmissions,
                      label:
                        gradeFilterExamId === 'all'
                          ? 'semua ujian yang ditampilkan'
                          : classFilteredExams.find((e) => e.id === gradeFilterExamId)?.title ||
                            'ujian terpilih',
                    })
                  }
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-red-200 bg-white text-red-700 text-xs font-semibold hover:bg-red-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Semua Nilai
                </button>
              )}
            </div>
          </div>

          {gradeExportNotice && (
            <div className="px-6 py-3 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-3">
              <span>{gradeExportNotice}</span>
              <button
                type="button"
                onClick={() => setGradeExportNotice(null)}
                className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                aria-label="Tutup notifikasi rekap nilai Excel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {filteredSubmissions.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Belum ada hasil ujian yang dikumpulkan siswa.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Siswa</th>
                    <th className="py-3 px-4">Ujian</th>
                    <th className="py-3 px-4 text-right">PG</th>
                    <th className="py-3 px-4 text-right">Essay</th>
                    <th className="py-3 px-4 text-right">Nilai Akhir</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredSubmissions.map((sub) => {
                    const examRef = exams.find((e) => e.id === sub.examId);
                    const kkm = examRef?.passingGrade ?? 75;
                    return (
                      <tr key={sub.submissionId} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900">{sub.studentName}</p>
                          <p className="text-xs text-slate-500 font-mono tabular-nums">
                            {sub.studentNisn} · Kelas {sub.studentKelas}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="text-slate-800 font-medium">{sub.examTitle}</p>
                          <p className="text-xs text-slate-500">
                            Pengawas: {sub.warningsCount}x peringatan
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {sub.mcScore}/{sub.mcMaxScore}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {sub.essayMaxScore > 0 ? `${sub.essayScore}/${sub.essayMaxScore}` : '-'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-blue-700">
                          {sub.finalScore}
                        </td>
                        <td className="py-3.5 px-4">
                          {sub.gradingStatus === 'needs_essay_review' ? (
                            <span className="text-xs font-semibold text-amber-700">
                              Perlu Koreksi Essay
                            </span>
                          ) : sub.finalScore >= kkm ? (
                            <span className="text-xs font-semibold text-emerald-700">
                              Tuntas (KKM {kkm})
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-red-700">
                              Remedial (KKM {kkm})
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                          {sub.essayMaxScore > 0 && (
                            <button
                              type="button"
                              onClick={() => void openEssayGradingModal(sub)}
                              className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 cursor-pointer"
                            >
                              Nilai Essay
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDownloadSingleStudentPdf(sub, kkm)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                            PDF
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({ kind: 'submission', submission: sub })
                            }
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer align-middle"
                            aria-label={`Hapus nilai ${sub.studentName}`}
                            title="Hapus nilai siswa"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: ANALYTICS & PDF */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm font-semibold text-slate-700">Pilih Ujian:</label>
              <select
                value={selectedAnalyticsExam?.id || ''}
                onChange={(e) => setAnalyticsExamId(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-800"
              >
                {classFilteredExams.length === 0 && (
                  <option value="">Belum ada ujian</option>
                )}
                {classFilteredExams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} (Kelas {ex.kelas})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleDownloadAnalyticsExcel}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Unduh Rekap Analitik Excel
              </button>
              <button
                type="button"
                onClick={handleDownloadAnalyticsPdf}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer"
              >
                <FileDown className="w-4 h-4" />
                Unduh Rekap Analitik PDF
              </button>
            </div>
          </div>

          {analyticsExportNotice && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center justify-between gap-3">
              <span>{analyticsExportNotice}</span>
              <button
                type="button"
                onClick={() => setAnalyticsExportNotice(null)}
                className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                aria-label="Tutup notifikasi ekspor Excel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500">Rata-Rata Nilai Kelas</p>
              <p className="text-3xl font-bold font-mono tabular-nums text-blue-700 mt-1">
                {analyticsStats.avg}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500">Ketuntasan KKM</p>
              <p className="text-3xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                {analyticsStats.passRate}%
              </p>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {analyticsStats.passed} dari {analyticsStats.total} siswa
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500">Nilai Tertinggi</p>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {analyticsStats.highest}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500">Kejujuran Ujian (0 Peringatan)</p>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {analyticsStats.cleanProctor}/{analyticsStats.total}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Distribusi Rentang Nilai Siswa
              </h3>
              <p className="text-xs text-slate-500">
                Pemetaan sebaran performa siswa untuk mengidentifikasi kebutuhan pengayaan atau remedial.
              </p>
            </div>

            <div className="space-y-4">
              {analyticsStats.buckets.map((bucket) => {
                const widthPct = Math.round((bucket.count / analyticsStats.maxBucket) * 100);
                return (
                  <div key={bucket.label} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                      <span className="font-mono tabular-nums">Rentang Nilai {bucket.label}</span>
                      <span className="font-mono tabular-nums">{bucket.count} siswa</span>
                    </div>
                    <div className="w-full h-4 rounded-lg bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-blue-700 rounded-lg transition-all duration-300"
                        style={{ width: `${bucket.count > 0 ? Math.max(6, widthPct) : 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: ADMIN TEACHER ACCOUNT VERIFICATION */}
      {activeTab === 'approvals' && isAdmin && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Kelola Profil &amp; Verifikasi Akun Guru
              </h2>
              <p className="text-xs text-slate-500">
                Superadmin dapat mengedit profil seluruh user yang terdaftar serta menyetujui atau menolak pendaftaran akun Google guru.
              </p>
            </div>
            <button
              type="button"
              disabled={refreshingData}
              onClick={() => void handleManualRefresh()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingData ? 'animate-spin' : ''}`} />
              Segarkan Daftar Akun
            </button>
          </div>

          {teachersList.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Belum ada akun Google guru lain yang mendaftar.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Nama Guru</th>
                    <th className="py-3 px-4">Email Google</th>
                    <th className="py-3 px-4">Status Verifikasi</th>
                    <th className="py-3 px-4 text-right">Keputusan Admin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {teachersList.map((t) => {
                    const isSelfAdmin =
                      t.uid === user.uid || isSuperAdminEmail(t.email);
                    const effectiveStatus: TeacherApprovalStatus = isSelfAdmin
                      ? 'approved'
                      : t.approvalStatus || 'pending';
                    const isBusy = busyTeacherUid === t.uid;

                    return (
                      <tr key={t.uid} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900">{t.displayName}</p>
                          <p className="text-xs text-slate-500">
                            {t.schoolName}
                            {t.kelas ? ` · Kelas ${t.kelas}` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-700">
                          {t.email}
                        </td>
                        <td className="py-3.5 px-4">
                          {effectiveStatus === 'approved' && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {isSelfAdmin ? 'Superadmin' : 'Disetujui'}
                            </span>
                          )}
                          {effectiveStatus === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                              <Clock className="w-3.5 h-3.5" />
                              Menunggu Verifikasi
                            </span>
                          )}
                          {effectiveStatus === 'rejected' && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                              <UserX className="w-3.5 h-3.5" />
                              Ditolak
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditProfileModal(t)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit Profil
                          </button>
                          {!isSelfAdmin && (
                            <>
                              {effectiveStatus !== 'approved' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleUpdateTeacherApproval(t, 'approved')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer disabled:opacity-60"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  Setujui Akun
                                </button>
                              )}
                              {effectiveStatus !== 'rejected' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleUpdateTeacherApproval(t, 'rejected')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 cursor-pointer disabled:opacity-60"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  Tolak
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteTeacherAccount(t)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer disabled:opacity-60"
                                aria-label="Hapus akun guru"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB KHUSUS SUPERADMIN: PANTAU USER ONLINE & LOG AKTIVITAS LENGKAP */}
      {activeTab === 'system_monitor' && isAdmin && (
        <SuperadminMonitoringPanel
          isAdmin={isAdmin}
          adminUid={user.uid}
          adminName={teacherProfile?.displayName || user.displayName || 'Superadmin SD BOPKRI'}
          adminEmail={user.email || ''}
        />
      )}

      {/* TAB 7: MANUAL BOOK PENGGUNAAN APLIKASI */}
      {activeTab === 'manual' && (
        <TeacherManualBook
          teacherName={teacherProfile?.displayName || user.displayName || 'Guru SD BOPKRI'}
          userEmail={user.email || ''}
          isAdmin={isAdmin}
          onNavigateTab={(tab) => {
            setActiveTab(tab);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onPreviewPdf={(result) => setPdfPreview(result)}
          onExportError={(message) => setPdfError(message)}
        />
      )}

      {/* Edit Profil Modal (Self & Superadmin All Users) */}
      {editingProfileTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProfile}
            className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {editingProfileTarget.uid === user.uid
                    ? 'Edit Profil Akun Saya'
                    : 'Edit Profil Pengguna (Superadmin)'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingProfileTarget.uid === user.uid
                    ? 'Perbarui nama tampilan, sekolah, dan kelas mengajar Anda.'
                    : `Mengubah data profil untuk akun ${editingProfileTarget.email}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingProfileTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Tutup modal edit profil"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Email Akun Google</label>
                <input
                  type="text"
                  disabled
                  value={editingProfileTarget.email}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  value={profileNameDraft}
                  onChange={(e) => setProfileNameDraft(e.target.value)}
                  placeholder="Contoh: Ibu Maria, S.Pd."
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Sekolah / Instansi</label>
                <input
                  type="text"
                  required
                  value={profileSchoolDraft}
                  onChange={(e) => setProfileSchoolDraft(e.target.value)}
                  placeholder={SCHOOL_NAME}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">
                  Kelas Mengajar (1.1 – 6.2)
                </label>
                <select
                  value={profileKelasDraft}
                  onChange={(e) => setProfileKelasDraft(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="">Semua Kelas / Belum Dipilih</option>
                  {CLASS_OPTIONS.map((cls) => (
                    <option key={cls} value={cls}>
                      Kelas {cls}
                    </option>
                  ))}
                </select>
              </div>

              {isAdmin && editingProfileTarget.uid !== user.uid && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">
                    Status Verifikasi Akun
                  </label>
                  <select
                    disabled={isSuperAdminEmail(editingProfileTarget.email)}
                    value={profileStatusDraft}
                    onChange={(e) =>
                      setProfileStatusDraft(e.target.value as TeacherApprovalStatus)
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-500"
                  >
                    <option value="approved">Disetujui</option>
                    <option value="pending">Menunggu Verifikasi</option>
                    <option value="rejected">Ditolak</option>
                  </select>
                  {isSuperAdminEmail(editingProfileTarget.email) && (
                    <p className="text-[11px] text-slate-500">
                      Akun Superadmin selalu berstatus Disetujui.
                    </p>
                  )}
                </div>
              )}

              {profileError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {profileError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingProfileTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer disabled:opacity-60"
              >
                {savingProfile ? 'Menyimpan...' : 'Simpan Profil'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Student Modal */}
      {editingStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveStudentEdit}
            className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Edit Data Siswa</h3>
                <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                  NISN {editingStudent.nisn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Tutup modal edit siswa"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Nama Lengkap Siswa</label>
                <input
                  type="text"
                  required
                  value={editStudentName}
                  onChange={(e) => setEditStudentName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Kelas</label>
                <select
                  value={editStudentKelas}
                  onChange={(e) => setEditStudentKelas(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {CLASS_OPTIONS.map((cls) => (
                    <option key={cls} value={cls}>
                      Kelas {cls}
                    </option>
                  ))}
                </select>
              </div>

              {editStudentError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {editStudentError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEditStudent}
                className="px-5 py-2 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer disabled:opacity-60"
              >
                {savingEditStudent ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Essay Grading Modal */}
      {gradingSubmission && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white border border-slate-200 rounded-2xl p-6 max-h-[85vh] overflow-y-auto space-y-5">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Koreksi Essay: {gradingSubmission.studentName}
                </h3>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  NISN {gradingSubmission.studentNisn} · {gradingSubmission.examTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGradingSubmission(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {gradingQuestions.length === 0 ? (
              <p className="text-sm text-slate-500">Memuat soal essay...</p>
            ) : (
              <div className="space-y-4">
                {gradingQuestions.map((q, idx) => (
                  <div key={q.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                    <p className="text-xs font-semibold text-slate-500">
                      Essay {idx + 1} · Maksimal {q.points} poin
                    </p>
                    <p className="text-sm font-semibold text-slate-900">{q.prompt}</p>
                    {q.rubric && (
                      <p className="text-xs text-slate-600">Rubrik Guru: {q.rubric}</p>
                    )}
                    <div className="p-3 rounded-lg bg-white border border-slate-200 text-sm text-slate-800 whitespace-pre-wrap">
                      {gradingSubmission.essayAnswers[q.id] || '(Siswa tidak mengisi jawaban)'}
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <label className="text-xs font-semibold text-slate-700">
                        Skor Diberikan (0–{q.points}):
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={q.points}
                        value={essayScoreDraft[q.id] ?? 0}
                        onChange={(e) =>
                          setEssayScoreDraft((prev) => ({
                            ...prev,
                            [q.id]: Math.min(q.points, Math.max(0, Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-24 h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-right"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setGradingSubmission(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingGrade}
                onClick={() => void handleSaveEssayGrades()}
                className="px-5 py-2 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer disabled:opacity-60"
              >
                {savingGrade ? 'Menyimpan...' : 'Simpan Nilai & Terbitkan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (Sesi Ujian & Database Nilai) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {deleteTarget.kind === 'exam'
                      ? 'Hapus Sesi Ujian?'
                      : deleteTarget.kind === 'submission'
                        ? 'Hapus Data Nilai Siswa?'
                        : 'Hapus Semua Nilai Ditampilkan?'}
                  </h3>
                  <p className="text-xs text-slate-500">Tindakan ini tidak dapat dibatalkan.</p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingItem}
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Tutup konfirmasi hapus"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-sm text-slate-700 leading-relaxed space-y-2">
              {deleteTarget.kind === 'exam' && (
                <>
                  <p>
                    Anda akan menghapus sesi ujian{' '}
                    <span className="font-semibold text-slate-900">
                      {deleteTarget.exam.title}
                    </span>{' '}
                    (Kode:{' '}
                    <span className="font-mono font-semibold">{deleteTarget.exam.accessCode}</span>)
                    beserta seluruh soal di dalam bank soalnya.
                  </p>
                  <p className="text-xs text-slate-500">
                    Nilai siswa yang sudah tersimpan di Database Nilai tetap ada kecuali Anda menghapusnya terpisah di tab Koreksi &amp; Nilai.
                  </p>
                </>
              )}

              {deleteTarget.kind === 'submission' && (
                <>
                  <p>
                    Anda akan menghapus hasil ujian &amp; nilai milik{' '}
                    <span className="font-semibold text-slate-900">
                      {deleteTarget.submission.studentName}
                    </span>{' '}
                    ({deleteTarget.submission.studentNisn}) pada ujian{' '}
                    <span className="font-semibold text-slate-900">
                      {deleteTarget.submission.examTitle}
                    </span>
                    .
                  </p>
                  <p className="text-xs text-slate-500">
                    Sesi ujian aktif siswa tersebut juga akan direset sehingga siswa dapat mengerjakan ulang jika diperlukan.
                  </p>
                </>
              )}

              {deleteTarget.kind === 'all_submissions' && (
                <>
                  <p>
                    Anda akan menghapus{' '}
                    <span className="font-semibold text-red-700">
                      {deleteTarget.items.length} data nilai
                    </span>{' '}
                    untuk <span className="font-semibold">{deleteTarget.label}</span> beserta sesi ujian siswa terkait.
                  </p>
                  <p className="text-xs text-slate-500">
                    Pastikan Anda sudah mengunduh rekap PDF bila masih memerlukan arsip nilai.
                  </p>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={deletingItem}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingItem}
                onClick={() => void handleConfirmDelete()}
                className="px-5 py-2 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-60"
              >
                {deletingItem ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PdfPreviewModal pdf={pdfPreview} onClose={() => setPdfPreview(null)} />
    </section>
  );
}
