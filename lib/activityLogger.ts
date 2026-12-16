import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import {
  ActivityLogCategory,
  ActivityLogSeverity,
  PresenceStatus,
  PresenceUserType,
  UserPresenceRecord,
} from './types';

function cleanId(value: string, fallback = 'unknown'): string {
  const sanitized = (value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]+/g, '_')
    .slice(0, 120);
  return sanitized || fallback;
}

function cleanText(value: string | undefined | null, maxLen: number, fallback = ''): string {
  if (!value) return fallback;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

export function generateLogId(): string {
  const rand = Math.random().toString(36).slice(2, 8).replace(/[^a-zA-Z0-9]/g, 'x');
  return `log_${Date.now()}_${rand}`;
}

export function extractTimestampMillis(value: unknown): number {
  if (!value) return 0;
  try {
    if (value instanceof Date) return value.getTime();
    if (
      typeof value === 'object' &&
      value !== null &&
      'toMillis' in value &&
      typeof (value as { toMillis?: unknown }).toMillis === 'function'
    ) {
      return (value as { toMillis: () => number }).toMillis();
    }
    if (
      typeof value === 'object' &&
      value !== null &&
      'toDate' in value &&
      typeof (value as { toDate?: unknown }).toDate === 'function'
    ) {
      return (value as { toDate: () => Date }).toDate().getTime();
    }
    if (
      typeof value === 'object' &&
      value !== null &&
      'seconds' in value &&
      typeof (value as { seconds?: unknown }).seconds === 'number'
    ) {
      return (value as { seconds: number }).seconds * 1000;
    }
    if (typeof value === 'number' || typeof value === 'string') {
      const parsed = new Date(value).getTime();
      return Number.isNaN(parsed) ? 0 : parsed;
    }
  } catch {
    return 0;
  }
  return 0;
}

export function formatActivityDateTime(value: unknown): string {
  const ms = extractTimestampMillis(value);
  if (!ms) return '-';
  try {
    return new Date(ms).toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    });
  } catch {
    return '-';
  }
}

export function formatClockOnly(value: unknown): string {
  const ms = extractTimestampMillis(value);
  if (!ms) return '-';
  try {
    return new Date(ms).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '-';
  }
}

export function formatRelativePresence(value: unknown, nowMs: number): string {
  const ms = extractTimestampMillis(value);
  if (!ms) return 'Baru saja';
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 30) return 'Baru saja';
  if (diffSec < 60) return `${diffSec} dtk lalu`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} hari lalu`;
}

export type ComputedPresenceState = 'online' | 'in_exam' | 'idle' | 'offline';

export function classifyPresenceState(
  record: UserPresenceRecord,
  nowMs: number
): ComputedPresenceState {
  if (record.status === 'offline') return 'offline';
  const updatedMs = extractTimestampMillis(record.updatedAt);
  if (!updatedMs) {
    return record.status === 'in_exam' ? 'in_exam' : 'online';
  }
  const ageSec = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));
  if (ageSec <= 240) {
    return record.status === 'in_exam' ? 'in_exam' : 'online';
  }
  if (ageSec <= 900) {
    return 'idle';
  }
  return 'offline';
}

export interface UpsertPresenceParams {
  userType: PresenceUserType;
  actorId: string;
  displayName: string;
  email?: string;
  kelas?: string;
  status: PresenceStatus;
  currentView: string;
  examId?: string;
  examTitle?: string;
  teacherId?: string;
}

export async function upsertUserPresence(params: UpsertPresenceParams): Promise<void> {
  try {
    const safeActorId = cleanId(params.actorId, '');
    if (!safeActorId) return;
    const prefix = params.userType === 'student' ? 'student_' : 'teacher_';
    const presenceId = cleanId(`${prefix}${safeActorId}`, '');
    if (!presenceId) return;

    await setDoc(doc(db, 'user_presence', presenceId), {
      presenceId,
      userType: params.userType,
      actorId: safeActorId,
      displayName: cleanText(params.displayName, 120, 'Pengguna Exambogo'),
      email: params.userType === 'student' ? '' : cleanText(params.email, 200, ''),
      kelas: cleanText(params.kelas, 20, ''),
      status: params.status,
      currentView: cleanText(params.currentView, 120, 'Portal Exambogo'),
      examId: cleanText(params.examId, 128, ''),
      examTitle: cleanText(params.examTitle, 140, ''),
      teacherId: cleanText(params.teacherId, 128, safeActorId),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Pembaruan status online dilewati:', err);
  }
}

export interface LogActivityParams {
  category: ActivityLogCategory;
  severity?: ActivityLogSeverity;
  action: string;
  actorType: PresenceUserType;
  actorId: string;
  actorName: string;
  actorEmail?: string;
  actorKelas?: string;
  targetId?: string;
  targetLabel?: string;
  details?: string;
  teacherId?: string;
}

export async function logAppActivity(params: LogActivityParams): Promise<void> {
  try {
    const safeActorId = cleanId(params.actorId, '');
    if (!safeActorId) return;
    const logId = generateLogId();

    await setDoc(doc(db, 'activity_logs', logId), {
      logId,
      category: params.category,
      severity: params.severity || 'info',
      action: cleanText(params.action, 100, 'Aktivitas Sistem'),
      actorType: params.actorType,
      actorId: safeActorId,
      actorName: cleanText(params.actorName, 120, 'Pengguna'),
      actorEmail: params.actorType === 'student' ? '' : cleanText(params.actorEmail, 200, ''),
      actorKelas: cleanText(params.actorKelas, 20, ''),
      targetId: cleanText(params.targetId, 128, ''),
      targetLabel: cleanText(params.targetLabel, 160, ''),
      details: cleanText(params.details, 500, ''),
      teacherId: cleanText(params.teacherId, 128, safeActorId),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Pencatatan log aktivitas dilewati:', err);
  }
}
