import { collection, doc, runTransaction, serverTimestamp, setDoc, writeBatch, getDoc } from "firebase/firestore";
import { db } from "../firebase";
import { writeAudit } from "../audit";
import { refreshDocs, getState, setSettingsLocal } from "../store";
import type { Bed, BedDeck, BedStatus, Floor, HostelSettings, Paise, Room } from "../types";
import { bedLabelFor } from "../utils-extra";

export async function saveSettings(s: HostelSettings) {
  const b = writeBatch(db);
  b.set(doc(db, "settings", "hostel"), { ...s, updatedAt: serverTimestamp() }, { merge: true });
  writeAudit(b, "settings.update", "settings", "hostel", "Updated hostel settings");
  await b.commit();
  setSettingsLocal(s);
}

export async function saveFloor(input: { id?: string; name: string; order: number; notes: string; active?: boolean }) {
  const name = input.name.trim();
  if (!name) throw new Error("Floor name is required.");
  const floors = getState().floors ?? [];
  if (floors.some((f) => f.id !== input.id && f.name.toLowerCase() === name.toLowerCase()))
    throw new Error(`A floor named "${name}" already exists.`);
  const ref = input.id ? doc(db, "floors", input.id) : doc(collection(db, "floors"));
  const b = writeBatch(db);
  const data: Omit<Floor, "id"> = { name, order: input.order, notes: input.notes.trim(), active: input.active ?? true };
  b.set(ref, data, { merge: true });
  writeAudit(b, input.id ? "floor.update" : "floor.create", "floor", ref.id, `${input.id ? "Updated" : "Created"} floor ${name}`);
  await b.commit();
  await refreshDocs("floors", [ref.id]);
  return ref.id;
}

export async function setFloorActive(floor: Floor, active: boolean) {
  const { rooms, beds } = getState();
  if (!active) {
    const occupied = (beds ?? []).filter((b) => b.floorId === floor.id && b.active && b.status === "occupied");
    if (occupied.length) throw new Error(`Cannot deactivate: ${occupied.length} bed(s) on this floor are occupied.`);
  }
  const b = writeBatch(db);
  b.update(doc(db, "floors", floor.id), { active });
  writeAudit(b, active ? "floor.activate" : "floor.deactivate", "floor", floor.id, `${active ? "Reactivated" : "Deactivated"} floor ${floor.name}`);
  await b.commit();
  await refreshDocs("floors", [floor.id]);
  void rooms;
}

const byLabel = (x: Bed, y: Bed) => x.label.localeCompare(y.label, undefined, { numeric: true });

/** Which beds a capacity change keeps, retires, brings back or creates. Also used to preview the labels while editing. */
export function planBeds(roomBeds: Bed[], capacity: number) {
  const active = roomBeds.filter((b) => b.active).sort(byLabel);
  const diff = capacity - active.length;
  // Retire free beds, highest label first; bring retired beds back before inventing new labels.
  const free = active.filter((b) => b.status !== "occupied").reverse();
  const retire = diff < 0 ? free.slice(0, -diff) : [];
  const revive = diff > 0 ? roomBeds.filter((b) => !b.active).sort(byLabel).slice(0, diff) : [];
  const used = new Set(roomBeds.map((b) => b.label));
  const create: string[] = [];
  for (let i = 0; create.length < diff - revive.length; i++) {
    const label = bedLabelFor(i);
    if (!used.has(label)) create.push(label);
  }
  const labels = [...active.filter((b) => !retire.includes(b)), ...revive].map((b) => b.label).concat(create)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { retire, revive, create, labels, free: free.length, possible: diff >= 0 || free.length >= -diff };
}

