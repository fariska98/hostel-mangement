import { collection, doc, getDocs, orderBy, query, runTransaction, serverTimestamp, where } from "firebase/firestore";
import { db } from "../firebase";
import { writeAudit, nowISO, currentUserEmail } from "../audit";
import { refreshDocs, getState } from "../store";
import type { Allocation, Bed, CurrentStay, Floor, Paise, RentCharge, Resident, Room, StayTerm } from "../types";
import { addDays, isISODate, monthOf } from "../dates";
import { partMonthRent, rentUntil, termEndDate } from "../stays";
import { billLeaving, billStay, chargeId, chargesForResident } from "./rent";
import { formatINR } from "../money";

function stayFor(bed: Bed & { id: string }, allocationId: string, monthlyRent: Paise, startDate: string, term: StayTerm | null): CurrentStay {
  const { rooms, floors } = getState();
  const room = (rooms ?? []).find((r) => r.id === bed.roomId) as Room | undefined;
  const floor = (floors ?? []).find((f) => f.id === bed.floorId) as Floor | undefined;
  return {
    allocationId, bedId: bed.id, roomId: bed.roomId, floorId: bed.floorId, bedCode: bed.code,
    roomNumber: room?.number ?? "", floorName: floor?.name ?? "", monthlyRent, startDate, term,
  };
}

function checkRent(monthlyRent: Paise) {
  if (!Number.isInteger(monthlyRent) || monthlyRent < 0) throw new Error("Enter a valid monthly rent.");
}

function checkTerm(t: { days: number; amount: Paise }) {
  if (!Number.isInteger(t.days) || t.days < 1 || t.days > 365) throw new Error("Number of days must be between 1 and 365.");
  if (!Number.isInteger(t.amount) || t.amount < 0) throw new Error("Enter a valid amount for the stay.");
}

/** Admit a resident into an available bed. Fails if the bed is no longer available (BR-05).
 *  With `term` the stay is for a fixed number of days and is billed once, to the month it starts in. */
export async function admitResident(p: {
  residentId: string; bedId: string; startDate: string; monthlyRent: Paise; term?: { days: number; amount: Paise } | null;
  /** Rent agreed for the month of joining, when it differs from the share by days. */
  firstRent?: Paise | null;
}) {
  if (!isISODate(p.startDate)) throw new Error("Enter a valid admission date.");
  checkRent(p.monthlyRent);
  if (p.term) checkTerm(p.term);
  if (p.firstRent != null) checkRent(p.firstRent);
  const term: StayTerm | null = p.term
    ? { startDate: p.startDate, days: p.term.days, endDate: termEndDate(p.startDate, p.term.days), amount: p.term.amount }
    : null;
  const monthlyRent = term ? 0 : p.monthlyRent;
  const month = monthOf(p.startDate);
  const allocRef = doc(collection(db, "allocations"));
  await runTransaction(db, async (tx) => {
    const bedRef = doc(db, "beds", p.bedId);
    const resRef = doc(db, "residents", p.residentId);
    const [bs, rs] = await Promise.all([tx.get(bedRef), tx.get(resRef)]);
    const cs = await tx.get(doc(db, "rentCharges", chargeId(p.residentId, month)));
    if (!bs.exists()) throw new Error("Bed not found.");
    if (!rs.exists()) throw new Error("Resident not found.");
    const bed = { id: bs.id, ...(bs.data() as Omit<Bed, "id">) };
    const r = rs.data() as Resident;
    if (!bed.active || bed.status !== "available" || bed.residentId)
      throw new Error(`Bed ${bed.code} is no longer available. Choose another bed.`);
    if (r.current) throw new Error(`${r.fullName} already has bed ${r.current.bedCode}. Use Transfer instead.`);
    if (r.status === "archived") throw new Error("Resident is archived. Restore the record before admitting.");
    const stay = stayFor(bed, allocRef.id, monthlyRent, p.startDate, term);
    if (!term && p.firstRent != null) stay.firstRent = { month, amount: p.firstRent };
    // Back in the month they left: that month is billed up to the leaving day, so add the new days (up to a full month).
    const billed = cs.exists() ? (cs.data() as RentCharge) : null;
    let back: Paise = 0;
    if (!term && billed && r.status === "vacated" && r.vacatedDate && monthOf(r.vacatedDate) === month) {
      const share = p.firstRent ?? partMonthRent(p.startDate, monthlyRent)?.amount ?? monthlyRent;
      back = Math.max(0, Math.min(share, monthlyRent - billed.amountDue));
      stay.earlierRent = { month, amount: Math.max(0, billed.amountDue + back - share) };
    }
    const alloc: Omit<Allocation, "id"> = {
      residentId: p.residentId, residentName: r.fullName, residentCode: r.code,
      bedId: bed.id, roomId: bed.roomId, floorId: bed.floorId, bedCode: bed.code,
      roomNumber: stay.roomNumber, floorName: stay.floorName,
      startDate: p.startDate, endDate: null, monthlyRent, term, status: "active",
      startReason: "admission", endReason: null, endNote: "", rentChanges: [],
      createdAt: serverTimestamp() as never,
    };
    tx.set(allocRef, alloc);
    tx.update(bedRef, { status: "occupied", residentId: p.residentId, allocationId: allocRef.id });
    tx.update(resRef, {
      current: stay, status: "active", admissionDate: p.startDate, vacatedDate: null, vacateReason: "",
      // A fixed-day stay already has its move-out date, so it also shows under "Leaving soon".
      ...(term ? { expectedVacateDate: term.endDate } : {}),
      updatedAt: serverTimestamp(),
    });
    if (term) {
      billStay(tx, { ...r, id: rs.id }, stay, billed, month, term.amount, `${term.days}-day stay from ${term.startDate} to ${term.endDate}`);
    } else if (back) billStay(tx, { ...r, id: rs.id }, stay, billed, month, back, `Came back on ${p.startDate}`);
    writeAudit(tx, "allocation.admit", "resident", p.residentId,
      `Admitted ${r.code} ${r.fullName} to bed ${bed.code} from ${p.startDate} ${term ? `for ${term.days} days (until ${term.endDate}) at ${formatINR(term.amount)}` : `at ${formatINR(monthlyRent)}/month`}`,
      { allocationId: allocRef.id, bedId: bed.id });
  });
  await Promise.all([refreshDocs("beds", [p.bedId]), refreshDocs("residents", [p.residentId])]);
  return allocRef.id;
}

