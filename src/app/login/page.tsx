"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithEmailAndPassword, sendPasswordResetEmail } from "firebase/auth";
import { toast } from "sonner";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BrandMark, Field, Spinner } from "@/components/common";

// The building as the app draws it: floors of rooms, each room a run of beds. Same motif as the
// dashboard's bed map, set large on the brand field. t = taken, f = free, m = being repaired.
const FLOORS = [
  ["tt", "tf", "ttt", "ttm", "ttttff"],
  ["tt", "tt", "ttf", "ttt", "tttt"],
  ["ft", "tt", "ttt", "ttf", "tttf"],
];
const BED_FILL = { t: "#ffffff", f: "#7fe0a8", m: "#fcd34d" } as const;

function Building({ className }: { className?: string }) {
  const size = 26, gap = 5, roomGap = 22, rowH = 74;
  const width = Math.max(...FLOORS.map((rooms) => rooms.reduce((w, beds) => w + beds.length * (size + gap) - gap + roomGap, -roomGap)));
  const height = (FLOORS.length - 1) * rowH + size + 14;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden>
      {FLOORS.map((rooms, fi) => {
        let x = 0;
        const y = fi * rowH;
        return (
          <g key={fi}>
            {rooms.map((beds, ri) => {
              const gx = x;
              x += beds.length * (size + gap) - gap + roomGap;
              return (
                <g key={ri}>
                  {[...beds].map((b, bi) => (
                    <rect key={bi} x={gx + bi * (size + gap)} y={y} width={size} height={size} rx={5}
                      fill={BED_FILL[b as keyof typeof BED_FILL]} opacity={b === "t" ? 0.92 : 1} />
                  ))}
                  <rect x={gx} y={y + size + 9} width={22} height={4} rx={2} fill="#ffffff" opacity={0.35} />
                </g>
              );
            })}
            <rect x={0} y={y + size + 26} width={width} height={2} fill="#ffffff" opacity={fi === FLOORS.length - 1 ? 0 : 0.14} />
          </g>
        );
      })}
    </svg>
  );
}

export default function LoginPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && user) router.replace("/dashboard/");
  }, [user, loading, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      router.replace("/dashboard/");
    } catch (err) {
      const code = (err as { code?: string }).code ?? "";
      setError(
        code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")
          ? "Incorrect email or password."
          : code.includes("too-many-requests")
            ? "Too many attempts. Please wait a few minutes and try again."
            : "Could not sign in. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!email.trim()) {
      setError("Enter your email address first, then choose “Forgot password”.");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch {
      // Same message either way, so the form does not reveal which emails have accounts.
    }
    toast.success("If this is the admin account, a password-reset email has been sent.");
  }

  return (
    <div className="grid min-h-dvh grid-cols-1 bg-surface lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="flex flex-col justify-between gap-8 bg-brand px-6 pt-6 pb-8 text-white sm:px-10 lg:px-14 lg:py-12">
        <div className="flex items-center gap-3">
          <BrandMark size={36} inverted />
          <span className="text-[15px] font-semibold">Hostel office</span>
        </div>
        <div className="grid gap-8 lg:gap-12">
          <div>
            <h1 className="text-[34px] leading-[1.05] font-bold tracking-[-0.03em] sm:text-5xl lg:text-[56px]">Hostel Management</h1>
            <p className="mt-4 max-w-md text-[17px] leading-relaxed text-white/90">
              Rooms and beds, residents, monthly rent, deposits and receipts, kept in one place.
            </p>
          </div>
          <Building className="hidden w-full max-w-[620px] sm:block" />
        </div>
        <p className="hidden text-sm text-white/80 lg:block">For the hostel administrator. Residents do not sign in here.</p>
      </section>

      <section className="flex items-center justify-center px-6 py-10 sm:px-10">
        <form onSubmit={submit} className="w-full max-w-[380px]">
          <h2 className="text-[28px] font-bold tracking-[-0.02em]">Sign in</h2>
          <p className="mt-1 text-[15px] text-muted-foreground">Use the administrator email and password.</p>
          <div className="mt-8 grid gap-5">
            <Field label="Email" htmlFor="email">
              <Input id="email" type="email" autoComplete="username" required className="h-11 text-[15px]" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input id="password" type="password" autoComplete="current-password" required className="h-11 text-[15px]" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {error && <p className="rounded-lg bg-negative-soft px-3 py-2.5 text-sm text-negative-ink" role="alert">{error}</p>}
            <Button type="submit" size="lg" className="h-11 w-full text-[15px]" disabled={busy}>
              {busy && <Spinner />} Sign in
            </Button>
            <button type="button" onClick={reset} className="justify-self-start text-sm font-medium text-brand underline-offset-4 hover:text-brand-ink hover:underline">
              Forgot password?
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
