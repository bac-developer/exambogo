import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ExamRecord,
  MCOption,
  OPTION_LETTERS,
  QuestionRecord,
  SCHOOL_NAME,
  SubmissionRecord,
} from './types';

export interface QuestionReviewItem {
  order: number;
  questionId: string;
  type: 'mc' | 'essay';
  prompt: string;
  options: string[];
  studentAnswerText: string;
  correctAnswerText: string;
  status: 'correct' | 'partial' | 'wrong' | 'unanswered' | 'pending';
  statusLabel: string;
  earnedPoints: number;
  maxPoints: number;
  rubric?: string;
}

export interface GeneratedPdfResult {
  fileName: string;
  title: string;
  blobUrl: string;
}

export const BOGOTA_LOGO_SRC = '/logo-bogota.png';

const crestDataUrlCache = new Map<string, string>();
const crestPendingCache = new Set<string>();

/**
 * Validates that an external or local image URL uses a safe https:// or relative / path.
 */
export function isSafeImageUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (trimmed.startsWith('https://')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  return false;
}

/**
 * Preloads the school crest image synchronously into memory so PDF downloads
 * execute within the user click activation gesture (required inside sandboxed iframes).
 */
export function preloadCrestImage(src: string = BOGOTA_LOGO_SRC): void {
  if (!src || typeof window === 'undefined') return;
  if (crestDataUrlCache.has(src) || crestPendingCache.has(src)) return;

  crestPendingCache.add(src);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const w = img.naturalWidth || img.width || size;
        const h = img.naturalHeight || img.height || size;
        const pad = 18;
        const maxDim = size - pad * 2;
        const scale = Math.min(maxDim / w, maxDim / h);
        const drawW = w * scale;
        const drawH = h * scale;
        const dx = (size - drawW) / 2;
        const dy = (size - drawH) / 2;

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.drawImage(img, dx, dy, drawW, drawH);

        const dataUrl = canvas.toDataURL('image/png');
        crestDataUrlCache.set(src, dataUrl);
      }
    } catch {
      // Ignore canvas taint/decode failures; PDF still renders cleanly without image
    } finally {
      crestPendingCache.delete(src);
    }
  };
  img.onerror = () => {
    crestPendingCache.delete(src);
  };
  img.src = src;
}

function getCachedCrestDataUrl(src: string = BOGOTA_LOGO_SRC): string | null {
  if (!src) return null;
  const cached = crestDataUrlCache.get(src);
  if (cached) return cached;
  preloadCrestImage(src);
  return null;
}

export function toSafePdfText(value: unknown, fallback = '-'): string {
  if (value === null || value === undefined) return fallback;
  const str = String(value)
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00B7/g, '|')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return str || fallback;
}

function sanitizeFilePart(value: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'Exambogo';
}

function finalizePdfDownload(
  doc: jsPDF,
  fileName: string,
  title: string
): GeneratedPdfResult {
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);

  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    // Sandboxed iframe may suppress direct anchor download; PdfPreviewModal provides manual fallback
  }

  return { fileName, title, blobUrl };
}

export async function hashMcAnswer(
  examId: string,
  questionId: string,
  option: MCOption
): Promise<string> {
  const input = `${examId}:${questionId}:${option}:exambogo_bopkri`;
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatTimer(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatDurationText(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds || 0));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  if (mins === 0) return `${secs} detik`;
  return `${mins} menit ${secs} detik`;
}

export function computeFinalScore(
  mcScore: number,
  mcMaxScore: number,
  essayScore: number,
  essayMaxScore: number
): number {
  const totalMax = mcMaxScore + essayMaxScore;
  if (totalMax <= 0) return 0;
  const raw = ((mcScore + essayScore) / totalMax) * 100;
  return Math.round(raw * 10) / 10;
}

