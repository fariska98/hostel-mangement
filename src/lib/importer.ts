// Excel → Firestore migration (FRD §6). Parsing and validation are pure functions so the admin can
// review every row (with flags) before anything is written. Original cell values are preserved on
// each imported resident (importRaw) and every batch stores a reconciliation summary.
import * as XLSX from "xlsx";
import { collection, doc, getDoc, runTransaction, serverTimestamp, writeBatch, type WriteBatch } from "firebase/firestore";
import { db } from "./firebase";
import { currentUserEmail, writeAudit } from "./audit";
import { getState, reloadAll } from "./store";
import type { Allocation, Bed, DepositTxn, Floor, Paise, Payment, RentCharge, Resident, Room } from "./types";
import { parseFlexibleDate, parseFlexibleMonth, todayISO, monthLabel } from "./dates";
import { toPaise, sumPaise } from "./money";
import { bedLabelFor, normalizePhone, naturalCompare } from "./utils-extra";
import { chargeId, chargeStatus } from "./services/rent";
import { EMPTY_DEPOSIT, nextCode } from "./services/residents";

export type Cell = string | number | boolean | Date | null;
export interface SheetData {
  name: string;
  headers: string[];
  rows: Record<string, Cell>[];
}

export function readWorkbook(buf: ArrayBuffer): SheetData[] {
  const wb = XLSX.read(buf, { cellDates: true });
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const aoa = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    // header row = first row with at least 2 non-empty cells
    const hIdx = aoa.findIndex((r) => r.filter((c) => c !== null && String(c).trim() !== "").length >= 2);
    if (hIdx < 0) return { name, headers: [], rows: [] };
    const seen = new Map<string, number>();
    const width = Math.max(...aoa.slice(hIdx).map((r) => r.length));
    const headers = Array.from({ length: width }, (_, i) => {
      const h = aoa[hIdx][i] ?? null;
      let k = h === null || String(h).trim() === "" ? `Column ${i + 1}` : h instanceof Date ? monthHeader(h) : String(h).trim();
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      if (n) k = `${k} (${n + 1})`;
      return k;
    });
    const rows = aoa
      .slice(hIdx + 1)
      .filter((r) => r.some((c) => c !== null && String(c).trim() !== ""))
      .map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? null])));
    return { name, headers, rows };
  });
}

