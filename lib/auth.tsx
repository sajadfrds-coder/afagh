'use client';
import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';

// ============================================================
// احراز هویت واقعی سمت کلاینت — نسخهٔ ۶
// نشست از سرور می‌آید (کوکی httpOnly afagh_sess)؛ نقش از مرورگر
// قابل جعل نیست. ورود/خروج/تغییر کد همه با API واقعی.
// ============================================================

export interface AuthUser { id: string; name: string; role: number; roleName: string; changed: number; }
export interface AuthMember { id: string; name: string; role: number; changed: number; }

interface Ctx {
  user: AuthUser | null;
  members: AuthMember[];
  roles: string[];
  busy: boolean;
  err: string;
  login: (memberId: string, code: string) => Promise<boolean>;
  logout: () => Promise<void>;
  changeCode: (oldCode: string, newCode: string) => Promise<string | null>;
  refresh: () => Promise<void>;
}

const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [members, setMembers] = useState<AuthMember[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/auth', { cache: 'no-store' });
      const j = await res.json();
      setUser(j.user || null);
      setMembers(j.members || []);
      setRoles(j.roles || []);
    } catch { /* آفلاین — نشست قبلی نامعلوم می‌ماند */ }
    setBusy(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const login = useCallback(async (memberId: string, code: string): Promise<boolean> => {
    setBusy(true); setErr('');
    try {
      const res = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', memberId, code }),
      });
      const j = await res.json();
      if (!res.ok || j.error) { setErr(String(j.error || 'ورود ناموفق بود.')); setBusy(false); return false; }
      setUser(j.user as AuthUser);
      setBusy(false);
      return true;
    } catch {
      setErr('ارتباط با سرور برقرار نشد — اتصال را بررسی کنید.');
      setBusy(false);
      return false;
    }
  }, []);

  const logout = useCallback(async () => {
    setBusy(true);
    try {
      await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
    } catch { /* خروج محلی هم انجام می‌شود */ }
    setUser(null);
    setBusy(false);
  }, []);

  const changeCode = useCallback(async (oldCode: string, newCode: string): Promise<string | null> => {
    setErr('');
    try {
      const res = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'change-code', oldCode, newCode }),
      });
      const j = await res.json();
      if (!res.ok || j.error) return String(j.error || 'تغییر کد ناموفق بود.');
      await refresh();
      return null;
    } catch {
      return 'ارتباط با سرور برقرار نشد.';
    }
  }, [refresh]);

  const value = useMemo(() => ({ user, members, roles, busy, err, login, logout, changeCode, refresh }),
    [user, members, roles, busy, err, login, logout, changeCode, refresh]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): Ctx {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
