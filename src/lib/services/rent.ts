import {
  collection, doc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp, where, writeBatch,
  getAggregateFromServer, sum, type Transaction, getDoc, startAfter, type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "../firebase";
import { writeAudit, nowISO, currentUserEmail } from "../audit";
import { getState, refreshDocs } from "../store";
import type { ChargeStatus, CurrentStay, DepositTxn, DepositTxnType, Paise, Payment, RentCharge, Resident } from "../types";
import { isISODate, isMonth, lastDayOfMonth, monthLabel } from "../dates";
import { formatINR } from "../money";
import { isBilledMonthly, rentForMonth } from "../stays";

export const chargeId = (residentId: string, month: string) => `${residentId}_${month}`;

export function chargeStatus(due: Paise, paid: Paise): ChargeStatus {
  if (paid >= due) return "paid";
  if (paid > 0) return "partial";
  return "due";
}

/** Take the next receipt number inside a transaction. */
async function nextReceiptNo(tx: Transaction) {
  const ref = doc(db, "counters", "receipts");
  const s = await tx.get(ref);
  const seq = (s.exists() ? (s.data().seq as number) : 0) + 1;
  const prefix = getState().settings?.receiptPrefix ?? "RCPT-";
  return { seq, ref, receiptNo: `${prefix}${String(seq).padStart(5, "0")}` };
}

function newCharge(r: Resident & { id: string }, month: string, amountDue: Paise, source: RentCharge["source"]): Omit<RentCharge, "id"> {
  return {
    residentId: r.id, residentName: r.fullName, residentCode: r.code, month, amountDue, amountPaid: 0,
    status: chargeStatus(amountDue, 0), roomNumber: r.current?.roomNumber ?? "", bedCode: r.current?.bedCode ?? "",
    floorId: r.current?.floorId ?? "", notes: "", adjustments: [], source,
    days: source !== "stay" && isBilledMonthly(r) && rentForMonth(r, month).amount === amountDue ? rentForMonth(r, month).days : null,
    createdAt: serverTimestamp() as never, updatedAt: serverTimestamp() as never,
  };
}

/**
 * Bill a fixed-day stay (or its extension) to one rent month, inside the caller's transaction.
 * If that month already has a charge the amount is added to it, so nothing billed earlier is lost.
 */
export function billStay(
  tx: Transaction, r: Resident & { id: string }, stay: CurrentStay, existing: RentCharge | null, month: string, amount: Paise, reason: string,
) {
  if (amount === 0) return;
  const ref = doc(db, "rentCharges", chargeId(r.id, month));
  if (!existing) {
    tx.set(ref, { ...newCharge({ ...r, current: stay }, month, amount, "stay"), notes: reason });
    return;
  }
  const due = existing.amountDue + amount;
  tx.update(ref, {
    amountDue: due, status: chargeStatus(due, existing.amountPaid), updatedAt: serverTimestamp(), days: null,
    adjustments: [...(existing.adjustments ?? []), { from: existing.amountDue, to: due, reason, at: nowISO(), by: currentUserEmail() }],
  });
}

/**
 * Set the rent for the month someone leaves in, and clear rent billed for months after it, inside the
 * caller's transaction. A bill never goes below what was already paid against it.
 */
export function billLeaving(
  tx: Transaction, r: Resident & { id: string }, leaving: string, amount: Paise, days: number | null, charge: RentCharge | null, later: RentCharge[],
) {
  const month = leaving.slice(0, 7);
  const lower = (c: RentCharge, to: Paise, reason: string, extra: Partial<RentCharge> = {}) => {
    const due = Math.max(to, c.amountPaid);
    if (due === c.amountDue) return;
    tx.update(doc(db, "rentCharges", chargeId(r.id, c.month)), {
      ...extra, amountDue: due, status: chargeStatus(due, c.amountPaid), updatedAt: serverTimestamp(),
      adjustments: [...(c.adjustments ?? []), { from: c.amountDue, to: due, reason, at: nowISO(), by: currentUserEmail() }],
    });
  };
  if (charge) lower(charge, amount, `Left on ${leaving}`, { days });
  else if (amount > 0) tx.set(doc(db, "rentCharges", chargeId(r.id, month)), { ...newCharge(r, month, amount, "ledger"), days });
  for (const c of later) lower(c, 0, `Left on ${leaving}, before this month`);
}

/** Residents billed monthly whose current stay began on or before the end of `month` and who have no charge yet. */
export async function ledgerPreview(month: string) {
  const residents = (getState().residents ?? []).filter(
    (r) => r.status === "active" && isBilledMonthly(r) && r.current!.startDate <= lastDayOfMonth(month),
  );
  const existing = await chargesForMonth(month);
  const have = new Set(existing.map((c) => c.residentId));
  return { missing: residents.filter((r) => !have.has(r.id)), existing };
}

/** Generate the monthly rent ledger: one charge per active resident, by days in the month they joined. */
export async function generateLedger(month: string) {
  if (!isMonth(month)) throw new Error("Choose a valid month.");
  const { missing } = await ledgerPreview(month);
  if (!missing.length) return 0;
  for (let i = 0; i < missing.length; i += 400) {
    const b = writeBatch(db);
    for (const r of missing.slice(i, i + 400)) {
      // create-only: the security rules refuse to overwrite an existing charge
      b.set(doc(db, "rentCharges", chargeId(r.id, month)), newCharge(r, month, rentForMonth(r, month).amount, "ledger"));
    }
    if (i === 0)
      writeAudit(b, "ledger.generate", "rentLedger", month, `Generated rent ledger for ${monthLabel(month)}: ${missing.length} charge(s)`);
    await b.commit();
  }
  return missing.length;
}

export async function chargesForMonth(month: string): Promise<RentCharge[]> {
  const s = await getDocs(query(collection(db, "rentCharges"), where("month", "==", month)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as RentCharge);
}
export async function chargesInRange(from: string, to: string): Promise<RentCharge[]> {
  const s = await getDocs(query(collection(db, "rentCharges"), where("month", ">=", from), where("month", "<=", to)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as RentCharge);
}
export async function chargesForResident(residentId: string): Promise<RentCharge[]> {
  const s = await getDocs(query(collection(db, "rentCharges"), where("residentId", "==", residentId), orderBy("month", "desc")));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as RentCharge);
}
export async function getCharge(residentId: string, month: string): Promise<RentCharge | null> {
  const s = await getDoc(doc(db, "rentCharges", chargeId(residentId, month)));
  return s.exists() ? ({ id: s.id, ...s.data() } as RentCharge) : null;
}
export async function unpaidCharges(max = 500): Promise<RentCharge[]> {
  const s = await getDocs(query(collection(db, "rentCharges"), where("status", "in", ["due", "partial"]), orderBy("month", "asc"), limit(max)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as RentCharge);
}
export async function monthTotals(month: string) {
  const a = await getAggregateFromServer(query(collection(db, "rentCharges"), where("month", "==", month)), {
    due: sum("amountDue"), paid: sum("amountPaid"),
  });
  return { due: a.data().due ?? 0, paid: a.data().paid ?? 0 };
}
export async function outstandingTotal() {
  const a = await getAggregateFromServer(query(collection(db, "rentCharges"), where("status", "in", ["due", "partial"])), {
    due: sum("amountDue"), paid: sum("amountPaid"),
  });
  return (a.data().due ?? 0) - (a.data().paid ?? 0);
}

/** Correct the rent due for one month (e.g. a negotiated partial-month amount), with reason & audit. */
export async function adjustCharge(id: string, newDue: Paise, reason: string) {
  if (!Number.isInteger(newDue) || newDue < 0) throw new Error("Enter a valid amount.");
  if (!reason.trim()) throw new Error("A reason is required for corrections.");
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "rentCharges", id);
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error("Charge not found.");
    const c = s.data() as RentCharge;
    if (newDue < c.amountPaid) throw new Error(`Rent due cannot be less than the amount already paid (${formatINR(c.amountPaid)}). Void a payment first.`);
    const adj = { from: c.amountDue, to: newDue, reason: reason.trim(), at: nowISO(), by: currentUserEmail() };
    tx.update(ref, { amountDue: newDue, status: chargeStatus(newDue, c.amountPaid), adjustments: [...(c.adjustments ?? []), adj], updatedAt: serverTimestamp() });
    writeAudit(tx, "charge.adjust", "rentCharge", id,
      `${c.residentCode} ${c.residentName} ${monthLabel(c.month)} rent due ${formatINR(c.amountDue)} → ${formatINR(newDue)}: ${reason.trim()}`);
  });
}

