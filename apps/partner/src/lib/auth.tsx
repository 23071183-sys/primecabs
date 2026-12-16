// Partner session: token in localStorage, owner and partner profile from /partner/me.
// Signs out after 30 minutes without activity, or when the API says the token is no longer valid.
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { ApiError, api, setUnauthorizedHandler, tokenStore } from "./api";
import type { Me } from "./types";

const IDLE_MS = 30 * 60_000;

interface AuthState {
  me: Me | null;
  loading: boolean;
  bootError: string | null;
  signedOutReason: string | null;
  /** Email and password. */
  signIn(email: string, password: string): Promise<void>;
  /** A token from verifying the phone (sign-up or forgot password). */
  adoptToken(token: string): Promise<void>;
  signOut(reason?: string): void;
  reload(): Promise<void>;
  retry(): void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(() => !!tokenStore.get());
  const [bootError, setBootError] = useState<string | null>(null);
  const [signedOutReason, setReason] = useState<string | null>(null);

  const signOut = useCallback(
    (reason?: string) => {
      tokenStore.set(null);
      setMe(null);
      setReason(reason ?? null);
      qc.clear();
    },
    [qc],
  );

  const reload = useCallback(async () => setMe(await api<Me>("/partner/me")), []);

  const restore = useCallback(() => {
    if (!tokenStore.get()) return setLoading(false);
    setLoading(true);
    setBootError(null);
    reload()
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) tokenStore.set(null);
        else setBootError(e instanceof ApiError ? e.message : "Can't reach the server.");
      })
      .finally(() => setLoading(false));
  }, [reload]);

  useEffect(() => {
    setUnauthorizedHandler(() => signOut("Your session has expired. Sign in again."));
    restore();
  }, [signOut, restore]);

  useEffect(() => {
    if (!me) return;
    let timer = window.setTimeout(() => signOut("You were signed out after 30 minutes of inactivity."), IDLE_MS);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => signOut("You were signed out after 30 minutes of inactivity."), IDLE_MS);
    };
    const events = ["mousedown", "keydown", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [me, signOut]);

  const adoptToken = useCallback(
    async (token: string) => {
      tokenStore.set(token);
      setReason(null);
      await reload();
    },
    [reload],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      const r = await api<{ token: string }>("/partner/auth/login", { method: "POST", body: { email, password } });
      await adoptToken(r.token);
    },
    [adoptToken],
  );

  return (
    <Ctx.Provider value={{ me, loading, bootError, signedOutReason, signIn, adoptToken, signOut, reload, retry: restore }}>{children}</Ctx.Provider>
  );
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}

/** The approved partner (pages behind the approval gate only). */
export function usePartner() {
  const p = useAuth().me?.partner;
  if (!p) throw new Error("usePartner without a partner");
  return p;
}
