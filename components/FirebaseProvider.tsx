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
import { ADMIN_EMAIL, SCHOOL_NAME, TeacherProfile } from '@/lib/types';
import { handleFirestoreError, OperationType } from '@/lib/firestoreErrors';

interface FirebaseContextValue {
  user: User | null;
  teacherProfile: TeacherProfile | null;
  isAdmin: boolean;
  authReady: boolean;
  authLoading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInTeacherWithGoogle: () => Promise<boolean>;
  signOutTeacher: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [teacherProfile, setTeacherProfile] = useState<TeacherProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const inFlightSyncRef = useRef<Record<string, Promise<void>>>({});
  const syncedUidRef = useRef<string | null>(null);

  const syncTeacherProfile = useCallback(async (firebaseUser: User) => {
    const uid = firebaseUser.uid;
    if (syncedUidRef.current === uid) {
      return;
    }
    if (uid in inFlightSyncRef.current) {
      await inFlightSyncRef.current[uid];
      return;
    }

    const runSync = async () => {
      const teacherPath = `teachers/${uid}`;
      const teacherRef = doc(db, 'teachers', uid);
      const rawName = (
        firebaseUser.displayName ||
        firebaseUser.email?.split('@')[0] ||
        'Guru SD BOPKRI'
      ).trim();
      const displayName = (rawName.length >= 2 ? rawName : 'Guru SD BOPKRI').slice(0, 120);
      const email = (firebaseUser.email || '').trim().slice(0, 200);

      let exists = false;
      let existingUid = uid;
      try {
        const snap = await getDoc(teacherRef);
        exists = snap.exists();
        if (exists) {
          existingUid = (snap.data() as TeacherProfile).uid || uid;
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, teacherPath);
      }

      if (!exists) {
        try {
          const newProfile: TeacherProfile = {
            uid,
            displayName,
            email,
            schoolName: SCHOOL_NAME,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(teacherRef, newProfile);
          syncedUidRef.current = uid;
          setTeacherProfile({
            uid,
            displayName,
            email,
            schoolName: SCHOOL_NAME,
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, teacherPath);
        }
      } else {
        try {
          await updateDoc(teacherRef, {
            displayName,
            email,
            schoolName: SCHOOL_NAME,
            updatedAt: serverTimestamp(),
          });
          syncedUidRef.current = uid;
          setTeacherProfile({
            uid: existingUid,
            displayName,
            email,
            schoolName: SCHOOL_NAME,
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, teacherPath);
        }
      }
    };

    const promise = runSync().finally(() => {
      delete inFlightSyncRef.current[uid];
    });
    inFlightSyncRef.current[uid] = promise;
    await promise;
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser && nextUser.emailVerified) {
        try {
          await syncTeacherProfile(nextUser);
        } catch (err) {
          console.error(err);
        }
      } else {
        syncedUidRef.current = null;
        setTeacherProfile(null);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [syncTeacherProfile]);

  const signInTeacherWithGoogle = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (!result.user.emailVerified) {
        await signOut(auth);
        setAuthError('Akun Google Anda belum terverifikasi emailnya.');
        return false;
      }
      await syncTeacherProfile(result.user);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';
      if (msg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
        setAuthError(
          `Domain "${host}" belum terdaftar di Firebase Authorized Domains. Tambahkan "${host}" di Firebase Console -> Authentication -> Settings -> Authorized domains.`
        );
      } else if (msg.includes('auth/popup-blocked')) {
        setAuthError(
          'Popup login Google diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.'
        );
      } else if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Login Google dibatalkan atau gagal. Silakan coba lagi.');
      }
      return false;
    } finally {
      setAuthLoading(false);
    }
  }, [syncTeacherProfile]);

  const signOutTeacher = useCallback(async () => {
    syncedUidRef.current = null;
    await signOut(auth);
    setTeacherProfile(null);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const isAdmin = Boolean(
    user && user.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL
  );

  return (
    <FirebaseContext.Provider
      value={{
        user,
        teacherProfile,
        isAdmin,
        authReady,
        authLoading,
        authError,
        clearAuthError,
        signInTeacherWithGoogle,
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
