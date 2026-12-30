"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import type { Bed, Registration, Room } from "@/lib/types";
import { acceptRegistration, getRegistration } from "@/lib/services/registrations";
import { deckSuffix, isDormRoom } from "@/lib/stays";
import { StayTermsFields, emptyTerms, parseTerms, withBedRent } from "@/components/stay-terms";
import { createResident, setResidentPhoto, type ResidentInput } from "@/lib/services/residents";
import { admitResident } from "@/lib/services/allocations";
import { recordDepositTxn } from "@/lib/services/rent";
import { uploadPhoto } from "@/lib/services/files";
import { toPaise } from "@/lib/money";
import { todayISO } from "@/lib/dates";
import { errMsg } from "@/lib/utils-extra";
import { Field, LoadingBlock, MoneyInput, NativeSelect, PageHeader, Spinner } from "@/components/common";
import { emptyResidentInput, ResidentFields } from "@/components/resident-form";
import { BedPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <NewResident />
    </Suspense>
  );
}

function NewResident() {
  const router = useRouter();
  const params = useSearchParams();
  const regId = params.get("reg");
  const [reg, setReg] = useState<Registration | null | undefined>(regId ? undefined : null);
  const { settings, loading } = useStore();
  const [form, setForm] = useState<ResidentInput | null>(null);
  const [allocate, setAllocate] = useState(true);
  const [bed, setBed] = useState<{ bed: Bed; room: Room } | null>(null);
  const [terms, setTerms] = useState(emptyTerms());
  const [deposit, setDeposit] = useState("");
  const [depMode, setDepMode] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  // Start from the form the person filled in through the registration link.
  useEffect(() => {
    if (!regId) return;
    let live = true;
    getRegistration(regId)
      .then((g) => {
        if (!live) return;
        if (!g) toast.error("This registration form was not found.");
        else if (g.status === "accepted") return router.replace(`/residents/view/?id=${g.residentId}`);
        else {
          setForm({
            fullName: g.fullName, phone: g.phone, altPhone: g.altPhone, type: g.type, occupation: g.occupation, address: g.address,
            emergencyName: g.emergencyName, emergencyPhone: g.emergencyPhone, emergencyRelation: g.emergencyRelation, idType: g.idType,
            idNumber: g.idNumber, admissionDate: g.joinDate, notes: g.notes, expectedVacateDate: null,
          });
          setTerms(emptyTerms(g.days));
        }
        setReg(g);
      })
      .catch((e) => { toast.error(errMsg(e)); if (live) setReg(null); });
    return () => { live = false; };
  }, [regId, router]);

  if (loading || reg === undefined) return <LoadingBlock />;
  const value = form ?? emptyResidentInput(settings.residentTypes);
  const dorm = isDormRoom(bed?.room);
  const startDate = value.admissionDate || todayISO();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const depP = deposit.trim() ? toPaise(deposit) : null;
    if (allocate && !bed) return toast.error("Select a bed, or untick “Allocate a bed now”.");
    let agreed: ReturnType<typeof parseTerms> | null = null;
    try {
      if (allocate) agreed = parseTerms(terms, dorm, startDate);
    } catch (err) {
      return toast.error(errMsg(err));
    }
    if (deposit.trim() && (depP === null || depP <= 0)) return toast.error("Deposit amount is not valid.");
    setBusy(true);
    let id: string | null = null;
    try {
      id = await createResident(value);
      if (reg) await acceptRegistration(reg.id, id);
      if (photo) {
        try {
          await setResidentPhoto(id, await uploadPhoto(id, photo));
        } catch (err) {
          toast.warning(`Resident saved, but the photo upload failed: ${errMsg(err)}`);
        }
      }
      if (agreed && bed) await admitResident({ residentId: id, bedId: bed.bed.id, startDate, ...agreed });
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
      <PageHeader title="New resident / admission" description={reg ? "Filled in from the registration form. Check the details, then choose a bed." : "Create the resident record and, optionally, allocate a bed and record the deposit in one step."} />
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
              initialKind={reg?.stay ?? (params.get("stay") === "dormitory" ? "dormitory" : "room")}
              value={bed?.bed.id ?? null}
              onChange={(b, room) => {
                setBed({ bed: b, room });
                setTerms((t) => withBedRent(t, room, b));
              }}
            />
            <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
              Selected bed: <b>{bed ? `${bed.bed.code}${deckSuffix(bed.bed)} – ${bed.room.category}` : "none"}</b> · stay starts on the admission date
            </div>
            {bed && <div className="max-w-md"><StayTermsFields value={terms} onChange={setTerms} dorm={dorm} startDate={startDate} /></div>}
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

      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t bg-surface px-4 py-3 sm:mx-0 sm:rounded-lg sm:border">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy && <Spinner />} Save resident</Button>
      </div>
    </form>
  );
}
