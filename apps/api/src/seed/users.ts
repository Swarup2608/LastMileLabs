// 3 seeded staff users (schema.md "Seed data" step 5). Passwords come only from env (≥ 12 chars).
// Idempotent: an existing user whose hash already matches the env password is left untouched.
import bcrypt from 'bcryptjs';
import type { Role } from '../domain';
import { cols } from '../db/client';
import { prefixedId } from '../lib/ids';

export const BCRYPT_COST = 12;
export const SEED_USERS: { email: string; role: Role; name: string; env: string }[] = [
  { email: 'viewer@lastmilelabs.example', role: 'viewer', name: 'Demo Viewer', env: 'SEED_PASSWORD_VIEWER' },
  { email: 'cs@lastmilelabs.example', role: 'cs_agent', name: 'Demo CS Agent', env: 'SEED_PASSWORD_CS_AGENT' },
  { email: 'admin@lastmilelabs.example', role: 'admin', name: 'Demo Admin', env: 'SEED_PASSWORD_ADMIN' },
];

export function seedPasswords(): Record<string, string> {
  const out: Record<string, string> = {};
  const bad = SEED_USERS.filter((u) => !process.env[u.env] || process.env[u.env]!.length < 12 || process.env[u.env]!.startsWith('<'));
  if (bad.length) throw new Error(`Seed refuses to run: set ${bad.map((u) => u.env).join(', ')} (>= 12 chars) in .env`);
  for (const u of SEED_USERS) out[u.email] = process.env[u.env]!;
  return out;
}

export async function seedUsers(): Promise<{ inserted: number; updated: number; unchanged: number }> {
  const pw = seedPasswords();
  const res = { inserted: 0, updated: 0, unchanged: 0 };
  for (const u of SEED_USERS) {
    const existing = await cols.users().findOne({ email: u.email });
    if (existing && existing.role === u.role && existing.name === u.name && (await bcrypt.compare(pw[u.email], existing.password_hash))) {
      res.unchanged++;
      continue;
    }
    const hash = await bcrypt.hash(pw[u.email], BCRYPT_COST);
    if (existing) {
      await cols.users().updateOne({ _id: existing._id }, { $set: { password_hash: hash, role: u.role, name: u.name } });
      res.updated++;
    } else {
      await cols.users().insertOne({ _id: prefixedId('USR'), email: u.email, password_hash: hash, role: u.role, name: u.name, created_at: new Date(), last_login_at: null });
      res.inserted++;
    }
  }
  return res;
}