function monthHeader(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const str = (v: Cell | undefined) =>
  v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim();

// ─────────────────────────────── field definitions ───────────────────────────────
export interface FieldDef {
  key: string;
  label: string;
  required?: boolean;
  hints: string[];
}

export const RESIDENT_FIELDS: FieldDef[] = [
  { key: "legacyId", label: "Old resident ID", hints: ["resident id", "id", "reg no", "admission no", "roll no"] },
  { key: "fullName", label: "Full name", required: true, hints: ["full name", "resident name", "student name", "name"] },
  { key: "phone", label: "Phone", hints: ["phone", "mobile", "phone no", "mobile no", "contact no", "contact", "whatsapp"] },
  { key: "altPhone", label: "Alternate contact", hints: ["alternate", "alt phone", "alt mobile", "parent phone", "father"] },
  { key: "type", label: "Resident type", hints: ["resident type", "type", "category"] },
  { key: "occupation", label: "Occupation / institution", hints: ["occupation", "institution", "college", "company", "course", "work"] },
  { key: "address", label: "Address", hints: ["address", "permanent address", "native", "place"] },
  { key: "emergencyName", label: "Emergency contact name", hints: ["emergency contact", "emergency name", "guardian name", "guardian"] },
  { key: "emergencyPhone", label: "Emergency contact phone", hints: ["emergency phone", "emergency no", "guardian no", "guardian mobile", "guardian phone"] },
  { key: "idType", label: "ID type", hints: ["id type", "id proof", "proof type"] },
  { key: "idNumber", label: "ID number", hints: ["id number", "aadhaar", "aadhar", "id no", "proof no"] },
  { key: "admissionDate", label: "Admission date", hints: ["admission date", "date of joining", "joining date", "doj", "join date", "check in", "admission", "joining", "joined", "date joined", "admitted", "admitted on", "start date", "staying from", "check-in"] },
  { key: "status", label: "Status (active/vacated)", hints: ["status", "staying", "active"] },
  { key: "vacatedDate", label: "Vacated date", hints: ["vacated date", "vacating date", "date of leaving", "left on", "check out", "vacated", "leaving", "date left", "end date", "check-out"] },
  { key: "floor", label: "Floor", hints: ["floor"] },
  { key: "room", label: "Room", hints: ["room no", "room number", "room"] },
  { key: "bed", label: "Bed", hints: ["bed no", "bed number", "bed", "cot"] },
  { key: "monthlyRent", label: "Monthly rent", hints: ["monthly rent", "rent", "monthly fee", "fee"] },
  { key: "deposit", label: "Deposit / advance balance", hints: ["deposit", "advance", "caution", "security deposit"] },
  { key: "notes", label: "Notes / remarks", hints: ["notes", "remarks", "remark", "comments"] },
];

export const PAYMENT_FIELDS: FieldDef[] = [
  { key: "residentKey", label: "Resident (ID / phone / name)", required: true, hints: ["resident id", "resident", "name", "phone", "mobile", "id"] },
  { key: "month", label: "Rent month", required: true, hints: ["rent month", "month", "for month", "period"] },
  { key: "amount", label: "Amount paid", required: true, hints: ["amount paid", "paid", "amount", "received"] },
  { key: "rentDue", label: "Rent due (optional)", hints: ["rent due", "due", "monthly rent", "rent"] },
  { key: "date", label: "Payment date", hints: ["payment date", "paid on", "received on", "date"] },
  { key: "mode", label: "Payment mode", hints: ["payment mode", "mode", "method"] },
  { key: "reference", label: "Reference / txn no", hints: ["reference", "ref", "txn", "transaction", "utr", "cheque"] },
  { key: "receiptNo", label: "Old receipt no", hints: ["receipt no", "receipt", "bill no", "voucher"] },
  { key: "remarks", label: "Remarks", hints: ["remarks", "notes", "remark"] },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function autoMap(fields: FieldDef[], headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  const used = new Set<string>();
  for (const pass of ["exact", "contains"] as const) {
    for (const f of fields) {
      if (map[f.key]) continue;
      for (const hint of f.hints) {
        const h = headers.find((h) => {
          if (used.has(h)) return false;
          const n = norm(h);
          return pass === "exact" ? n === norm(hint) : norm(hint).length >= 3 && n.includes(norm(hint));
        });
        if (h) {
          map[f.key] = h;
          used.add(h);
          break;
        }
      }
    }
  }
  return map;
}

// ─────────────────────────────── residents ───────────────────────────────
export interface ResidentRow {
  rowNo: number;
  raw: Record<string, string>;
  legacyId: string;
  fullName: string;
  phone: string;
  altPhone: string;
  type: string;
  occupation: string;
  address: string;
  emergencyName: string;
  emergencyPhone: string;
  idType: string;
  idNumber: string;
  admissionDate: string | null;
  status: "active" | "vacated";
  vacatedDate: string | null;
  floor: string;
  room: string;
  bed: string;
  monthlyRent: Paise | null;
  deposit: Paise | null;
  notes: string;
  issues: string[]; // warnings – imported only if "import flagged rows" is on, and marked for review
  errors: string[]; // blocking – row is skipped
  duplicateOf: string | null; // existing resident code
}

function parseStatus(v: string, vacatedDate: string | null): "active" | "vacated" {
  const s = v.toLowerCase().trim();
  if (vacatedDate) return "vacated";
  if (s && /vacat|left|leav|exit|inactive|^no$|closed|checked out|^out$/.test(s)) return "vacated";
  return "active";
}

function matchType(v: string, types: string[]): string {
  if (!v) return "";
  const hit =
    types.find((t) => t.toLowerCase() === v.toLowerCase()) ??
    types.find((t) => v.toLowerCase().startsWith(t.toLowerCase().slice(0, 4)));
  return hit ?? v;
}

export function parseResidentRows(sheet: SheetData, map: Record<string, string>): ResidentRow[] {
  const { residents, settings } = getState();
  const existingByPhone = new Map((residents ?? []).filter((r) => r.phone).map((r) => [normalizePhone(r.phone), r]));
  const existingByLegacy = new Map((residents ?? []).filter((r) => r.legacyId).map((r) => [r.legacyId!, r]));
  const get = (row: Record<string, Cell>, k: string) => (map[k] ? row[map[k]] : null);
  const out: ResidentRow[] = sheet.rows.map((row, i) => {
    const issues: string[] = [];
    const errors: string[] = [];
    const raw = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, str(v)]));
    const fullName = str(get(row, "fullName")).replace(/\s+/g, " ");
    if (!fullName) errors.push("Name is missing");
    const phone = normalizePhone(str(get(row, "phone")));
    if (!phone) issues.push("Phone missing");
    else if (phone.length !== 10) issues.push(`Phone "${str(get(row, "phone"))}" is not 10 digits`);
    const admRaw = get(row, "admissionDate");
    const admissionDate = parseFlexibleDate(admRaw);
    if (str(admRaw) && !admissionDate) issues.push(`Admission date "${str(admRaw)}" not recognised`);
    if (!str(admRaw)) issues.push("Admission date missing");
    const vacRaw = get(row, "vacatedDate");
    const vacatedDate = parseFlexibleDate(vacRaw);
    if (str(vacRaw) && !vacatedDate) issues.push(`Vacated date "${str(vacRaw)}" not recognised`);
    const status = parseStatus(str(get(row, "status")), vacatedDate);
    const rentRaw = get(row, "monthlyRent");
    const monthlyRent = str(rentRaw) ? toPaise(rentRaw) : null;
    if (str(rentRaw) && monthlyRent === null) issues.push(`Rent "${str(rentRaw)}" is not a number`);
    const depRaw = get(row, "deposit");
    const deposit = str(depRaw) ? toPaise(depRaw) : null;
    if (str(depRaw) && deposit === null) issues.push(`Deposit "${str(depRaw)}" is not a number`);
    if (deposit !== null && deposit < 0) issues.push("Deposit is negative");
    const room = str(get(row, "room")).replace(/^room\s*/i, "");
    if (status === "active" && !room) issues.push("Active resident without room");
    if (status === "active" && room && monthlyRent === null) issues.push("Monthly rent missing");
    const legacyId = str(get(row, "legacyId"));
    const dup = (phone && existingByPhone.get(phone)) || (legacyId && existingByLegacy.get(legacyId)) || null;
    return {
      rowNo: i + 2,
      raw,
      legacyId,
      fullName,
      phone,
      altPhone: normalizePhone(str(get(row, "altPhone"))),
      type: matchType(str(get(row, "type")), settings?.residentTypes ?? []),
      occupation: str(get(row, "occupation")),
      address: str(get(row, "address")),
      emergencyName: str(get(row, "emergencyName")),
      emergencyPhone: normalizePhone(str(get(row, "emergencyPhone"))),
      idType: str(get(row, "idType")),
      idNumber: str(get(row, "idNumber")),
      admissionDate,
      status,
      vacatedDate,
      floor: str(get(row, "floor")),
      room,
      bed: str(get(row, "bed")),
      monthlyRent,
      deposit,
      notes: str(get(row, "notes")),
      issues,
      errors,
      duplicateOf: dup ? dup.code : null,
    };
  });
  // duplicates within the file
  const byPhone = new Map<string, number[]>();
  const byName = new Map<string, number[]>();
  out.forEach((r, i) => {
    if (r.errors.length) return;
    if (r.phone) byPhone.set(r.phone, [...(byPhone.get(r.phone) ?? []), i]);
    const n = r.fullName.toLowerCase();
    byName.set(n, [...(byName.get(n) ?? []), i]);
  });
  for (const idx of byPhone.values())
    if (idx.length > 1)
      idx.forEach((i) => out[i].issues.push(`Same phone as row ${idx.filter((j) => j !== i).map((j) => out[j].rowNo).join(", ")}`));
  for (const idx of byName.values())
    if (idx.length > 1)
      idx.forEach((i) => out[i].issues.push(`Same name as row ${idx.filter((j) => j !== i).map((j) => out[j].rowNo).join(", ")}`));
  // bed conflicts among active rows
  const bedKey = new Map<string, number[]>();
  out.forEach((r, i) => {
    if (r.errors.length || r.status !== "active" || !r.room || !r.bed) return;
    const k = `${r.room.toLowerCase()}|${bedLabelFromCell(r.bed, r.room).toLowerCase()}`;
    bedKey.set(k, [...(bedKey.get(k) ?? []), i]);
  });
  for (const idx of bedKey.values())
    if (idx.length > 1)
      idx.slice(1).forEach((i) => out[i].issues.push(`Bed also listed for row ${out[idx[0]].rowNo} – another free bed in the room will be used`));
  return out;
}

