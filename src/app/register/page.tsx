"use client";

// Public form behind the shared link. No sign-in: the link itself is the permission, and the security
// rules let its holder send a form but never read one.
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import type { RegistrationLink } from "@/lib/types";
import { openLink, submitRegistration, type RegistrationInput } from "@/lib/services/registrations";
import { todayISO } from "@/lib/dates";
import { errMsg } from "@/lib/utils-extra";
import { BrandMark, Field, LoadingBlock, NativeSelect, Spinner } from "@/components/common";
import { Choice, DayPresets } from "@/components/stay-terms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <Register />
    </Suspense>
  );
}

const empty = (type: string): RegistrationInput => ({
  fullName: "", phone: "", altPhone: "", type, occupation: "", address: "", emergencyName: "", emergencyPhone: "", emergencyRelation: "",
  idType: "", idNumber: "", stay: "room", days: null, joinDate: todayISO(), notes: "",
});

const denied = (e: unknown) => (e as { code?: string }).code === "permission-denied";

function Register() {
  const token = useSearchParams().get("k") ?? "";
  const [link, setLink] = useState<RegistrationLink | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [f, setF] = useState<RegistrationInput>(empty(""));
  const [days, setDays] = useState("15");
  const [period, setPeriod] = useState<"monthly" | "days">("monthly");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let live = true;
    openLink(token)
      .then((l) => {
        if (!live) return;
        setLink(l);
        if (l) setF(empty(l.residentTypes[0] ?? ""));
      })
      .catch(() => live && setLoadError(true));
    return () => { live = false; };
  }, [token]);

  if (loadError) return <Message title="Could not open the form">Check your internet connection and open the link again.</Message>;
  if (link === undefined) return <LoadingBlock />;
  if (link === null) return <Message title="This link does not work">It may have been replaced or turned off. Ask the hostel office for the new link.</Message>;
  if (sent)
    return (
      <Message title="Your details were sent" done>
        {link.hostelName || "The hostel office"} has received your form and will contact you.
      </Message>
    );

  const set = (k: keyof RegistrationInput) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await submitRegistration(token, { ...f, days: f.stay === "dormitory" && period === "days" ? Number(days) : null });
      setSent(true);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(denied(err) ? "The form was not accepted. The link may have been turned off; ask the hostel office for a new one." : errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
      <header className="mb-6 flex items-center gap-3">
        <BrandMark size={40} />
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.02em]">{link.hostelName || "Hostel"}</h1>
          <p className="text-[15px] text-muted-foreground">Fill in your details to join</p>
        </div>
      </header>
      <form onSubmit={submit} className="grid gap-5">
        <fieldset className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-2">
          <legend className="sr-only">About you</legend>
          <h2 className="font-semibold sm:col-span-2" aria-hidden>About you</h2>
          <Field label="Full name" required className="sm:col-span-2"><Input value={f.fullName} onChange={set("fullName")} maxLength={100} autoComplete="name" required /></Field>
          <Field label="Phone number" required><Input type="tel" inputMode="tel" value={f.phone} onChange={set("phone")} maxLength={20} autoComplete="tel" required /></Field>
          <Field label="Second phone number"><Input type="tel" inputMode="tel" value={f.altPhone} onChange={set("altPhone")} maxLength={20} /></Field>
          <Field label="I am a" required>
            <NativeSelect value={f.type} onChange={set("type")}>{link.residentTypes.map((t) => <option key={t}>{t}</option>)}</NativeSelect>
          </Field>
          <Field label="College or workplace"><Input value={f.occupation} onChange={set("occupation")} maxLength={120} /></Field>
          <Field label="Home address" required className="sm:col-span-2"><Textarea rows={3} value={f.address} onChange={set("address")} maxLength={400} autoComplete="street-address" required /></Field>
        </fieldset>

        <fieldset className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-2">
          <legend className="sr-only">Your stay</legend>
          <h2 className="font-semibold sm:col-span-2" aria-hidden>Your stay</h2>
          <Field label="Date you will join" required><Input type="date" value={f.joinDate} onChange={set("joinDate")} required /></Field>
          <div className="grid content-start gap-1.5">
            <span className="text-[13px] font-medium">Where</span>
            <Choice label="Where" value={f.stay} onChange={(stay) => setF({ ...f, stay })} options={[["room", "Room"], ["dormitory", "Dormitory"]]} />
          </div>
          {f.stay === "dormitory" && (
            <div className="grid gap-3 sm:col-span-2">
              <span className="text-[13px] font-medium">How long</span>
              <Choice label="How long" value={period} onChange={setPeriod} options={[["monthly", "Monthly"], ["days", "For some days"]]} />
              {period === "days" && (
                <>
                  <DayPresets value={days} onChange={setDays} />
                  <Field label="Number of days" required className="max-w-40"><Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} required /></Field>
                </>
              )}
            </div>
          )}
        </fieldset>

        <fieldset className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-3">
          <legend className="sr-only">Emergency contact</legend>
          <h2 className="font-semibold sm:col-span-3" aria-hidden>Emergency contact</h2>
          <Field label="Name" required><Input value={f.emergencyName} onChange={set("emergencyName")} maxLength={100} required /></Field>
          <Field label="Phone" required><Input type="tel" inputMode="tel" value={f.emergencyPhone} onChange={set("emergencyPhone")} maxLength={20} required /></Field>
          <Field label="Relation"><Input value={f.emergencyRelation} onChange={set("emergencyRelation")} maxLength={40} placeholder="Father, wife…" /></Field>
        </fieldset>

        <fieldset className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-2">
          <legend className="sr-only">Identity document</legend>
          <h2 className="font-semibold sm:col-span-2" aria-hidden>Identity document</h2>
          <Field label="Document">
            <NativeSelect value={f.idType} onChange={set("idType")}>
              <option value="">Choose…</option>
              {link.idTypes.map((t) => <option key={t}>{t}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Number"><Input value={f.idNumber} onChange={set("idNumber")} maxLength={40} autoComplete="off" /></Field>
          <Field label="Anything the office should know" className="sm:col-span-2" hint="For example, if someone else pays your rent, their name and phone number.">
            <Textarea rows={3} value={f.notes} onChange={set("notes")} maxLength={500} />
          </Field>
        </fieldset>

        {error && <p role="alert" className="rounded-lg bg-negative-soft px-4 py-3 text-sm text-negative-ink">{error}</p>}
        <Button type="submit" size="lg" className="h-11 text-[15px]" disabled={busy}>{busy && <Spinner />} Send my details</Button>
        <p className="text-center text-xs text-muted-foreground">Your details go only to the hostel office.</p>
      </form>
    </main>
  );
}

function Message({ title, children, done }: { title: string; children: React.ReactNode; done?: boolean }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center justify-items-center gap-3 px-6 text-center">
      {done ? <CheckCircle2 className="size-12 text-positive" /> : <BrandMark size={44} />}
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-[15px] text-muted-foreground">{children}</p>
    </main>
  );
}