export interface PaymentInput {
  residentId: string;
  month: string;
  date: string;
  amount: Paise;
  mode: string;
  reference: string;
  remarks: string;
  /** Used only when no charge exists yet for this month. */
  dueIfMissing?: Paise | null;
}

function validatePayment(p: PaymentInput) {
  if (!isMonth(p.month)) throw new Error("Choose the rent month.");
  if (!isISODate(p.date)) throw new Error("Enter a valid payment date.");
  if (!Number.isInteger(p.amount) || p.amount <= 0) throw new Error("Amount must be greater than zero.");
  if (!p.mode) throw new Error("Choose a payment mode.");
}

/** Shared by rent payments and deposit adjustments; must run after all tx reads are done. */
function applyPayment(
  tx: Transaction, r: Resident & { id: string }, chargeSnap: { exists: boolean; data?: RentCharge }, p: PaymentInput,
  receipt: { seq: number; ref: ReturnType<typeof doc>; receiptNo: string }, source: Payment["source"], linkedDepositTxnId: string | null,
) {
  const cRef = doc(db, "rentCharges", chargeId(r.id, p.month));
  let due: Paise;
  let paid: Paise;
  if (chargeSnap.exists) {
    due = chargeSnap.data!.amountDue;
    paid = chargeSnap.data!.amountPaid;
  } else {
    const d = p.dueIfMissing ?? (isBilledMonthly(r) ? rentForMonth(r, p.month).amount : null);
    if (d === null) throw new Error(`No rent charge exists for ${monthLabel(p.month)}. Enter the rent due for that month.`);
    due = d;
    paid = 0;
  }
  const balance = due - paid;
  if (p.amount > balance)
    throw new Error(`Amount ${formatINR(p.amount)} exceeds the balance for ${monthLabel(p.month)} (${formatINR(balance)}). Record extra money as an advance/deposit instead.`);
  if (chargeSnap.exists) {
    tx.update(cRef, { amountPaid: paid + p.amount, status: chargeStatus(due, paid + p.amount), updatedAt: serverTimestamp() });
  } else {
    tx.set(cRef, { ...newCharge(r, p.month, due, "payment"), amountPaid: p.amount, status: chargeStatus(due, p.amount) });
  }
  const payRef = doc(collection(db, "payments"));
  const pay: Omit<Payment, "id"> = {
    receiptNo: receipt.receiptNo, residentId: r.id, residentName: r.fullName, residentCode: r.code,
    roomNumber: r.current?.roomNumber ?? chargeSnap.data?.roomNumber ?? "", bedCode: r.current?.bedCode ?? chargeSnap.data?.bedCode ?? "",
    month: p.month, date: p.date, amount: p.amount, mode: p.mode, reference: p.reference.trim(), remarks: p.remarks.trim(),
    source, status: "valid", voidReason: "", voidedAt: null, linkedDepositTxnId, edits: [],
    createdAt: serverTimestamp() as never,
  };
  tx.set(payRef, pay);
  tx.set(receipt.ref, { seq: receipt.seq });
  return payRef.id;
}

