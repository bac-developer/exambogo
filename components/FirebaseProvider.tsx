'use client';

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, googleProvider } from '@/lib/firebase';
import {
  ADMIN_EMAIL,
  isSuperAdminEmail,
  SCHOOL_NAME,
  SUPER_ADMIN_EMAILS,
  TeacherApprovalStatus,
  TeacherProfile,
} from '@/lib/types';
import { handleFirestoreError, OperationType } from '@/lib/firestoreErrors';
import { logAppActivity, upsertUserPresence } from '@/lib/activityLogger';

export type SignInOutcome =
  | 'approved'
  | 'pending'
  | 'rejected'
  | 'cancelled'
  | 'error';

export interface AuthNotice {
  type: 'pending' | 'rejected' | 'error';
  title: string;
  message: string;
  email?: string;
}

interface FirebaseContextValue {
  user: User | null;
  teacherProfile: TeacherProfile | null;
  isAdmin: boolean;
  authReady: boolean;
  authLoading: boolean;
  authError: string | null;
  authNotice: AuthNotice | null;
  clearAuthError: () => void;
  signInTeacherWithGoogle: (selectedKelas?: string) => Promise<SignInOutcome>;
  updateTeacherClass: (kelas: string) => Promise<void>;
  updateOwnProfile: (updates: {
    displayName: string;
    schoolName: string;
    kelas: string;
  }) => Promise<void>;
  signOutTeacher: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [teacherProfile, setTeacherProfile] = useState<TeacherProfile | null>(null);
  const [isAdminState, setIsAdminState] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<AuthNotice | null>(null);

  const inFlightSyncRef = useRef<Record<string, Promise<SignInOutcome>>>({});
  const syncedUidRef = useRef<string | null>(null);
  const pendingRegisterKelasRef = useRef<string | null>(null);

