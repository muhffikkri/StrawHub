/**
 * Login screen — Google Sign-In or email/password via Firebase Authentication.
 * Email/password uses the same Firebase account (password linked to the Google
 * account), so both paths land on the same UID and role.
 *
 * Follows the design system splash archetype (design.md §8): moss canvas,
 * centered brand mark, serif display headline, white hero pill.
 * A demo profile keeps the prototype usable without Firebase config.
 *
 * Google OAuth runs through expo-auth-session. The route guard
 * (Stack.Protected in _layout.tsx) redirects to the home stack
 * once the user session is restored from persistence.
 *
 * ⚠️ No window.close() is called — modern browsers (COOP/COEP) block it.
 * The popup closes automatically after the OAuth exchange completes.
 */

import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIdTokenAuthRequest } from 'expo-auth-session/providers/google';

import { Colors, Fonts, Radius, Spacing, Typography } from '@/constants/theme';
import { GOOGLE_WEB_CLIENT_ID } from '@/lib/firebase';
import {
  describeAuthError,
  getEmailSignInMethods,
  GoogleLinkRequiredError,
  useAuth,
} from '@/store/auth-store';

export default function LoginScreen() {
  const {
    isFirebaseConfigured,
    signInDemo,
    signInWithEmail,
    signUpWithEmail,
    linkGoogleWithPassword,
  } = useAuth();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingGoogleLink, setPendingGoogleLink] = useState<{
    email: string;
    idToken: string;
  } | null>(null);
  const [linkPassword, setLinkPassword] = useState('');
  const googleEnabled = isFirebaseConfigured && GOOGLE_WEB_CLIENT_ID.length > 0;

  const handleDemo = async () => {
    setBusy(true);
    try {
      await signInDemo();
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuth = async () => {
    setFormError(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setFormError('Email dan kata sandi wajib diisi.');
      return;
    }
    if (password.length < 6) {
      setFormError('Kata sandi minimal 6 karakter.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(cleanEmail, password);
      } else {
        await signUpWithEmail(cleanEmail, password, name.trim() || undefined);
      }
    } catch (err) {
      const message = describeAuthError(err);
      if (mode === 'signin') {
        const methods = await getEmailSignInMethods(cleanEmail);
        if (methods.includes('google.com') && !methods.includes('password')) {
          setFormError(
            'Email ini terdaftar dengan Google. Masuk dengan Google dulu, lalu tambahkan kata sandi di beranda.'
          );
          return;
        }
      }
      setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  // Stable identity: OAuth response effect must not re-run on parent re-render.
  const handleLinkRequired = useCallback((linkEmail: string, idToken: string) => {
    setFormError(null);
    if (linkEmail) setEmail(linkEmail);
    setPendingGoogleLink({ email: linkEmail, idToken });
  }, []);

  const handleLinkGoogle = async () => {
    if (!pendingGoogleLink) return;
    setFormError(null);
    if (!linkPassword) {
      setFormError('Masukkan kata sandi akun email Anda.');
      return;
    }
    setBusy(true);
    try {
      await linkGoogleWithPassword(email.trim().toLowerCase(), linkPassword, pendingGoogleLink.idToken);
      setPendingGoogleLink(null);
      setLinkPassword('');
      router.replace('/');
    } catch (err) {
      setFormError(describeAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
      <View style={styles.center}>
        <View style={styles.mark}>
          <Text style={styles.markGlyph}>🌾</Text>
        </View>
        <Text style={styles.headline}>Jerami Jadi Rupiah</Text>
        <Text style={styles.sub}>
          Match straw supply with verified buyers. Sign in to sync your registry,
          deals and impact data across devices.
        </Text>
      </View>

      <View style={styles.footer}>
        {googleEnabled ? (
          <GoogleSignInButton onLinkRequired={handleLinkRequired} />
        ) : (
          <View style={styles.notePill}>
            <Text style={styles.noteText}>
              {isFirebaseConfigured
                ? 'Google sign-in is not set up — add EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID to .env.local.'
                : 'Firebase not configured — running in demo mode. Add your keys to .env.local to enable Google Sign-In.'}
            </Text>
          </View>
        )}

        <View style={styles.divider}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>atau</Text>
          <View style={styles.dividerLine} />
        </View>

        <View style={styles.form}>
          <Text style={styles.formTitle}>
            {mode === 'signin' ? 'Masuk dengan email' : 'Buat akun dengan email'}
          </Text>
          {mode === 'signup' ? (
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Nama (opsional)"
              placeholderTextColor="rgba(255,255,255,0.6)"
              autoCapitalize="words"
              accessibilityLabel="Nama"
            />
          ) : null}
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="nama@email.com"
            placeholderTextColor="rgba(255,255,255,0.6)"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            accessibilityLabel="Email"
          />
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="Kata sandi"
            placeholderTextColor="rgba(255,255,255,0.6)"
            secureTextEntry
            textContentType="password"
            accessibilityLabel="Kata sandi"
          />
          <Pressable
            onPress={handleEmailAuth}
            disabled={busy || !email || !password}
            style={({ pressed }) => [
              styles.primaryPill,
              (busy || !email || !password) && styles.disabled,
              pressed && { opacity: 0.85 },
            ]}
          >
            {busy ? (
              <ActivityIndicator color={Colors.soil} />
            ) : (
              <Text style={styles.primaryText}>
                {mode === 'signin' ? 'Masuk' : 'Daftar'}
              </Text>
            )}
          </Pressable>
          <Pressable
            onPress={() => {
              setMode(mode === 'signin' ? 'signup' : 'signin');
              setFormError(null);
            }}
            disabled={busy}
            style={styles.switchRow}
          >
            <Text style={styles.switchText}>
              {mode === 'signin'
                ? 'Belum punya akun? Daftar dengan email'
                : 'Sudah punya akun? Masuk'}
            </Text>
          </Pressable>
          {formError ? (
            <View style={styles.errorPill}>
              <Text style={styles.errorText}>{formError}</Text>
            </View>
          ) : null}
        </View>

        {pendingGoogleLink ? (
          <View style={styles.linkCard}>
            <Text style={styles.linkTitle}>Satukan akun Google & email</Text>
            <Text style={styles.linkBody}>
              Email di atas sudah punya akun dengan kata sandi. Masukkan kata sandinya agar
              Google dan email masuk ke satu akun yang sama — provider lama tidak akan ditimpa.
            </Text>
            <TextInput
              style={styles.input}
              value={linkPassword}
              onChangeText={setLinkPassword}
              placeholder="Kata sandi akun email"
              placeholderTextColor="rgba(255,255,255,0.6)"
              secureTextEntry
              textContentType="password"
              accessibilityLabel="Kata sandi akun email"
            />
            <Pressable
              onPress={handleLinkGoogle}
              disabled={busy || !linkPassword}
              style={({ pressed }) => [
                styles.primaryPill,
                (busy || !linkPassword) && styles.disabled,
                pressed && { opacity: 0.85 },
              ]}
            >
              {busy ? (
                <ActivityIndicator color={Colors.soil} />
              ) : (
                <Text style={styles.primaryText}>Hubungkan & masuk</Text>
              )}
            </Pressable>
            <Pressable
              onPress={() => {
                setPendingGoogleLink(null);
                setLinkPassword('');
              }}
              disabled={busy}
              style={styles.switchRow}
            >
              <Text style={styles.switchText}>Batal</Text>
            </Pressable>
          </View>
        ) : null}

        <Pressable
          onPress={handleDemo}
          disabled={busy}
          style={({ pressed }) => [styles.demoButton, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.demoText}>Continue with demo profile</Text>
        </Pressable>
      </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function GoogleSignInButton({
  onLinkRequired,
}: {
  onLinkRequired: (email: string, idToken: string) => void;
}) {
  const { signInWithGoogleIdToken } = useAuth();
  const [request, response, promptAsync] = useIdTokenAuthRequest({
    // Web needs `webClientId`; native falls back to `clientId` — same OAuth client.
    clientId: GOOGLE_WEB_CLIENT_ID,
    webClientId: GOOGLE_WEB_CLIENT_ID,
    selectAccount: true,
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Exchange the Google ID token for a Firebase session. The auth store now
  // publishes `user` from the Auth result itself, so the route guard redirects
  // without waiting for the Firestore workspace read.
  useEffect(() => {
    if (!response || response.type !== 'success') return;
    const idToken = response.params?.id_token;
    if (!idToken) return;
    signInWithGoogleIdToken(idToken)
      .then(() => router.replace('/'))
      .catch((err: unknown) => {
        console.warn('[strawhub] firebase sign-in failed:', err);
        if (err instanceof GoogleLinkRequiredError) {
          onLinkRequired(err.email, err.idToken);
          return;
        }
        setError(
          err instanceof Error && err.message
            ? `Firebase sign-in failed: ${err.message}`
            : 'Firebase sign-in failed.'
        );
      });
    // No window.close(): modern browsers (COOP/COEP) block it.
  }, [response, signInWithGoogleIdToken, onLinkRequired]);

  // A failed OAuth round-trip is derived from the response, not stored.
  const responseError =
    response?.type === 'error' ? 'Google sign-in was cancelled or failed.' : null;

  const handlePress = async () => {
    setError(null);
    setBusy(true);
    try {
      await promptAsync();
    } finally {
      setBusy(false);
    }
  };

  const disabled = !request || busy;

  return (
    <>
      <Pressable
        onPress={handlePress}
        disabled={disabled}
        style={({ pressed }) => [
          styles.primaryPill,
          disabled && styles.disabled,
          pressed && { opacity: 0.85 },
        ]}
      >
        {busy ? (
          <ActivityIndicator color={Colors.soil} />
        ) : (
          <Text style={styles.primaryText}>
            {request ? 'Sign in with Google' : 'Preparing Google sign-in…'}
          </Text>
        )}
      </Pressable>
      {error || responseError ? (
        <View style={styles.errorPill}>
          <Text style={styles.errorText}>{error ?? responseError}</Text>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: Colors.moss,
  },
  scrollContent: {
    flexGrow: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xxl,
    gap: Spacing.xl,
  },
  mark: {
    width: 64,
    height: 64,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  markGlyph: { fontSize: 30 },
  headline: {
    fontFamily: Fonts.serif.medium,
    fontSize: Typography.display,
    lineHeight: Typography.display * 1.15,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  sub: {
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.caption,
    lineHeight: 18,
    color: 'rgba(255,255,255,0.85)',
    textAlign: 'center',
    maxWidth: 300,
  },
  footer: {
    paddingHorizontal: Spacing.xxl,
    paddingBottom: Spacing.xl,
    gap: Spacing.md,
  },
  primaryPill: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.pill,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { backgroundColor: 'rgba(255,255,255,0.55)' },
  primaryText: {
    fontFamily: Fonts.sans.semibold,
    fontSize: 15,
    color: Colors.soil,
  },
  notePill: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  noteText: {
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.caption,
    lineHeight: 17,
    color: 'rgba(255,255,255,0.85)',
    textAlign: 'center',
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs,
  },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  dividerText: {
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.caption,
    color: 'rgba(255,255,255,0.75)',
  },
  form: { gap: Spacing.sm },
  formTitle: {
    fontFamily: Fonts.sans.semibold,
    fontSize: Typography.caption,
    color: '#FFFFFF',
    textAlign: 'center',
    paddingBottom: Spacing.xs,
  },
  input: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.body,
    color: '#FFFFFF',
  },
  switchRow: {
    alignSelf: 'center',
    paddingVertical: Spacing.xs,
    minHeight: 40,
    justifyContent: 'center',
  },
  switchText: {
    fontFamily: Fonts.sans.semibold,
    fontSize: Typography.caption,
    color: 'rgba(255,255,255,0.9)',
    textDecorationLine: 'underline',
  },
  linkCard: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  linkTitle: {
    fontFamily: Fonts.sans.semibold,
    fontSize: Typography.caption,
    color: '#FFFFFF',
  },
  linkBody: {
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.caption,
    lineHeight: 17,
    color: 'rgba(255,255,255,0.85)',
  },
  demoButton: { paddingVertical: Spacing.sm, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  demoText: {
    fontFamily: Fonts.sans.semibold,
    fontSize: Typography.caption,
    color: 'rgba(255,255,255,0.9)',
    textDecorationLine: 'underline',
  },
  errorPill: {
    backgroundColor: Colors.coralSoft,
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  errorText: {
    fontFamily: Fonts.sans.semibold,
    fontSize: Typography.caption,
    color: Colors.coral,
    textAlign: 'center',
  },
});