'use client';
// Role gating for actions (BLUEPRINT §2): controls a role cannot use are disabled, with the reason exposed via
// aria-describedby / title. The API enforces the same rule (403); this only explains it up front.
import { useMe } from './api/hooks';
import { roleAtLeast, type Role } from './constants';

export function useAccess(min: Role = 'cs_agent') {
  const me = useMe();
  const user = me.data?.data;
  const ok = roleAtLeast(user?.role, min);
  const reason = !user ? 'Checking your role…' : ok ? null : `Your role is ${user.role}. This needs ${min === 'admin' ? 'admin' : 'cs_agent or admin'} (403).`;
  return { user, ok, reason, actor: user ? `${user.name} · ${user.role}` : '…' };
}