  const syncTeacherProfile = useCallback(async (firebaseUser: User): Promise<SignInOutcome> => {
    const uid = firebaseUser.uid;
    if (syncedUidRef.current === uid) {
      return 'approved';
    }
    if (uid in inFlightSyncRef.current) {
      return inFlightSyncRef.current[uid];
    }

    const runSync = async (): Promise<SignInOutcome> => {
      const teacherPath = `teachers/${uid}`;
      const teacherRef = doc(db, 'teachers', uid);
      const rawName = (
        firebaseUser.displayName ||
        firebaseUser.email?.split('@')[0] ||
        'Guru SD BOPKRI'
      ).trim();
      const displayName = (rawName.length >= 2 ? rawName : 'Guru SD BOPKRI').slice(0, 120);
      const email = (firebaseUser.email || '').trim().slice(0, 200);

      let isAdminAccount = isSuperAdminEmail(email);
      if (!isAdminAccount) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', uid));
          if (adminSnap.exists()) {
            isAdminAccount = true;
          }
        } catch {
          // Non-admin accounts simply won't have an admins/{uid} doc
        }
      }

      let exists = false;
      let existingData: Partial<TeacherProfile> | null = null;
      try {
        const snap = await getDoc(teacherRef);
        exists = snap.exists();
        if (exists) {
          existingData = snap.data() as Partial<TeacherProfile>;
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, teacherPath);
      }

      const chosenKelas = (pendingRegisterKelasRef.current || '').trim().slice(0, 20);

      if (!exists) {
        const initialStatus: TeacherApprovalStatus = isAdminAccount ? 'approved' : 'pending';
        const initialReviewedBy = isAdminAccount ? uid : '';
        try {
          await setDoc(teacherRef, {
            uid,
            displayName,
            email,
            schoolName: SCHOOL_NAME,
            ...(chosenKelas ? { kelas: chosenKelas } : {}),
            approvalStatus: initialStatus,
            reviewedBy: initialReviewedBy,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, teacherPath);
        }

        if (!isAdminAccount) {
          await logAppActivity({
            category: 'auth',
            severity: 'info',
            action: 'Pendaftaran Akun Google Baru',
            actorType: 'teacher',
            actorId: uid,
            actorName: displayName,
            actorEmail: email,
            actorKelas: chosenKelas,
            targetId: uid,
            targetLabel: email,
            details: 'Akun Google baru mendaftar dan menunggu verifikasi Superadmin.',
            teacherId: uid,
          });
          syncedUidRef.current = null;
          setIsAdminState(false);
          setTeacherProfile(null);
          setUser(null);
          await signOut(auth);
          const msg = `Pendaftaran akun Google (${email}) berhasil dicatat dan sedang menunggu verifikasi Admin Sekolah (${SUPER_ADMIN_EMAILS.join(' / ')}). Hanya akun yang telah disetujui admin yang dapat melanjutkan login.`;
          setAuthError(msg);
          setAuthNotice({
            type: 'pending',
            title: 'Menunggu Verifikasi Admin',
            message: msg,
            email,
          });
          return 'pending';
        }

        void upsertUserPresence({
          userType: 'superadmin',
          actorId: uid,
          displayName,
          email,
          kelas: chosenKelas,
          status: 'online',
          currentView: 'Portal Guru (Superadmin)',
          teacherId: uid,
        });
        void logAppActivity({
          category: 'auth',
          severity: 'info',
          action: 'Login Superadmin',
          actorType: 'superadmin',
          actorId: uid,
          actorName: displayName,
          actorEmail: email,
          actorKelas: chosenKelas,
          targetId: uid,
          targetLabel: email,
          details: 'Superadmin masuk ke aplikasi melalui Google Sign-In.',
          teacherId: uid,
        });

        syncedUidRef.current = uid;
        setIsAdminState(true);
        setAuthError(null);
        setAuthNotice(null);
        setTeacherProfile({
          uid,
          displayName,
          email,
          schoolName: SCHOOL_NAME,
          ...(chosenKelas ? { kelas: chosenKelas } : {}),
          approvalStatus: 'approved',
          reviewedBy: uid,
        });
        return 'approved';
      }

      const savedName = (existingData?.displayName || '').trim();
      const savedSchool = (existingData?.schoolName || '').trim();
      const resolvedDisplayName = (savedName.length >= 2 ? savedName : displayName).slice(0, 120);
      const resolvedSchoolName = (savedSchool.length >= 2 ? savedSchool : SCHOOL_NAME).slice(0, 120);
      const resolvedKelas = chosenKelas || existingData?.kelas || '';
      const existingUid = existingData?.uid || uid;
      const existingStatus = existingData?.approvalStatus;
      const effectiveStatus: TeacherApprovalStatus = isAdminAccount
        ? 'approved'
        : existingStatus === 'approved' || existingStatus === 'rejected' || existingStatus === 'pending'
          ? existingStatus
          : 'pending';

      if (!isAdminAccount && effectiveStatus !== 'approved') {
        if (!existingStatus || (chosenKelas && chosenKelas !== existingData?.kelas)) {
          try {
            await updateDoc(teacherRef, {
              displayName: resolvedDisplayName,
              email,
              schoolName: resolvedSchoolName,
              ...(resolvedKelas ? { kelas: resolvedKelas } : {}),
              ...(!existingStatus ? { approvalStatus: 'pending', reviewedBy: '' } : {}),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, teacherPath);
          }
        }

        await logAppActivity({
          category: 'auth',
          severity: effectiveStatus === 'rejected' ? 'warning' : 'info',
          action:
            effectiveStatus === 'rejected'
              ? 'Login Ditolak Admin'
              : 'Login Menunggu Verifikasi',
          actorType: 'teacher',
          actorId: uid,
          actorName: resolvedDisplayName,
          actorEmail: email,
          actorKelas: resolvedKelas,
          targetId: uid,
          targetLabel: email,
          details:
            effectiveStatus === 'rejected'
              ? 'Percobaan login dengan akun guru berstatus ditolak.'
              : 'Percobaan login akun guru yang belum diverifikasi admin.',
          teacherId: uid,
        });

        syncedUidRef.current = null;
        setIsAdminState(false);
        setTeacherProfile(null);
        setUser(null);
        await signOut(auth);

        if (effectiveStatus === 'rejected') {
          const msg = `Akun Google (${email}) belum disetujui / ditolak oleh Admin Sekolah. Hubungi Admin (${ADMIN_EMAIL}) apabila ini merupakan kekeliruan.`;
          setAuthError(msg);
          setAuthNotice({
            type: 'rejected',
            title: 'Akses Akun Ditolak Admin',
            message: msg,
            email,
          });
          return 'rejected';
        }

        const msg = `Akun Google (${email}) masih menunggu verifikasi Admin Sekolah (${SUPER_ADMIN_EMAILS.join(' / ')}). Silakan coba login kembali setelah admin menyetujui akun Anda.`;
        setAuthError(msg);
        setAuthNotice({
          type: 'pending',
          title: 'Menunggu Verifikasi Admin',
          message: msg,
          email,
        });
        return 'pending';
      }

      try {
        if (isAdminAccount && existingStatus !== 'approved') {
          await updateDoc(teacherRef, {
            displayName: resolvedDisplayName,
            email,
            schoolName: resolvedSchoolName,
            ...(resolvedKelas ? { kelas: resolvedKelas } : {}),
            approvalStatus: 'approved',
            reviewedBy: uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(teacherRef, {
            displayName: resolvedDisplayName,
            email,
            schoolName: resolvedSchoolName,
            ...(resolvedKelas ? { kelas: resolvedKelas } : {}),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, teacherPath);
      }

      void upsertUserPresence({
        userType: isAdminAccount ? 'superadmin' : 'teacher',
        actorId: uid,
        displayName: resolvedDisplayName,
        email,
        kelas: resolvedKelas,
        status: 'online',
        currentView: isAdminAccount ? 'Portal Superadmin' : 'Portal Guru',
        teacherId: uid,
      });
      void logAppActivity({
        category: 'auth',
        severity: 'info',
        action: isAdminAccount ? 'Login Superadmin' : 'Login Guru Terverifikasi',
        actorType: isAdminAccount ? 'superadmin' : 'teacher',
        actorId: uid,
        actorName: resolvedDisplayName,
        actorEmail: email,
        actorKelas: resolvedKelas,
        targetId: uid,
        targetLabel: email,
        details: 'Sesi Google terverifikasi aktif di aplikasi.',
        teacherId: uid,
      });

      syncedUidRef.current = uid;
      setIsAdminState(isAdminAccount);
      setAuthError(null);
      setAuthNotice(null);
      setTeacherProfile({
        uid: existingUid,
        displayName: resolvedDisplayName,
        email,
        schoolName: resolvedSchoolName,
        ...(resolvedKelas ? { kelas: resolvedKelas } : {}),
        approvalStatus: 'approved',
        reviewedBy: existingData?.reviewedBy || (isAdminAccount ? uid : ''),
      });
      return 'approved';
    };

    const promise = runSync().finally(() => {
      delete inFlightSyncRef.current[uid];
    });
    inFlightSyncRef.current[uid] = promise;
    return promise;
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser && nextUser.emailVerified) {
        try {
          const outcome = await syncTeacherProfile(nextUser);
          if (outcome === 'approved') {
            setUser(nextUser);
          } else {
            setUser(null);
          }
        } catch (err) {
          console.error(err);
          setUser(null);
          setTeacherProfile(null);
          setIsAdminState(false);
        }
      } else {
        syncedUidRef.current = null;
        setUser(null);
        setTeacherProfile(null);
        setIsAdminState(false);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [syncTeacherProfile]);

  const signInTeacherWithGoogle = useCallback(
    async (selectedKelas?: string): Promise<SignInOutcome> => {
      pendingRegisterKelasRef.current = selectedKelas?.trim() || null;
      setAuthLoading(true);
      setAuthError(null);
      setAuthNotice(null);
      try {
        const result = await signInWithPopup(auth, googleProvider);
        if (!result.user.emailVerified) {
          await signOut(auth);
          const msg = 'Akun Google Anda belum terverifikasi emailnya.';
          setAuthError(msg);
          setAuthNotice({
            type: 'error',
            title: 'Email Belum Terverifikasi',
            message: msg,
          });
          return 'error';
        }
        const outcome = await syncTeacherProfile(result.user);
        if (outcome === 'approved') {
          setUser(result.user);
        }
        return outcome;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';
        if (msg.includes('popup-closed-by-user')) {
          return 'cancelled';
        }
        if (msg.includes('auth/unauthorized-domain')) {
          const host = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
          const domainMsg = `Domain "${host}" belum terdaftar di Firebase Authorized Domains. Tambahkan "${host}" di Firebase Console -> Authentication -> Settings -> Authorized domains.`;
          setAuthError(domainMsg);
          setAuthNotice({
            type: 'error',
            title: 'Domain Belum Diotorisasi',
            message: domainMsg,
          });
        } else if (msg.includes('auth/popup-blocked')) {
          const blockMsg =
            'Popup login Google diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.';
          setAuthError(blockMsg);
          setAuthNotice({
            type: 'error',
            title: 'Popup Diblokir Browser',
            message: blockMsg,
          });
        } else {
          const genericMsg = 'Login Google dibatalkan atau gagal. Silakan coba lagi.';
          setAuthError(genericMsg);
          setAuthNotice({
            type: 'error',
            title: 'Login Google Gagal',
            message: genericMsg,
          });
        }
        return 'error';
      } finally {
        pendingRegisterKelasRef.current = null;
        setAuthLoading(false);
      }
    },
    [syncTeacherProfile]
  );

  const updateTeacherClass = useCallback(
    async (kelas: string) => {
      if (!user) return;
      const cleanKelas = kelas.trim().slice(0, 20);
      const teacherPath = `teachers/${user.uid}`;
      try {
        await updateDoc(doc(db, 'teachers', user.uid), {
          kelas: cleanKelas,
          updatedAt: serverTimestamp(),
        });
        setTeacherProfile((prev) =>
          prev
            ? {
                ...prev,
                kelas: cleanKelas,
              }
            : prev
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, teacherPath);
      }
    },
    [user]
  );

  const updateOwnProfile = useCallback(
    async (updates: { displayName: string; schoolName: string; kelas: string }) => {
      if (!user) return;
      const cleanName = updates.displayName.trim().slice(0, 120);
      const cleanSchool = updates.schoolName.trim().slice(0, 120);
      const cleanKelas = updates.kelas.trim().slice(0, 20);

      if (cleanName.length < 2) {
        throw new Error('Nama lengkap minimal 2 karakter.');
      }
      if (cleanSchool.length < 2) {
        throw new Error('Nama sekolah minimal 2 karakter.');
      }

      const teacherPath = `teachers/${user.uid}`;
      try {
        await updateDoc(doc(db, 'teachers', user.uid), {
          displayName: cleanName,
          schoolName: cleanSchool,
          kelas: cleanKelas,
          updatedAt: serverTimestamp(),
        });
        setTeacherProfile((prev) =>
          prev
            ? {
                ...prev,
                displayName: cleanName,
                schoolName: cleanSchool,
                kelas: cleanKelas,
              }
            : prev
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, teacherPath);
      }
    },
    [user]
  );

  const signOutTeacher = useCallback(async () => {
    const activeUser = auth.currentUser;
    if (activeUser && activeUser.emailVerified) {
      const activeType = isAdminState ? 'superadmin' : 'teacher';
      const activeName =
        teacherProfile?.displayName || activeUser.displayName || activeUser.email || 'Guru';
      await Promise.allSettled([
        upsertUserPresence({
          userType: activeType,
          actorId: activeUser.uid,
          displayName: activeName,
          email: activeUser.email || '',
          kelas: teacherProfile?.kelas || '',
          status: 'offline',
          currentView: 'Keluar Sistem',
          teacherId: activeUser.uid,
        }),
        logAppActivity({
          category: 'auth',
          severity: 'info',
          action: 'Logout Akun Guru',
          actorType: activeType,
          actorId: activeUser.uid,
          actorName: activeName,
          actorEmail: activeUser.email || '',
          actorKelas: teacherProfile?.kelas || '',
          targetId: activeUser.uid,
          targetLabel: activeUser.email || '',
          details: 'Pengguna keluar dari sesi portal guru.',
          teacherId: activeUser.uid,
        }),
      ]);
    }
    syncedUidRef.current = null;
    await signOut(auth);
    setUser(null);
    setTeacherProfile(null);
    setIsAdminState(false);
  }, [isAdminState, teacherProfile]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
    setAuthNotice(null);
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        user,
        teacherProfile,
        isAdmin: isAdminState,
        authReady,
        authLoading,
        authError,
        authNotice,
        clearAuthError,
        signInTeacherWithGoogle,
        updateTeacherClass,
        updateOwnProfile,
        signOutTeacher,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase() {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase harus digunakan di dalam FirebaseProvider.');
  }
  return ctx;
}
