import * as XLSX from 'xlsx';
import {
  classifyPresenceState,
  formatActivityDateTime,
} from './activityLogger';
import { formatDurationText, isSafeImageUrl } from './examUtils';
import {
  ActivityLogRecord,
  ExamRecord,
  MCOption,
  QuestionType,
  SCHOOL_NAME,
  SubmissionRecord,
  UserPresenceRecord,
} from './types';

export interface ParsedStudentRow {
  rowNumber: number;
  nisn: string;
  nama: string;
  kelas: string;
  active: boolean;
}

export interface ParsedQuestionRow {
  rowNumber: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctOption: MCOption | '';
  points: number;
  rubric: string;
  imageUrl: string;
}

export interface ImportRowError {
  rowNumber: number;
  message: string;
}

export interface StudentParseResult {
  rows: ParsedStudentRow[];
  errors: ImportRowError[];
  totalDataRows: number;
}

export interface QuestionParseResult {
  rows: ParsedQuestionRow[];
  errors: ImportRowError[];
  totalDataRows: number;
}

const ALLOWED_EXTENSIONS = ['.csv', '.xlsx', '.xls'];

export function isSupportedSpreadsheetFile(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-\/]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

function detectCsvDelimiter(csvText: string): string {
  const firstLine = csvText.split(/\r?\n/)[0] || '';
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas += 1;
      if (ch === ';') semicolons += 1;
    }
  }
  return semicolons > commas ? ';' : ',';
}

async function readSpreadsheetMatrix(file: File): Promise<string[][]> {
  if (!isSupportedSpreadsheetFile(file.name)) {
    throw new Error('Format file tidak didukung. Gunakan file .csv, .xlsx, atau .xls.');
  }

  const lower = file.name.trim().toLowerCase();
  let workbook: XLSX.WorkBook;

  if (lower.endsWith('.csv')) {
    const rawText = await file.text();
    const cleanText = rawText.replace(/^\uFEFF/, '');
    const delimiter = detectCsvDelimiter(cleanText);
    workbook = XLSX.read(cleanText, {
      type: 'string',
      FS: delimiter,
      raw: true,
    });
  } else {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(buffer, { type: 'array' });
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File tidak memiliki sheet atau data yang dapat dibaca.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });

  return matrix
    .map((row) => row.map((cell) => String(cell ?? '').trim()))
    .filter((row) => row.some((cell) => cell !== ''));
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const exact = headers.indexOf(alias);
    if (exact !== -1) return exact;
  }
  for (let i = 0; i < headers.length; i += 1) {
    if (aliases.some((alias) => headers[i].includes(alias))) {
      return i;
    }
  }
  return -1;
}

function parseActiveFlag(raw: string): boolean {
  const norm = raw.trim().toLowerCase();
  if (!norm) return true;
  if (['nonaktif', 'tidak', 'no', 'false', '0', 'inactive', 'n'].includes(norm)) {
    return false;
  }
  return true;
}

function parseQuestionTypeValue(raw: string, hasMcOptions: boolean): QuestionType | null {
  const norm = raw.trim().toLowerCase();
  if (!norm) {
    return hasMcOptions ? 'mc' : 'essay';
  }
  if (
    norm === 'pg' ||
    norm === 'mc' ||
    norm.includes('pilihan') ||
    norm.includes('multiple') ||
    norm === 'ganda'
  ) {
    return 'mc';
  }
  if (norm === 'essay' || norm === 'esai' || norm === 'uraian' || norm === 'isian') {
    return 'essay';
  }
  return null;
}

function parseCorrectMcOption(raw: string): MCOption | '' {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^JAWABAN\s+/, '')
    .replace(/^OPSI\s+/, '')
    .replace(/[^A-D]/g, '');
  if (cleaned === 'A' || cleaned === 'B' || cleaned === 'C' || cleaned === 'D') {
    return cleaned;
  }
  return '';
}