export async function evaluateSubmissionScores(
  examId: string,
  questions: QuestionRecord[],
  mcAnswers: Record<string, MCOption>
): Promise<{
  mcScore: number;
  mcMaxScore: number;
  essayMaxScore: number;
  finalScore: number;
  hasEssay: boolean;
}> {
  let mcScore = 0;
  let mcMaxScore = 0;
  let essayMaxScore = 0;
  let hasEssay = false;

  for (const q of questions) {
    if (q.type === 'mc') {
      mcMaxScore += q.points;
      const chosen = mcAnswers[q.id];
      if (chosen) {
        const chosenHash = await hashMcAnswer(examId, q.id, chosen);
        if (chosenHash === q.answerHash) {
          mcScore += q.points;
        }
      }
    } else {
      hasEssay = true;
      essayMaxScore += q.points;
    }
  }

  const finalScore = computeFinalScore(mcScore, mcMaxScore, 0, essayMaxScore);
  return { mcScore, mcMaxScore, essayMaxScore, finalScore, hasEssay };
}

export async function resolveQuestionReviewItems(
  examId: string,
  questions: QuestionRecord[],
  submission: SubmissionRecord
): Promise<QuestionReviewItem[]> {
  const sorted = questions.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const items: QuestionReviewItem[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const q = sorted[i];
    const order = i + 1;

    if (q.type === 'mc') {
      let correctOption: MCOption | '' = '';
      if (q.answerHash) {
        for (const opt of OPTION_LETTERS) {
          const hash = await hashMcAnswer(examId, q.id, opt);
          if (hash === q.answerHash) {
            correctOption = opt;
            break;
          }
        }
      }

      const studentOpt = (submission.mcAnswers?.[q.id] || '') as MCOption | '';
      const studentOptIdx = studentOpt ? OPTION_LETTERS.indexOf(studentOpt) : -1;
      const correctOptIdx = correctOption ? OPTION_LETTERS.indexOf(correctOption) : -1;

      const studentAnswerText =
        studentOpt && studentOptIdx >= 0
          ? `${studentOpt}. ${q.options?.[studentOptIdx] || ''}`.trim()
          : 'Tidak dijawab';

      const correctAnswerText =
        correctOption && correctOptIdx >= 0
          ? `${correctOption}. ${q.options?.[correctOptIdx] || ''}`.trim()
          : '-';

      const isCorrect = Boolean(studentOpt && correctOption && studentOpt === correctOption);
      const status: QuestionReviewItem['status'] = !studentOpt
        ? 'unanswered'
        : isCorrect
          ? 'correct'
          : 'wrong';

      items.push({
        order,
        questionId: q.id,
        type: 'mc',
        prompt: q.prompt,
        options: Array.isArray(q.options) ? q.options : [],
        studentAnswerText,
        correctAnswerText,
        status,
        statusLabel: !studentOpt ? 'Tidak Dijawab (Salah)' : isCorrect ? 'Benar' : 'Salah',
        earnedPoints: isCorrect ? q.points : 0,
        maxPoints: q.points,
      });
    } else {
      const rawEssay = (submission.essayAnswers?.[q.id] || '').trim();
      const essayScore = Math.min(q.points, Math.max(0, Number(submission.essayScores?.[q.id] ?? 0)));
      const isPending = submission.gradingStatus === 'needs_essay_review';

      let status: QuestionReviewItem['status'] = 'pending';
      let statusLabel = 'Menunggu Koreksi';
      if (!isPending) {
        if (essayScore >= q.points) {
          status = 'correct';
          statusLabel = 'Benar';
        } else if (essayScore > 0) {
          status = 'partial';
          statusLabel = 'Sebagian Benar';
        } else {
          status = 'wrong';
          statusLabel = 'Salah';
        }
      }

      items.push({
        order,
        questionId: q.id,
        type: 'essay',
        prompt: q.prompt,
        options: [],
        studentAnswerText: rawEssay || '(Tidak diisi)',
        correctAnswerText: q.rubric ? `Pedoman: ${q.rubric}` : `Penilaian Guru (Maks ${q.points} poin)`,
        status,
        statusLabel,
        earnedPoints: isPending ? 0 : essayScore,
        maxPoints: q.points,
        rubric: q.rubric,
      });
    }
  }

  return items;
}