/** Create a room and its beds, or update a room (capacity changes add or retire beds). */
export async function saveRoom(input: {
  id?: string;
  floorId: string;
  number: string;
  category: string;
  capacity: number;
  defaultRent: Paise | null;
  upperRent: Paise | null;
  dayRent: Paise | null;
  upperDayRent: Paise | null;
  /** Position of each bed by its label; beds left out are ordinary beds. */
  decks: Record<string, BedDeck | null>;
  notes: string;
}) {
  const number = input.number.trim();
  if (!number) throw new Error("Room number/name is required.");
  if (!input.floorId) throw new Error("Select a floor.");
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 50)
    throw new Error("Bed capacity must be a whole number between 1 and 50.");
  const { rooms, beds, floors } = getState();
  if ((rooms ?? []).some((r) => r.id !== input.id && r.number.toLowerCase() === number.toLowerCase()))
    throw new Error(`Room "${number}" already exists. Room numbers must be unique across the hostel.`);

  const roomRef = input.id ? doc(db, "rooms", input.id) : doc(collection(db, "rooms"));
  const roomBeds = (beds ?? []).filter((b) => b.roomId === roomRef.id);
  const activeBeds = roomBeds.filter((b) => b.active);
  const b = writeBatch(db);
  const touchedBeds: string[] = [];

  if (input.id) {
    const existing = (rooms ?? []).find((r) => r.id === input.id);
    if (existing && existing.floorId !== input.floorId && activeBeds.some((x) => x.status === "occupied"))
      throw new Error("Cannot move a room with occupied beds to another floor. Transfer the residents first.");
  }

  const plan = planBeds(roomBeds, input.capacity);
  if (!plan.possible)
    throw new Error(`Cannot reduce capacity to ${input.capacity}: only ${plan.free} bed(s) are free. Vacate or transfer residents first.`);
  for (const label of plan.create) {
    const ref = doc(collection(db, "beds"));
    const bed: Omit<Bed, "id"> = {
      floorId: input.floorId, roomId: roomRef.id, label, code: `${number}-${label}`, deck: input.decks[label] ?? null,
      status: "available", active: true, residentId: null, allocationId: null,
    };
    b.set(ref, bed);
    touchedBeds.push(ref.id);
  }
  // Retire or bring back beds, and keep code, floor and position in step with the room.
  for (const bed of roomBeds) {
    const next: Partial<Bed> = { code: `${number}-${bed.label}`, floorId: input.floorId, deck: input.decks[bed.label] ?? null };
    if (plan.retire.includes(bed)) Object.assign(next, { active: false, status: "maintenance" });
    if (plan.revive.includes(bed)) Object.assign(next, { active: true, status: "available", residentId: null, allocationId: null });
    const changed = Object.entries(next).some(([k, v]) => (bed[k as keyof Bed] ?? null) !== v);
    if (!changed) continue;
    b.update(doc(db, "beds", bed.id), next);
    touchedBeds.push(bed.id);
  }

  const data: Omit<Room, "id"> = {
    floorId: input.floorId, number, category: input.category, capacity: input.capacity,
    defaultRent: input.defaultRent, upperRent: input.upperRent, dayRent: input.dayRent, upperDayRent: input.upperDayRent, notes: input.notes.trim(),
    active: (rooms ?? []).find((r) => r.id === input.id)?.active ?? true,
  };
  b.set(roomRef, data, { merge: true });
  const floorName = (floors ?? []).find((f) => f.id === input.floorId)?.name ?? "";
  writeAudit(b, input.id ? "room.update" : "room.create", "room", roomRef.id,
    `${input.id ? "Updated" : "Created"} room ${number} (${input.category}, ${input.capacity} beds) on ${floorName}`);
  await b.commit();
  await Promise.all([refreshDocs("rooms", [roomRef.id]), refreshDocs("beds", touchedBeds)]);
  return roomRef.id;
}

export async function setRoomActive(room: Room, active: boolean) {
  const beds = (getState().beds ?? []).filter((x) => x.roomId === room.id && x.active);
  if (!active && beds.some((x) => x.status === "occupied"))
    throw new Error("Cannot deactivate a room with occupied beds.");
  const b = writeBatch(db);
  b.update(doc(db, "rooms", room.id), { active });
  writeAudit(b, active ? "room.activate" : "room.deactivate", "room", room.id, `${active ? "Reactivated" : "Deactivated"} room ${room.number}`);
  await b.commit();
  await refreshDocs("rooms", [room.id]);
}

/** Toggle a free bed between Available and Maintenance/Unavailable. */
export async function setBedStatus(bedId: string, status: Exclude<BedStatus, "occupied">) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "beds", bedId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Bed not found.");
    const bed = snap.data() as Bed;
    if (bed.status === "occupied") throw new Error("This bed is occupied. Vacate or transfer the resident first.");
    tx.update(ref, { status });
    writeAudit(tx, "bed.status", "bed", bedId, `Bed ${bed.code} marked ${status}`);
  });
  await refreshDocs("beds", [bedId]);
}

export async function initSettingsIfMissing(s: HostelSettings) {
  const ref = doc(db, "settings", "hostel");
  const snap = await getDoc(ref);
  if (!snap.exists()) await setDoc(ref, { ...s, updatedAt: serverTimestamp() });
}