export interface ResidentImportOptions {
  skipDuplicates: boolean; // skip rows matching an existing resident (by phone / old ID)
  importFlagged: boolean; // import rows with warnings (marked "needs review")
  autoCreateRooms: boolean;
  defaultFloorName: string;
}

function guessCategory(capacity: number, categories: string[]) {
  const pick = (k: string) => categories.find((c) => c.toLowerCase().startsWith(k)) ?? categories[0] ?? "Dormitory";
  if (capacity === 2) return pick("2");
  if (capacity === 3) return pick("3");
  if (capacity >= 4) return pick("dorm");
  return categories[0] ?? "Dormitory";
}

/** Which rows will be imported and which rooms/beds are needed – computed without writing. */
export function planResidentImport(rows: ResidentRow[], opts: ResidentImportOptions) {
  const state = getState();
  const rooms = state.rooms ?? [];
  const beds = state.beds ?? [];
  const selected = rows.filter(
    (r) => !r.errors.length && !(opts.skipDuplicates && r.duplicateOf) && (opts.importFlagged || !r.issues.length),
  );
  const skipped = rows.filter((r) => !selected.includes(r));
  const missingRooms = new Map<string, { number: string; floor: string; needed: number; labels: Set<string> }>();
  const roomUse = new Map<string, number>();
  for (const r of selected) {
    if (!r.room) continue;
    const key = r.room.toLowerCase();
    if (r.status === "active") roomUse.set(key, (roomUse.get(key) ?? 0) + 1);
    if (rooms.some((x) => x.number.toLowerCase() === key)) continue;
    const m = missingRooms.get(key) ?? { number: r.room, floor: r.floor || opts.defaultFloorName, needed: 0, labels: new Set<string>() };
    if (r.status === "active") m.needed++;
    if (r.bed) m.labels.add(r.bed);
    missingRooms.set(key, m);
  }
  const capacityShort: string[] = [];
  for (const [key, used] of roomUse) {
    const room = rooms.find((x) => x.number.toLowerCase() === key);
    if (!room) continue;
    const free = beds.filter((b) => b.roomId === room.id && b.active && b.status === "available").length;
    if (used > free) capacityShort.push(`Room ${room.number}: ${used} active resident(s) but only ${free} free bed(s)`);
  }
  return { selected, skipped, missingRooms: [...missingRooms.values()], capacityShort };
}

