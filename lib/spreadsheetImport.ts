import * as XLSX from 'xlsx';
import { isSafeImageUrl } from './examUtils';
import { MCOption, QuestionType } from './types';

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