export function downloadStudentReportPdf(
  submission: SubmissionRecord,
  passingGrade = 70,
  crestSrc: string = BOGOTA_LOGO_SRC,
  reviewItems: QuestionReviewItem[] = []
): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const crestDataUrl = getCachedCrestDataUrl(crestSrc);
  const textX = crestDataUrl ? 42 : 14;

  // Header band
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 210, 34, 'F');

  if (crestDataUrl) {
    doc.addImage(crestDataUrl, 'PNG', 14, 6, 22, 22);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.text('LEMBAR HASIL UJIAN & PEMBAHASAN', textX, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.text(`${SCHOOL_NAME} | Yogyakarta`, textX, 21);
  doc.setFontSize(9);
  doc.text('Dokumen Resmi Laporan Nilai, Soal & Hasil Jawaban (Siap Cetak)', textX, 27);

  const passed = submission.finalScore >= passingGrade;
  const gradingLabel =
    submission.gradingStatus === 'needs_essay_review'
      ? 'Menunggu Koreksi Essay Guru'
      : passed
        ? `Tuntas (KKM ${passingGrade})`
        : `Perlu Pendampingan (KKM ${passingGrade})`;

  autoTable(doc, {
    startY: 40,
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    styles: { fontSize: 9, cellPadding: 2.8 },
    body: [
      ['Nama Lengkap Siswa', toSafePdfText(submission.studentName), 'NISN', toSafePdfText(submission.studentNisn)],
      ['Kelas', toSafePdfText(submission.studentKelas), 'Mata Pelajaran', toSafePdfText(submission.subject)],
      ['Nama Ujian', toSafePdfText(submission.examTitle), 'Durasi Pengerjaan', formatDurationText(submission.durationUsedSeconds)],
      ['Status Penilaian', gradingLabel, 'Peringatan Pengawas', `${submission.warningsCount || 0} kali`],
    ],
  });

  const afterInfoY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 85;

  const mcItems = reviewItems.filter((item) => item.type === 'mc');
  const mcCorrectCount = mcItems.filter((item) => item.status === 'correct').length;
  const mcSummaryNote =
    mcItems.length > 0
      ? `${mcCorrectCount} Benar, ${mcItems.length - mcCorrectCount} Salah dari ${mcItems.length} soal PG`
      : 'Dinilai langsung oleh sistem';

  autoTable(doc, {
    startY: afterInfoY + 6,
    head: [['Komponen Penilaian', 'Skor Diperoleh', 'Skor Maksimal', 'Keterangan']],
    body: [
      [
        'Pilihan Ganda (Otomatis)',
        String(submission.mcScore ?? 0),
        String(submission.mcMaxScore ?? 0),
        mcSummaryNote,
      ],
      [
        'Uraian / Essay',
        String(submission.essayScore ?? 0),
        String(submission.essayMaxScore ?? 0),
        (submission.essayMaxScore ?? 0) === 0
          ? 'Tidak ada soal essay'
          : submission.gradingStatus === 'needs_essay_review'
            ? 'Belum dinilai guru'
            : 'Semua soal essay sudah dikoreksi guru',
      ],
      [
        'Nilai Akhir (Skala 100)',
        String(submission.finalScore ?? 0),
        '100',
        gradingLabel,
      ],
    ],
    headStyles: { fillColor: [30, 64, 175], textColor: [255, 255, 255] },
    styles: { fontSize: 9, cellPadding: 3 },
  });

  let cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140) + 8;

  if (reviewItems.length > 0) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Rincian Soal & Hasil Jawaban Siswa (Benar / Salah)', 14, cursorY);

    const reviewBody = reviewItems.map((item) => {
      const optionsBlock =
        item.type === 'mc' && item.options.length > 0
          ? '\n' +
            item.options
              .map((opt, idx) => `${OPTION_LETTERS[idx] || idx + 1}. ${toSafePdfText(opt)}`)
              .join('\n')
          : '';
      const questionCell = `[${item.type === 'mc' ? 'PG' : 'Essay'}] ${toSafePdfText(item.prompt)}${optionsBlock}`;
      const resultCell = `${toSafePdfText(item.statusLabel)}\n(${item.earnedPoints}/${item.maxPoints} poin)`;
      return [
        String(item.order),
        questionCell,
        toSafePdfText(item.studentAnswerText),
        toSafePdfText(item.correctAnswerText),
        resultCell,
      ];
    });

    autoTable(doc, {
      startY: cursorY + 4,
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      head: [['No', 'Soal & Pilihan', 'Jawaban Siswa', 'Kunci / Pedoman', 'Hasil & Skor']],
      body: reviewBody,
      headStyles: { fillColor: [15, 41, 66], textColor: [255, 255, 255], fontSize: 8.5 },
      styles: { fontSize: 8.2, cellPadding: 2.6, valign: 'top', overflow: 'linebreak' },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 66 },
        2: { cellWidth: 40 },
        3: { cellWidth: 40 },
        4: { cellWidth: 26, halign: 'center', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 4) {
          const item = reviewItems[data.row.index];
          if (!item) return;
          if (item.status === 'correct') {
            data.cell.styles.textColor = [4, 120, 87];
            data.cell.styles.fillColor = [236, 253, 245];
          } else if (item.status === 'partial' || item.status === 'pending') {
            data.cell.styles.textColor = [180, 83, 9];
            data.cell.styles.fillColor = [255, 251, 235];
          } else {
            data.cell.styles.textColor = [185, 28, 28];
            data.cell.styles.fillColor = [254, 242, 242];
          }
        }
      },
    });

    cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 20) + 8;
  }

  const pageHeight = doc.internal.pageSize.getHeight();
  const violations = Array.isArray(submission.violationEvents) ? submission.violationEvents : [];

  if (cursorY > pageHeight - 48) {
    doc.addPage();
    cursorY = 18;
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Catatan Pengawas Otomatis', 14, cursorY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);

  if (violations.length === 0) {
    doc.text('Tidak ditemukan pelanggaran perpindahan tab atau jendela selama ujian berlangsung.', 14, cursorY + 6);
    cursorY += 14;
  } else {
    const eventsBody = violations.map((ev, idx) => [String(idx + 1), toSafePdfText(ev)]);
    autoTable(doc, {
      startY: cursorY + 3,
      head: [['No', 'Catatan Kejadian']],
      body: eventsBody,
      headStyles: { fillColor: [217, 119, 6], textColor: [255, 255, 255] },
      styles: { fontSize: 8.5, cellPadding: 2.3 },
    });
    cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 18) + 8;
  }

  // Print-ready signature block
  if (cursorY > pageHeight - 40) {
    doc.addPage();
    cursorY = 20;
  }
  const printDateStr = new Date().toLocaleDateString('id-ID', { dateStyle: 'long' });
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(toSafePdfText(`Yogyakarta, ${printDateStr}`), 138, cursorY + 2);
  doc.text('Guru Pengampu / Wali Kelas', 138, cursorY + 7);
  doc.setDrawColor(148, 163, 184);
  doc.line(138, cursorY + 23, 194, cursorY + 23);

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      toSafePdfText(
        `Dicetak melalui Exambogo | ${SCHOOL_NAME} | ${printDateStr}`
      ),
      14,
      pageHeight - 10
    );
    doc.text(`Halaman ${p} dari ${totalPages}`, 196, pageHeight - 10, { align: 'right' });
  }

  const fileName = `Lembar_Hasil_Exambogo_${sanitizeFilePart(submission.studentNisn)}_${sanitizeFilePart(submission.studentName)}.pdf`;
  return finalizePdfDownload(doc, fileName, `Lembar Hasil & Jawaban: ${submission.studentName}`);
}