export async function parseStudentsFile(
  file: File,
  fallbackKelas: string
): Promise<StudentParseResult> {
  const matrix = await readSpreadsheetMatrix(file);
  if (matrix.length < 2) {
    throw new Error('File siswa harus berisi baris header dan minimal 1 baris data.');
  }

  const headers = matrix[0].map(normalizeHeader);
  const nisnIdx = findColumnIndex(headers, ['nisn', 'no_nisn', 'nomor_nisn', 'id_siswa']);
  const namaIdx = findColumnIndex(headers, [
    'nama',
    'nama_lengkap',
    'nama_siswa',
    'student_name',
    'name',
  ]);
  const kelasIdx = findColumnIndex(headers, ['kelas', 'class', 'rombel']);
  const activeIdx = findColumnIndex(headers, ['status', 'aktif', 'active']);

  if (nisnIdx === -1 || namaIdx === -1) {
    throw new Error(
      'Header kolom wajib tidak ditemukan. Pastikan file memiliki kolom "NISN" dan "Nama".'
    );
  }

  const dedupedByNisn = new Map<string, ParsedStudentRow>();
  const errors: ImportRowError[] = [];
  const dataRows = matrix.slice(1);

  for (let i = 0; i < dataRows.length; i += 1) {
    const row = dataRows[i];
    const rowNumber = i + 2;

    const rawNisn = (row[nisnIdx] ?? '').replace(/[^0-9]/g, '');
    const rawNama = (row[namaIdx] ?? '').trim().slice(0, 100);
    const rawKelas = (kelasIdx !== -1 ? row[kelasIdx] : '')
      .trim()
      .replace(/^([1-6]),([12])$/, '$1.$2')
      .slice(0, 20);
    const rawActive = activeIdx !== -1 ? row[activeIdx] : '';

    if (!/^[0-9]{8,20}$/.test(rawNisn)) {
      errors.push({
        rowNumber,
        message: `NISN "${row[nisnIdx] || ''}" harus berupa 8–20 digit angka.`,
      });
      continue;
    }

    if (rawNama.length < 2) {
      errors.push({
        rowNumber,
        message: `Nama siswa "${rawNama}" minimal 2 karakter.`,
      });
      continue;
    }

    const kelas = rawKelas || fallbackKelas || '1.1';
    const active = parseActiveFlag(rawActive);

    dedupedByNisn.set(rawNisn, {
      rowNumber,
      nisn: rawNisn,
      nama: rawNama,
      kelas,
      active,
    });
  }

  return {
    rows: Array.from(dedupedByNisn.values()),
    errors,
    totalDataRows: dataRows.length,
  };
}

