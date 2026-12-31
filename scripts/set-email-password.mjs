#!/usr/bin/env node
/**
 * Sets a password on an EXISTING Firebase Auth account, selected by email.
 *
 * This is for Google-created accounts: Firebase reuses the same UID, so the
 * role in `users/{uid}` and every ownerId-scoped record stay with the same
 * user. Email/password login then resolves to that exact same account.
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT=./service-account.json \
 *     npm run auth:set-password -- --email farmer@example.com --password 'secret123'
 */

import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

function parseArgs(argv) {
  const emailIndex = argv.indexOf('--email');
  const passwordIndex = argv.indexOf('--password');
  return {
    email: emailIndex >= 0 ? argv[emailIndex + 1] : '',
    password: passwordIndex >= 0 ? argv[passwordIndex + 1] : '',
  };
}

async function main() {
  const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!keyPath) {
    console.error(
      'FIREBASE_SERVICE_ACCOUNT is required (path to a service account JSON file).'
    );
    process.exit(1);
  }

  const { email, password } = parseArgs(process.argv.slice(2));
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    console.error('Both --email and --password are required.');
    process.exit(1);
  }
  if (password.length < 6) {
    console.error('Password must be at least 6 characters.');
    process.exit(1);
  }

  const serviceAccount = JSON.parse(readFileSync(keyPath, 'utf8'));
  if (getApps().length === 0) {
    initializeApp({ credential: cert(serviceAccount) });
  }
  const auth = getAuth();
  const db = getFirestore();

  // Look up by email first — never create a second account.
  const user = await auth.getUserByEmail(cleanEmail);
  await auth.updateUser(user.uid, { password });

  const profile = await db.collection('users').doc(user.uid).get();
  const providers = user.providerData.map((provider) => provider.providerId).join(', ');

  console.log(`Password set for ${cleanEmail}.`);
  console.log(`UID: ${user.uid}`);
  console.log(`Providers before update: ${providers || '(none)'}`);
  console.log(`Role from users/${user.uid}: ${profile.get('role') ?? '(not set)'}`);
  console.log('Email/password login now signs into this same UID and role.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
