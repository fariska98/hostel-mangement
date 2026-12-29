"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from "firebase/auth";
import { X } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useStore } from "@/lib/store";
import type { HostelSettings } from "@/lib/types";
import { saveSettings } from "@/lib/services/inventory";
import { createBackup, restoreBackup, type BackupFile } from "@/lib/backup";
import { download } from "@/lib/export";
import { errMsg } from "@/lib/utils-extra";
import { ConfirmDialog, Field, LoadingBlock, PageHeader, Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export default function SettingsPage() {
  const { settings, loading } = useStore(["settings"]);
  const [s, setS] = useState<HostelSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!loading && !s) setS(settings);
  }, [loading, settings, s]);
  if (!s) return <LoadingBlock />;
  const set = <K extends keyof HostelSettings>(k: K, v: HostelSettings[K]) => setS({ ...s, [k]: v });

  return (
    <div className="mx-auto grid max-w-4xl gap-5">
      <PageHeader title="Settings" />
      <form
        className="grid gap-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            if (!s.paymentModes.length || !s.residentTypes.length || !s.roomCategories.length || !s.expenseCategories.length || !s.employeeRoles.length) throw new Error("Lists cannot be empty.");
            await saveSettings({ ...s, rentDueDay: Math.min(28, Math.max(1, Number(s.rentDueDay) || 1)) });
            toast.success("Settings saved");
          } catch (err) {
            toast.error(errMsg(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <section className="rounded-xl border bg-card p-4 sm:p-5">
          <h2 className="mb-4 font-medium">Hostel profile</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Hostel name" className="sm:col-span-2"><Input value={s.name} onChange={(e) => set("name", e.target.value)} placeholder="Shown on receipts and the sidebar" /></Field>
            <Field label="Address" className="sm:col-span-2"><Textarea rows={2} value={s.address} onChange={(e) => set("address", e.target.value)} /></Field>
            <Field label="Contact phone"><Input value={s.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
            <Field label="Contact email"><Input type="email" value={s.email} onChange={(e) => set("email", e.target.value)} /></Field>
          </div>
        </section>
        <section className="rounded-xl border bg-card p-4 sm:p-5">
          <h2 className="mb-4 font-medium">Rent &amp; receipts</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Receipt number prefix" hint={`Next receipts look like ${s.receiptPrefix}00012`}><Input value={s.receiptPrefix} onChange={(e) => set("receiptPrefix", e.target.value)} maxLength={12} /></Field>
            <Field label="Rent due by day of month" hint="Used to highlight overdue rent"><Input type="number" min={1} max={28} value={s.rentDueDay} onChange={(e) => set("rentDueDay", Number(e.target.value))} /></Field>
            <Field label="Receipt footer note" className="sm:col-span-3"><Input value={s.receiptFooter} onChange={(e) => set("receiptFooter", e.target.value)} /></Field>
          </div>
        </section>
        <section className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 sm:p-5">
          <h2 className="font-medium sm:col-span-2">Configurable lists</h2>
          <ListEditor label="Room categories" values={s.roomCategories} onChange={(v) => set("roomCategories", v)} />
          <ListEditor label="Resident types" values={s.residentTypes} onChange={(v) => set("residentTypes", v)} />
          <ListEditor label="Payment modes" values={s.paymentModes} onChange={(v) => set("paymentModes", v)} />
          <ListEditor label="Expense categories" values={s.expenseCategories} onChange={(v) => set("expenseCategories", v)} />
          <ListEditor label="Employee jobs" values={s.employeeRoles} onChange={(v) => set("employeeRoles", v)} />
          <ListEditor label="Identity document types" values={s.idTypes} onChange={(v) => set("idTypes", v)} />
        </section>
        <div className="flex justify-end"><Button type="submit" disabled={busy}>{busy && <Spinner />} Save settings</Button></div>
      </form>
      <PasswordSection />
      <BackupSection />
    </div>
  );
}

function ListEditor({ label, values, onChange }: { label: string; values: string[]; onChange: (v: string[]) => void }) {
  const [v, setV] = useState("");
  const add = () => {
    const t = v.trim();
    if (t && !values.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...values, t]);
    setV("");
  };
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium">{label}</div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {values.map((x) => (
          <span key={x} className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-1 pl-2.5 text-xs">
            {x}
            <button type="button" onClick={() => onChange(values.filter((y) => y !== x))} className="rounded-full p-0.5 hover:bg-background" aria-label={`Remove ${x}`}><X className="size-3" /></button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <Input value={v} onChange={(e) => setV(e.target.value)} placeholder="Add…" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <Button type="button" variant="outline" onClick={add}>Add</Button>
      </div>
    </div>
  );
}

function PasswordSection() {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="rounded-xl border bg-card p-4 sm:p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (next.length < 8) return toast.error("New password must have at least 8 characters.");
        if (next !== confirm) return toast.error("New passwords do not match.");
        setBusy(true);
        try {
          const u = auth.currentUser!;
          await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email!, cur));
          await updatePassword(u, next);
          toast.success("Password changed");
          setCur(""); setNext(""); setConfirm("");
        } catch (err) {
          toast.error((err as { code?: string }).code?.includes("credential") ? "Current password is incorrect." : errMsg(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="mb-4 font-medium">Administrator password</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Current password"><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
        <Field label="New password"><Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
        <Field label="Confirm new password"><Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>
      </div>
      <div className="mt-3 flex justify-end"><Button type="submit" variant="outline" disabled={busy}>{busy && <Spinner />} Change password</Button></div>
    </form>
  );
}

function BackupSection() {
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  return (
    <section className="rounded-xl border bg-card p-4 sm:p-5">
      <h2 className="mb-1 font-medium">Backup &amp; restore</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Download a full backup of all records (JSON) at least monthly and keep it off this computer. Restore works only into an empty
        Firebase project – use it to test your backups on a staging project. Photos and documents are backed up separately (see docs/BACKUP.md).
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!!busy}
          onClick={async () => {
            setBusy("Preparing…");
            try {
              const b = await createBackup(setBusy);
              download(new Blob([JSON.stringify(b)], { type: "application/json" }), `hostel-backup-${b.createdAt.slice(0, 10)}.json`);
              toast.success(`Backup downloaded (${Object.values(b.counts).reduce((a, c) => a + c, 0)} records)`);
            } catch (e) {
              toast.error(errMsg(e));
            } finally {
              setBusy(null);
            }
          }}
        >
          {busy && <Spinner />} {busy ?? "Download full backup"}
        </Button>
        <label className="inline-flex h-8 cursor-pointer items-center rounded-lg border px-2.5 text-sm hover:bg-muted">
          Restore from backup…
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                setPending(JSON.parse(await f.text()) as BackupFile);
              } catch {
                toast.error("This file is not a valid backup.");
              }
            }}
          />
        </label>
      </div>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title="Restore this backup?"
        description={pending ? `Backup from ${pending.createdAt} by ${pending.createdBy}: ${Object.entries(pending.counts ?? {}).map(([k, v]) => `${k} ${v}`).join(", ")}. Restore only proceeds if this database is empty.` : ""}
        confirmLabel="Restore"
        onConfirm={async () => {
          try {
            const r = await restoreBackup(pending!, (m) => toast.message(m));
            if (r.mismatches.length) toast.warning(`Restored with count differences: ${r.mismatches.map(([c]) => c).join(", ")}`);
            else toast.success("Restore complete – all record counts match the backup");
            setPending(null);
          } catch (e) {
            toast.error(errMsg(e));
          }
        }}
      />
    </section>
  );
}