export async function parseQuestionsFile(file: File): Promise<QuestionParseResult> {
  const matrix = await readSpreadsheetMatrix(file);
  if (matrix.length < 2) {
    throw new Error('File soal harus berisi baris header dan minimal 1 baris soal.');
  }

  const headers = matrix[0].map(normalizeHeader);
  const typeIdx = findColumnIndex(headers, ['tipe', 'jenis', 'type', 'jenis_soal', 'tipe_soal']);
  const promptIdx = findColumnIndex(headers, [
    'pertanyaan',
    'soal',
    'prompt',
    'teks_soal',
    'question',
  ]);
  const optAIdx = findColumnIndex(headers, ['opsi_a', 'pilihan_a', 'option_a', 'pil_a', 'a']);
  const optBIdx = findColumnIndex(headers, ['opsi_b', 'pilihan_b', 'option_b', 'pil_b', 'b']);
  const optCIdx = findColumnIndex(headers, ['opsi_c', 'pilihan_c', 'option_c', 'pil_c', 'c']);
  const optDIdx = findColumnIndex(headers, ['opsi_d', 'pilihan_d', 'option_d', 'pil_d', 'd']);
  const correctIdx = findColumnIndex(headers, [
    'kunci',
    'kunci_jawaban',
    'jawaban',
    'jawaban_benar',
    'correct',
    'answer',
  ]);
  const pointsIdx = findColumnIndex(headers, ['poin', 'bobot', 'nilai', 'points', 'skor']);
  const rubricIdx = findColumnIndex(headers, ['rubrik', 'pedoman', 'pembahasan', 'rubric']);
  const imageIdx = findColumnIndex(headers, [
    'gambar',
    'url_gambar',
    'image',
    'image_url',
    'imageurl',
  ]);

  if (promptIdx === -1) {
    throw new Error(
      'Header kolom pertanyaan tidak ditemukan. Pastikan file memiliki kolom "Pertanyaan" atau "Soal".'
    );
  }

  const rows: ParsedQuestionRow[] = [];
  const errors: ImportRowError[] = [];
  const dataRows = matrix.slice(1);

  for (let i = 0; i < dataRows.length; i += 1) {
    const row = dataRows[i];
    const rowNumber = i + 2;

    const prompt = (row[promptIdx] ?? '').trim().slice(0, 2000);
    if (prompt.length < 3) {
      errors.push({
        rowNumber,
        message: 'Pertanyaan soal minimal 3 karakter.',
      });
      continue;
    }

    const optA = optAIdx !== -1 ? (row[optAIdx] ?? '').trim() : '';
    const optB = optBIdx !== -1 ? (row[optBIdx] ?? '').trim() : '';
    const optC = optCIdx !== -1 ? (row[optCIdx] ?? '').trim() : '';
    const optD = optDIdx !== -1 ? (row[optDIdx] ?? '').trim() : '';
    const hasMcOptions = Boolean(optA || optB || optC || optD);

    const parsedType = parseQuestionTypeValue(
      typeIdx !== -1 ? row[typeIdx] ?? '' : '',
      hasMcOptions
    );
    if (!parsedType) {
      errors.push({
        rowNumber,
        message: `Tipe soal "${row[typeIdx]}" tidak dikenali. Gunakan "PG" atau "Essay".`,
      });
      continue;
    }

    const rawImage = imageIdx !== -1 ? (row[imageIdx] ?? '').trim().slice(0, 500) : '';
    if (rawImage && !isSafeImageUrl(rawImage)) {
      errors.push({
        rowNumber,
        message: 'URL gambar harus diawali https:// atau path relatif /.',
      });
      continue;
    }

    const rawPoints = pointsIdx !== -1 ? Number(row[pointsIdx]) : NaN;
    const defaultPoints = parsedType === 'mc' ? 10 : 20;
    const points = Number.isFinite(rawPoints)
      ? Math.min(100, Math.max(1, Math.round(rawPoints)))
      : defaultPoints;

    if (parsedType === 'mc') {
      if (!optA || !optB) {
        errors.push({
          rowNumber,
          message: 'Soal Pilihan Ganda wajib mengisi minimal Opsi A dan Opsi B.',
        });
        continue;
      }

      const options = [optA, optB, optC, optD].filter((opt, idx) => idx < 2 || opt !== '');
      const correctOption =
        correctIdx !== -1 ? parseCorrectMcOption(row[correctIdx] ?? '') : '';

      if (!correctOption) {
        errors.push({
          rowNumber,
          message: 'Kunci jawaban Pilihan Ganda wajib diisi (A, B, C, atau D).',
        });
        continue;
      }

      const letterIdx = ['A', 'B', 'C', 'D'].indexOf(correctOption);
      if (letterIdx >= options.length) {
        errors.push({
          rowNumber,
          message: `Kunci jawaban "${correctOption}" menunjuk opsi yang kosong.`,
        });
        continue;
      }

      rows.push({
        rowNumber,
        type: 'mc',
        prompt,
        options,
        correctOption,
        points,
        rubric: '',
        imageUrl: rawImage,
      });
    } else {
      const rubric = rubricIdx !== -1 ? (row[rubricIdx] ?? '').trim().slice(0, 500) : '';
      rows.push({
        rowNumber,
        type: 'essay',
        prompt,
        options: [],
        correctOption: '',
        points,
        rubric,
        imageUrl: rawImage,
      });
    }
  }

  return {
    rows,
    errors,
    totalDataRows: dataRows.length,
  };
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function downloadStudentTemplate(format: 'xlsx' | 'csv', defaultKelas = '1.1'): void {
  const headers = ['NISN', 'Nama Lengkap', 'Kelas', 'Status'];
  const sampleRows = [
    ['0123456801', 'Budi Santoso', defaultKelas || '1.1', 'Aktif'],
    ['0123456802', 'Siti Rahayu', defaultKelas || '1.1', 'Aktif'],
  ];

  if (format === 'csv') {
    const lines = [headers, ...sampleRows].map((row) =>
      row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')
    );
    const csvBlob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    triggerBlobDownload(csvBlob, 'template-data-siswa.csv');
    return;
  }

  const sheet = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  // Force text format on NISN column so Excel preserves leading zeros
  for (let r = 1; r <= sampleRows.length; r += 1) {
    const cellRef = XLSX.utils.encode_cell({ r, c: 0 });
    if (sheet[cellRef]) {
      sheet[cellRef].t = 's';
      sheet[cellRef].z = '@';
    }
  }
  sheet['!cols'] = [{ wch: 16 }, { wch: 28 }, { wch: 10 }, { wch: 12 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Data Siswa');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  triggerBlobDownload(
    new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'template-data-siswa.xlsx'
  );
}

export function downloadQuestionTemplate(format: 'xlsx' | 'csv'): void {
  const headers = [
    'Tipe',
    'Pertanyaan',
    'Opsi A',
    'Opsi B',
    'Opsi C',
    'Opsi D',
    'Kunci',
    'Poin',
    'Rubrik',
    'Gambar',
  ];
  const sampleRows = [
    [
      'PG',
      'Hasil dari 25 + 17 adalah ...',
      '32',
      '42',
      '43',
      '52',
      'B',
      '10',
      '',
      '',
    ],
    [
      'PG',
      'Lambang sila pertama Pancasila adalah ...',
      'Bintang',
      'Rantai',
      'Pohon Beringin',
      'Padi dan Kapas',
      'A',
      '10',
      '',
      '',
    ],
    [
      'Essay',
      'Tuliskan 3 contoh sikap menjaga kebersihan lingkungan sekolah!',
      '',
      '',
      '',
      '',
      '',
      '20',
      'Menyebutkan 3 contoh konkret seperti membuang sampah pada tempatnya, piket kelas, dan merawat tanaman.',
      '',
    ],
  ];

  if (format === 'csv') {
    const lines = [headers, ...sampleRows].map((row) =>
      row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')
    );
    const csvBlob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    triggerBlobDownload(csvBlob, 'template-bank-soal.csv');
    return;
  }

  const sheet = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  sheet['!cols'] = [
    { wch: 10 },
    { wch: 46 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 10 },
    { wch: 8 },
    { wch: 42 },
    { wch: 24 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Bank Soal');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  triggerBlobDownload(
    new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'template-bank-soal.xlsx'
  );
}

export interface AnalyticsRecapBucket {
  label: string;
  count: number;
}

export interface AnalyticsRecapExcelParams {
  exam: ExamRecord | null;
  exams: ExamRecord[];
  submissions: SubmissionRecord[];
  summary: {
    total: number;
    avg: number;
    highest: number;
    passed: number;
    passRate: number;
    cleanProctor: number;
    buckets: AnalyticsRecapBucket[];
  };
  teacherName: string;
  filterTitle?: string;
}

function sanitizeExcelFilePart(value: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'Exambogo';
}

function formatSubmissionTimestamp(value: unknown): string {
  if (!value) return '-';
  try {
    let date: Date | null = null;
    if (value instanceof Date) {
      date = value;
    } else if (
      typeof value === 'object' &&
      value !== null &&
      'toDate' in value &&
      typeof (value as { toDate?: unknown }).toDate === 'function'
    ) {
      date = (value as { toDate: () => Date }).toDate();
    } else if (
      typeof value === 'object' &&
      value !== null &&
      'seconds' in value &&
      typeof (value as { seconds?: unknown }).seconds === 'number'
    ) {
      date = new Date((value as { seconds: number }).seconds * 1000);
    } else if (typeof value === 'string' || typeof value === 'number') {
      date = new Date(value);
    }
    if (!date || Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return '-';
  }
}

export function downloadClassAnalyticsExcel({
  exam,
  exams,
  submissions,
  summary,
  teacherName,
  filterTitle = 'Rekap Analitik Nilai',
}: AnalyticsRecapExcelParams): string {
  const examMap = new Map<string, ExamRecord>();
  for (const item of exams) {
    examMap.set(item.id, item);
  }
  if (exam) {
    examMap.set(exam.id, exam);
  }

  const defaultKkm = exam?.passingGrade ?? 75;
  const count = submissions.length;
  const lowest = count > 0 ? Math.min(...submissions.map((s) => s.finalScore)) : 0;
  const needsEssayReviewCount = submissions.filter(
    (s) => s.gradingStatus === 'needs_essay_review'
  ).length;
  const notPassedCount = Math.max(0, summary.total - summary.passed);
  const printDateStr = new Date().toLocaleString('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short',
  });

  // Sheet 1: Ringkasan Analitik
  const summaryRows: Array<Array<string | number>> = [
    ['REKAPITULASI & ANALITIK NILAI UJIAN - EXAMBOGO'],
    ['Sekolah', SCHOOL_NAME],
    ['Cakupan / Judul Ujian', exam ? exam.title : filterTitle],
    ['Mata Pelajaran', exam ? exam.subject : 'Semua Mata Pelajaran'],
    ['Kelas', exam ? `Kelas ${exam.kelas}` : 'Semua Kelas Terfilter'],
    ['Kode Sesi', exam ? exam.accessCode : '-'],
    ['KKM Acuan', defaultKkm],
    ['Durasi Ujian (Menit)', exam ? exam.durationMinutes : '-'],
    ['Guru / Pengunduh', teacherName || 'Guru SD BOPKRI'],
    ['Tanggal Unduh', printDateStr],
    [],
    ['RINGKASAN STATISTIK', 'Nilai', 'Keterangan'],
    ['Total Peserta', summary.total, 'Siswa yang mengumpulkan ujian'],
    ['Rata-Rata Nilai', summary.avg, 'Skala 0 - 100'],
    ['Nilai Tertinggi', summary.highest, 'Skor maksimal yang dicapai peserta'],
    ['Nilai Terendah', lowest, 'Skor minimal yang dicapai peserta'],
    ['Peserta Tuntas KKM', summary.passed, `Nilai >= KKM (${defaultKkm})`],
    ['Peserta Belum Tuntas / Remedial', notPassedCount, `Nilai < KKM (${defaultKkm})`],
    ['Tingkat Ketuntasan KKM', `${summary.passRate}%`, `${summary.passed} dari ${summary.total} siswa`],
    [
      'Kejujuran Ujian (0 Peringatan)',
      summary.cleanProctor,
      `${summary.cleanProctor} dari ${summary.total} siswa tanpa pelanggaran pengawas`,
    ],
    ['Menunggu Koreksi Essay', needsEssayReviewCount, 'Peserta dengan status Perlu Koreksi Essay'],
    [],
    ['DISTRIBUSI RENTANG NILAI', 'Jumlah Siswa', 'Persentase'],
    ...summary.buckets.map((bucket) => {
      const pct =
        summary.total > 0 ? Math.round((bucket.count / summary.total) * 100) : 0;
      return [`Rentang Nilai ${bucket.label}`, bucket.count, `${pct}%`];
    }),
  ];

  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = [{ wch: 34 }, { wch: 36 }, { wch: 44 }];

  // Sheet 2: Detail Nilai Peserta
  const sortedSubmissions = submissions
    .slice()
    .sort((a, b) => {
      if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
      return a.studentName.localeCompare(b.studentName, 'id');
    });

  const detailHeaders = [
    'No',
    'NISN',
    'Nama Siswa',
    'Kelas',
    'Judul Ujian',
    'Mata Pelajaran',
    'Skor PG',
    'Maks PG',
    'Skor Essay',
    'Maks Essay',
    'Nilai Akhir',
    'KKM',
    'Status Kelulusan',
    'Status Koreksi',
    'Peringatan Pengawas',
    'Durasi Pengerjaan',
    'Waktu Pengumpulan',
  ];

  const detailBody: Array<Array<string | number>> =
    sortedSubmissions.length > 0
      ? sortedSubmissions.map((s, idx) => {
          const itemKkm = examMap.get(s.examId)?.passingGrade ?? defaultKkm;
          const kelulusanLabel =
            s.gradingStatus === 'needs_essay_review'
              ? 'Perlu Koreksi Essay'
              : s.finalScore >= itemKkm
                ? 'Tuntas'
                : 'Remedial';
          const koreksiLabel =
            s.gradingStatus === 'needs_essay_review'
              ? 'Menunggu Koreksi Essay'
              : s.gradingStatus === 'completed'
                ? 'Selesai Dikoreksi Guru'
                : 'Dinilai Otomatis';

          return [
            idx + 1,
            String(s.studentNisn || ''),
            s.studentName || '-',
            s.studentKelas || '-',
            s.examTitle || exam?.title || '-',
            s.subject || exam?.subject || '-',
            Number(s.mcScore ?? 0),
            Number(s.mcMaxScore ?? 0),
            (s.essayMaxScore ?? 0) > 0 ? Number(s.essayScore ?? 0) : '-',
            (s.essayMaxScore ?? 0) > 0 ? Number(s.essayMaxScore ?? 0) : '-',
            Number(s.finalScore ?? 0),
            itemKkm,
            kelulusanLabel,
            koreksiLabel,
            Number(s.warningsCount ?? 0),
            formatDurationText(s.durationUsedSeconds),
            formatSubmissionTimestamp(s.submittedAt),
          ];
        })
      : [
          [
            '-',
            '-',
            'Belum ada data pengumpulan ujian',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
          ],
        ];

  const detailSheet = XLSX.utils.aoa_to_sheet([detailHeaders, ...detailBody]);
  if (sortedSubmissions.length > 0) {
    for (let r = 1; r <= sortedSubmissions.length; r += 1) {
      const nisnCellRef = XLSX.utils.encode_cell({ r, c: 1 });
      if (detailSheet[nisnCellRef]) {
        detailSheet[nisnCellRef].t = 's';
        detailSheet[nisnCellRef].z = '@';
      }
      const kelasCellRef = XLSX.utils.encode_cell({ r, c: 3 });
      if (detailSheet[kelasCellRef]) {
        detailSheet[kelasCellRef].t = 's';
        detailSheet[kelasCellRef].z = '@';
      }
    }
  }
  detailSheet['!cols'] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 28 },
    { wch: 10 },
    { wch: 28 },
    { wch: 20 },
    { wch: 10 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 8 },
    { wch: 20 },
    { wch: 24 },
    { wch: 20 },
    { wch: 18 },
    { wch: 22 },
  ];

  // Sheet 3: Rekap per Ujian
  const targetExams = exam ? [exam] : exams;
  const examRecapHeaders = [
    'No',
    'Kode Sesi',
    'Judul Ujian',
    'Mata Pelajaran',
    'Kelas',
    'KKM',
    'Total Peserta',
    'Rata-Rata Nilai',
    'Nilai Tertinggi',
    'Nilai Terendah',
    'Peserta Tuntas',
    'Ketuntasan (%)',
    '0 Peringatan',
  ];

  const examRecapBody: Array<Array<string | number>> =
    targetExams.length > 0
      ? targetExams.map((ex, idx) => {
          const exSubs = submissions.filter((s) => s.examId === ex.id);
          const totalEx = exSubs.length;
          const avgEx =
            totalEx > 0
              ? Math.round((exSubs.reduce((acc, s) => acc + s.finalScore, 0) / totalEx) * 10) /
                10
              : 0;
          const maxEx = totalEx > 0 ? Math.max(...exSubs.map((s) => s.finalScore)) : 0;
          const minEx = totalEx > 0 ? Math.min(...exSubs.map((s) => s.finalScore)) : 0;
          const passedEx = exSubs.filter((s) => s.finalScore >= ex.passingGrade).length;
          const passRateEx = totalEx > 0 ? Math.round((passedEx / totalEx) * 100) : 0;
          const cleanEx = exSubs.filter((s) => s.warningsCount === 0).length;

          return [
            idx + 1,
            ex.accessCode || '-',
            ex.title || '-',
            ex.subject || '-',
            ex.kelas || '-',
            ex.passingGrade,
            totalEx,
            avgEx,
            maxEx,
            minEx,
            passedEx,
            `${passRateEx}%`,
            cleanEx,
          ];
        })
      : [['-', '-', 'Belum ada data ujian', '-', '-', '-', 0, 0, 0, 0, 0, '0%', 0]];

  const examRecapSheet = XLSX.utils.aoa_to_sheet([examRecapHeaders, ...examRecapBody]);
  examRecapSheet['!cols'] = [
    { wch: 6 },
    { wch: 14 },
    { wch: 30 },
    { wch: 20 },
    { wch: 10 },
    { wch: 8 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Ringkasan Analitik');
  XLSX.utils.book_append_sheet(wb, detailSheet, 'Detail Nilai Peserta');
  XLSX.utils.book_append_sheet(wb, examRecapSheet, 'Rekap per Ujian');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const fileSuffix = exam
    ? `${sanitizeExcelFilePart(exam.accessCode)}_${sanitizeExcelFilePart(exam.kelas)}`
    : sanitizeExcelFilePart(filterTitle);
  const fileName = `Analitik_Exambogo_${fileSuffix}.xlsx`;

  triggerBlobDownload(
    new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    fileName
  );

  return fileName;
}

export interface GradesRecapExcelParams {
  submissions: SubmissionRecord[];
  exams: ExamRecord[];
  teacherName: string;
  filterTitle?: string;
}

export function downloadAllGradesRecapExcel({
  submissions,
  exams,
  teacherName,
  filterTitle = 'Semua Ujian',
}: GradesRecapExcelParams): string {
  const examMap = new Map<string, ExamRecord>();
  for (const ex of exams) {
    examMap.set(ex.id, ex);
  }

  const sortedSubmissions = submissions
    .slice()
    .sort((a, b) => {
      if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
      return a.studentName.localeCompare(b.studentName, 'id');
    });

  // Sheet 1: Tabel siap filter & sortir (header langsung di baris 1)
  const gradeHeaders = [
    'No',
    'NISN',
    'Nama Siswa',
    'Kelas',
    'Judul Ujian',
    'Mata Pelajaran',
    'Skor PG',
    'Maks PG',
    'Skor Essay',
    'Maks Essay',
    'Nilai Akhir',
    'KKM',
    'Status Kelulusan',
    'Status Koreksi',
    'Peringatan Pengawas',
    'Durasi Pengerjaan',
    'Waktu Pengumpulan',
  ];

  const gradeRows: Array<Array<string | number>> =
    sortedSubmissions.length > 0
      ? sortedSubmissions.map((s, idx) => {
          const itemKkm = examMap.get(s.examId)?.passingGrade ?? 75;
          const kelulusanLabel =
            s.gradingStatus === 'needs_essay_review'
              ? 'Perlu Koreksi Essay'
              : s.finalScore >= itemKkm
                ? 'Tuntas'
                : 'Remedial';
          const koreksiLabel =
            s.gradingStatus === 'needs_essay_review'
              ? 'Menunggu Koreksi Essay'
              : s.gradingStatus === 'completed'
                ? 'Selesai Dikoreksi Guru'
                : 'Dinilai Otomatis';

          return [
            idx + 1,
            String(s.studentNisn || ''),
            s.studentName || '-',
            String(s.studentKelas || '-'),
            s.examTitle || '-',
            s.subject || examMap.get(s.examId)?.subject || '-',
            Number(s.mcScore ?? 0),
            Number(s.mcMaxScore ?? 0),
            (s.essayMaxScore ?? 0) > 0 ? Number(s.essayScore ?? 0) : '-',
            (s.essayMaxScore ?? 0) > 0 ? Number(s.essayMaxScore ?? 0) : '-',
            Number(s.finalScore ?? 0),
            itemKkm,
            kelulusanLabel,
            koreksiLabel,
            Number(s.warningsCount ?? 0),
            formatDurationText(s.durationUsedSeconds),
            formatSubmissionTimestamp(s.submittedAt),
          ];
        })
      : [
          [
            '-',
            '-',
            'Belum ada data nilai siswa',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
          ],
        ];

  const gradesSheet = XLSX.utils.aoa_to_sheet([gradeHeaders, ...gradeRows]);
  if (sortedSubmissions.length > 0) {
    for (let r = 1; r <= sortedSubmissions.length; r += 1) {
      const nisnCellRef = XLSX.utils.encode_cell({ r, c: 1 });
      if (gradesSheet[nisnCellRef]) {
        gradesSheet[nisnCellRef].t = 's';
        gradesSheet[nisnCellRef].z = '@';
      }
      const kelasCellRef = XLSX.utils.encode_cell({ r, c: 3 });
      if (gradesSheet[kelasCellRef]) {
        gradesSheet[kelasCellRef].t = 's';
        gradesSheet[kelasCellRef].z = '@';
      }
    }
  }
  gradesSheet['!cols'] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 28 },
    { wch: 10 },
    { wch: 28 },
    { wch: 20 },
    { wch: 10 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 8 },
    { wch: 20 },
    { wch: 24 },
    { wch: 20 },
    { wch: 18 },
    { wch: 22 },
  ];

  // Sheet 2: Ringkasan Rekap
  const total = sortedSubmissions.length;
  const avg =
    total > 0
      ? Math.round(
          (sortedSubmissions.reduce((acc, s) => acc + s.finalScore, 0) / total) * 10
        ) / 10
      : 0;
  const highest = total > 0 ? Math.max(...sortedSubmissions.map((s) => s.finalScore)) : 0;
  const lowest = total > 0 ? Math.min(...sortedSubmissions.map((s) => s.finalScore)) : 0;
  const needsReviewCount = sortedSubmissions.filter(
    (s) => s.gradingStatus === 'needs_essay_review'
  ).length;
  const passedCount = sortedSubmissions.filter((s) => {
    const itemKkm = examMap.get(s.examId)?.passingGrade ?? 75;
    return s.gradingStatus !== 'needs_essay_review' && s.finalScore >= itemKkm;
  }).length;
  const printDateStr = new Date().toLocaleString('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short',
  });

  const infoSheetRows: Array<Array<string | number>> = [
    ['REKAPITULASI NILAI SISWA - EXAMBOGO'],
    ['Sekolah', SCHOOL_NAME],
    ['Cakupan Filter', filterTitle],
    ['Guru Pengampu', teacherName || 'Guru SD BOPKRI'],
    ['Tanggal Unduh', printDateStr],
    [],
    ['RINGKASAN DATA NILAI', 'Jumlah / Nilai'],
    ['Total Nilai Masuk', total],
    ['Rata-Rata Nilai', avg],
    ['Nilai Tertinggi', highest],
    ['Nilai Terendah', lowest],
    ['Tuntas KKM (Sudah Selesai Koreksi)', passedCount],
    ['Menunggu Koreksi Essay', needsReviewCount],
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(infoSheetRows);
  summarySheet['!cols'] = [{ wch: 36 }, { wch: 34 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, gradesSheet, 'Rekap Nilai Siswa');
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Ringkasan Rekap');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const fileName = `Rekap_Nilai_Exambogo_${sanitizeExcelFilePart(filterTitle)}.xlsx`;

  triggerBlobDownload(
    new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    fileName
  );

  return fileName;
}

export function downloadActivityLogsExcel(
  logs: ActivityLogRecord[],
  presenceList: UserPresenceRecord[],
  exporterName: string
): string {
  const nowMs = Date.now();
  const logHeaders = [
    'No',
    'Waktu',
    'Kategori',
    'Tingkat',
    'Aktivitas',
    'Peran Pelaku',
    'Nama Pelaku',
    'Email / ID',
    'Kelas',
    'Target',
    'Rincian',
  ];

  const logRows: Array<Array<string | number>> =
    logs.length > 0
      ? logs.map((item, idx) => [
          idx + 1,
          formatActivityDateTime(item.createdAt),
          item.category,
          item.severity,
          item.action,
          item.actorType === 'superadmin'
            ? 'Superadmin'
            : item.actorType === 'teacher'
              ? 'Guru'
              : 'Siswa',
          item.actorName,
          item.actorEmail || item.actorId,
          item.actorKelas || '-',
          item.targetLabel || item.targetId || '-',
          item.details || '-',
        ])
      : [['-', '-', '-', '-', 'Belum ada catatan log aktivitas', '-', '-', '-', '-', '-', '-']];

  const logSheet = XLSX.utils.aoa_to_sheet([logHeaders, ...logRows]);
  logSheet['!cols'] = [
    { wch: 6 },
    { wch: 22 },
    { wch: 12 },
    { wch: 10 },
    { wch: 28 },
    { wch: 14 },
    { wch: 26 },
    { wch: 28 },
    { wch: 10 },
    { wch: 28 },
    { wch: 48 },
  ];

  const presenceHeaders = [
    'No',
    'Nama Pengguna',
    'Peran',
    'Email / NISN',
    'Kelas',
    'Status Terkini',
    'Lokasi / Aktivitas Layar',
    'Ujian Terkait',
    'Terakhir Aktif',
  ];

  const presenceRows: Array<Array<string | number>> =
    presenceList.length > 0
      ? presenceList.map((p, idx) => {
          const state = classifyPresenceState(p, nowMs);
          const statusLabel =
            state === 'in_exam'
              ? 'Sedang Ujian'
              : state === 'online'
                ? 'Online'
                : state === 'idle'
                  ? 'Idle'
                  : 'Offline';
          return [
            idx + 1,
            p.displayName,
            p.userType === 'superadmin'
              ? 'Superadmin'
              : p.userType === 'teacher'
                ? 'Guru'
                : 'Siswa',
            p.email || p.actorId,
            p.kelas || '-',
            statusLabel,
            p.currentView,
            p.examTitle || '-',
            formatActivityDateTime(p.updatedAt),
          ];
        })
      : [['-', 'Belum ada data kehadiran pengguna', '-', '-', '-', '-', '-', '-', '-']];

  const presenceSheet = XLSX.utils.aoa_to_sheet([presenceHeaders, ...presenceRows]);
  presenceSheet['!cols'] = [
    { wch: 6 },
    { wch: 26 },
    { wch: 14 },
    { wch: 28 },
    { wch: 10 },
    { wch: 16 },
    { wch: 34 },
    { wch: 28 },
    { wch: 22 },
  ];

  const infoSheet = XLSX.utils.aoa_to_sheet([
    ['LOG AKTIVITAS & STATUS USER ONLINE - EXAMBOGO'],
    ['Sekolah', SCHOOL_NAME],
    ['Diunduh oleh Superadmin', exporterName || 'Superadmin'],
    ['Tanggal Ekspor', new Date().toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' })],
    ['Jumlah Log Diekspor', logs.length],
    ['Jumlah Data Kehadiran', presenceList.length],
  ]);
  infoSheet['!cols'] = [{ wch: 30 }, { wch: 42 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, logSheet, 'Log Aktivitas Lengkap');
  XLSX.utils.book_append_sheet(wb, presenceSheet, 'Status User Online');
  XLSX.utils.book_append_sheet(wb, infoSheet, 'Info Ekspor');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `Log_Aktivitas_Exambogo_${stamp}.xlsx`;

  triggerBlobDownload(
    new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    fileName
  );

  return fileName;
}