export function downloadClassAnalyticsPdf(
  exam: ExamRecord,
  submissions: SubmissionRecord[],
  crestSrc: string = BOGOTA_LOGO_SRC
): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const crestDataUrl = getCachedCrestDataUrl(crestSrc);
  const textX = crestDataUrl ? 42 : 14;

  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 210, 34, 'F');

  if (crestDataUrl) {
    doc.addImage(crestDataUrl, 'PNG', 14, 6, 22, 22);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('REKAPITULASI & ANALITIK NILAI UJIAN', textX, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(
    toSafePdfText(`${SCHOOL_NAME} | ${exam.title} (${exam.subject} - Kelas ${exam.kelas})`),
    textX,
    21
  );
  doc.setFontSize(9);
  doc.text(
    toSafePdfText(`Kode Sesi: ${exam.accessCode} | KKM: ${exam.passingGrade} | Durasi: ${exam.durationMinutes} menit`),
    textX,
    27
  );

  const count = submissions.length;
  const avg = count > 0
    ? Math.round((submissions.reduce((acc, s) => acc + s.finalScore, 0) / count) * 10) / 10
    : 0;
  const highest = count > 0 ? Math.max(...submissions.map((s) => s.finalScore)) : 0;
  const lowest = count > 0 ? Math.min(...submissions.map((s) => s.finalScore)) : 0;
  const passedCount = submissions.filter((s) => s.finalScore >= exam.passingGrade).length;
  const passRate = count > 0 ? Math.round((passedCount / count) * 100) : 0;

  autoTable(doc, {
    startY: 42,
    head: [['Total Peserta', 'Rata-Rata Nilai', 'Nilai Tertinggi', 'Nilai Terendah', 'Ketuntasan KKM']],
    body: [[
      `${count} siswa`,
      String(avg),
      String(highest),
      String(lowest),
      `${passedCount}/${count} (${passRate}%)`,
    ]],
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    styles: { fontSize: 9.5, cellPadding: 3.5, halign: 'center' },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 70;

  const rows = submissions
    .slice()
    .sort((a, b) => b.finalScore - a.finalScore)
    .map((s, idx) => [
      String(idx + 1),
      toSafePdfText(s.studentNisn),
      toSafePdfText(s.studentName),
      toSafePdfText(s.studentKelas),
      `${s.mcScore}/${s.mcMaxScore}`,
      s.essayMaxScore > 0 ? `${s.essayScore}/${s.essayMaxScore}` : '-',
      String(s.finalScore),
      `${s.warningsCount}x`,
      s.gradingStatus === 'needs_essay_review'
        ? 'Perlu Essay'
        : s.finalScore >= exam.passingGrade
          ? 'Tuntas'
          : 'Remedial',
    ]);

  autoTable(doc, {
    startY: afterSummaryY + 8,
    head: [['No', 'NISN', 'Nama Siswa', 'Kelas', 'PG', 'Essay', 'Nilai Akhir', 'Peringatan', 'Status']],
    body: rows.length > 0 ? rows : [['-', '-', 'Belum ada data pengumpulan ujian', '-', '-', '-', '-', '-', '-']],
    headStyles: { fillColor: [30, 64, 175], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
  });

  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    toSafePdfText(
      `Dicetak oleh Guru (${exam.teacherName}) via Exambogo | ${new Date().toLocaleDateString('id-ID', { dateStyle: 'long' })}`
    ),
    14,
    pageHeight - 12
  );

  const fileName = `Analitik_Exambogo_${sanitizeFilePart(exam.accessCode)}_${sanitizeFilePart(exam.kelas)}.pdf`;
  return finalizePdfDownload(doc, fileName, `Rekap Analitik: ${exam.title}`);
}

export function downloadAllGradesRecapPdf(
  submissions: SubmissionRecord[],
  exams: ExamRecord[],
  teacherName: string,
  filterTitle = 'Semua Ujian',
  crestSrc: string = BOGOTA_LOGO_SRC
): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const crestDataUrl = getCachedCrestDataUrl(crestSrc);
  const textX = crestDataUrl ? 42 : 14;

  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 297, 32, 'F');

  if (crestDataUrl) {
    doc.addImage(crestDataUrl, 'PNG', 14, 5, 22, 22);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('REKAPITULASI NILAI SISWA - EXAMBOGO', textX, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(toSafePdfText(`${SCHOOL_NAME} | Cakupan: ${filterTitle}`), textX, 20);
  doc.setFontSize(9);
  doc.text(
    toSafePdfText(`Guru Pengampu: ${teacherName} | Total Data: ${submissions.length} siswa`),
    textX,
    26
  );

  const examMap = new Map<string, ExamRecord>();
  for (const ex of exams) {
    examMap.set(ex.id, ex);
  }

  const rows = submissions
    .slice()
    .sort((a, b) => b.finalScore - a.finalScore)
    .map((s, idx) => {
      const kkm = examMap.get(s.examId)?.passingGrade ?? 75;
      const statusLabel =
        s.gradingStatus === 'needs_essay_review'
          ? 'Perlu Koreksi Essay'
          : s.finalScore >= kkm
            ? `Tuntas (KKM ${kkm})`
            : `Remedial (KKM ${kkm})`;

      return [
        String(idx + 1),
        toSafePdfText(s.studentNisn),
        toSafePdfText(s.studentName),
        toSafePdfText(s.studentKelas),
        toSafePdfText(s.examTitle),
        `${s.mcScore}/${s.mcMaxScore}`,
        s.essayMaxScore > 0 ? `${s.essayScore}/${s.essayMaxScore}` : '-',
        String(s.finalScore),
        `${s.warningsCount}x`,
        statusLabel,
      ];
    });

  autoTable(doc, {
    startY: 38,
    head: [['No', 'NISN', 'Nama Siswa', 'Kelas', 'Ujian', 'PG', 'Essay', 'Nilai Akhir', 'Pengawas', 'Status']],
    body: rows.length > 0 ? rows : [['-', '-', 'Belum ada data nilai siswa', '-', '-', '-', '-', '-', '-', '-']],
    headStyles: { fillColor: [30, 64, 175], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
  });

  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    toSafePdfText(
      `Dicetak oleh ${teacherName} via Exambogo | ${SCHOOL_NAME} | ${new Date().toLocaleDateString('id-ID', { dateStyle: 'long' })}`
    ),
    14,
    pageHeight - 10
  );

  const fileName = `Rekap_Nilai_Exambogo_${sanitizeFilePart(filterTitle)}.pdf`;
  return finalizePdfDownload(doc, fileName, `Rekap Nilai: ${filterTitle}`);
}

export interface ManualBookPdfSection {
  number: string;
  title: string;
  summary: string;
  steps: string[];
  note?: string;
}

export function downloadTeacherManualPdf(
  teacherName: string,
  isAdmin: boolean,
  sections: ManualBookPdfSection[],
  crestSrc: string = BOGOTA_LOGO_SRC
): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const crestDataUrl = getCachedCrestDataUrl(crestSrc);
  const textX = crestDataUrl ? 42 : 14;

  doc.setFillColor(11, 79, 60);
  doc.rect(0, 0, 210, 34, 'F');

  if (crestDataUrl) {
    doc.addImage(crestDataUrl, 'PNG', 14, 6, 22, 22);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('MANUAL BOOK PENGGUNAAN EXAMBOGO', textX, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(
    toSafePdfText(`${SCHOOL_NAME} | Panduan Resmi Guru & Pengawas Ujian`),
    textX,
    21
  );
  doc.setFontSize(9);
  doc.text(
    toSafePdfText(
      `Pengguna: ${teacherName} (${isAdmin ? 'Superadmin Sekolah' : 'Guru Terverifikasi'})`
    ),
    textX,
    27
  );

  let cursorY = 42;
  const pageHeight = doc.internal.pageSize.getHeight();

  sections.forEach((sec) => {
    if (cursorY > pageHeight - 48) {
      doc.addPage();
      cursorY = 18;
    }

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(toSafePdfText(`${sec.number}. ${sec.title}`), 14, cursorY);
    cursorY += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    const summaryLines = doc.splitTextToSize(toSafePdfText(sec.summary), 182);
    doc.text(summaryLines, 14, cursorY);
    cursorY += summaryLines.length * 4.2 + 2;

    const rows = sec.steps.map((step, idx) => [
      String(idx + 1),
      toSafePdfText(step),
    ]);

    if (sec.note) {
      rows.push(['Catatan', toSafePdfText(sec.note)]);
    }

    autoTable(doc, {
      startY: cursorY,
      head: [['Langkah', 'Penjelasan & Prosedur']],
      body: rows,
      showHead: 'firstPage',
      rowPageBreak: 'avoid',
      headStyles: {
        fillColor: [30, 64, 175],
        textColor: [255, 255, 255],
        fontSize: 8.5,
      },
      styles: {
        fontSize: 8.5,
        cellPadding: 2.5,
        valign: 'top',
      },
      columnStyles: {
        0: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 164 },
      },
    });

    cursorY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
        ?.finalY ?? cursorY + 20) + 8;
  });

  const totalPages = doc.getNumberOfPages();
  const printDateStr = new Date().toLocaleDateString('id-ID', { dateStyle: 'long' });
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      toSafePdfText(`Manual Book Exambogo | ${SCHOOL_NAME} | ${printDateStr}`),
      14,
      pageHeight - 10
    );
    doc.text(`Halaman ${p} dari ${totalPages}`, 196, pageHeight - 10, {
      align: 'right',
    });
  }

  return finalizePdfDownload(
    doc,
    'Manual_Book_Exambogo_Guru.pdf',
    'Manual Book Penggunaan Exambogo (Guru & Pengawas)'
  );
}

