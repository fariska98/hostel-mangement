import { collection, doc, runTransaction, serverTimestamp, writeBatch, arrayUnion, getDoc } from "firebase/firestore";
import { db } from "../firebase";
import { writeAudit, nowISO, currentUserEmail } from "../audit";
import { refreshDocs, getState } from "../store";
import type { Resident, ResidentStatus } from "../types";
import { normalizePhone } from "../utils-extra";
import { isISODate } from "../dates";

export type ResidentInput = Pick<
  Resident,
  | "fullName" | "phone" | "altPhone" | "type" | "occupation" | "address" | "emergencyName" | "emergencyPhone"
  | "emergencyRelation" | "idType" | "idNumber" | "admissionDate" | "notes" | "expectedVacateDate"
>;

export const EMPTY_DEPOSIT = { opening: 0, received: 0, adjusted: 0, refunded: 0, balance: 0 };

export function validateResident(r: ResidentInput, excludeId?: string): string[] {
  const errs: string[] = [];
  if (!r.fullName.trim()) errs.push("Full name is required.");
  const phone = normalizePhone(r.phone);
  if (!phone) errs.push("Phone number is required.");
  else if (phone.length < 10) errs.push("Phone number must have at least 10 digits.");
  if (r.altPhone && normalizePhone(r.altPhone).length < 10) errs.push("Alternate contact must have at least 10 digits.");
  if (r.emergencyPhone && normalizePhone(r.emergencyPhone).length < 10) errs.push("Emergency phone must have at least 10 digits.");
  if (r.admissionDate && !isISODate(r.admissionDate)) errs.push("Admission date is invalid.");
  if (r.expectedVacateDate && !isISODate(r.expectedVacateDate)) errs.push("Expected move-out date is invalid.");
  const dup = (getState().residents ?? []).find(
    (x) => x.id !== excludeId && x.status !== "archived" && normalizePhone(x.phone) === phone,
  );
  if (phone && dup) errs.push(`Phone ${phone} is already used by ${dup.fullName} (${dup.code}).`);
  return errs;
}

function clean(r: ResidentInput) {
  return {
    fullName: r.fullName.trim(),
    nameLower: r.fullName.trim().toLowerCase(),
    phone: normalizePhone(r.phone),
    altPhone: normalizePhone(r.altPhone),
    type: r.type,
    occupation: r.occupation.trim(),
    address: r.address.trim(),
    emergencyName: r.emergencyName.trim(),
    emergencyPhone: normalizePhone(r.emergencyPhone),
    emergencyRelation: r.emergencyRelation.trim(),
    idType: r.idType,
    idNumber: r.idNumber.trim(),
    admissionDate: r.admissionDate,
    notes: r.notes.trim(),
    expectedVacateDate: r.expectedVacateDate || null,
  };
}

export function nextCode(seq: number) {
  return "R" + String(seq).padStart(4, "0");
}

export async function createResident(r: ResidentInput): Promise<string> {
  const errs = validateResident(r);
  if (errs.length) throw new Error(errs.join(" "));
  const ref = doc(collection(db, "residents"));
  await runTransaction(db, async (tx) => {
    const cRef = doc(db, "counters", "residents");
    const c = await tx.get(cRef);
    const seq = (c.exists() ? (c.data().seq as number) : 0) + 1;
    tx.set(cRef, { seq });
    const data: Omit<Resident, "id"> = {
      ...clean(r),
      code: nextCode(seq),
      status: "active",
      vacatedDate: null,
      vacateReason: "",
      photoPath: null,
      documents: [],
      current: null,
      deposit: { ...EMPTY_DEPOSIT },
      needsReview: false,
      reviewNotes: [],
      createdAt: serverTimestamp() as never,
      updatedAt: serverTimestamp() as never,
    };
    tx.set(ref, data);
    writeAudit(tx, "resident.create", "resident", ref.id, `Created resident ${data.code} ${data.fullName}`);
  });
  await refreshDocs("residents", [ref.id]);
  return ref.id;
}