export async function recordPayment(p: PaymentInput): Promise<string> {
  validatePayment(p);
  let id = "";
  await runTransaction(db, async (tx) => {
    const rs = await tx.get(doc(db, "residents", p.residentId));
    if (!rs.exists()) throw new Error("Resident not found.");
    const r = { id: rs.id, ...(rs.data() as Omit<Resident, "id">) };
    const cs = await tx.get(doc(db, "rentCharges", chargeId(r.id, p.month)));
    const receipt = await nextReceiptNo(tx);
    id = applyPayment(tx, r, { exists: cs.exists(), data: cs.data() as RentCharge }, p, receipt, "manual", null);
    writeAudit(tx, "payment.create", "payment", id,
      `Receipt ${receipt.receiptNo}: ${formatINR(p.amount)} from ${r.code} ${r.fullName} for ${monthLabel(p.month)} (${p.mode})`);
  });
  return id;
}

/** Void a payment (never deleted): reverses its effect on the month's balance and keeps the record. */
export async function voidPayment(paymentId: string, reason: string) {
  if (!reason.trim()) throw new Error("A reason is required to void a payment.");
  let residentId = "";
  await runTransaction(db, async (tx) => {
    const pRef = doc(db, "payments", paymentId);
    const ps = await tx.get(pRef);
    if (!ps.exists()) throw new Error("Payment not found.");
    const p = ps.data() as Payment;
    if (p.status === "void") throw new Error("Payment is already void.");
    residentId = p.residentId;
    const cRef = doc(db, "rentCharges", chargeId(p.residentId, p.month));
    const cs = await tx.get(cRef);
    let dRef = null, ds = null, rRef = null, rs = null;
    if (p.linkedDepositTxnId) {
      dRef = doc(db, "depositTxns", p.linkedDepositTxnId);
      rRef = doc(db, "residents", p.residentId);
      [ds, rs] = await Promise.all([tx.get(dRef), tx.get(rRef)]);
    }
    if (cs.exists()) {
      const c = cs.data() as RentCharge;
      const paid = Math.max(0, c.amountPaid - p.amount);
      tx.update(cRef, { amountPaid: paid, status: chargeStatus(c.amountDue, paid), updatedAt: serverTimestamp() });
    }
    const at = nowISO();
    tx.update(pRef, { status: "void", voidReason: reason.trim(), voidedAt: at });
    if (dRef && ds?.exists() && rRef && rs?.exists() && (ds.data() as DepositTxn).status === "valid") {
      const d = ds.data() as DepositTxn;
      const r = rs.data() as Resident;
      tx.update(dRef, { status: "void", voidReason: `Linked payment ${p.receiptNo} voided: ${reason.trim()}`, voidedAt: at });
      tx.update(rRef, { deposit: reverseDeposit(r.deposit, d.type, d.amount), updatedAt: serverTimestamp() });
    }
    writeAudit(tx, "payment.void", "payment", paymentId,
      `Voided receipt ${p.receiptNo} (${formatINR(p.amount)}, ${p.residentCode} ${p.residentName}, ${monthLabel(p.month)}): ${reason.trim()}`);
  });
  if (residentId) await refreshDocs("residents", [residentId]);
}