/** Move a resident to another bed: closes the current allocation and opens a new one.
 *  With `keepTerm` a fixed-day stay keeps its dates and price; otherwise it becomes monthly. */
export async function transferResident(p: {
  residentId: string; newBedId: string; effectiveDate: string; monthlyRent: Paise; note: string; keepTerm: boolean;
}) {
  if (!isISODate(p.effectiveDate)) throw new Error("Enter a valid transfer date.");
  checkRent(p.monthlyRent);
  const allocRef = doc(collection(db, "allocations"));
  let oldBedId = "";
  await runTransaction(db, async (tx) => {
    const resRef = doc(db, "residents", p.residentId);
    const rs = await tx.get(resRef);
    if (!rs.exists()) throw new Error("Resident not found.");
    const r = rs.data() as Resident;
    if (!r.current) throw new Error("Resident has no current bed. Use Admit instead.");
    if (r.current.bedId === p.newBedId) throw new Error("Resident is already in this bed.");
    if (p.effectiveDate < r.current.startDate)
      throw new Error(`Transfer date cannot be before the current stay started (${r.current.startDate}).`);
    oldBedId = r.current.bedId;
    const oldBedRef = doc(db, "beds", r.current.bedId);
    const newBedRef = doc(db, "beds", p.newBedId);
    const oldAllocRef = doc(db, "allocations", r.current.allocationId);
    const [nb] = await Promise.all([tx.get(newBedRef), tx.get(oldBedRef), tx.get(oldAllocRef)]);
    if (!nb.exists()) throw new Error("New bed not found.");
    const newBed = { id: nb.id, ...(nb.data() as Omit<Bed, "id">) };
    if (!newBed.active || newBed.status !== "available" || newBed.residentId)
      throw new Error(`Bed ${newBed.code} is no longer available.`);

    tx.update(oldAllocRef, { endDate: p.effectiveDate, status: "closed", endReason: "transfer", endNote: p.note.trim() });
    tx.update(oldBedRef, { status: "available", residentId: null, allocationId: null });
    const term = p.keepTerm ? (r.current.term ?? null) : null;
    const monthlyRent = term ? 0 : p.monthlyRent;
    const stay: CurrentStay = {
      ...stayFor(newBed, allocRef.id, monthlyRent, p.effectiveDate, term),
      monthlyFrom: r.current.term && !term ? p.effectiveDate : (r.current.monthlyFrom ?? null),
      firstRent: r.current.firstRent ?? null,
      earlierRent: r.current.earlierRent ?? null,
    };
    const alloc: Omit<Allocation, "id"> = {
      residentId: p.residentId, residentName: r.fullName, residentCode: r.code,
      bedId: newBed.id, roomId: newBed.roomId, floorId: newBed.floorId, bedCode: newBed.code,
      roomNumber: stay.roomNumber, floorName: stay.floorName,
      startDate: p.effectiveDate, endDate: null, monthlyRent, term, status: "active",
      startReason: "transfer", endReason: null, endNote: "", rentChanges: [],
      createdAt: serverTimestamp() as never,
    };
    tx.set(allocRef, alloc);
    tx.update(newBedRef, { status: "occupied", residentId: p.residentId, allocationId: allocRef.id });
    tx.update(resRef, { current: stay, ...(r.current.term && !term ? { expectedVacateDate: null } : {}), updatedAt: serverTimestamp() });
    writeAudit(tx, "allocation.transfer", "resident", p.residentId,
      `Transferred ${r.code} ${r.fullName} from ${r.current.bedCode} to ${newBed.code} on ${p.effectiveDate}` +
      (monthlyRent !== r.current.monthlyRent ? `; rent ${formatINR(r.current.monthlyRent)} → ${formatINR(monthlyRent)}` : ""),
      { fromAllocation: r.current.allocationId, toAllocation: allocRef.id });
  });
  await Promise.all([refreshDocs("beds", [oldBedId, p.newBedId]), refreshDocs("residents", [p.residentId])]);
}

