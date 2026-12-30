"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, MoneyInput, NativeSelect, Spinner } from "./common";
import { BedPicker, ResidentPicker } from "./pickers";
import { Choice, StayTermsFields, DayPresets, daysPrice, emptyTerms, parseTerms, withBedRent } from "./stay-terms";
import { getState, useStore } from "@/lib/store";
import type { Bed, DepositTxnType, Payment, RentCharge, Resident, Room } from "@/lib/types";
import { formatINR, paiseToRupeesString, toPaise } from "@/lib/money";
import { addDays, addMonths, currentMonth, formatDate, monthLabel, monthOf, todayISO } from "@/lib/dates";
import { bedRates, daysLeftLabel, deckSuffix, isBilledMonthly, isDormRoom, partMonthRent, rentForMonth, rentUntil, stayPeriodLabel } from "@/lib/stays";
import { errMsg } from "@/lib/utils-extra";
import { admitResident, changeRent, extendStay, setExpectedVacate, transferResident, vacateResident } from "@/lib/services/allocations";
import {
  adjustCharge, chargesForResident, editPayment, getCharge, recordDepositTxn, recordPayment,
} from "@/lib/services/rent";

type Base = { open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void };

export function Shell({ open, onOpenChange, title, description, busy, onSubmit, submitLabel, children, wide, submitDisabled }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: React.ReactNode; busy: boolean;
  onSubmit: () => void; submitLabel: string; children: React.ReactNode; wide?: boolean; submitDisabled?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className={wide ? "sm:max-w-2xl" : "sm:max-w-md"}>
        <form
          className="grid max-h-[85dvh] gap-4 overflow-y-auto"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children}
          <DialogFooter className="sticky bottom-0">
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || submitDisabled}>
              {busy && <Spinner />} {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

// ───────────────────────── Admit ─────────────────────────
export function AdmitDialog({ resident, open, onOpenChange, onDone }: Base & { resident: Resident }) {
  const [bed, setBed] = useState<{ bed: Bed; room: Room } | null>(null);
  const [date, setDate] = useState(todayISO());
  const [terms, setTerms] = useState(emptyTerms());
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open) {
      setBed(null);
      setDate(resident.admissionDate && resident.status !== "vacated" ? resident.admissionDate : todayISO());
      setTerms(emptyTerms());
    }
  }, [open, resident]);
  return (
    <Shell
      wide open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Confirm admission" submitDisabled={!bed}
      title={`Admit ${resident.fullName}`} description="Select an available bed, then confirm the admission date and the agreed rent."
      onSubmit={() =>
        run(async () => {
          if (!bed) throw new Error("Select a bed.");
          await admitResident({ residentId: resident.id, bedId: bed.bed.id, startDate: date, ...parseTerms(terms, isDormRoom(bed.room), date) });
          toast.success(`${resident.fullName} admitted to bed ${bed.bed.code}`);
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <BedPicker
        value={bed?.bed.id ?? null}
        onChange={(b, room) => {
          setBed({ bed: b, room });
          setTerms((t) => withBedRent(t, room, b));
        }}
      />
      <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
        Selected bed: <b>{bed ? `${bed.bed.code}${deckSuffix(bed.bed)} (${bed.room.category})` : "none"}</b>
      </div>
      <Field label="Admission date" required className="sm:max-w-60">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </Field>
      <StayTermsFields value={terms} onChange={setTerms} dorm={isDormRoom(bed?.room)} startDate={date} />
    </Shell>
  );
}

// ───────────────────────── Transfer ─────────────────────────
export function TransferDialog({ resident, open, onOpenChange, onDone }: Base & { resident: Resident }) {
  const [bed, setBed] = useState<{ bed: Bed; room: Room } | null>(null);
  const [date, setDate] = useState(todayISO());
  const [rent, setRent] = useState("");
  const [note, setNote] = useState("");
  const [keep, setKeep] = useState<"days" | "monthly">("days");
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open) {
      setBed(null);
      setDate(todayISO());
      setRent(resident.current && !resident.current.term ? paiseToRupeesString(resident.current.monthlyRent) : "");
      setNote("");
      setKeep("days");
    }
  }, [open, resident]);
  if (!resident.current) return null;
  const { term } = resident.current;
  const keepsTerm = !!term && keep === "days";
  const newRent = toPaise(rent);
  const part = term && !keepsTerm && newRent ? partMonthRent(date, newRent) : null;
  // Offered rather than filled in, because this resident may have an agreed rent of their own.
  const usual = bed ? bedRates(bed.room, bed.bed).monthly : null;
  return (
    <Shell
      wide open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Confirm transfer" submitDisabled={!bed}
      title={`Transfer ${resident.fullName}`}
      description={<>Currently in bed <b>{resident.current.bedCode}</b> since {resident.current.startDate}. The current allocation will be closed and a new one opened.</>}
      onSubmit={() =>
        run(async () => {
          const r = keepsTerm ? 0 : toPaise(rent);
          if (!bed) throw new Error("Select the new bed.");
          if (r === null) throw new Error("Enter the monthly rent for the new bed.");
          await transferResident({ residentId: resident.id, newBedId: bed.bed.id, effectiveDate: date, monthlyRent: r, note, keepTerm: keepsTerm });
          toast.success(`Transferred to bed ${bed.bed.code}`);
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <BedPicker
        value={bed?.bed.id ?? null} onChange={(b, room) => setBed({ bed: b, room })} excludeBedId={resident.current.bedId}
        initialKind={isDormRoom(getState().rooms?.find((x) => x.id === resident.current!.roomId)) ? "dormitory" : "room"}
      />
      <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
        New bed: <b>{bed ? `${bed.bed.code}${deckSuffix(bed.bed)} (${bed.room.category})` : "none"}</b>
        {usual !== null && !keepsTerm && (
          <span className="text-muted-foreground">
            {" "}· usual rent {formatINR(usual)}{" "}
            {toPaise(rent) !== usual && <button type="button" className="font-medium text-brand underline-offset-2 hover:underline" onClick={() => setRent(paiseToRupeesString(usual))}>Use this rent</button>}
          </span>
        )}
      </div>
      {term && <Choice label="Billing" value={keep} onChange={setKeep} options={[["days", `Keep the ${term.days}-day stay`], ["monthly", "Change to monthly"]]} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Effective date" required>
          <Input type="date" value={date} min={resident.current.startDate} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        {keepsTerm ? (
          <p className="self-center text-sm text-muted-foreground">The {term!.days}-day stay ({stayPeriodLabel(resident.current)}) and its price stay the same.</p>
        ) : (
          <Field label="Monthly rent from now" required hint={part ? `If ${monthLabel(monthOf(date))} is not billed yet: ${part.days} days, ${formatINR(part.amount)}` : term ? "The fixed-day stay ends and monthly rent begins" : "Applies to rent ledgers generated after this"}>
            <MoneyInput value={rent} onChange={setRent} required />
          </Field>
        )}
      </div>
      <Field label="Note (optional)">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. requested quieter room" />
      </Field>
    </Shell>
  );
}

// ───────────────────────── Extend a fixed-day stay ─────────────────────────
export function ExtendStayDialog({ resident, open, onOpenChange, onDone }: Base & { resident: Resident }) {
  const [days, setDays] = useState("7");
  const [amount, setAmount] = useState("");
  const { busy, run } = useBusy();
  const { rooms, beds } = useStore(["rooms", "beds"]);
  const room = rooms.find((x) => x.id === resident.current?.roomId);
  const bed = beds.find((x) => x.id === resident.current?.bedId);
  const rate = room && bed ? bedRates(room, bed).daily : null;
  const changeDays = (d: string) => {
    if (amount === daysPrice(days, rate)) setAmount(daysPrice(d, rate));
    setDays(d);
  };
  useEffect(() => {
    if (open) {
      setDays("7");
      setAmount(daysPrice("7", rate));
    }
  }, [open, resident.id, rate]);
  const term = resident.current?.term;
  if (!term) return null;
  const n = Number(days);
  const ok = Number.isInteger(n) && n >= 1 && n <= 365;
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Extend stay" title={`Extend ${resident.fullName}'s stay`}
      description={<>Bed <b>{resident.current!.bedCode}</b> · last day {formatDate(term.endDate)} ({daysLeftLabel(term.endDate).toLowerCase()})</>}
      onSubmit={() =>
        run(async () => {
          const a = toPaise(amount);
          if (a === null) throw new Error("Enter the amount for the extra days.");
          const end = await extendStay({ residentId: resident.id, days: n, amount: a });
          toast.success(`Stay extended to ${formatDate(end)}`);
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <DayPresets value={days} onChange={changeDays} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Extra days" required hint={ok ? `New last day ${formatDate(addDays(term.endDate, n))}` : undefined}>
          <Input type="number" min={1} max={365} value={days} onChange={(e) => changeDays(e.target.value)} required />
        </Field>
        <Field label="Amount for the extra days" required hint={`Billed to ${monthLabel(monthOf(addDays(term.endDate, 1)))}`}>
          <MoneyInput value={amount} onChange={setAmount} required autoFocus />
        </Field>
      </div>
    </Shell>
  );
}

// ───────────────────────── Vacate ─────────────────────────
export function VacateDialog({ resident, open, onOpenChange, onDone }: Base & { resident: Resident }) {
  const [date, setDate] = useState(todayISO());
  const [reason, setReason] = useState("");
  const [charges, setCharges] = useState<RentCharge[] | null>(null);
  const [typed, setTyped] = useState<string | null>(null); // null follows the days stayed
  const { busy, run } = useBusy();
  useEffect(() => {
    if (!open) return;
    setDate(resident.current?.term ? todayISO() : (resident.expectedVacateDate ?? todayISO()));
    setReason("");
    setTyped(null);
    setCharges(null);
    chargesForResident(resident.id).then(setCharges).catch((e) => toast.error(errMsg(e)));
  }, [open, resident]);
  if (!resident.current) return null;

  const month = monthOf(date);
  const charge = charges?.find((c) => c.month === month);
  const later = charges?.filter((c) => c.month > month && c.amountDue > c.amountPaid) ?? [];
  // A month that also holds a fixed-day stay cannot be split by days, so its bill is left alone.
  const until = charges && !(charge?.source === "stay" && !resident.current.earlierRent) ? rentUntil(resident, date) : null;
  // Never raise a bill that was already agreed lower.
  const usual = until ? Math.min(until.amount, charge?.amountDue ?? until.amount) : 0;
  const rent = typed === null ? usual : toPaise(typed);
  const paid = charge?.amountPaid ?? 0;
  const extra = until && rent !== null ? Math.max(0, paid - rent) : 0;
  const owed = (c: RentCharge) => Math.max(0, c.amountDue - c.amountPaid);
  const dues = charges && (until
    ? charges.filter((c) => c.month < month).reduce((a, c) => a + owed(c), 0) + Math.max(0, (rent ?? 0) - paid)
    : charges.reduce((a, c) => a + owed(c), 0));
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Vacate & release bed" submitDisabled={!charges}
      title={`Vacate ${resident.fullName}`}
      description={<>Bed <b>{resident.current.bedCode}</b> will be released and marked available. The stay is kept in history.</>}
      onSubmit={() =>
        run(async () => {
          if (until && rent === null) throw new Error("Enter the rent for the month of leaving.");
          await vacateResident({ residentId: resident.id, date, reason, rent: until ? rent : null });
          toast.success(`${resident.fullName} vacated; bed ${resident.current!.bedCode} is now available`);
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <Field label="Vacating date" required>
        <Input type="date" value={date} min={resident.current.startDate} onChange={(e) => { setDate(e.target.value); setTyped(null); }} required />
      </Field>
      {until && (
        <div className="grid gap-1.5">
          <Field label={`Rent for ${monthLabel(month)}`} required hint={`${until.days} of ${until.monthDays} days, counting the leaving day${until.earlier ? `, plus ${formatINR(until.earlier)} for the earlier stay this month` : ""} = ${formatINR(until.amount)}. ${charge ? `Billed now: ${formatINR(charge.amountDue)}` : "Not billed yet"}`}>
            <MoneyInput value={typed ?? paiseToRupeesString(usual)} onChange={setTyped} required />
          </Field>
          {extra > 0 && (
            <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-ink">
              {formatINR(paid)} is already paid, {formatINR(extra)} more than this. The bill stays at {formatINR(paid)}; if you return the extra money, note it in the reason.
            </p>
          )}
          {later.length > 0 && <p className="text-xs text-muted-foreground">Unpaid rent billed after this month ({later.map((c) => monthLabel(c.month)).join(", ")}) will be cleared.</p>}
        </div>
      )}
      <div className="grid gap-2 rounded-lg border p-3 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Rent still to collect</span>
          <b className={dues ? "text-negative" : ""}>{dues === null ? "…" : formatINR(dues)}</b>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Deposit / advance balance</span>
          <b>{formatINR(resident.deposit.balance)}</b>
        </div>
        {(!!dues || resident.deposit.balance > 0) && (
          <p className="text-xs text-muted-foreground">
            Settle dues and refund or adjust the deposit from the resident&apos;s Deposits tab before or after vacating.
          </p>
        )}
      </div>
      <Field label="Reason (optional)">
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. course completed" />
      </Field>
    </Shell>
  );
}

// ───────────────────────── Rent change ─────────────────────────
export function RentChangeDialog({ resident, open, onOpenChange, onDone }: Base & { resident: Resident }) {
  const [rent, setRent] = useState("");
  const [month, setMonth] = useState(addMonths(currentMonth(), 1));
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open) {
      setRent(resident.current ? paiseToRupeesString(resident.current.monthlyRent) : "");
      setMonth(addMonths(currentMonth(), 1));
    }
  }, [open, resident]);
  if (!resident.current) return null;
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Save new rent" title="Change monthly rent"
      description={<>Current rent: <b>{formatINR(resident.current.monthlyRent)}</b>. Rent already billed is not changed – correct individual months from the rent statement if needed.</>}
      onSubmit={() =>
        run(async () => {
          const r = toPaise(rent);
          if (r === null) throw new Error("Enter the new rent.");
          await changeRent({ residentId: resident.id, newRent: r, effectiveMonth: month });
          toast.success("Monthly rent updated");
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New monthly rent" required>
          <MoneyInput value={rent} onChange={setRent} required />
        </Field>
        <Field label="Effective from month" required>
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} required />
        </Field>
      </div>
    </Shell>
  );
}

// ───────────────────────── Move-out notice ─────────────────────────
export function NoticeDialog({ resident, open, onOpenChange, onDone }: Base & { resident: Resident }) {
  const [date, setDate] = useState("");
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open) setDate(resident.expectedVacateDate ?? "");
  }, [open, resident]);
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Save" title="Expected move-out"
      description="Record a move-out notice. It appears on the dashboard under upcoming move-outs. Leave empty to clear."
      onSubmit={() =>
        run(async () => {
          await setExpectedVacate(resident.id, date || null);
          toast.success(date ? "Move-out notice saved" : "Notice cleared");
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <Field label="Expected move-out date">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </Shell>
  );
}

// ───────────────────────── Payment ─────────────────────────
/** A fixed-day stay is billed to the month it started in, so that is the month to offer first. */
const defaultPayMonth = (r: Resident | null | undefined) => (r?.current?.term ? monthOf(r.current.term.startDate) : currentMonth());

export function PaymentDialog({ open, onOpenChange, onDone, residentId, month }: Base & { residentId?: string | null; month?: string | null }) {
  const { settings, residents } = useStore(["settings", "residents"]);
  const [rid, setRid] = useState<string | null>(residentId ?? null);
  const [m, setM] = useState(month ?? currentMonth());
  const [charge, setCharge] = useState<RentCharge | null | undefined>(undefined);
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState("");
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState(settings.paymentModes[0] ?? "Cash");
  const [reference, setReference] = useState("");
  const [remarks, setRemarks] = useState("");
  const { busy, run } = useBusy();
  const resident = residents.find((r) => r.id === rid) ?? null;

  useEffect(() => {
    if (open) {
      setRid(residentId ?? null);
      setM(month ?? defaultPayMonth(getState().residents?.find((r) => r.id === residentId)));
      setAmount("");
      setDate(todayISO());
      setMode(settings.paymentModes[0] ?? "Cash");
      setReference("");
      setRemarks("");
    }
  }, [open, residentId, month, settings.paymentModes]);

  useEffect(() => {
    if (!open || !rid || !m) return;
    let live = true;
    setCharge(undefined);
    getCharge(rid, m).then((c) => {
      if (!live) return;
      setCharge(c);
      const r = residents.find((x) => x.id === rid);
      const bal = c ? c.amountDue - c.amountPaid : r && isBilledMonthly(r) ? rentForMonth(r, m).amount : null;
      setAmount(bal && bal > 0 ? paiseToRupeesString(bal) : "");
      setDue(c ? "" : bal !== null && bal !== undefined ? paiseToRupeesString(bal) : "");
    }).catch((e) => toast.error(errMsg(e)));
    return () => { live = false; };
  }, [open, rid, m, residents]);

  const balance = charge ? charge.amountDue - charge.amountPaid : toPaise(due);
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Save payment" title="Record rent payment"
      description="Partial payments are allowed; several payments can be recorded against one month."
      onSubmit={() =>
        run(async () => {
          if (!rid) throw new Error("Choose a resident.");
          const a = toPaise(amount);
          if (a === null) throw new Error("Enter the amount.");
          const id = await recordPayment({
            residentId: rid, month: m, date, amount: a, mode, reference, remarks, dueIfMissing: charge ? null : toPaise(due),
          });
          toast.success(`Payment of ${formatINR(a)} saved`, {
            action: { label: "Receipt", onClick: () => window.open(`/receipt/?type=payment&id=${id}`, "_blank") },
            duration: 8000,
          });
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <Field label="Resident" required>
        <ResidentPicker value={rid} onChange={(r) => { setRid(r?.id ?? null); if (r?.current?.term) setM(defaultPayMonth(r)); }} autoFocus={!residentId} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Rent month" required>
          <Input type="month" value={m} onChange={(e) => setM(e.target.value)} required />
        </Field>
        <Field label="Payment date" required>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
      </div>
      {rid && (
        <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
          {charge === undefined ? (
            <span className="text-muted-foreground">Checking {monthLabel(m)}…</span>
          ) : charge ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>Due <b>{formatINR(charge.amountDue)}</b></span>
              <span>Paid <b>{formatINR(charge.amountPaid)}</b></span>
              <span>Balance <b className={charge.amountDue - charge.amountPaid > 0 ? "text-negative" : "text-positive"}>{formatINR(charge.amountDue - charge.amountPaid)}</b></span>
            </div>
          ) : (
            <div className="grid gap-2">
              <span className="text-muted-foreground">{monthLabel(m)} has not been billed yet – it will be billed with this payment.</span>
              <Field label={`Rent due for ${monthLabel(m)}`} required>
                <MoneyInput value={due} onChange={setDue} required />
              </Field>
            </div>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount" required hint={balance !== null && balance !== undefined && balance > 0 ? `Max ${formatINR(balance)}` : undefined}>
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Payment mode" required>
          <NativeSelect value={mode} onChange={(e) => setMode(e.target.value)}>
            {settings.paymentModes.map((p) => <option key={p}>{p}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <Field label="Reference / transaction no.">
        <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UPI ref, cheque no…" />
      </Field>
      <Field label="Remarks">
        <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
      {resident && resident.status !== "active" && <p className="text-xs text-warning-ink">Note: {resident.fullName} is {resident.status}.</p>}
    </Shell>
  );
}

// ───────────────────────── Deposit / advance ─────────────────────────
const DEPOSIT_LABEL: Record<DepositTxnType, string> = {
  opening: "Opening balance", received: "Deposit received", adjusted: "Adjust against rent / charges", refunded: "Refund",
};
export function DepositDialog({ resident, type: initialType, open, onOpenChange, onDone }: Base & { resident: Resident; type?: DepositTxnType }) {
  const { settings } = useStore(["settings"]);
  const [type, setType] = useState<DepositTxnType>(initialType ?? "received");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState(settings.paymentModes[0] ?? "Cash");
  const [reference, setReference] = useState("");
  const [remarks, setRemarks] = useState("");
  const [applyRent, setApplyRent] = useState(true);
  const [month, setMonth] = useState(currentMonth());
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open) {
      setType(initialType ?? "received");
      setAmount("");
      setDate(todayISO());
      setReference("");
      setRemarks("");
      setApplyRent(true);
      setMonth(currentMonth());
    }
  }, [open, initialType]);
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Save" title="Deposit / advance entry"
      description={<>{resident.fullName} · current balance <b>{formatINR(resident.deposit.balance)}</b></>}
      onSubmit={() =>
        run(async () => {
          const a = toPaise(amount);
          if (a === null) throw new Error("Enter the amount.");
          const res = await recordDepositTxn({
            residentId: resident.id, type, amount: a, date, mode, reference, remarks,
            applyToMonth: type === "adjusted" && applyRent ? month : null,
          });
          toast.success(`${DEPOSIT_LABEL[type]}: ${formatINR(a)} saved`, type === "received" ? {
            action: { label: "Receipt", onClick: () => window.open(`/receipt/?type=deposit&id=${res.id}`, "_blank") }, duration: 8000,
          } : undefined);
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <Field label="Entry type" required>
        <NativeSelect value={type} onChange={(e) => setType(e.target.value as DepositTxnType)}>
          {(Object.keys(DEPOSIT_LABEL) as DepositTxnType[]).map((t) => <option key={t} value={t}>{DEPOSIT_LABEL[t]}</option>)}
        </NativeSelect>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount" required hint={type === "adjusted" || type === "refunded" ? `Max ${formatINR(resident.deposit.balance)}` : undefined}>
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Date" required>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
      </div>
      {(type === "received" || type === "refunded") && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Mode">
            <NativeSelect value={mode} onChange={(e) => setMode(e.target.value)}>
              {settings.paymentModes.map((p) => <option key={p}>{p}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Reference">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </div>
      )}
      {type === "adjusted" && (
        <div className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={applyRent} onChange={(e) => setApplyRent(e.target.checked)} />
            Apply as rent payment for a month
          </label>
          {applyRent && (
            <Field label="Rent month">
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </Field>
          )}
          <p className="text-xs text-muted-foreground">
            {applyRent ? "A rent payment (mode “Deposit adjustment”) is recorded against that month." : "Use for damages or other deductions; explain in remarks."}
          </p>
        </div>
      )}
      <Field label="Remarks">
        <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </Shell>
  );
}

// ───────────────────────── Charge correction ─────────────────────────
export function AdjustChargeDialog({ charge, open, onOpenChange, onDone }: Base & { charge: RentCharge | null }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open && charge) {
      setAmount(paiseToRupeesString(charge.amountDue));
      setReason("");
    }
  }, [open, charge]);
  if (!charge) return null;
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Save correction"
      title={`Correct rent due – ${monthLabel(charge.month)}`}
      description={<>{charge.residentName} · currently due {formatINR(charge.amountDue)}, paid {formatINR(charge.amountPaid)}. The previous amount is kept in the audit trail.</>}
      onSubmit={() =>
        run(async () => {
          const a = toPaise(amount);
          if (a === null) throw new Error("Enter the amount.");
          await adjustCharge(charge.id, a, reason);
          toast.success("Rent due corrected");
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <Field label="Rent due" required>
        <MoneyInput value={amount} onChange={setAmount} required />
      </Field>
      <Field label="Reason" required>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="e.g. joined on 25th – agreed half month" />
      </Field>
    </Shell>
  );
}

// ───────────────────────── Void (reason prompt) ─────────────────────────
export function ReasonDialog({ open, onOpenChange, title, description, confirmLabel = "Void entry", onSubmit }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: React.ReactNode; confirmLabel?: string;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel={confirmLabel} title={title} description={description}
      onSubmit={() =>
        run(async () => {
          await onSubmit(reason);
          onOpenChange(false);
        })
      }
    >
      <Field label="Reason" required hint="The entry is kept and marked void; this reason is stored with it.">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus />
      </Field>
    </Shell>
  );
}

// ───────────────────────── Edit payment details ─────────────────────────
export function EditPaymentDialog({ payment, open, onOpenChange, onDone }: Base & { payment: Payment | null }) {
  const { settings } = useStore(["settings"]);
  const [date, setDate] = useState("");
  const [mode, setMode] = useState("");
  const [reference, setReference] = useState("");
  const [remarks, setRemarks] = useState("");
  const { busy, run } = useBusy();
  useEffect(() => {
    if (open && payment) {
      setDate(payment.date);
      setMode(payment.mode);
      setReference(payment.reference);
      setRemarks(payment.remarks);
    }
  }, [open, payment]);
  if (!payment) return null;
  const modes = settings.paymentModes.includes(payment.mode) ? settings.paymentModes : [...settings.paymentModes, payment.mode];
  return (
    <Shell
      open={open} onOpenChange={onOpenChange} busy={busy} submitLabel="Save correction" title={`Correct receipt ${payment.receiptNo}`}
      description={<>To change the amount or month, void this payment and record a new one. Every correction is logged.</>}
      onSubmit={() =>
        run(async () => {
          await editPayment(payment.id, { date, mode, reference: reference.trim(), remarks: remarks.trim() });
          toast.success("Payment corrected");
          onOpenChange(false);
          onDone?.();
        })
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Payment date" required>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        <Field label="Mode" required>
          <NativeSelect value={mode} onChange={(e) => setMode(e.target.value)}>
            {modes.map((p) => <option key={p}>{p}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <Field label="Reference">
        <Input value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Field label="Remarks">
        <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </Shell>
  );
}

export function ReceiptLink({ type, id, children }: { type: "payment" | "deposit"; id: string; children: React.ReactNode }) {
  return (
    <Link href={`/receipt/?type=${type}&id=${id}`} target="_blank" className="text-primary underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}
