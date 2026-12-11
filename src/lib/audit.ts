import { collection, doc, serverTimestamp, type Transaction, type WriteBatch } from "firebase/firestore";
import { auth, db } from "./firebase";

export function currentUserEmail(): string {
  return auth.currentUser?.email ?? "unknown";
}
export const nowISO = () => new Date().toISOString();

/** Add an audit-log entry to the same transaction/batch as the change it describes. */
export function writeAudit(
  w: Transaction | WriteBatch,
  action: string,
  entity: string,
  entityId: string,
  summary: string,
  details: Record<string, unknown> | null = null,
) {
  const ref = doc(collection(db, "auditLogs"));
  // Transaction and WriteBatch share the same set signature
  (w as WriteBatch).set(ref, {
    action,
    entity,
    entityId,
    summary,
    details: details ? JSON.parse(JSON.stringify(details)) : null,
    by: currentUserEmail(),
    at: serverTimestamp(),
  });
}
