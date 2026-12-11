"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import type { Bed, Room } from "@/lib/types";
import { createResident, setResidentPhoto, type ResidentInput } from "@/lib/services/residents";
import { admitResident } from "@/lib/services/allocations";
import { recordDepositTxn } from "@/lib/services/rent";
import { uploadPhoto } from "@/lib/services/files";
import { paiseToRupeesString, toPaise } from "@/lib/money";
import { todayISO } from "@/lib/dates";
import { errMsg } from "@/lib/utils-extra";
import { Field, LoadingBlock, MoneyInput, NativeSelect, PageHeader, Spinner } from "@/components/common";
import { emptyResidentInput, ResidentFields } from "@/components/resident-form";
import { BedPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function NewResidentPage() {
  const router = useRouter();
  const { settings, loading } = useStore();
  const [form, setForm] = useState<ResidentInput | null>(null);
  const [allocate, setAllocate] = useState(true);
  const [bed, setBed] = useState<{ bed: Bed; room: Room } | null>(null);
  const [rent, setRent] = useState("");
  const [deposit, setDeposit] = useState("");
  const [depMode, setDepMode] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <LoadingBlock />;
  const value = form ?? emptyResidentInput(settings.residentTypes);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const rentP = toPaise(rent);
    const depP = deposit.trim() ? toPaise(deposit) : null;
    if (allocate && !bed) return toast.error("Select a bed, or untick “Allocate a bed now”.");
    if (allocate && rentP === null) return toast.error("Enter the agreed monthly rent.");
    if (deposit.trim() && (depP === null || depP <= 0)) return toast.error("Deposit amount is not valid.");
    setBusy(true);
    let id: string | null = null;
    try {
      id = await createResident(value);
      if (photo) {
        try {
          await setResidentPhoto(id, await uploadPhoto(id, photo));
        } catch (err) {
          toast.warning(`Resident saved, but the photo upload failed: ${errMsg(err)}`);
        }
      }
      if (allocate && bed) await admitResident({ residentId: id, bedId: bed.bed.id, startDate: value.admissionDate || todayISO(), monthlyRent: rentP! });
      if (depP) await recordDepositTxn({ residentId: id, type: "received", amount: depP, date: value.admissionDate || todayISO(), mode: depMode || settings.paymentModes[0] || "Cash", reference: "", remarks: "Deposit at admission" });
      toast.success(`${value.fullName} saved${allocate && bed ? ` and admitted to ${bed.bed.code}` : ""}`);
      router.push(`/residents/view/?id=${id}`);
    } catch (err) {
      toast.error(errMsg(err));
      if (id) {
        toast.info("The resident record was created – finish the allocation from the profile.");
        router.push(`/residents/view/?id=${id}`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto grid max-w-4xl gap-5">
      <PageHeader title="New resident / admission" description="Create the resident record and, optionally, allocate a bed and record the deposit in one step." />
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <ResidentFields value={value} onChange={setForm} />
        <div className="mt-5">
          <Field label="Photograph (optional)" hint="Compressed to ~800px before upload. Stored privately.">
            <Input type="file" accept="image/*" capture="user" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
          </Field>
        </div>
      </div>

      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" checked={allocate} onChange={(e) => setAllocate(e.target.checked)} /> Allocate a bed now
        </label>
        {allocate && (
          <div className="mt-4 grid gap-4">
            <BedPicker
              value={bed?.bed.id ?? null}
              onChange={(b, room) => {
                setBed({ bed: b, room });
                if (!rent && room.defaultRent !== null) setRent(paiseToRupeesString(room.defaultRent));
              }}
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm sm:col-span-3">
                Selected bed: <b>{bed ? `${bed.bed.code} – ${bed.room.category}` : "none"}</b> · stay starts on the admission date
              </div>
              <Field label="Agreed monthly rent" required hint="Fixed calendar-month rent"><MoneyInput value={rent} onChange={setRent} /></Field>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <h2 className="mb-3 font-medium">Advance / deposit received (optional)</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Amount"><MoneyInput value={deposit} onChange={setDeposit} /></Field>
          <Field label="Mode">
            <NativeSelect value={depMode} onChange={(e) => setDepMode(e.target.value)}>
              {settings.paymentModes.map((m) => <option key={m}>{m}</option>)}
            </NativeSelect>
          </Field>
        </div>
      </div>

      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy && <Spinner />} Save resident</Button>
      </div>
    </form>
  );
}
