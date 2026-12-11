import { collection, doc, runTransaction, serverTimestamp, setDoc, writeBatch, getDoc } from "firebase/firestore";
import { db } from "../firebase";
import { writeAudit } from "../audit";
import { refreshDocs, getState, setSettingsLocal } from "../store";
import type { Bed, BedStatus, Floor, HostelSettings, Paise, Room } from "../types";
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

/** Create a room and its beds, or update a room (capacity changes add or retire beds). */
export async function saveRoom(input: {
  id?: string;
  floorId: string;
  number: string;
  category: string;
  capacity: number;
  defaultRent: Paise | null;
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

  const diff = input.capacity - activeBeds.length;
  if (diff < 0) {
    // retire free beds, highest label first
    const removable = [...activeBeds].filter((x) => x.status !== "occupied").sort((x, y) => y.label.localeCompare(x.label, undefined, { numeric: true }));
    if (removable.length < -diff)
      throw new Error(`Cannot reduce capacity to ${input.capacity}: only ${removable.length} bed(s) are free. Vacate or transfer residents first.`);
    for (const bed of removable.slice(0, -diff)) {
      b.update(doc(db, "beds", bed.id), { active: false, status: "maintenance" });
      touchedBeds.push(bed.id);
    }
  } else if (diff > 0) {
    // reuse retired beds first, then create new labels
    const retired = roomBeds.filter((x) => !x.active).sort((x, y) => x.label.localeCompare(y.label, undefined, { numeric: true }));
    let toAdd = diff;
    for (const bed of retired) {
      if (!toAdd) break;
      b.update(doc(db, "beds", bed.id), { active: true, status: "available", residentId: null, allocationId: null, code: `${number}-${bed.label}` });
      touchedBeds.push(bed.id);
      toAdd--;
    }
    const used = new Set(roomBeds.map((x) => x.label));
    let i = 0;
    while (toAdd > 0) {
      const label = bedLabelFor(i++);
      if (used.has(label)) continue;
      const ref = doc(collection(db, "beds"));
      const bed: Omit<Bed, "id"> = {
        floorId: input.floorId, roomId: roomRef.id, label, code: `${number}-${label}`,
        status: "available", active: true, residentId: null, allocationId: null,
      };
      b.set(ref, bed);
      touchedBeds.push(ref.id);
      toAdd--;
    }
  }
  // keep bed codes / floor in sync with room number / floor
  for (const bed of roomBeds) {
    if (touchedBeds.includes(bed.id)) {
      if (bed.floorId !== input.floorId) b.update(doc(db, "beds", bed.id), { floorId: input.floorId });
      continue;
    }
    if (bed.code !== `${number}-${bed.label}` || bed.floorId !== input.floorId) {
      b.update(doc(db, "beds", bed.id), { code: `${number}-${bed.label}`, floorId: input.floorId });
      touchedBeds.push(bed.id);
    }
  }

  const data: Omit<Room, "id"> = {
    floorId: input.floorId, number, category: input.category, capacity: input.capacity,
    defaultRent: input.defaultRent, notes: input.notes.trim(),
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
