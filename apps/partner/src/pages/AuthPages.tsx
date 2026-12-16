// Sign in (email and password), sign up (phone code, then business details), forgot password, and the
// waiting-for-approval screen.
import { useQuery } from "@tanstack/react-query";
import { Clock, Handshake, Lock, ShieldOff, XCircle } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { Button } from "@/components/ui/Button";
import { SelectInput, TextInput } from "@/components/ui/Field";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtPhone } from "@/lib/format";
import type { City } from "@/lib/types";

function Shell({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-navy-700 p-12 text-white lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-lg bg-white/10">
            <Handshake className="size-5 text-teal-400" />
          </div>
          <span className="text-lg font-semibold">PrimeCabs Partner</span>
        </div>
        <div className="max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">Run your fleet on PrimeCabs.</h2>
          <p className="mt-4 text-white/70">
            Add your drivers and cars, set your fares, publish rides from your town and book seats for customers at your counter. PrimeCabs sends you your share of every trip.
          </p>
        </div>
        <p className="text-xs text-white/40">For fleet owners in PrimeCabs spoke towns.</p>
        <div className="pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full bg-teal-500/10" aria-hidden />
      </div>
      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm space-y-5">
          <div>
            <div className="mb-6 flex items-center gap-2 lg:hidden">
              <Handshake className="size-5 text-brand-ink" />
              <span className="font-semibold text-brand-ink">PrimeCabs Partner</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-ink-2">{subtitle}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

const Alert = ({ tone = "danger", children }: { tone?: "danger" | "warning"; children: ReactNode }) => (
  <p className={`rounded-xl px-3.5 py-2.5 text-sm ${tone === "danger" ? "bg-danger-bg text-danger" : "bg-warning-bg text-warning"}`} role="alert">
    {children}
  </p>
);

export function SignInPage() {
  const { me, signIn, signedOutReason } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (me) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return setError("Enter your email and password");
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="Sign in" subtitle="Use the email and password from when you signed up.">
      <form onSubmit={submit} className="space-y-5" noValidate>
        {signedOutReason && !error && <Alert tone="warning">{signedOutReason}</Alert>}
        <TextInput label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <TextInput label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <Alert>{error}</Alert>}
        <Button type="submit" variant="primary" loading={busy} className="w-full" icon={<Lock className="size-4" />}>
          Sign in
        </Button>
        <div className="flex justify-between text-sm">
          <Link to="/forgot" className="font-medium text-accent hover:underline">
            Forgot password?
          </Link>
          <Link to="/signup" className="font-medium text-accent hover:underline">
            New partner? Sign up
          </Link>
        </div>
      </form>
    </Shell>
  );
}

/** Phone, then the code. Calls onVerified with the phone token and whether a partner account exists. */
function PhoneStep({ onVerified, intro }: { onVerified: (token: string, registered: boolean) => Promise<void> | void; intro: string }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ to: string; devCode?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ sentTo: string; devCode?: string }>("/partner/auth/otp/request", { method: "POST", body: { phone } });
      setSent({ to: r.sentTo, devCode: r.devCode });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ token: string; registered: boolean }>("/partner/auth/otp/verify", { method: "POST", body: { phone, otp: code } });
      await onVerified(r.token, r.registered);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return !sent ? (
    <form onSubmit={send} className="space-y-5" noValidate>
      <p className="text-sm text-ink-2">{intro}</p>
      <TextInput label="Mobile number" type="tel" inputMode="numeric" autoComplete="tel-national" prefix="+91" className="pl-11" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
      {error && <Alert>{error}</Alert>}
      <Button type="submit" variant="primary" loading={busy} className="w-full" disabled={phone.replace(/\D/g, "").length < 10}>
        Send code
      </Button>
    </form>
  ) : (
    <form onSubmit={verify} className="space-y-5" noValidate>
      <p className="text-sm text-ink-2">Enter the 6-digit code sent to {sent.to}.</p>
      {sent.devCode && <Alert tone="warning">Test mode: your code is {sent.devCode}</Alert>}
      <TextInput label="Code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus />
      {error && <Alert>{error}</Alert>}
      <Button type="submit" variant="primary" loading={busy} className="w-full" disabled={code.length < 4}>
        Verify
      </Button>
      <button type="button" onClick={() => setSent(null)} className="text-sm font-medium text-accent hover:underline">
        Use a different number
      </button>
    </form>
  );
}