export async function updateResident(id: string, r: ResidentInput) {
  const errs = validateResident(r, id);
  if (errs.length) throw new Error(errs.join(" "));
  const before = (getState().residents ?? []).find((x) => x.id === id);
  const data = clean(r);
  const changes: Record<string, [unknown, unknown]> = {};
  if (before) for (const [k, v] of Object.entries(data)) {
    const old = (before as unknown as Record<string, unknown>)[k];
    if (k !== "nameLower" && (old ?? "") !== (v ?? "")) changes[k] = [old ?? null, v];
  }
  const b = writeBatch(db);
  b.update(doc(db, "residents", id), { ...data, updatedAt: serverTimestamp() });
  // keep denormalised name on the active allocation in sync
  if (before?.current && before.fullName !== data.fullName)
    b.update(doc(db, "allocations", before.current.allocationId), { residentName: data.fullName });
  writeAudit(b, "resident.update", "resident", id, `Updated resident ${before?.code ?? id} ${data.fullName}`, { changes });
  await b.commit();
  await refreshDocs("residents", [id]);
}

/** Archive / unarchive. Active residents (with a bed) must be vacated first. */
export async function setResidentStatus(id: string, status: Exclude<ResidentStatus, "active">) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "residents", id);
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error("Resident not found.");
    const r = s.data() as Resident;
    if (r.current) throw new Error("Resident still has a bed. Vacate the resident first.");
    tx.update(ref, { status, updatedAt: serverTimestamp() });
    writeAudit(tx, "resident.status", "resident", id, `${r.code} ${r.fullName}: status ${r.status} → ${status}`);
  });
  await refreshDocs("residents", [id]);
}

/** The note shown in the rent ledger, for example who pays the rent and their phone number. */
export async function setResidentNotes(id: string, notes: string) {
  const r = (getState().residents ?? []).find((x) => x.id === id);
  const b = writeBatch(db);
  b.update(doc(db, "residents", id), { notes: notes.trim(), updatedAt: serverTimestamp() });
  writeAudit(b, "resident.notes", "resident", id, `${notes.trim() ? "Updated" : "Removed"} note for ${r?.code ?? id} ${r?.fullName ?? ""}`,
    { changes: { notes: [r?.notes ?? null, notes.trim()] } });
  await b.commit();
  await refreshDocs("residents", [id]);
}

export async function markReviewed(id: string) {
  const b = writeBatch(db);
  b.update(doc(db, "residents", id), { needsReview: false, updatedAt: serverTimestamp() });
  writeAudit(b, "resident.reviewed", "resident", id, "Import review flags cleared");
  await b.commit();
  await refreshDocs("residents", [id]);
}

export async function setResidentPhoto(id: string, path: string | null) {
  const b = writeBatch(db);
  b.update(doc(db, "residents", id), { photoPath: path, updatedAt: serverTimestamp() });
  writeAudit(b, "resident.photo", "resident", id, path ? "Photo uploaded" : "Photo removed");
  await b.commit();
  await refreshDocs("residents", [id]);
}

export async function addResidentDocument(id: string, d: { id: string; name: string; path: string; contentType: string; size: number }) {
  const b = writeBatch(db);
  b.update(doc(db, "residents", id), { documents: arrayUnion({ ...d, uploadedAt: nowISO() }), updatedAt: serverTimestamp() });
  writeAudit(b, "resident.document.add", "resident", id, `Uploaded document "${d.name}"`);
  await b.commit();
  await refreshDocs("residents", [id]);
}

export async function removeResidentDocument(id: string, docId: string) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "residents", id);
    const s = await tx.get(ref);
    const r = s.data() as Resident;
    const d = r.documents.find((x) => x.id === docId);
    tx.update(ref, { documents: r.documents.filter((x) => x.id !== docId), updatedAt: serverTimestamp() });
    writeAudit(tx, "resident.document.remove", "resident", id, `Removed document "${d?.name ?? docId}"`, { by: currentUserEmail() });
  });
  await refreshDocs("residents", [id]);
}

export async function getResident(id: string): Promise<Resident | null> {
  const cached = (getState().residents ?? []).find((r) => r.id === id);
  if (cached) return cached;
  const s = await getDoc(doc(db, "residents", id));
  return s.exists() ? ({ id: s.id, ...s.data() } as Resident) : null;
}