/** Vacate a resident: closes the allocation and releases the bed.
 *  `rent` is what they owe for the month they leave in; null leaves the bills as they are. */
export async function vacateResident(p: { residentId: string; date: string; reason: string; rent: Paise | null }) {
  if (!isISODate(p.date)) throw new Error("Enter a valid vacating date.");
  if (p.rent !== null) checkRent(p.rent);
  const month = monthOf(p.date);
  const laterMonths = p.rent === null ? [] : (await chargesForResident(p.residentId)).filter((c) => c.month > month).map((c) => c.month);
  let bedId = "";
  await runTransaction(db, async (tx) => {
    const resRef = doc(db, "residents", p.residentId);
    const rs = await tx.get(resRef);
    if (!rs.exists()) throw new Error("Resident not found.");
    const r = rs.data() as Resident;
    if (!r.current) throw new Error("Resident has no current bed.");
    if (p.date < r.current.startDate) throw new Error(`Vacating date cannot be before the stay started (${r.current.startDate}).`);
    bedId = r.current.bedId;
    const bedRef = doc(db, "beds", r.current.bedId);
    const allocRef = doc(db, "allocations", r.current.allocationId);
    await Promise.all([tx.get(bedRef), tx.get(allocRef)]);
    const until = p.rent === null ? null : rentUntil(r, p.date);
    if (until) {
      const [charge, ...later] = await Promise.all([month, ...laterMonths].map(async (m) => {
        const s = await tx.get(doc(db, "rentCharges", chargeId(p.residentId, m)));
        return s.exists() ? (s.data() as RentCharge) : null;
      }));
      // The number of days is shown in the ledger only when it explains the whole bill.
      const days = until.earlier || until.days === until.monthDays ? null : until.days;
      billLeaving(tx, { ...r, id: rs.id }, p.date, p.rent!, days, charge, later.filter((c) => c !== null));
    }
    tx.update(allocRef, { endDate: p.date, status: "closed", endReason: "vacate", endNote: p.reason.trim() });
    tx.update(bedRef, { status: "available", residentId: null, allocationId: null });
    tx.update(resRef, {
      current: null, status: "vacated", vacatedDate: p.date, vacateReason: p.reason.trim(),
      expectedVacateDate: null, updatedAt: serverTimestamp(),
    });
    writeAudit(tx, "allocation.vacate", "resident", p.residentId,
      `Vacated ${r.code} ${r.fullName} from bed ${r.current.bedCode} on ${p.date}${p.reason ? ` (${p.reason.trim()})` : ""}${until ? `; rent for ${month}: ${formatINR(p.rent)} for ${until.days} days` : ""}`);
  });
  await Promise.all([refreshDocs("beds", [bedId]), refreshDocs("residents", [p.residentId])]);
}