export function bedLabelFromCell(bed: string, roomNumber: string): string {
  let s = bed.trim();
  if (s.toLowerCase().startsWith(roomNumber.toLowerCase() + "-")) s = s.slice(roomNumber.length + 1);
  s = s.replace(/^bed\s*/i, "").trim();
  if (/^\d+$/.test(s)) return bedLabelFor(Math.max(0, parseInt(s, 10) - 1)); // 1 -> A
  return s.toUpperCase();
}

async function reserveCodes(n: number): Promise<number> {
  let start = 0;
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "counters", "residents");
    const s = await tx.get(ref);
    const seq = s.exists() ? (s.data().seq as number) : 0;
    start = seq + 1;
    tx.set(ref, { seq: seq + n });
  });
  return start;
}

/** Splits a long import into Firestore batches (max 500 writes each). */
class BatchWriter {
  private b: WriteBatch = writeBatch(db);
  private n = 0;
  async ensure(room: number) {
    if (this.n + room > 450) await this.flush();
  }
  get batch() {
    return this.b;
  }
  count(k = 1) {
    this.n += k;
  }
  async flush() {
    if (this.n) await this.b.commit();
    this.b = writeBatch(db);
    this.n = 0;
  }
}

export async function runResidentImport(
  rows: ResidentRow[],
  opts: ResidentImportOptions,
  meta: { fileName: string; sheetName: string; sourceRowCount: number },
  onProgress?: (msg: string) => void,
) {
  const plan = planResidentImport(rows, opts);
  const state = getState();
  const settings = state.settings!;
  const floors: Floor[] = [...(state.floors ?? [])];
  const rooms: Room[] = [...(state.rooms ?? [])];
  const beds: Bed[] = (state.beds ?? []).map((b) => ({ ...b }));
  const batchRef = doc(collection(db, "importBatches"));
  const w = new BatchWriter();
  // New beds are written lazily so a bed that gets occupied is created together with its allocation
  // (the security rules require an occupied bed to point at an allocation written in the same batch).
  const bedsToCreate = new Map<string, Omit<Bed, "id">>();

  // 1. floors / rooms / beds
  if (opts.autoCreateRooms && plan.missingRooms.length) {
    onProgress?.(`Creating ${plan.missingRooms.length} room(s)…`);
    for (const m of plan.missingRooms) {
      let floor = floors.find((f) => f.name.toLowerCase() === m.floor.toLowerCase());
      await w.ensure(3);
      if (!floor) {
        const ref = doc(collection(db, "floors"));
        floor = { id: ref.id, name: m.floor, order: floors.length + 1, active: true, notes: "Created by Excel import" };
        w.batch.set(ref, { name: floor.name, order: floor.order, active: true, notes: floor.notes });
        w.count();
        floors.push(floor);
      }
      const labels = [...new Set([...m.labels].map((l) => bedLabelFromCell(l, m.number)))];
      const capacity = Math.max(m.needed, labels.length, 1);
      const roomRef = doc(collection(db, "rooms"));
      const room: Room = {
        id: roomRef.id,
        floorId: floor.id,
        number: m.number,
        category: guessCategory(capacity, settings.roomCategories),
        capacity,
        defaultRent: null,
        active: true,
        notes: "Created by Excel import – please verify capacity/category",
      };
      const { id: _roomId, ...roomData } = room;
      void _roomId;
      w.batch.set(roomRef, roomData);
      w.count();
      rooms.push(room);
      const allLabels = [...labels];
      for (let i = 0; allLabels.length < capacity; i++) {
        const l = bedLabelFor(i);
        if (!allLabels.includes(l)) allLabels.push(l);
      }
      allLabels.sort(naturalCompare);
      for (const label of allLabels) {
        const bRef = doc(collection(db, "beds"));
        const bed: Bed = {
          id: bRef.id, floorId: floor.id, roomId: room.id, label, code: `${m.number}-${label}`,
          status: "available", active: true, residentId: null, allocationId: null,
        };
        const { id: _bedId, ...bedData } = bed;
        void _bedId;
        bedsToCreate.set(bed.id, bedData);
        beds.push(bed);
      }
    }
  }

  // 2. residents (+ allocations, beds, opening deposits)
  onProgress?.(`Reserving ${plan.selected.length} resident ID(s)…`);
  const startSeq = plan.selected.length ? await reserveCodes(plan.selected.length) : 0;
  let imported = 0,
    withBed = 0,
    vacatedWithHistory = 0,
    flagged = 0,
    noBed = 0,
    rentTotal = 0,
    depositTotal = 0;
  for (let i = 0; i < plan.selected.length; i++) {
    const r = plan.selected[i];
    await w.ensure(8);
    const resRef = doc(collection(db, "residents"));
    const code = nextCode(startSeq + i);
    const reviewNotes = [...r.issues];
    let current: Resident["current"] = null;
    const room = r.room ? rooms.find((x) => x.number.toLowerCase() === r.room.toLowerCase()) : undefined;
    const floor = room ? floors.find((f) => f.id === room.floorId) : undefined;
    const rent = r.monthlyRent ?? room?.defaultRent ?? 0;
    const start = r.admissionDate ?? todayISO();

    if (r.status === "active" && room) {
      const free = (b: Bed) => b.roomId === room.id && b.active && b.status === "available" && !b.residentId;
      let bed: Bed | undefined;
      if (r.bed) bed = beds.find((b) => free(b) && b.label.toLowerCase() === bedLabelFromCell(r.bed, room.number).toLowerCase());
      if (!bed) bed = beds.find(free);
      if (bed) {
        const allocRef = doc(collection(db, "allocations"));
        const alloc: Omit<Allocation, "id"> = {
          residentId: resRef.id, residentName: r.fullName, residentCode: code, bedId: bed.id, roomId: room.id,
          floorId: room.floorId, bedCode: bed.code, roomNumber: room.number, floorName: floor?.name ?? "",
          startDate: start, endDate: null, monthlyRent: rent, status: "active", startReason: "import",
          endReason: null, endNote: "", rentChanges: [], createdAt: serverTimestamp() as never,
        };
        w.batch.set(allocRef, alloc);
        const pending = bedsToCreate.get(bed.id);
        if (pending) {
          w.batch.set(doc(db, "beds", bed.id), { ...pending, status: "occupied", residentId: resRef.id, allocationId: allocRef.id });
          bedsToCreate.delete(bed.id);
        } else {
          w.batch.update(doc(db, "beds", bed.id), { status: "occupied", residentId: resRef.id, allocationId: allocRef.id });
        }
        w.count(2);
        bed.status = "occupied";
        bed.residentId = resRef.id;
        current = {
          allocationId: allocRef.id, bedId: bed.id, roomId: room.id, floorId: room.floorId, bedCode: bed.code,
          roomNumber: room.number, floorName: floor?.name ?? "", monthlyRent: rent, startDate: start,
        };
        withBed++;
        rentTotal += rent;
        if (!r.admissionDate) reviewNotes.push("Stay start date set to the import date");
        if (r.monthlyRent === null) reviewNotes.push(`Monthly rent set to ${rent / 100} (room default)`);
      } else {
        reviewNotes.push(`No free bed in room ${room.number} – not allocated`);
        noBed++;
      }
    } else if (r.status === "active" && r.room && !room) {
      reviewNotes.push(`Room "${r.room}" not found – not allocated`);
      noBed++;
    } else if (r.status === "vacated" && room) {
      // keep the historical stay for reference (BR-07)
      const allocRef = doc(collection(db, "allocations"));
      const bed = r.bed
        ? beds.find((b) => b.roomId === room.id && b.label.toLowerCase() === bedLabelFromCell(r.bed, room.number).toLowerCase())
        : undefined;
      const s = r.admissionDate ?? r.vacatedDate ?? todayISO();
      const e = r.vacatedDate ?? s;
      w.batch.set(allocRef, {
        residentId: resRef.id, residentName: r.fullName, residentCode: code, bedId: bed?.id ?? "", roomId: room.id,
        floorId: room.floorId, bedCode: bed?.code ?? room.number, roomNumber: room.number, floorName: floor?.name ?? "",
        startDate: s, endDate: e < s ? s : e, monthlyRent: rent, status: "closed", startReason: "import",
        endReason: "vacate", endNote: "Imported history", rentChanges: [], createdAt: serverTimestamp(),
      });
      w.count();
      vacatedWithHistory++;
    }

    const dep = r.deposit && r.deposit > 0 ? r.deposit : 0;
    const resident: Omit<Resident, "id"> = {
      code, legacyId: r.legacyId, fullName: r.fullName, nameLower: r.fullName.toLowerCase(), phone: r.phone,
      altPhone: r.altPhone, type: r.type, occupation: r.occupation, address: r.address, emergencyName: r.emergencyName,
      emergencyPhone: r.emergencyPhone, emergencyRelation: "", idType: r.idType, idNumber: r.idNumber,
      admissionDate: r.admissionDate ?? "", status: r.status === "vacated" && !current ? "vacated" : "active",
      vacatedDate: r.status === "vacated" ? r.vacatedDate : null, vacateReason: "", expectedVacateDate: null,
      notes: r.notes, photoPath: null, documents: [], current,
      deposit: { ...EMPTY_DEPOSIT, opening: dep, balance: dep },
      needsReview: reviewNotes.length > 0, reviewNotes, importBatchId: batchRef.id, importRaw: r.raw,
      createdAt: serverTimestamp() as never, updatedAt: serverTimestamp() as never,
    };
    w.batch.set(resRef, resident);
    w.count();
    if (dep) {
      const t: Omit<DepositTxn, "id"> = {
        residentId: resRef.id, residentName: r.fullName, residentCode: code, type: "opening", amount: dep,
        date: r.admissionDate ?? todayISO(), mode: "Imported", reference: "", remarks: `Opening balance from ${meta.fileName}`,
        receiptNo: null, status: "valid", voidReason: "", voidedAt: null, linkedPaymentId: null, source: "import",
        createdAt: serverTimestamp() as never,
      };
      w.batch.set(doc(collection(db, "depositTxns")), t);
      w.count();
      depositTotal += dep;
    }
    if (reviewNotes.length) flagged++;
    imported++;
    if (imported % 50 === 0) onProgress?.(`Imported ${imported} / ${plan.selected.length} residents…`);
  }
  for (const [id, data] of bedsToCreate) {
    await w.ensure(1);
    w.batch.set(doc(db, "beds", id), data);
    w.count();
  }

  const valid = rows.filter((r) => !r.errors.length);
  const reconciliation = {
    sourceRows: meta.sourceRowCount,
    rowsWithoutName: rows.length - valid.length,
    skippedExistingDuplicates: opts.skipDuplicates ? valid.filter((r) => r.duplicateOf).length : 0,
    skippedFlagged: opts.importFlagged ? 0 : valid.filter((r) => r.issues.length && !(opts.skipDuplicates && r.duplicateOf)).length,
    residentsImported: imported,
    flaggedForReview: flagged,
    activeInSource: valid.filter((r) => r.status === "active").length,
    vacatedInSource: valid.filter((r) => r.status === "vacated").length,
    allocatedToBeds: withBed,
    activeWithoutBed: noBed,
    vacatedWithHistory,
    roomsCreated: opts.autoCreateRooms ? plan.missingRooms.length : 0,
    monthlyRentSource: sumPaise(valid.filter((r) => r.status === "active" && r.monthlyRent !== null).map((r) => r.monthlyRent!)),
    monthlyRentImported: rentTotal,
    depositSource: sumPaise(valid.filter((r) => r.deposit !== null && r.deposit > 0).map((r) => r.deposit!)),
    depositImported: depositTotal,
  };
  await w.ensure(2);
  w.batch.set(batchRef, {
    kind: "residents", fileName: meta.fileName, sheetName: meta.sheetName, by: currentUserEmail(),
    createdAt: serverTimestamp(), reconciliation,
  });
  writeAudit(w.batch, "import.residents", "importBatch", batchRef.id, `Imported ${imported} resident(s) from ${meta.fileName} / ${meta.sheetName}`);
  w.count(2);
  await w.flush();
  onProgress?.("Refreshing data…");
  await reloadAll();
  return { batchId: batchRef.id, reconciliation };
}

