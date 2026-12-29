// Full-data backup (JSON) and restore-into-empty-project, so the restore procedure can be verified
// periodically against a staging Firebase project (FRD §9). Uploaded files (photos / documents) live in
// Cloud Storage and are backed up separately – see docs/BACKUP.md.
import { collection, doc, getDocs, limit, query, Timestamp, writeBatch, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";
import { currentUserEmail, writeAudit } from "./audit";
import { reloadAll } from "./store";

// Order matters for restore: allocations must exist before beds that point at them.
export const BACKUP_COLLECTIONS = [
  "settings", "counters", "floors", "rooms", "allocations", "beds", "residents",
  "rentCharges", "payments", "depositTxns", "employees", "expenses",
  "registrationLinks", "registrations", "importBatches", "auditLogs",
] as const;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function encode(v: unknown): Json {
  if (v instanceof Timestamp) return { __ts: v.toMillis() };
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  return v as Json;
}
function decode(v: Json): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === "object") {
    if (typeof (v as { __ts?: number }).__ts === "number" && Object.keys(v).length === 1) return Timestamp.fromMillis((v as { __ts: number }).__ts);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]));
  }
  return v;
}

export interface BackupFile {
  app: "hostel-management";
  version: 1;
  createdAt: string;
  createdBy: string;
  counts: Record<string, number>;
  data: Record<string, Record<string, Json>>;
}

export async function createBackup(onProgress?: (m: string) => void): Promise<BackupFile> {
  const data: BackupFile["data"] = {};
  const counts: Record<string, number> = {};
  for (const c of BACKUP_COLLECTIONS) {
    onProgress?.(`Reading ${c}…`);
    const s = await getDocs(collection(db, c));
    data[c] = Object.fromEntries(s.docs.map((d) => [d.id, encode(d.data())]));
    counts[c] = s.size;
  }
  return { app: "hostel-management", version: 1, createdAt: new Date().toISOString(), createdBy: currentUserEmail(), counts, data };
}

export async function isDatabaseEmpty(): Promise<boolean> {
  for (const c of ["floors", "residents", "payments"]) {
    const s = await getDocs(query(collection(db, c), limit(1)));
    if (!s.empty) return false;
  }
  return true;
}

export async function restoreBackup(file: BackupFile, onProgress?: (m: string) => void) {
  if (file.app !== "hostel-management" || file.version !== 1) throw new Error("This is not a Hostel Management backup file.");
  if (!(await isDatabaseEmpty())) throw new Error("Restore is only allowed into an empty database (no floors, residents or payments).");
  let b = writeBatch(db);
  let n = 0;
  const restored: Record<string, number> = {};
  for (const c of BACKUP_COLLECTIONS) {
    const docs = Object.entries(file.data[c] ?? {});
    onProgress?.(`Restoring ${c} (${docs.length})…`);
    for (const [id, d] of docs) {
      b.set(doc(db, c, id), decode(d) as Record<string, unknown>);
      if (++n >= 400) {
        await b.commit();
        b = writeBatch(db);
        n = 0;
      }
    }
    restored[c] = docs.length;
    // flush at collection boundaries so later collections can reference earlier ones
    if (n) {
      await b.commit();
      b = writeBatch(db);
      n = 0;
    }
  }
  const fb = writeBatch(db);
  writeAudit(fb, "backup.restore", "database", "all", `Restored backup created ${file.createdAt} by ${file.createdBy}`, { restored });
  fb.set(doc(db, "settings", "lastRestore"), { at: serverTimestamp(), from: file.createdAt });
  await fb.commit();
  await reloadAll();
  const mismatches = Object.entries(file.counts).filter(([c, k]) => (restored[c] ?? 0) !== k);
  return { restored, mismatches };
}
