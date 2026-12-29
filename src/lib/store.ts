"use client";
// Small session cache for the master collections (settings, floors, rooms, beds, residents).
// With ~200 residents it is cheaper to read these once per session than to page through them on
// every screen. Mutations refresh only the documents they touched (see refreshDocs).
import { useEffect, useSyncExternalStore } from "react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "./firebase";
import type { Bed, Floor, HostelSettings, Resident, Room } from "./types";
import { naturalCompare } from "./utils-extra";

export const DEFAULT_SETTINGS: HostelSettings = {
  name: "",
  address: "",
  phone: "",
  email: "",
  receiptPrefix: "RCPT-",
  receiptFooter: "This is a computer-generated receipt.",
  roomCategories: ["Dormitory", "2-sharing", "3-sharing"],
  residentTypes: ["Student", "Worker", "Other"],
  paymentModes: ["Cash", "Bank Transfer", "UPI", "Other"],
  idTypes: ["Aadhaar", "PAN", "Passport", "Driving Licence", "Voter ID", "College ID", "Other"],
  expenseCategories: [
    "Electricity", "Water", "Gas", "Groceries", "Internet", "Repairs", "Cleaning supplies", "Building rent", "Tax & licence", "Other",
  ],
  employeeRoles: ["Cook", "Cleaner", "Warden", "Security", "Other"],
  rentDueDay: 10,
};

type CollKey = "floors" | "rooms" | "beds" | "residents";
interface State {
  settings: HostelSettings | null;
  floors: Floor[] | null;
  rooms: Room[] | null;
  beds: Bed[] | null;
  residents: Resident[] | null;
  version: number;
}

let state: State = { settings: null, floors: null, rooms: null, beds: null, residents: null, version: 0 };
const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<void>>();

function emit(patch: Partial<State>) {
  state = { ...state, ...patch, version: state.version + 1 };
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const sorters: Record<CollKey, (a: never, b: never) => number> = {
  floors: (a: Floor, b: Floor) => a.order - b.order || naturalCompare(a.name, b.name),
  rooms: (a: Room, b: Room) => naturalCompare(a.number, b.number),
  beds: (a: Bed, b: Bed) => naturalCompare(a.code, b.code),
  residents: (a: Resident, b: Resident) => naturalCompare(a.code, b.code),
};

async function loadColl(key: CollKey, force = false) {
  if (!force && state[key]) return;
  const k = "c:" + key;
  if (!force && inflight.has(k)) return inflight.get(k);
  const p = (async () => {
    const snap = await getDocs(collection(db, key));
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as never[];
    items.sort(sorters[key]);
    emit({ [key]: items } as Partial<State>);
  })().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

async function loadSettings(force = false) {
  if (!force && state.settings) return;
  if (!force && inflight.has("settings")) return inflight.get("settings");
  const p = (async () => {
    const snap = await getDoc(doc(db, "settings", "hostel"));
    emit({ settings: { ...DEFAULT_SETTINGS, ...(snap.exists() ? (snap.data() as Partial<HostelSettings>) : {}) } });
  })().finally(() => inflight.delete("settings"));
  inflight.set("settings", p);
  return p;
}

/** Re-read specific documents after a mutation and patch them into the cache. */
export async function refreshDocs(key: CollKey, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter(Boolean) as string[])];
  if (!state[key]) return;
  const snaps = await Promise.all(unique.map((id) => getDoc(doc(db, key, id))));
  const list = [...(state[key] as { id: string }[])];
  for (const s of snaps) {
    const i = list.findIndex((x) => x.id === s.id);
    if (s.exists()) {
      const item = { id: s.id, ...s.data() };
      if (i >= 0) list[i] = item;
      else list.push(item);
    } else if (i >= 0) list.splice(i, 1);
  }
  list.sort(sorters[key] as (a: unknown, b: unknown) => number);
  emit({ [key]: list } as Partial<State>);
}

export function setSettingsLocal(s: HostelSettings) {
  emit({ settings: s });
}

export async function reloadAll() {
  await Promise.all([loadSettings(true), ...(["floors", "rooms", "beds", "residents"] as CollKey[]).map((k) => loadColl(k, true))]);
}

export function clearStore() {
  state = { settings: null, floors: null, rooms: null, beds: null, residents: null, version: state.version + 1 };
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

const serverState: State = { settings: null, floors: null, rooms: null, beds: null, residents: null, version: 0 };

/** Subscribe to cached collections; loads whichever are requested and not yet cached. */
export function useStore(needs: ("settings" | CollKey)[] = ["settings", "floors", "rooms", "beds", "residents"]) {
  const s = useSyncExternalStore(subscribe, () => state, () => serverState);
  const key = needs.join(",");
  useEffect(() => {
    for (const n of key.split(",")) {
      if (n === "settings") loadSettings().catch(console.error);
      else loadColl(n as CollKey).catch(console.error);
    }
  }, [key]);
  const loading = needs.some((n) => s[n] === null);
  return {
    settings: s.settings ?? DEFAULT_SETTINGS,
    floors: s.floors ?? [],
    rooms: s.rooms ?? [],
    beds: s.beds ?? [],
    residents: s.residents ?? [],
    loading,
  };
}
