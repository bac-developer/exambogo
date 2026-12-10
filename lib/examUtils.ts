import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ExamRecord,
  MCOption,
  QuestionRecord,
  SCHOOL_NAME,
  SubmissionRecord,
} from './types';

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
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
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

async function loadImageAsDataUrl(src: string): Promise<string | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = src;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return null;
  }
}

export async function downloadStudentReportPdf(
  submission: SubmissionRecord,
  passingGrade = 70,
  crestSrc?: string
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Header band
  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 210, 34, 'F');

  if (crestSrc) {
    const dataUrl = await loadImageAsDataUrl(crestSrc);
    if (dataUrl) {
      doc.addImage(dataUrl, 'JPEG', 14, 6, 22, 22);
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('EXAMBOGO — LAPORAN HASIL UJIAN', crestSrc ? 42 : 14, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.text(`${SCHOOL_NAME} · Yogyakarta`, crestSrc ? 42 : 14, 21);
  doc.setFontSize(9);
  doc.text('Dokumen Resmi Laporan Nilai & Catatan Pengawas Otomatis', crestSrc ? 42 : 14, 27);

  // Student Info Table
  const passed = submission.finalScore >= passingGrade;
  const gradingLabel =
    submission.gradingStatus === 'needs_essay_review'
      ? 'Menunggu Koreksi Essay Guru'
      : passed
        ? `Tuntas (KKM ${passingGrade})`
        : `Perlu Pendampingan (KKM ${passingGrade})`;

  autoTable(doc, {
    startY: 42,
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    styles: { fontSize: 9.5, cellPadding: 3 },
    body: [
      ['Nama Lengkap Siswa', submission.studentName, 'NISN', submission.studentNisn],
      ['Kelas', submission.studentKelas, 'Mata Pelajaran', submission.subject],
      ['Nama Ujian', submission.examTitle, 'Durasi Pengerjaan', formatDurationText(submission.durationUsedSeconds)],
      ['Status Penilaian', gradingLabel, 'Peringatan Pengawas', `${submission.warningsCount} kali`],
    ],
  });

  const afterInfoY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 90;

  // Score Summary Table
  autoTable(doc, {
    startY: afterInfoY + 8,
    head: [['Komponen Penilaian', 'Skor Diperoleh', 'Skor Maksimal', 'Keterangan']],
    body: [
      [
        'Pilihan Ganda (Otomatis)',
        String(submission.mcScore),
        String(submission.mcMaxScore),
        'Dinilai langsung oleh sistem',
      ],
      [
        'Uraian / Essay',
        String(submission.essayScore),
        String(submission.essayMaxScore),
        submission.essayMaxScore === 0
          ? 'Tidak ada soal essay'
          : submission.gradingStatus === 'needs_essay_review'
            ? 'Belum dinilai guru'
            : 'Sudah dikoreksi guru',
      ],
      [
        'Nilai Akhir (Skala 100)',
        String(submission.finalScore),
        '100',
        gradingLabel,
      ],
    ],
    headStyles: { fillColor: [30, 64, 175], textColor: [255, 255, 255] },
    styles: { fontSize: 9.5, cellPadding: 3.5 },
  });

  const afterScoreY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150;

  // Proctor Log
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Catatan Pengawas Otomatis', 14, afterScoreY + 10);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);

  if (submission.violationEvents.length === 0) {
    doc.text('Tidak ditemukan pelanggaran perpindahan tab atau jendela selama ujian berlangsung.', 14, afterScoreY + 17);
  } else {
    const eventsBody = submission.violationEvents.map((ev, idx) => [String(idx + 1), ev]);
    autoTable(doc, {
      startY: afterScoreY + 14,
      head: [['No', 'Catatan Kejadian']],
      body: eventsBody,
      headStyles: { fillColor: [217, 119, 6], textColor: [255, 255, 255] },
      styles: { fontSize: 9, cellPadding: 2.5 },
    });
  }

  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Dicetak otomatis oleh Exambogo · ${SCHOOL_NAME} · ${new Date().toLocaleDateString('id-ID', { dateStyle: 'long' })}`,
    14,
    pageHeight - 12
  );

  doc.save(`Rapor_Exambogo_${submission.studentNisn}_${submission.studentName.replace(/\s+/g, '_')}.pdf`);
}

export async function downloadClassAnalyticsPdf(
  exam: ExamRecord,
  submissions: SubmissionRecord[],
  crestSrc?: string
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 210, 34, 'F');

  if (crestSrc) {
    const dataUrl = await loadImageAsDataUrl(crestSrc);
    if (dataUrl) {
      doc.addImage(dataUrl, 'JPEG', 14, 6, 22, 22);
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('REKAPITULASI & ANALITIK NILAI UJIAN', crestSrc ? 42 : 14, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${SCHOOL_NAME} · ${exam.title} (${exam.subject} — Kelas ${exam.kelas})`, crestSrc ? 42 : 14, 21);
  doc.setFontSize(9);
  doc.text(`Kode Sesi: ${exam.accessCode} · KKM: ${exam.passingGrade} · Durasi: ${exam.durationMinutes} menit`, crestSrc ? 42 : 14, 27);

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
      s.studentNisn,
      s.studentName,
      s.studentKelas,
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
    `Dicetak oleh Guru (${exam.teacherName}) via Exambogo · ${new Date().toLocaleDateString('id-ID', { dateStyle: 'long' })}`,
    14,
    pageHeight - 12
  );

  doc.save(`Analitik_Exambogo_${exam.accessCode}_${exam.kelas}.pdf`);
}