export function SignUpPage() {
  const { me, adoptToken } = useAuth();
  const navigate = useNavigate();
  const [phoneToken, setPhoneToken] = useState<string | null>(null);
  const cities = useQuery({ queryKey: ["cities"], queryFn: () => api<City[]>("/cities"), enabled: !!phoneToken });
  const [form, setForm] = useState({ businessName: "", contactName: "", email: "", password: "", spokeCityId: "", address: "", gstin: "" });
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (me?.partner) return <Navigate to="/" replace />;

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/partner/auth/register", {
        method: "POST",
        body: { ...form, gstin: form.gstin.trim() || undefined },
        token: phoneToken!,
      });
      await adoptToken(phoneToken!);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, "ERROR", errorMessage(err)));
    } finally {
      setBusy(false);
    }
  };

  if (!phoneToken) {
    return (
      <Shell title="Become a PrimeCabs partner" subtitle={<>Already a partner? <Link to="/login" className="font-medium text-accent hover:underline">Sign in</Link></>}>
        <PhoneStep
          intro="Start with your mobile number. We'll send a code to check it's yours."
          onVerified={async (token, registered) => {
            if (registered) {
              await adoptToken(token);
              navigate("/", { replace: true });
            } else setPhoneToken(token);
          }}
        />
      </Shell>
    );
  }
  const spokes = cities.data?.filter((c) => c.type === "SPOKE") ?? [];
  const f = (k: string) => error?.field(k);
  return (
    <Shell title="Your business" subtitle="PrimeCabs checks these details before approving you.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <TextInput label="Business name" value={form.businessName} onChange={set("businessName")} error={f("businessName")} autoFocus />
        <TextInput label="Your name" value={form.contactName} onChange={set("contactName")} error={f("contactName")} />
        <SelectInput label="Your town" value={form.spokeCityId} onChange={set("spokeCityId")} error={f("spokeCityId")}>
          <option value="">Choose your town</option>
          {spokes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectInput>
        <TextInput label="Business address" value={form.address} onChange={set("address")} error={f("address")} />
        <TextInput label="GSTIN (if registered)" value={form.gstin} onChange={set("gstin")} error={f("gstin")} />
        <TextInput label="Email" type="email" autoComplete="username" value={form.email} onChange={set("email")} error={f("email")} hint="You sign in with this email" />
        <TextInput label="Password" type="password" autoComplete="new-password" value={form.password} onChange={set("password")} error={f("password")} hint="At least 8 characters" />
        {error && !error.details?.fields && <Alert>{error.message}</Alert>}
        <Button type="submit" variant="primary" loading={busy} className="w-full">
          Send for approval
        </Button>
      </form>
    </Shell>
  );
}

export function ForgotPage() {
  const { adoptToken } = useAuth();
  const navigate = useNavigate();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/partner/auth/reset-password", { method: "POST", body: { password }, token: token! });
      await adoptToken(token!);
      navigate("/", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title="Reset your password" subtitle={<Link to="/login" className="font-medium text-accent hover:underline">Back to sign in</Link>}>
      {!token ? (
        <PhoneStep
          intro="Enter the mobile number you signed up with. We'll send it a code."
          onVerified={(t, registered) => (registered ? setToken(t) : setError("There's no partner account for this number. Sign up instead."))}
        />
      ) : (
        <form onSubmit={save} className="space-y-5" noValidate>
          <TextInput label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 8 characters" autoFocus />
          <Button type="submit" variant="primary" loading={busy} className="w-full" disabled={password.length < 8}>
            Save and sign in
          </Button>
        </form>
      )}
      {error && <Alert>{error}</Alert>}
    </Shell>
  );
}

/** Shown to owners who aren't approved: waiting, rejected or suspended. */
export function StatusPage() {
  const { me, signOut, reload } = useAuth();
  const p = me?.partner;
  if (!me) return <Navigate to="/login" replace />;
  if (!p) return <Navigate to="/signup" replace />;
  const view = {
    PENDING: { icon: <Clock className="size-6 text-warning" />, title: "Waiting for approval", body: "PrimeCabs is checking your details. This usually takes a day. You'll be able to add drivers and cars once you're approved." },
    REJECTED: { icon: <XCircle className="size-6 text-danger" />, title: "Not approved", body: p.rejectionReason ? `Reason: ${p.rejectionReason}. Contact PrimeCabs support to try again.` : "Contact PrimeCabs support." },
    SUSPENDED: { icon: <ShieldOff className="size-6 text-danger" />, title: "Account suspended", body: p.rejectionReason ? `Reason: ${p.rejectionReason}. Contact PrimeCabs support.` : "Contact PrimeCabs support." },
    APPROVED: null,
  }[p.status];
  if (!view) return <Navigate to="/" replace />;
  return (
    <Shell title={p.businessName} subtitle={`${p.spokeCity.name} · ${fmtPhone(me.phone)}`}>
      <div className="rounded-card bg-card p-5 ring-1 ring-line">
        <div className="flex items-center gap-3">
          {view.icon}
          <h2 className="text-lg font-semibold text-ink">{view.title}</h2>
        </div>
        <p className="mt-2 text-sm text-ink-2">{view.body}</p>
      </div>
      <div className="flex gap-2">
        <Button onClick={() => reload()}>Check again</Button>
        <Button variant="ghost" onClick={() => signOut()}>
          Sign out
        </Button>
      </div>
    </Shell>
  );
}