/** Add days to a fixed-day stay. The extra amount is billed to the month in which the extra days begin. */
export async function extendStay(p: { residentId: string; days: number; amount: Paise }) {
  checkTerm(p);
  let endDate = "";
  await runTransaction(db, async (tx) => {
    const resRef = doc(db, "residents", p.residentId);
    const rs = await tx.get(resRef);
    if (!rs.exists()) throw new Error("Resident not found.");
    const r = { ...(rs.data() as Resident), id: rs.id };
    const old = r.current?.term;
    if (!r.current || !old) throw new Error("This resident is not on a fixed-day stay.");
    const month = monthOf(addDays(old.endDate, 1));
    const cs = await tx.get(doc(db, "rentCharges", chargeId(r.id, month)));
    endDate = addDays(old.endDate, p.days);
    const term: StayTerm = { ...old, days: old.days + p.days, endDate, amount: old.amount + p.amount };
    const stay = { ...r.current, term };
    tx.update(doc(db, "allocations", r.current.allocationId), { term });
    tx.update(resRef, { current: stay, expectedVacateDate: endDate, updatedAt: serverTimestamp() });
    billStay(tx, r, stay, cs.exists() ? (cs.data() as RentCharge) : null, month, p.amount, `Stay extended by ${p.days} days to ${endDate}`);
    writeAudit(tx, "allocation.extend", "resident", r.id,
      `Extended ${r.code} ${r.fullName} by ${p.days} days: ${old.endDate} → ${endDate}, ${formatINR(p.amount)}`);
  });
  await refreshDocs("residents", [p.residentId]);
  return endDate;
}

/** Change monthly rent for future billing periods (ledgers not yet generated). */
export async function changeRent(p: { residentId: string; newRent: Paise; effectiveMonth: string }) {
  checkRent(p.newRent);
  await runTransaction(db, async (tx) => {
    const resRef = doc(db, "residents", p.residentId);
    const rs = await tx.get(resRef);
    const r = rs.data() as Resident;
    if (!r.current) throw new Error("Resident has no active stay.");
    if (r.current.term) throw new Error("This is a fixed-day stay. Extend it instead of changing a monthly rent.");
    const allocRef = doc(db, "allocations", r.current.allocationId);
    const as = await tx.get(allocRef);
    const a = as.data() as Allocation;
    const change = { effectiveMonth: p.effectiveMonth, from: r.current.monthlyRent, to: p.newRent, at: nowISO(), by: currentUserEmail() };
    tx.update(allocRef, { monthlyRent: p.newRent, rentChanges: [...(a.rentChanges ?? []), change] });
    tx.update(resRef, { "current.monthlyRent": p.newRent, updatedAt: serverTimestamp() });
    writeAudit(tx, "rent.change", "resident", p.residentId,
      `Rent for ${r.code} ${r.fullName} changed ${formatINR(change.from)} → ${formatINR(p.newRent)} from ${p.effectiveMonth}`);
  });
  await refreshDocs("residents", [p.residentId]);
}

export async function setExpectedVacate(residentId: string, date: string | null) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "residents", residentId);
    const s = await tx.get(ref);
    const r = s.data() as Resident;
    tx.update(ref, { expectedVacateDate: date, updatedAt: serverTimestamp() });
    writeAudit(tx, "resident.notice", "resident", residentId,
      date ? `${r.code} ${r.fullName}: expected move-out ${date}` : `${r.code} ${r.fullName}: move-out notice cleared`);
  });
  await refreshDocs("residents", [residentId]);
}

export async function allocationsForResident(residentId: string): Promise<Allocation[]> {
  const s = await getDocs(query(collection(db, "allocations"), where("residentId", "==", residentId), orderBy("startDate", "desc")));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as Allocation);
}

/** Allocations that started or ended within [from, to] — for movement history reports. */
export async function allocationsInRange(from: string, to: string): Promise<Allocation[]> {
  const col = collection(db, "allocations");
  const [a, b] = await Promise.all([
    getDocs(query(col, where("startDate", ">=", from), where("startDate", "<=", to))),
    getDocs(query(col, where("endDate", ">=", from), where("endDate", "<=", to))),
  ]);
  const map = new Map<string, Allocation>();
  for (const d of [...a.docs, ...b.docs]) map.set(d.id, { id: d.id, ...d.data() } as Allocation);
  return [...map.values()];
}

/** The stay each person left from, by resident id (the latest one if they left more than once). */
export async function lastStays(): Promise<Map<string, Allocation>> {
  const s = await getDocs(query(collection(db, "allocations"), where("endReason", "==", "vacate")));
  const map = new Map<string, Allocation>();
  for (const d of s.docs) {
    const a = { id: d.id, ...d.data() } as Allocation;
    const seen = map.get(a.residentId);
    if (!seen || (a.endDate ?? "") > (seen.endDate ?? "")) map.set(a.residentId, a);
  }
  return map;
}

export const monthOfDate = monthOf;
