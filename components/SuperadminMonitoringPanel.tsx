'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Info,
  MonitorCheck,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  classifyPresenceState,
  ComputedPresenceState,
  formatActivityDateTime,
  formatClockOnly,
  formatRelativePresence,
  logAppActivity,
} from '@/lib/activityLogger';
import { downloadActivityLogsExcel } from '@/lib/spreadsheetImport';
import {
  ActivityLogCategory,
  ActivityLogRecord,
  ActivityLogSeverity,
  UserPresenceRecord,
} from '@/lib/types';

interface SuperadminMonitoringPanelProps {
  isAdmin: boolean;
  adminUid: string;
  adminName: string;
  adminEmail: string;
}

type PresenceFilter = 'all' | 'online_only' | 'teachers' | 'students' | 'offline';

const CATEGORY_LABELS: Record<ActivityLogCategory, string> = {
  auth: 'Autentikasi',
  profile: 'Profil',
  student: 'Data Siswa',
  exam: 'Ujian & Soal',
  proctor: 'Pengawas',
  grade: 'Nilai & Essay',
  export: 'Ekspor File',
  system: 'Sistem',
};

export function SuperadminMonitoringPanel({
  isAdmin,
  adminUid,
  adminName,
  adminEmail,
}: SuperadminMonitoringPanelProps) {
  const [presenceList, setPresenceList] = useState<UserPresenceRecord[]>([]);
  const [logs, setLogs] = useState<ActivityLogRecord[]>([]);
  const [loadingPresence, setLoadingPresence] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelNotice, setPanelNotice] = useState<string | null>(null);

  // Filters
  const [presenceFilter, setPresenceFilter] = useState<PresenceFilter>('all');
  const [presenceSearch, setPresenceSearch] = useState('');
  const [logCategoryFilter, setLogCategoryFilter] = useState<'all' | ActivityLogCategory>('all');
  const [logSeverityFilter, setLogSeverityFilter] = useState<'all' | ActivityLogSeverity>('all');
  const [logSearch, setLogSearch] = useState('');

  // Clear logs confirmation
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  // Live ticker (pure UI elapsed-time update, zero Firestore reads)
  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15000);
    return () => window.clearInterval(timer);
  }, [isAdmin]);

  // Real-time listeners strictly scoped to Superadmin tab mount
  useEffect(() => {
    if (!isAdmin) return;

    const presenceQuery = query(
      collection(db, 'user_presence'),
      orderBy('updatedAt', 'desc'),
      limit(150)
    );
    const logsQuery = query(
      collection(db, 'activity_logs'),
      orderBy('createdAt', 'desc'),
      limit(250)
    );

    const unsubPresence = onSnapshot(
      presenceQuery,
      (snap) => {
        setPresenceList(snap.docs.map((d) => d.data() as UserPresenceRecord));
        setLoadingPresence(false);
      },
      (err) => {
        console.error('Gagal memantau user_presence:', err);
        setPanelError('Tidak dapat memuat status user online. Pastikan aturan Firestore telah diperbarui.');
        setLoadingPresence(false);
      }
    );

    const unsubLogs = onSnapshot(
      logsQuery,
      (snap) => {
        setLogs(snap.docs.map((d) => d.data() as ActivityLogRecord));
        setLoadingLogs(false);
      },
      (err) => {
        console.error('Gagal memantau activity_logs:', err);
        setPanelError('Tidak dapat memuat log aktivitas. Pastikan Anda login sebagai Superadmin.');
        setLoadingLogs(false);
      }
    );

    return () => {
      unsubPresence();
      unsubLogs();
    };
  }, [isAdmin]);

  const handleManualRefresh = useCallback(async () => {
    if (!isAdmin || refreshing) return;
    setRefreshing(true);
    setPanelError(null);
    try {
      const [pSnap, lSnap] = await Promise.all([
        getDocs(query(collection(db, 'user_presence'), orderBy('updatedAt', 'desc'), limit(150))),
        getDocs(query(collection(db, 'activity_logs'), orderBy('createdAt', 'desc'), limit(250))),
      ]);
      setPresenceList(pSnap.docs.map((d) => d.data() as UserPresenceRecord));
      setLogs(lSnap.docs.map((d) => d.data() as ActivityLogRecord));
      setNowMs(Date.now());
    } catch (err) {
      console.error('Gagal menyegarkan panel monitoring:', err);
      setPanelError('Gagal menyegarkan data monitoring. Periksa koneksi internet Anda.');
    } finally {
      setRefreshing(false);
    }
  }, [isAdmin, refreshing]);

  const enrichedPresence = useMemo(() => {
    return presenceList.map((item) => ({
      record: item,
      computedState: classifyPresenceState(item, nowMs),
    }));
  }, [presenceList, nowMs]);

  const presenceSummary = useMemo(() => {
    let totalOnline = 0;
    let teachersOnline = 0;
    let studentsInExam = 0;
    let idleCount = 0;
    for (const item of enrichedPresence) {
      const activeOnline =
        item.computedState === 'online' || item.computedState === 'in_exam';
      if (activeOnline) {
        totalOnline += 1;
        if (item.record.userType === 'student') {
          studentsInExam += 1;
        } else {
          teachersOnline += 1;
        }
      } else if (item.computedState === 'idle') {
        idleCount += 1;
      }
    }
    return { totalOnline, teachersOnline, studentsInExam, idleCount };
  }, [enrichedPresence]);

  const filteredPresence = useMemo(() => {
    const q = presenceSearch.trim().toLowerCase();
    return enrichedPresence.filter(({ record, computedState }) => {
      if (
        presenceFilter === 'online_only' &&
        computedState !== 'online' &&
        computedState !== 'in_exam'
      ) {
        return false;
      }
      if (presenceFilter === 'teachers' && record.userType === 'student') {
        return false;
      }
      if (presenceFilter === 'students' && record.userType !== 'student') {
        return false;
      }
      if (presenceFilter === 'offline' && computedState !== 'offline') {
        return false;
      }
      if (!q) return true;
      return (
        record.displayName.toLowerCase().includes(q) ||
        record.email.toLowerCase().includes(q) ||
        record.actorId.toLowerCase().includes(q) ||
        record.kelas.toLowerCase().includes(q) ||
        record.currentView.toLowerCase().includes(q) ||
        record.examTitle.toLowerCase().includes(q)
      );
    });
  }, [enrichedPresence, presenceFilter, presenceSearch]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((item) => {
      if (logCategoryFilter !== 'all' && item.category !== logCategoryFilter) {
        return false;
      }
      if (logSeverityFilter !== 'all' && item.severity !== logSeverityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.action.toLowerCase().includes(q) ||
        item.actorName.toLowerCase().includes(q) ||
        item.actorEmail.toLowerCase().includes(q) ||
        item.actorId.toLowerCase().includes(q) ||
        item.targetLabel.toLowerCase().includes(q) ||
        item.details.toLowerCase().includes(q)
      );
    });
  }, [logs, logCategoryFilter, logSeverityFilter, logSearch]);

  const warningAndCriticalCount = useMemo(
    () => logs.filter((l) => l.severity === 'warning' || l.severity === 'critical').length,
    [logs]
  );

  const handleExportLogsExcel = () => {
    setPanelError(null);
    try {
      const fileName = downloadActivityLogsExcel(
        filteredLogs,
        filteredPresence.map((p) => p.record),
        adminName
      );
      setPanelNotice(`File log dan status user online (${fileName}) berhasil diunduh.`);
      void logAppActivity({
        category: 'export',
        severity: 'info',
        action: 'Ekspor Log Aktivitas Excel',
        actorType: 'superadmin',
        actorId: adminUid,
        actorName: adminName,
        actorEmail: adminEmail,
        targetId: fileName,
        targetLabel: `${filteredLogs.length} log · ${filteredPresence.length} user`,
        details: 'Superadmin mengunduh rekap log aktivitas & status user online.',
        teacherId: adminUid,
      });
    } catch (err) {
      console.error('Gagal mengekspor log Excel:', err);
      setPanelError('Gagal membuat file Excel log aktivitas.');
    }
  };

  const handleConfirmClearLogs = async () => {
    if (!isAdmin || clearingLogs || logs.length === 0) return;
    setClearingLogs(true);
    setPanelError(null);
    try {
      const targetLogs = logs.slice();
      const CHUNK_SIZE = 400;
      for (let i = 0; i < targetLogs.length; i += CHUNK_SIZE) {
        const chunk = targetLogs.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.delete(doc(db, 'activity_logs', item.logId));
        }
        await batch.commit();
      }
      setConfirmClearOpen(false);
      setPanelNotice(`${targetLogs.length} catatan log aktivitas berhasil dibersihkan.`);
      void logAppActivity({
        category: 'system',
        severity: 'warning',
        action: 'Pembersihan Log Aktivitas',
        actorType: 'superadmin',
        actorId: adminUid,
        actorName: adminName,
        actorEmail: adminEmail,
        targetId: 'activity_logs',
        targetLabel: `${targetLogs.length} entri dihapus`,
        details: 'Superadmin membersihkan riwayat log aktivitas lama.',
        teacherId: adminUid,
      });
    } catch (err) {
      console.error('Gagal membersihkan log:', err);
      setPanelError('Gagal membersihkan log aktivitas. Silakan coba lagi.');
    } finally {
      setClearingLogs(false);
    }
  };

  if (!isAdmin) return null;

  const renderPresenceState = (state: ComputedPresenceState) => {
    if (state === 'in_exam') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
          <Activity className="w-3.5 h-3.5 shrink-0" />
          Sedang Ujian
        </span>
      );
    }
    if (state === 'online') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Online
        </span>
      );
    }
    if (state === 'idle') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Baru Aktif
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
        Offline
      </span>
    );
  };

  const renderSeverityLabel = (severity: ActivityLogSeverity) => {
    if (severity === 'critical') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          Kritis
        </span>
      );
    }
    if (severity === 'warning') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Peringatan
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
        <Info className="w-3.5 h-3.5 shrink-0 text-blue-600" />
        Info
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Panel Superadmin */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-[#0B4F3C]">Akses Khusus Superadmin</span>
            <span aria-hidden="true">·</span>
            <span>Pemantauan Real-Time Kehadiran &amp; Audit Aktivitas</span>
          </div>
          <h2 className="text-xl font-bold text-slate-900">
            Pantau User Online &amp; Log Lengkap Sistem
          </h2>
          <p className="text-xs text-slate-500">
            Menampilkan pengguna yang sedang aktif (Superadmin, Guru, dan Siswa Ujian) beserta jejak aktivitas sistem secara real-time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-700 ${refreshing ? 'animate-spin' : ''}`} />
            Segarkan
          </button>

          <button
            type="button"
            onClick={handleExportLogsExcel}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Ekspor Log Excel
          </button>

          {logs.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-red-200 bg-white text-red-700 text-xs font-semibold hover:bg-red-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Bersihkan Log
            </button>
          )}
        </div>
      </div>

      {panelError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{panelError}</span>
          <button
            type="button"
            onClick={() => setPanelError(null)}
            className="text-red-700 hover:text-red-900 cursor-pointer"
            aria-label="Tutup pesan error monitoring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {panelNotice && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-3">
          <span>{panelNotice}</span>
          <button
            type="button"
            onClick={() => setPanelNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            aria-label="Tutup notifikasi monitoring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <MonitorCheck className="w-3.5 h-3.5 text-emerald-700" />
            User Online Saat Ini
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {presenceSummary.totalOnline}
          </p>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {presenceSummary.idleCount} baru aktif (idle)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-blue-700" />
            Guru &amp; Admin Online
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {presenceSummary.teachersOnline}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            Aktif di dashboard guru
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-blue-700" />
            Siswa Online Ujian
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {presenceSummary.studentsInExam}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            Sedang berada di ruang ujian
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-slate-600" />
            Catatan Log Tercatat
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {logs.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {warningAndCriticalCount} peringatan / kritis
          </p>
        </div>
      </div>

      {/* SECTION 1: PANTAU USER ONLINE */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Daftar Kehadiran &amp; Status User Online
            </h3>
            <p className="text-xs text-slate-500">
              Detak kehadiran diperbarui otomatis saat pengguna login, membuka menu, atau sinkronisasi ujian 3 menit.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'online_only', label: 'Online' },
                  { id: 'teachers', label: 'Guru/Admin' },
                  { id: 'students', label: 'Siswa' },
                  { id: 'offline', label: 'Offline' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPresenceFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    presenceFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={presenceSearch}
                onChange={(e) => setPresenceSearch(e.target.value)}
                placeholder="Cari nama, email, NISN..."
                className="h-9 pl-8 pr-3 rounded-xl border border-slate-300 text-xs w-52 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>

        {loadingPresence ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Memuat status kehadiran pengguna...
          </div>
        ) : filteredPresence.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Belum ada pengguna yang cocok dengan filter status online saat ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Pengguna</th>
                  <th className="py-2.5 px-4">Peran</th>
                  <th className="py-2.5 px-4">Kelas</th>
                  <th className="py-2.5 px-4">Aktivitas / Lokasi Layar</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Terakhir Aktif</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredPresence.map(({ record, computedState }) => (
                  <tr key={record.presenceId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-slate-900 text-xs sm:text-sm">
                        {record.displayName}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        {record.email || `NISN ${record.actorId}`}
                      </p>
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {record.userType === 'superadmin'
                        ? 'Superadmin'
                        : record.userType === 'teacher'
                          ? 'Guru'
                          : 'Siswa'}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap">
                      {record.kelas || '-'}
                    </td>
                    <td className="py-2.5 px-4">
                      <p className="text-xs font-medium text-slate-800">{record.currentView}</p>
                      {record.examTitle && (
                        <p className="text-[11px] text-slate-500 truncate max-w-[240px]">
                          Ujian: {record.examTitle}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {renderPresenceState(computedState)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <p className="text-xs font-medium text-slate-800">
                        {formatRelativePresence(record.updatedAt, nowMs)}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {formatClockOnly(record.updatedAt)}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SECTION 2: LOG AKTIVITAS LENGKAP */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Log Aktivitas Lengkap Sistem ({filteredLogs.length})
            </h3>
            <p className="text-xs text-slate-500">
              Catatan audit kronologis login, perubahan profil, kelola NISN &amp; bank soal, pelanggaran pengawas, koreksi nilai, serta ekspor dokumen.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={logCategoryFilter}
              onChange={(e) =>
                setLogCategoryFilter(e.target.value as 'all' | ActivityLogCategory)
              }
              aria-label="Filter kategori log"
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-700"
            >
              <option value="all">Semua Kategori</option>
              {(Object.keys(CATEGORY_LABELS) as ActivityLogCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>

            <select
              value={logSeverityFilter}
              onChange={(e) =>
                setLogSeverityFilter(e.target.value as 'all' | ActivityLogSeverity)
              }
              aria-label="Filter tingkat log"
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-700"
            >
              <option value="all">Semua Tingkat</option>
              <option value="info">Info</option>
              <option value="warning">Peringatan</option>
              <option value="critical">Kritis</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Cari aktivitas, pelaku, rincian..."
                className="h-9 pl-8 pr-3 rounded-xl border border-slate-300 text-xs w-56 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>

        {loadingLogs ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Memuat catatan log aktivitas...
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Belum ada catatan log yang sesuai filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Waktu</th>
                  <th className="py-2.5 px-4">Pelaku</th>
                  <th className="py-2.5 px-4">Kategori</th>
                  <th className="py-2.5 px-4">Aktivitas &amp; Target</th>
                  <th className="py-2.5 px-4">Rincian</th>
                  <th className="py-2.5 px-4 text-right">Tingkat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredLogs.map((item) => (
                  <tr key={item.logId} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatActivityDateTime(item.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{item.actorName}</p>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {item.actorType === 'superadmin'
                          ? 'Superadmin'
                          : item.actorType === 'teacher'
                            ? 'Guru'
                            : 'Siswa'}{' '}
                        · {item.actorEmail || `NISN ${item.actorId}`}
                        {item.actorKelas ? ` · Kls ${item.actorKelas}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-700 whitespace-nowrap">
                      {CATEGORY_LABELS[item.category] || item.category}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{item.action}</p>
                      {item.targetLabel && (
                        <p className="text-[11px] text-slate-600 mt-0.5">{item.targetLabel}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-sm leading-relaxed">
                      {item.details || '-'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {renderSeverityLabel(item.severity)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Konfirmasi Bersihkan Log Modal */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Bersihkan Log Aktivitas?
                  </h3>
                  <p className="text-xs text-slate-500">
                    Khusus Superadmin · Tindakan permanen.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={clearingLogs}
                onClick={() => setConfirmClearOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Tutup konfirmasi bersihkan log"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-slate-700 leading-relaxed">
              Anda akan menghapus <span className="font-semibold text-red-700">{logs.length}</span> catatan log aktivitas yang tersimpan saat ini. Pastikan Anda sudah menekan <span className="font-semibold">Ekspor Log Excel</span> terlebih dahulu jika masih membutuhkan arsip audit.
            </p>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={clearingLogs}
                onClick={() => setConfirmClearOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={clearingLogs}
                onClick={() => void handleConfirmClearLogs()}
                className="px-5 py-2 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-60"
              >
                {clearingLogs ? 'Menghapus...' : 'Ya, Bersihkan Log'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
