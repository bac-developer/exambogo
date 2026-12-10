'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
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

  const syncTeacherProfile = useCallback(async (firebaseUser: User) => {
    const teacherPath = `teachers/${firebaseUser.uid}`;
    const teacherRef = doc(db, 'teachers', firebaseUser.uid);
    const displayName = (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Guru SD BOPKRI').slice(0, 120);
    const email = (firebaseUser.email || '').slice(0, 200);

    try {
      const snap = await getDoc(teacherRef);
      if (!snap.exists()) {
        const newProfile: TeacherProfile = {
          uid: firebaseUser.uid,
          displayName,
          email,
          schoolName: SCHOOL_NAME,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(teacherRef, newProfile);
        setTeacherProfile({
          uid: firebaseUser.uid,
          displayName,
          email,
          schoolName: SCHOOL_NAME,
        });
      } else {
        await updateDoc(teacherRef, {
          displayName,
          email,
          schoolName: SCHOOL_NAME,
          updatedAt: serverTimestamp(),
        });
        const existing = snap.data() as TeacherProfile;
        setTeacherProfile({
          uid: existing.uid,
          displayName,
          email,
          schoolName: SCHOOL_NAME,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, teacherPath);
    }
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
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Login Google dibatalkan atau gagal. Silakan coba lagi.');
      }
      return false;
    } finally {
      setAuthLoading(false);
    }
  }, [syncTeacherProfile]);

  const signOutTeacher = useCallback(async () => {
    await signOut(auth);
    setTeacherProfile(null);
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
