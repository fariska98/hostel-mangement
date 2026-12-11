import { collection, doc, getDocs, orderBy, query, runTransaction, serverTimestamp, where } from "firebase/firestore";
import { db } from "../firebase";
import { writeAudit, nowISO, currentUserEmail } from "../audit";
import { refreshDocs, getState } from "../store";
import type { Allocation, Bed, CurrentStay, Floor, Paise, Resident, Room } from "../types";
import { isISODate, monthOf } from "../dates";
import { formatINR } from "../money";

function stayFor(bed: Bed & { id: string }, allocationId: string, monthlyRent: Paise, startDate: string): CurrentStay {
  const { rooms, floors } = getState();
  const room = (rooms ?? []).find((r) => r.id === bed.roomId) as Room | undefined;
  const floor = (floors ?? []).find((f) => f.id === bed.floorId) as Floor | undefined;
  return {
    allocationId, bedId: bed.id, roomId: bed.roomId, floorId: bed.floorId, bedCode: bed.code,
    roomNumber: room?.number ?? "", floorName: floor?.name ?? "", monthlyRent, startDate,
  };
}

function checkRent(monthlyRent: Paise) {
  if (!Number.isInteger(monthlyRent) || monthlyRent < 0) throw new Error("Enter a valid monthly rent.");
}

/** Admit a resident into an available bed. Fails if the bed is no longer available (BR-05). */
export async function admitResident(p: { residentId: string; bedId: string; startDate: string; monthlyRent: Paise }) {
  if (!isISODate(p.startDate)) throw new Error("Enter a valid admission date.");
  checkRent(p.monthlyRent);
  const allocRef = doc(collection(db, "allocations"));
  await runTransaction(db, async (tx) => {
    const bedRef = doc(db, "beds", p.bedId);
    const resRef = doc(db, "residents", p.residentId);
    const [bs, rs] = await Promise.all([tx.get(bedRef), tx.get(resRef)]);
    if (!bs.exists()) throw new Error("Bed not found.");
    if (!rs.exists()) throw new Error("Resident not found.");
    const bed = { id: bs.id, ...(bs.data() as Omit<Bed, "id">) };
    const r = rs.data() as Resident;
    if (!bed.active || bed.status !== "available" || bed.residentId)
      throw new Error(`Bed ${bed.code} is no longer available. Choose another bed.`);
    if (r.current) throw new Error(`${r.fullName} already has bed ${r.current.bedCode}. Use Transfer instead.`);
    if (r.status === "archived") throw new Error("Resident is archived. Restore the record before admitting.");
    const stay = stayFor(bed, allocRef.id, p.monthlyRent, p.startDate);
    const alloc: Omit<Allocation, "id"> = {
      residentId: p.residentId, residentName: r.fullName, residentCode: r.code,
      bedId: bed.id, roomId: bed.roomId, floorId: bed.floorId, bedCode: bed.code,
      roomNumber: stay.roomNumber, floorName: stay.floorName,
      startDate: p.startDate, endDate: null, monthlyRent: p.monthlyRent, status: "active",
      startReason: "admission", endReason: null, endNote: "", rentChanges: [],
      createdAt: serverTimestamp() as never,
    };
    tx.set(allocRef, alloc);
    tx.update(bedRef, { status: "occupied", residentId: p.residentId, allocationId: allocRef.id });
    tx.update(resRef, {
      current: stay, status: "active", admissionDate: p.startDate, vacatedDate: null, vacateReason: "",
      updatedAt: serverTimestamp(),
    });
    writeAudit(tx, "allocation.admit", "resident", p.residentId,
      `Admitted ${r.code} ${r.fullName} to bed ${bed.code} from ${p.startDate} at ${formatINR(p.monthlyRent)}/month`,
      { allocationId: allocRef.id, bedId: bed.id });
  });
  await Promise.all([refreshDocs("beds", [p.bedId]), refreshDocs("residents", [p.residentId])]);
  return allocRef.id;
}

/** Move a resident to another bed: closes the current allocation and opens a new one. */
export async function transferResident(p: { residentId: string; newBedId: string; effectiveDate: string; monthlyRent: Paise; note: string }) {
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
    const stay = stayFor(newBed, allocRef.id, p.monthlyRent, p.effectiveDate);
    const alloc: Omit<Allocation, "id"> = {
      residentId: p.residentId, residentName: r.fullName, residentCode: r.code,
      bedId: newBed.id, roomId: newBed.roomId, floorId: newBed.floorId, bedCode: newBed.code,
      roomNumber: stay.roomNumber, floorName: stay.floorName,
      startDate: p.effectiveDate, endDate: null, monthlyRent: p.monthlyRent, status: "active",
      startReason: "transfer", endReason: null, endNote: "", rentChanges: [],
      createdAt: serverTimestamp() as never,
    };
    tx.set(allocRef, alloc);
    tx.update(newBedRef, { status: "occupied", residentId: p.residentId, allocationId: allocRef.id });
    tx.update(resRef, { current: stay, updatedAt: serverTimestamp() });
    writeAudit(tx, "allocation.transfer", "resident", p.residentId,
      `Transferred ${r.code} ${r.fullName} from ${r.current.bedCode} to ${newBed.code} on ${p.effectiveDate}` +
      (p.monthlyRent !== r.current.monthlyRent ? `; rent ${formatINR(r.current.monthlyRent)} → ${formatINR(p.monthlyRent)}` : ""),
      { fromAllocation: r.current.allocationId, toAllocation: allocRef.id });
  });
  await Promise.all([refreshDocs("beds", [oldBedId, p.newBedId]), refreshDocs("residents", [p.residentId])]);
}

/** Vacate a resident: closes the allocation and releases the bed. */
export async function vacateResident(p: { residentId: string; date: string; reason: string }) {
  if (!isISODate(p.date)) throw new Error("Enter a valid vacating date.");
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
    tx.update(allocRef, { endDate: p.date, status: "closed", endReason: "vacate", endNote: p.reason.trim() });
    tx.update(bedRef, { status: "available", residentId: null, allocationId: null });
    tx.update(resRef, {
      current: null, status: "vacated", vacatedDate: p.date, vacateReason: p.reason.trim(),
      expectedVacateDate: null, updatedAt: serverTimestamp(),
    });
    writeAudit(tx, "allocation.vacate", "resident", p.residentId,
      `Vacated ${r.code} ${r.fullName} from bed ${r.current.bedCode} on ${p.date}${p.reason ? ` (${p.reason.trim()})` : ""}`);
  });
  await Promise.all([refreshDocs("beds", [bedId]), refreshDocs("residents", [p.residentId])]);
}

/** Change monthly rent for future billing periods (ledgers not yet generated). */
export async function changeRent(p: { residentId: string; newRent: Paise; effectiveMonth: string }) {
  checkRent(p.newRent);
  await runTransaction(db, async (tx) => {
    const resRef = doc(db, "residents", p.residentId);
    const rs = await tx.get(resRef);
    const r = rs.data() as Resident;
    if (!r.current) throw new Error("Resident has no active stay.");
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

export const monthOfDate = monthOf;