// ─────────────────────────────── payments ───────────────────────────────
export interface PaymentRow {
  rowNo: number;
  residentKey: string;
  residentId: string | null;
  residentLabel: string;
  month: string | null;
  amount: Paise | null;
  rentDue: Paise | null;
  date: string | null;
  mode: string;
  reference: string;
  receiptNo: string;
  remarks: string;
  issues: string[];
  errors: string[];
}

export function resolveResident(key: string): { id: string; label: string } | { error: string } {
  const residents = getState().residents ?? [];
  const k = key.trim();
  if (!k) return { error: "Resident missing" };
  const byCode = residents.find(
    (r) => r.code.toLowerCase() === k.toLowerCase() || (r.legacyId && r.legacyId.toLowerCase() === k.toLowerCase()),
  );
  if (byCode) return { id: byCode.id, label: `${byCode.code} ${byCode.fullName}` };
  const ph = normalizePhone(k);
  if (ph.length >= 10) {
    const byPhone = residents.filter((r) => normalizePhone(r.phone) === ph);
    if (byPhone.length === 1) return { id: byPhone[0].id, label: `${byPhone[0].code} ${byPhone[0].fullName}` };
  }
  const byName = residents.filter((r) => r.nameLower === k.toLowerCase().replace(/\s+/g, " "));
  if (byName.length === 1) return { id: byName[0].id, label: `${byName[0].code} ${byName[0].fullName}` };
  if (byName.length > 1) return { error: `"${k}" matches ${byName.length} residents – use resident ID or phone` };
  return { error: `Resident "${k}" not found` };
}

