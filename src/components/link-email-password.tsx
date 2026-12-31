import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Card, GhostButton, PrimaryButton } from '@/components/ui';
import { Fonts, Radius, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/use-app-theme';
import { describeAuthError, useAuth } from '@/store/auth-store';

/**
 * Lets a Google-only account add a password to the SAME Firebase user.
 * No new account is created, so users/{uid}.role and ownerId data stay intact.
 */
export function LinkEmailPasswordCard() {
  const { user, linkEmailPassword } = useAuth();
  const { palette } = useAppTheme();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Only real Firebase accounts signed in without a password need this.
  if (!user || user.isDemo || user.hasPassword || !user.email) return null;

  const close = () => {
    setOpen(false);
    setPassword('');
    setConfirm('');
    setMessage(null);
  };

  const submit = async () => {
    setMessage(null);
    if (password.length < 6) {
      setMessage('Kata sandi minimal 6 karakter.');
      return;
    }
    if (password !== confirm) {
      setMessage('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setBusy(true);
    try {
      await linkEmailPassword(user.email!, password);
      setMessage('Kata sandi aktif. Email dan kata sandi kini masuk ke akun yang sama.');
      setPassword('');
      setConfirm('');
    } catch (err) {
      setMessage(describeAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Text style={[styles.title, { color: palette.text }]}>Login dengan email</Text>
      <Text style={[styles.body, { color: palette.textSecondary }]}>
        Akun Google Anda belum punya kata sandi. Tambahkan kata sandi agar login dengan
        email yang sama masuk ke akun dan peran yang sama — bukan akun baru.
      </Text>
      {open ? (
        <View style={styles.form}>
          <Text style={[styles.email, { color: palette.textSecondary }]}>{user.email}</Text>
          <TextInput
            style={[
              styles.input,
              { color: palette.text, backgroundColor: palette.surfaceMuted, borderColor: palette.border },
            ]}
            value={password}
            onChangeText={setPassword}
            placeholder="Kata sandi baru"
            placeholderTextColor={palette.textSecondary}
            secureTextEntry
            textContentType="newPassword"
            accessibilityLabel="Kata sandi baru"
          />
          <TextInput
            style={[
              styles.input,
              { color: palette.text, backgroundColor: palette.surfaceMuted, borderColor: palette.border },
            ]}
            value={confirm}
            onChangeText={setConfirm}
            placeholder="Ulangi kata sandi"
            placeholderTextColor={palette.textSecondary}
            secureTextEntry
            textContentType="newPassword"
            accessibilityLabel="Ulangi kata sandi"
          />
          {message ? (
            <Text style={[styles.message, { color: palette.textSecondary }]}>{message}</Text>
          ) : null}
          <PrimaryButton label={busy ? 'Menyimpan…' : 'Simpan kata sandi'} onPress={submit} />
          <GhostButton label="Batal" onPress={close} />
        </View>
      ) : (
        <GhostButton label="Tambahkan kata sandi" tone="accent" onPress={() => setOpen(true)} />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  title: {
    fontFamily: Fonts.sans.semibold,
    fontSize: Typography.body,
    paddingBottom: Spacing.xs,
  },
  body: {
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.caption,
    lineHeight: 17,
    paddingBottom: Spacing.sm,
  },
  email: {
    fontFamily: Fonts.sans.medium,
    fontSize: Typography.caption,
    paddingBottom: Spacing.xs,
  },
  form: { gap: Spacing.sm, paddingTop: Spacing.sm },
  input: {
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.body,
  },
  message: {
    fontFamily: Fonts.sans.regular,
    fontSize: Typography.caption,
    lineHeight: 16,
  },
});
