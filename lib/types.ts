export type ExamStatus = 'draft' | 'active' | 'closed';
export type QuestionType = 'mc' | 'essay';
export type MCOption = 'A' | 'B' | 'C' | 'D';
export type SessionStatus = 'in_progress' | 'flagged' | 'submitted' | 'locked';
export type GradingStatus = 'auto_graded' | 'needs_essay_review' | 'completed';
export type TeacherApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface TeacherProfile {
  uid: string;
  displayName: string;
  email: string;
  schoolName: string;
  kelas?: string;
  approvalStatus: TeacherApprovalStatus;
  reviewedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentRecord {
  nisn: string;
  nama: string;
  kelas: string;
  active: boolean;
  teacherId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionRecord {
  id: string;
  examId: string;
  order: number;
  type: QuestionType;
  prompt: string;
  imageUrl?: string;
  options: string[];
  points: number;
  answerHash: string;
  rubric: string;
  teacherId: string;
  createdAt?: unknown;
}

export interface ExamRecord {
  id: string;
  title: string;
  subject: string;
  kelas: string;
  accessCode: string;
  durationMinutes: number;
  passingGrade: number;
  maxWarnings: number;
  status: ExamStatus;
  questionCount: number;
  questions?: QuestionRecord[];
  teacherId: string;
  teacherName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AnswerKeyRecord {
  questionId: string;
  examId: string;
  correctOption: MCOption | '';
  teacherId: string;
}

export interface ExamSessionRecord {
  sessionId: string;
  examId: string;
  examTitle: string;
  accessCode: string;
  studentNisn: string;
  studentName: string;
  studentKelas: string;
  teacherId: string;
  status: SessionStatus;
  warningsCount: number;
  lastViolationReason: string;
  answeredCount: number;
  totalQuestions: number;
  remainingSeconds: number;
  mcAnswers?: Record<string, MCOption>;
  essayAnswers?: Record<string, string>;
  startedAt?: unknown;
  updatedAt?: unknown;
}

export interface SubmissionRecord {
  submissionId: string;
  examId: string;
  examTitle: string;
  subject: string;
  studentNisn: string;
  studentName: string;
  studentKelas: string;
  teacherId: string;
  mcAnswers: Record<string, MCOption>;
  essayAnswers: Record<string, string>;
  essayScores: Record<string, number>;
  mcScore: number;
  mcMaxScore: number;
  essayScore: number;
  essayMaxScore: number;
  finalScore: number;
  gradingStatus: GradingStatus;
  warningsCount: number;
  violationEvents: string[];
  durationUsedSeconds: number;
  submittedAt?: unknown;
  updatedAt?: unknown;
}

export type PresenceUserType = 'superadmin' | 'teacher' | 'student';
export type PresenceStatus = 'online' | 'in_exam' | 'offline';

export interface UserPresenceRecord {
  presenceId: string;
  userType: PresenceUserType;
  actorId: string;
  displayName: string;
  email: string;
  kelas: string;
  status: PresenceStatus;
  currentView: string;
  examId: string;
  examTitle: string;
  teacherId: string;
  updatedAt?: unknown;
}

export type ActivityLogCategory =
  | 'auth'
  | 'profile'
  | 'student'
  | 'exam'
  | 'proctor'
  | 'grade'
  | 'export'
  | 'system';

export type ActivityLogSeverity = 'info' | 'warning' | 'critical';

export interface ActivityLogRecord {
  logId: string;
  category: ActivityLogCategory;
  severity: ActivityLogSeverity;
  action: string;
  actorType: PresenceUserType;
  actorId: string;
  actorName: string;
  actorEmail: string;
  actorKelas: string;
  targetId: string;
  targetLabel: string;
  details: string;
  teacherId: string;
  createdAt?: unknown;
}

export const SCHOOL_NAME = 'SD BOPKRI Gondolayu';
export const ADMIN_EMAIL = 'sdbopkri.gondolayu@gmail.com';
export const SUPER_ADMIN_EMAILS: readonly string[] = [
  'sdbopkri.gondolayu@gmail.com',
  'bogotaacademiccenter@gmail.com',
];

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return SUPER_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

export const CLASS_OPTIONS: readonly string[] = [
  '1.1',
  '1.2',
  '2.1',
  '2.2',
  '3.1',
  '3.2',
  '4.1',
  '4.2',
  '5.1',
  '5.2',
  '6.1',
  '6.2',
];

export const OPTION_LETTERS: MCOption[] = ['A', 'B', 'C', 'D'];