type Extra = Partial<Record<"rentDue" | "date" | "mode" | "reference" | "receiptNo" | "remarks", Cell>>;

function paymentRow(rowNo: number, residentKey: string, monthRaw: Cell, amountRaw: Cell, extra: Extra): PaymentRow {
  const issues: string[] = [];
  const errors: string[] = [];
  const res = resolveResident(residentKey);
  if ("error" in res) errors.push(res.error);
  const month = parseFlexibleMonth(monthRaw);
  if (!month) errors.push(`Month "${str(monthRaw)}" not recognised`);
  const amount = toPaise(amountRaw);
  if (amount === null) errors.push(`Amount "${str(amountRaw)}" is not a number`);
  else if (amount <= 0) errors.push("Amount is zero or negative");
  const dueCell = extra.rentDue ?? null;
  const rentDue = str(dueCell) ? toPaise(dueCell) : null;
  if (str(dueCell) && rentDue === null) issues.push(`Rent due "${str(dueCell)}" is not a number`);
  const dRaw = extra.date ?? null;
  let date = parseFlexibleDate(dRaw);
  if (str(dRaw) && !date) issues.push(`Date "${str(dRaw)}" not recognised – using 1st of month`);
  if (!date && month) date = `${month}-01`;
  const modes = getState().settings?.paymentModes ?? [];
  let mode = str(extra.mode ?? null);
  const known = modes.find((m) => m.toLowerCase() === mode.toLowerCase());
  if (known) mode = known;
  else if (!mode) mode = "Cash";
  return {
    rowNo, residentKey, residentId: "id" in res ? res.id : null, residentLabel: "id" in res ? res.label : residentKey,
    month, amount, rentDue, date, mode, reference: str(extra.reference ?? null), receiptNo: str(extra.receiptNo ?? null),
    remarks: str(extra.remarks ?? null), issues, errors,
  };
}