/** Correct non-financial payment details; amount/month changes are done by void + re-entry. */
export async function editPayment(paymentId: string, changes: Partial<Pick<Payment, "date" | "mode" | "reference" | "remarks">>) {
  if (changes.date !== undefined && !isISODate(changes.date)) throw new Error("Enter a valid date.");
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "payments", paymentId);
    const s = await tx.get(ref);
    const p = s.data() as Payment;
    if (p.status === "void") throw new Error("Void payments cannot be edited.");
    const diff: Record<string, [unknown, unknown]> = {};
    for (const [k, v] of Object.entries(changes)) {
      const old = (p as unknown as Record<string, unknown>)[k];
      if (old !== v) diff[k] = [old, v];
    }
    if (!Object.keys(diff).length) return;
    const edit = { at: nowISO(), by: currentUserEmail(), changes: diff };
    tx.update(ref, { ...changes, edits: [...(p.edits ?? []), edit] });
    writeAudit(tx, "payment.edit", "payment", paymentId, `Corrected receipt ${p.receiptNo}: ${Object.keys(diff).join(", ")}`, { changes: diff });
  });
}

export async function paymentsInRange(from: string, to: string): Promise<Payment[]> {
  const s = await getDocs(query(collection(db, "payments"), where("date", ">=", from), where("date", "<=", to), orderBy("date", "desc")));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as Payment);
}
export async function paymentsForResident(residentId: string): Promise<Payment[]> {
  const s = await getDocs(query(collection(db, "payments"), where("residentId", "==", residentId), orderBy("date", "desc")));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as Payment);
}
export async function paymentsForMonth(month: string): Promise<Payment[]> {
  const s = await getDocs(query(collection(db, "payments"), where("month", "==", month)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as Payment);
}
export async function getPayment(id: string): Promise<Payment | null> {
  const s = await getDoc(doc(db, "payments", id));
  return s.exists() ? ({ id: s.id, ...s.data() } as Payment) : null;
}

// ───────────────────────────── Deposits / advances (BR-09) ─────────────────────────────

function applyDeposit(dep: Resident["deposit"], type: DepositTxnType, amount: Paise, sign: 1 | -1) {
  const d = { ...dep };
  const key = type as keyof typeof d;
  d[key] = d[key] + sign * amount;
  d.balance = d.opening + d.received - d.adjusted - d.refunded;
  return d;
}
function reverseDeposit(dep: Resident["deposit"], type: DepositTxnType, amount: Paise) {
  return applyDeposit(dep, type, amount, -1);
}

export interface DepositInput {
  residentId: string;
  type: DepositTxnType;
  amount: Paise;
  date: string;
  mode: string;
  reference: string;
  remarks: string;
  /** For "adjusted": also record it as a rent payment against this month. */
  applyToMonth?: string | null;
}

export async function recordDepositTxn(p: DepositInput): Promise<{ id: string; paymentId: string | null }> {
  if (!isISODate(p.date)) throw new Error("Enter a valid date.");
  if (!Number.isInteger(p.amount) || p.amount <= 0) throw new Error("Amount must be greater than zero.");
  if (p.applyToMonth && p.type !== "adjusted") throw new Error("Only adjustments can be applied to rent.");
  const dRef = doc(collection(db, "depositTxns"));
  let paymentId: string | null = null;
  await runTransaction(db, async (tx) => {
    const rRef = doc(db, "residents", p.residentId);
    const rs = await tx.get(rRef);
    if (!rs.exists()) throw new Error("Resident not found.");
    const r = { id: rs.id, ...(rs.data() as Omit<Resident, "id">) };
    let cs = null;
    if (p.applyToMonth) cs = await tx.get(doc(db, "rentCharges", chargeId(r.id, p.applyToMonth)));
    const needsReceipt = p.type === "received" || !!p.applyToMonth;
    const receipt = needsReceipt ? await nextReceiptNo(tx) : null;
    if ((p.type === "adjusted" || p.type === "refunded") && p.amount > r.deposit.balance)
      throw new Error(`Amount exceeds the deposit balance (${formatINR(r.deposit.balance)}).`);
    if (p.applyToMonth && cs && receipt) {
      paymentId = applyPayment(
        tx, r, { exists: cs.exists(), data: cs.data() as RentCharge },
        { residentId: r.id, month: p.applyToMonth, date: p.date, amount: p.amount, mode: "Deposit adjustment", reference: "", remarks: p.remarks },
        receipt, "deposit-adjustment", dRef.id,
      );
    } else if (receipt) {
      tx.set(receipt.ref, { seq: receipt.seq });
    }
    const t: Omit<DepositTxn, "id"> = {
      residentId: r.id, residentName: r.fullName, residentCode: r.code, type: p.type, amount: p.amount, date: p.date,
      mode: p.type === "adjusted" ? "Adjustment" : p.mode, reference: p.reference.trim(), remarks: p.remarks.trim(),
      receiptNo: p.type === "received" && receipt ? receipt.receiptNo : null, status: "valid", voidReason: "", voidedAt: null,
      linkedPaymentId: paymentId, source: "manual", createdAt: serverTimestamp() as never,
    };
    tx.set(dRef, t);
    tx.update(rRef, { deposit: applyDeposit(r.deposit, p.type, p.amount, 1), updatedAt: serverTimestamp() });
    writeAudit(tx, `deposit.${p.type}`, "depositTxn", dRef.id,
      `Deposit ${p.type}: ${formatINR(p.amount)} for ${r.code} ${r.fullName}` + (p.applyToMonth ? ` (applied to ${monthLabel(p.applyToMonth)} rent)` : ""));
  });
  await refreshDocs("residents", [p.residentId]);
  return { id: dRef.id, paymentId };
}

export async function voidDepositTxn(id: string, reason: string) {
  if (!reason.trim()) throw new Error("A reason is required.");
  let residentId = "";
  await runTransaction(db, async (tx) => {
    const dRef = doc(db, "depositTxns", id);
    const ds = await tx.get(dRef);
    if (!ds.exists()) throw new Error("Entry not found.");
    const d = ds.data() as DepositTxn;
    if (d.status === "void") throw new Error("Entry is already void.");
    residentId = d.residentId;
    const rRef = doc(db, "residents", d.residentId);
    const rs = await tx.get(rRef);
    const r = rs.data() as Resident;
    let pRef = null, ps = null, cRef = null, cs = null;
    if (d.linkedPaymentId) {
      pRef = doc(db, "payments", d.linkedPaymentId);
      ps = await tx.get(pRef);
      if (ps.exists()) {
        const p = ps.data() as Payment;
        cRef = doc(db, "rentCharges", chargeId(p.residentId, p.month));
        cs = await tx.get(cRef);
      }
    }
    const next = reverseDeposit(r.deposit, d.type, d.amount);
    if (next.balance < 0) throw new Error("Voiding this entry would make the deposit balance negative. Void the later refunds/adjustments first.");
    const at = nowISO();
    tx.update(dRef, { status: "void", voidReason: reason.trim(), voidedAt: at });
    tx.update(rRef, { deposit: next, updatedAt: serverTimestamp() });
    if (pRef && ps?.exists() && (ps.data() as Payment).status === "valid") {
      const p = ps.data() as Payment;
      tx.update(pRef, { status: "void", voidReason: `Linked deposit adjustment voided: ${reason.trim()}`, voidedAt: at });
      if (cRef && cs?.exists()) {
        const c = cs.data() as RentCharge;
        const paid = Math.max(0, c.amountPaid - p.amount);
        tx.update(cRef, { amountPaid: paid, status: chargeStatus(c.amountDue, paid), updatedAt: serverTimestamp() });
      }
    }
    writeAudit(tx, "deposit.void", "depositTxn", id, `Voided deposit ${d.type} ${formatINR(d.amount)} for ${d.residentCode} ${d.residentName}: ${reason.trim()}`);
  });
  await refreshDocs("residents", [residentId]);
}

export async function depositTxnsForResident(residentId: string): Promise<DepositTxn[]> {
  const s = await getDocs(query(collection(db, "depositTxns"), where("residentId", "==", residentId), orderBy("date", "desc")));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as DepositTxn);
}
export async function depositTxnsInRange(from: string, to: string): Promise<DepositTxn[]> {
  const s = await getDocs(query(collection(db, "depositTxns"), where("date", ">=", from), where("date", "<=", to), orderBy("date", "desc")));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as DepositTxn);
}
export async function getDepositTxn(id: string): Promise<DepositTxn | null> {
  const s = await getDoc(doc(db, "depositTxns", id));
  return s.exists() ? ({ id: s.id, ...s.data() } as DepositTxn) : null;
}

// ───────────────────────────── Audit log ─────────────────────────────
export async function auditPage(after?: QueryDocumentSnapshot | null, size = 50) {
  const base = [orderBy("at", "desc"), limit(size)] as const;
  const q = after
    ? query(collection(db, "auditLogs"), orderBy("at", "desc"), startAfter(after), limit(size))
    : query(collection(db, "auditLogs"), ...base);
  const s = await getDocs(q);
  return { items: s.docs.map((d) => ({ id: d.id, ...d.data() })), last: s.docs[s.docs.length - 1] ?? null, done: s.docs.length < size };
}
