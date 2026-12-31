/**
 * Auth store — Firebase Authentication with Google Sign-In.
 *
 * - Google sign-in runs through expo-auth-session (works in Expo Go),
 *   then exchanges the Google ID token for a Firebase session via
 *   signInWithCredential.
 * - Email/password signs into the SAME Firebase account. A Google-only account
 *   can attach a password (linkEmailPassword) without changing its UID, so the
 *   Firestore role in users/{uid} and all ownerId data stay identical.
 * - Firebase persists the session in AsyncStorage, so an active token
 *   bypasses the login screen on restart.
 * - The lightweight profile is also stored under
 *   `strawhub.session.profile` (local storage) for quick reads.
 * - Without Firebase env config the store falls back to a demo profile
 *   so the prototype keeps working offline.
 *
 * The Google auth request hook lives on the login screen, mounted only when a
 * client ID exists — it throws without one, including during web SSR.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  fetchSignInMethodsForEmail,
  GoogleAuthProvider,
  linkWithCredential,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';

import { ensureUserWorkspace } from '@/lib/firestore';
import { auth, isFirebaseConfigured } from '@/lib/firebase';

export const PROFILE_STORAGE_KEY = 'strawhub.session.profile';

const DEMO_EMAIL = 'demo.farmer@strawhub.example';

/** Reads the `email` claim from a Google ID token (base64url JWT payload). */
function emailFromIdToken(idToken: string): string | null {
  try {
    const payload = idToken.split('.')[1];
    if (!payload) return null;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let binary = '';
    let buffer = 0;
    let bits = 0;
    for (const char of payload) {
      const value = alphabet.indexOf(char);
      if (value < 0) continue;
      buffer = (buffer << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        binary += String.fromCharCode((buffer >> bits) & 0xff);
      }
    }
    const claims = JSON.parse(binary) as { email?: unknown };
    return typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export interface AuthUser {
  uid: string;
  displayName: string;
  email: string | null;
  photoURL: string | null;
  role: string;
  /** True when this Firebase account also has the password provider linked. */
  hasPassword: boolean;
  /** Demo profile — local only, no Firebase session behind it. */
  isDemo: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isFirebaseConfigured: boolean;
  /** Exchanges a Google ID token (from expo-auth-session) for a Firebase session. */
  signInWithGoogleIdToken: (idToken: string) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<void>;
  /** Adds/updates a password on the CURRENT account — keeps the Google UID and role. */
  linkEmailPassword: (email: string, password: string) => Promise<void>;
  /** Password account first: merge the Google credential into that SAME UID. */
  linkGoogleWithPassword: (email: string, password: string, idToken: string) => Promise<void>;
  signInDemo: (email?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

/** Providers currently linked to an email — used to explain Google-only accounts. */
export async function getEmailSignInMethods(email: string): Promise<string[]> {
  if (!auth) return [];
  try {
    return await fetchSignInMethodsForEmail(auth, email.trim().toLowerCase());
  } catch {
    return [];
  }
}

/** Friendly, localized messages for the Firebase Auth errors this app can hit. */
export function describeAuthError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case 'auth/invalid-email':
      return 'Format email tidak valid.';
    case 'auth/missing-password':
      return 'Kata sandi wajib diisi.';
    case 'auth/weak-password':
      return 'Kata sandi minimal 6 karakter.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email atau kata sandi salah.';
    case 'auth/email-already-in-use':
      return 'Email ini sudah terdaftar dengan akun lain.';
    case 'auth/account-exists-with-different-credential':
      return 'Email ini sudah terhubung dengan akun Google. Masuk dengan Google dulu, lalu tambahkan kata sandi.';
    case 'auth/operation-not-allowed':
      return 'Login email/password belum diaktifkan di Firebase Console (Authentication → Sign-in method).';
    case 'auth/requires-recent-login':
      return 'Sesi terlalu lama. Masuk ulang dengan Google lalu coba lagi.';
    case 'auth/network-request-failed':
      return 'Koneksi bermasalah. Periksa jaringan lalu coba lagi.';
    default:
      return error instanceof Error && error.message
        ? error.message
        : 'Autentikasi gagal. Silakan coba lagi.';
  }
}

/**
 * Google login found an existing password account with the same email.
 * Firebase refuses to sign in here — the credential must be linked after the
 * user proves they own the password account. No account is replaced.
 */
export class GoogleLinkRequiredError extends Error {
  readonly email: string;
  readonly idToken: string;

  constructor(email: string, idToken: string) {
    super(
      'Email ini sudah terdaftar dengan kata sandi. Masukkan kata sandi untuk menghubungkan akun Google ke akun yang sama.'
    );
    this.name = 'GoogleLinkRequiredError';
    this.email = email;
    this.idToken = idToken;
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEMO_USER: AuthUser = {
  uid: 'demo-farmer',
  displayName: 'Demo Farmer',
  email: DEMO_EMAIL,
  photoURL: null,
  role: 'farmer',
  hasPassword: false,
  isDemo: true,
};

function toAuthUser(user: User, role: string = 'farmer'): AuthUser {
  const name = user.displayName ?? user.email?.split('@')[0] ?? 'Farmer';
  return {
    uid: user.uid,
    displayName: name,
    email: user.email,
    photoURL: user.photoURL,
    role,
    hasPassword: user.providerData.some((provider) => provider.providerId === 'password'),
    isDemo: false,
  };
}

async function persistProfile(user: AuthUser): Promise<void> {
  try {
    await AsyncStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(user));
  } catch {
    // Local profile is a convenience only — Firebase owns the session.
  }
}

async function clearProfile(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PROFILE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function readProfile(): Promise<AuthUser | null> {
  try {
    const raw = await AsyncStorage.getItem(PROFILE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const roleRef = useRef('farmer');
  const hydratingRoles = useRef(new Set<string>());

  useEffect(() => {
    roleRef.current = user?.role ?? 'farmer';
  }, [user]);

  /**
   * Publish the signed-in user immediately from the Auth result. Firestore role
   * is loaded afterwards — waiting for it made the route guard stay on /login.
   */
  const applyFirebaseUser = useCallback((firebaseUser: User) => {
    const next = toAuthUser(firebaseUser, roleRef.current);
    setUser(next);
    void persistProfile(next);
    return next;
  }, []);

  /** Loads users/{uid}.role without ever overwriting the stored role. */
  const hydrateRole = useCallback(async (firebaseUser: User) => {
    if (hydratingRoles.current.has(firebaseUser.uid)) return;
    hydratingRoles.current.add(firebaseUser.uid);
    try {
      const workspace = await ensureUserWorkspace(firebaseUser.uid, {
        displayName: firebaseUser.displayName ?? firebaseUser.email?.split('@')[0] ?? 'Farmer',
        email: firebaseUser.email,
        photoURL: firebaseUser.photoURL,
        role: 'farmer',
      });
      const role = workspace?.role || 'farmer';
      roleRef.current = role;
      setUser((current) => {
        if (!current || current.uid !== firebaseUser.uid || current.role === role) return current;
        const next = { ...current, role };
        void persistProfile(next);
        return next;
      });
    } catch (err) {
      console.warn('[strawhub] workspace seed failed:', err);
    } finally {
      hydratingRoles.current.delete(firebaseUser.uid);
    }
  }, []);

  /** Stable: only touches module-level Firebase instances. */
  const signInWithGoogleIdToken = useCallback(async (idToken: string) => {
    if (!auth) {
      throw new Error('Firebase is not configured. Add EXPO_PUBLIC_FIREBASE_* to .env.local.');
    }
    try {
      // Pre-flight: if this email already belongs to a password-only account,
      // never call signInWithCredential directly. Firebase could auto-link and
      // replace the Auth profile (name A → Google name). Force the explicit
      // merge flow instead so both providers survive on the same UID.
      const email = emailFromIdToken(idToken);
      if (email) {
        const methods = await getEmailSignInMethods(email);
        if (methods.includes('password') && !methods.includes('google.com')) {
          throw new GoogleLinkRequiredError(email, idToken);
        }
      }

      const result = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
      applyFirebaseUser(result.user);
      void hydrateRole(result.user);
    } catch (err) {
      if (err instanceof GoogleLinkRequiredError) throw err;
      const code = (err as { code?: string }).code;
      if (code === 'auth/account-exists-with-different-credential') {
        const email = (err as { email?: string | null }).email?.trim().toLowerCase() ?? '';
        throw new GoogleLinkRequiredError(email, idToken);
      }
      throw new Error(describeAuthError(err));
    }
  }, [applyFirebaseUser, hydrateRole]);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!password) {
      throw new Error('Kata sandi wajib diisi.');
    }
    if (!auth) {
      const isDemoFarmer = cleanEmail === 'demo.farmer@strawhub.example' || cleanEmail === 'demo@example.com';
      const demoUser: AuthUser = {
        uid: isDemoFarmer ? 'demo-farmer' : `demo-${cleanEmail.replace(/[^a-z0-9]/g, '-')}`,
        displayName: isDemoFarmer ? 'Demo Farmer' : cleanEmail.split('@')[0],
        email: cleanEmail,
        photoURL: null,
        role: 'farmer',
        hasPassword: false,
        isDemo: true,
      };
      setUser(demoUser);
      await persistProfile(demoUser);
      return;
    }
    try {
      // Firebase resolves the email to ONE account. When both providers are
      // linked, this signs into that exact same UID — so users/{uid}.role and
      // all ownerId data are identical.
      const result = await signInWithEmailAndPassword(auth, cleanEmail, password);
      applyFirebaseUser(result.user);
      void hydrateRole(result.user);
    } catch (err) {
      throw new Error(describeAuthError(err));
    }
  }, [applyFirebaseUser, hydrateRole]);

  /** Attach a password to the account that is already signed in (Google → same UID). */
  const linkEmailPassword = useCallback(async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase();
    const current = auth?.currentUser;
    if (!auth || !current) {
      throw new Error('Masuk dengan Google terlebih dahulu untuk menambahkan kata sandi.');
    }
    if (password.length < 6) {
      throw new Error('Kata sandi minimal 6 karakter.');
    }
    if ((current.email ?? '').toLowerCase() !== cleanEmail) {
      throw new Error('Email harus sama dengan email akun yang sedang masuk.');
    }
    try {
      if (current.providerData.some((provider) => provider.providerId === 'password')) {
        await updatePassword(current, password);
      } else {
        await linkWithCredential(current, EmailAuthProvider.credential(cleanEmail, password));
      }
      await current.reload();
      applyFirebaseUser(current);
      void hydrateRole(current);
    } catch (err) {
      throw new Error(describeAuthError(err));
    }
  }, [applyFirebaseUser, hydrateRole]);

  /** Password account already exists: sign in with it, then attach Google. */
  const linkGoogleWithPassword = useCallback(async (
    email: string,
    password: string,
    idToken: string
  ) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!auth) {
      throw new Error('Firebase is not configured. Add EXPO_PUBLIC_FIREBASE_* to .env.local.');
    }
    if (!cleanEmail || !password) {
      throw new Error('Email dan kata sandi wajib diisi.');
    }
    try {
      const result = await signInWithEmailAndPassword(auth, cleanEmail, password);
      const originalName = result.user.displayName;
      // Both providers now live on the SAME account — no provider is replaced.
      await linkWithCredential(result.user, GoogleAuthProvider.credential(idToken));
      await result.user.reload();
      // Google profile data must not rename the account the user created.
      if (originalName && result.user.displayName !== originalName) {
        await updateProfile(result.user, { displayName: originalName });
        await result.user.reload();
      }
      applyFirebaseUser(result.user);
      void hydrateRole(result.user);
    } catch (err) {
      throw new Error(describeAuthError(err));
    }
  }, [applyFirebaseUser, hydrateRole]);

  const signUpWithEmail = useCallback(async (email: string, password: string, displayName?: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!auth) {
      const isDemoFarmer = cleanEmail === 'demo.farmer@strawhub.example' || cleanEmail === 'demo@example.com';
      const demoUser: AuthUser = {
        uid: isDemoFarmer ? 'demo-farmer' : `demo-${cleanEmail.replace(/[^a-z0-9]/g, '-')}`,
        displayName: displayName || (isDemoFarmer ? 'Demo Farmer' : cleanEmail.split('@')[0]),
        email: cleanEmail,
        photoURL: null,
        role: 'farmer',
        hasPassword: false,
        isDemo: true,
      };
      setUser(demoUser);
      await persistProfile(demoUser);
      return;
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      if (displayName && cred.user) {
        await updateProfile(cred.user, { displayName });
      }
      applyFirebaseUser(cred.user);
      void hydrateRole(cred.user);
    } catch (err: unknown) {
      const error = err as { code?: string };
      if (error.code === 'auth/email-already-in-use') {
        const current = auth.currentUser;
        if (current && (current.email ?? '').toLowerCase() === cleanEmail) {
          // Already signed into that Google account: link instead of creating a
          // second identity. Same UID ⇒ same role and same data.
          await linkEmailPassword(cleanEmail, password);
          return;
        }
        throw new Error(
          'Email ini sudah terdaftar dengan akun Google. Masuk dengan Google dulu, lalu tambahkan kata sandi di beranda.'
        );
      }
      throw new Error(describeAuthError(err));
    }
  }, [applyFirebaseUser, hydrateRole, linkEmailPassword]);

  // Restore session: Firebase listener when configured, local profile otherwise.
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      let active = true;
      readProfile().then((profile) => {
        if (active) {
          setUser(profile);
          setLoading(false);
        }
      });
      return () => {
        active = false;
      };
    }

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (firebaseUser) {
        // Never block the route guard on Firestore I/O.
        applyFirebaseUser(firebaseUser);
        void hydrateRole(firebaseUser);
      } else {
        setUser(null);
        void clearProfile();
      }
      setLoading(false);
    });
    return unsubscribe;
  }, [applyFirebaseUser, hydrateRole]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isFirebaseConfigured,
      signInWithGoogleIdToken,
      signInWithEmail,
      signUpWithEmail,
      linkEmailPassword,
      linkGoogleWithPassword,
      signInDemo: async (email?: string) => {
        const targetEmail = email?.trim().toLowerCase() ?? DEMO_EMAIL;
        const isDemoFarmer = targetEmail === DEMO_USER.email;
        const userToSet: AuthUser = isDemoFarmer
          ? DEMO_USER
          : {
              uid: `demo-${targetEmail.replace(/[^a-z0-9]/g, '-')}`,
              displayName: targetEmail.split('@')[0],
              email: targetEmail,
              photoURL: null,
              role: 'farmer',
              hasPassword: false,
              isDemo: true,
            };
        setUser(userToSet);
        await persistProfile(userToSet);
      },
      signOut: async () => {
        if (auth && !user?.isDemo) {
          await firebaseSignOut(auth);
        }
        setUser(null);
        await clearProfile();
      },
    }),
    [
      user,
      loading,
      signInWithGoogleIdToken,
      signInWithEmail,
      signUpWithEmail,
      linkEmailPassword,
      linkGoogleWithPassword,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