export function parsePaymentRowsLong(sheet: SheetData, map: Record<string, string>): PaymentRow[] {
  const g = (row: Record<string, Cell>, k: string) => (map[k] ? row[map[k]] : null);
  return sheet.rows.map((row, i) =>
    paymentRow(i + 2, str(g(row, "residentKey")), g(row, "month"), g(row, "amount"), {
      rentDue: g(row, "rentDue"), date: g(row, "date"), mode: g(row, "mode"), reference: g(row, "reference"),
      receiptNo: g(row, "receiptNo"), remarks: g(row, "remarks"),
    }),
  );
}

/** Wide sheets: one row per resident, one column per month holding the amount paid. */
export function parsePaymentRowsWide(sheet: SheetData, residentCol: string, monthCols: Record<string, string>): PaymentRow[] {
  const out: PaymentRow[] = [];
  sheet.rows.forEach((row, i) => {
    const key = str(row[residentCol]);
    if (!key) return;
    for (const [col, month] of Object.entries(monthCols)) {
      const v = row[col];
      const s = str(v);
      if (s === "" || s === "0" || s === "-") continue;
      out.push(paymentRow(i + 2, key, month, v, { mode: "Cash", remarks: `Imported from column "${col}"` }));
    }
  });
  return out;
}

/** Headers such as "Jan 2024", "Jan-24", "2024-01" are treated as month columns. */
export function detectMonthColumns(headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers) {
    if (!/[a-z]/i.test(h) && !/^\d{4}-\d{2}$/.test(h)) continue;
    const m = parseFlexibleMonth(h);
    if (m) out[h] = m;
  }
  return out;
}

