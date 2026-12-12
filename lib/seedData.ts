import { doc, getDoc, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { hashMcAnswer } from './examUtils';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import { CLASS_OPTIONS, type QuestionRecord } from './types';

function buildUniqueUserNisns(teacherUid: string): [string, string, string] {
  let hash = 0;
  for (let i = 0; i < teacherUid.length; i += 1) {
    hash = (hash * 31 + teacherUid.charCodeAt(i)) >>> 0;
  }
  const base8 = String(10000000 + (hash % 89999990));
  const num = Number(base8);
  return [`20${String(num)}`, `20${String(num + 1)}`, `20${String(num + 2)}`];
}

/**
 * Seeds at most 8 documents in a single atomic batch (<= 10 docs rule)
 * embedding all questions inside the single `exams/{examId}` document
 * (without plaintext answer keys) for 1-read exam loading.
 * Each teacher account receives its own isolated sample students, exam, and questions.
 */
export async function seedSampleSchoolData(
  teacherUid: string,
  teacherName: string,
  preferredKelas = '1.1'
): Promise<{ examId: string; accessCode: string; sampleNisns: string[] }> {
  const activeKelas = CLASS_OPTIONS.includes(preferredKelas) ? preferredKelas : '1.1';
  const suffix = teacherUid.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, 'X') || 'BOGO';
  const examId = `exam_mtk_${teacherUid.slice(0, 10)}`;
  const accessCode = `MTK${suffix}`;

  const defaultNisns: [string, string, string] = ['0123456789', '0123456790', '0123456791'];
  const fallbackNisns = buildUniqueUserNisns(teacherUid);

  const chosenNisns: string[] = [];
  for (let i = 0; i < defaultNisns.length; i += 1) {
    const candidate = defaultNisns[i];
    try {
      const snap = await getDoc(doc(db, 'students', candidate));
      if (!snap.exists() || snap.data()?.teacherId === teacherUid) {
        chosenNisns.push(candidate);
      } else {
        chosenNisns.push(fallbackNisns[i]);
      }
    } catch {
      chosenNisns.push(fallbackNisns[i]);
    }
  }

  const candidateStudents = [
    { nisn: chosenNisns[0], nama: 'Kirana Putri Pratama', kelas: activeKelas },
    { nisn: chosenNisns[1], nama: 'Bagas Adi Nugroho', kelas: activeKelas },
    { nisn: chosenNisns[2], nama: 'Cinta Aurelia Wijaya', kelas: activeKelas },
  ];

  const q1Hash = await hashMcAnswer(examId, 'q1', 'B');
  const q2Hash = await hashMcAnswer(examId, 'q2', 'C');
  const clientNow = Timestamp.now();

  const embeddedQuestions: QuestionRecord[] = [
    {
      id: 'q1',
      examId,
      order: 1,
      type: 'mc',
      prompt:
        'Ibu membeli 3/4 kg tepung terigu, lalu menggunakan 1/2 kg untuk membuat kue bakpia. Berapa kg sisa tepung terigu Ibu sekarang?',
      imageUrl: '',
      options: ['1/8 kg', '1/4 kg', '1/2 kg', '3/8 kg'],
      points: 30,
      answerHash: q1Hash,
      rubric: '',
      teacherId: teacherUid,
      createdAt: clientNow,
    },
    {
      id: 'q2',
      examId,
      order: 2,
      type: 'mc',
      prompt: `Sebuah akuarium berbentuk balok di kelas ${activeKelas} memiliki panjang 50 cm, lebar 30 cm, dan tinggi 40 cm. Berapakah volume akuarium tersebut?`,
      imageUrl: '',
      options: ['45.000 cm³', '50.000 cm³', '60.000 cm³', '75.000 cm³'],
      points: 30,
      answerHash: q2Hash,
      rubric: '',
      teacherId: teacherUid,
      createdAt: clientNow,
    },
    {
      id: 'q3',
      examId,
      order: 3,
      type: 'essay',
      prompt:
        'Ceritakan langkah-langkah menghitung keliling sebuah lapangan sekolah berbentuk persegi panjang dengan panjang 24 meter dan lebar 16 meter!',
      imageUrl: '',
      options: [],
      points: 40,
      answerHash: '',
      rubric: 'Rumus K = 2 x (p + l), substitusi 2 x (24 + 16), hasil benar 80 meter.',
      teacherId: teacherUid,
      createdAt: clientNow,
    },
  ];

  const batch = writeBatch(db);
  const seededNisns: string[] = [];

  for (const stu of candidateStudents) {
    batch.set(doc(db, 'students', stu.nisn), {
      nisn: stu.nisn,
      nama: stu.nama,
      kelas: stu.kelas,
      active: true,
      teacherId: teacherUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    seededNisns.push(stu.nisn);
  }

  batch.set(doc(db, 'exams', examId), {
    id: examId,
    title: `Penilaian Harian Matematika Kelas ${activeKelas}`,
    subject: 'Matematika',
    kelas: activeKelas,
    accessCode,
    durationMinutes: 30,
    passingGrade: 75,
    maxWarnings: 3,
    status: 'active',
    questionCount: embeddedQuestions.length,
    questions: embeddedQuestions,
    teacherId: teacherUid,
    teacherName: teacherName.slice(0, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'exam_codes', accessCode), {
    accessCode,
    examId,
    status: 'active',
    teacherId: teacherUid,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'exams', examId, 'answer_keys', 'q1'), {
    questionId: 'q1',
    examId,
    correctOption: 'B',
    teacherId: teacherUid,
  });

  batch.set(doc(db, 'exams', examId, 'answer_keys', 'q2'), {
    questionId: 'q2',
    examId,
    correctOption: 'C',
    teacherId: teacherUid,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seed_sample_batch');
  }

  return {
    examId,
    accessCode,
    sampleNisns: seededNisns,
  };
}