export async function runPaymentImport(
  rows: PaymentRow[],
  importFlagged: boolean,
  meta: { fileName: string; sheetName: string; sourceRowCount: number },
  onProgress?: (m: string) => void,
) {
  const residents = getState().residents ?? [];
  const ok = rows.filter((r) => !r.errors.length && (importFlagged || !r.issues.length));
  const batchRef = doc(collection(db, "importBatches"));
  const short = batchRef.id.slice(0, 5).toUpperCase();
  const groups = new Map<string, PaymentRow[]>();
  for (const r of ok) {
    const k = chargeId(r.residentId!, r.month!);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  onProgress?.(`Reading ${groups.size} existing rent month(s)…`);
  const existing = new Map<string, RentCharge>();
  const keys = [...groups.keys()];
  for (let i = 0; i < keys.length; i += 25) {
    const snaps = await Promise.all(keys.slice(i, i + 25).map((k) => getDoc(doc(db, "rentCharges", k))));
    snaps.forEach((s) => {
      if (s.exists()) existing.set(s.id, { id: s.id, ...s.data() } as RentCharge);
    });
  }
  const w = new BatchWriter();
  let n = 0,
    overpaidMonths = 0,
    assumedDue = 0;
  for (const [k, list] of groups) {
    await w.ensure(list.length + 2);
    const r = residents.find((x) => x.id === list[0].residentId)!;
    const month = list[0].month!;
    const paid = sumPaise(list.map((x) => x.amount!));
    const ex = existing.get(k);
    const givenDue = list.map((x) => x.rentDue).filter((x): x is number => x !== null);
    let due: number | null = ex?.amountDue ?? (givenDue.length ? Math.max(...givenDue) : (r.current && !r.current.term ? r.current.monthlyRent : null));
    if (due === null) {
      due = paid;
      assumedDue++;
    }
    const totalPaid = (ex?.amountPaid ?? 0) + paid;
    if (totalPaid > due) overpaidMonths++;
    const charge: Omit<RentCharge, "id"> = {
      residentId: r.id, residentName: r.fullName, residentCode: r.code, month, amountDue: due, amountPaid: totalPaid,
      status: chargeStatus(due, totalPaid), roomNumber: ex?.roomNumber ?? r.current?.roomNumber ?? "",
      bedCode: ex?.bedCode ?? r.current?.bedCode ?? "", floorId: ex?.floorId ?? r.current?.floorId ?? "",
      notes: ex?.notes || (totalPaid > due ? "Imported: paid more than due" : ""), adjustments: ex?.adjustments ?? [],
      source: ex?.source ?? "import", createdAt: (ex?.createdAt ?? serverTimestamp()) as never, updatedAt: serverTimestamp() as never,
    };
    w.batch.set(doc(db, "rentCharges", k), charge);
    w.count();
    for (const p of list) {
      n++;
      const pay: Omit<Payment, "id"> = {
        receiptNo: p.receiptNo || `IMP-${short}-${String(n).padStart(4, "0")}`, residentId: r.id, residentName: r.fullName,
        residentCode: r.code, roomNumber: charge.roomNumber, bedCode: charge.bedCode, month, date: p.date!, amount: p.amount!,
        mode: p.mode, reference: p.reference, remarks: [p.remarks, `Imported from ${meta.fileName} row ${p.rowNo}`].filter(Boolean).join(" · "),
        source: "import", status: "valid", voidReason: "", voidedAt: null, linkedDepositTxnId: null, edits: [],
        createdAt: serverTimestamp() as never,
      };
      w.batch.set(doc(collection(db, "payments")), pay);
      w.count();
    }
    onProgress?.(`Imported ${n} payment(s)…`);
  }
  const months = [...new Set(ok.map((r) => r.month!))].sort();
  const reconciliation = {
    sourceRows: meta.sourceRowCount,
    paymentLines: rows.length,
    unmatchedOrInvalid: rows.filter((r) => r.errors.length).length,
    unmatchedAmount: sumPaise(rows.filter((r) => r.errors.length && r.amount && r.amount > 0).map((r) => r.amount!)),
    skippedFlagged: importFlagged ? 0 : rows.filter((r) => !r.errors.length && r.issues.length).length,
    paymentsImported: ok.length,
    sourceTotal: sumPaise(rows.filter((r) => r.amount && r.amount > 0).map((r) => r.amount!)),
    importedTotal: sumPaise(ok.map((r) => r.amount!)),
    rentMonthsTouched: groups.size,
    monthsCovered: months.length ? `${monthLabel(months[0])} – ${monthLabel(months[months.length - 1])}` : "",
    monthsWherePaidExceedsDue: overpaidMonths,
    monthsWithDueAssumedEqualToPaid: assumedDue,
  };
  await w.ensure(2);
  w.batch.set(batchRef, {
    kind: "payments", fileName: meta.fileName, sheetName: meta.sheetName, by: currentUserEmail(),
    createdAt: serverTimestamp(), reconciliation,
  });
  writeAudit(w.batch, "import.payments", "importBatch", batchRef.id, `Imported ${ok.length} payment(s) from ${meta.fileName} / ${meta.sheetName}`);
  w.count(2);
  await w.flush();
  return { batchId: batchRef.id, reconciliation };
}
