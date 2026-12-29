// Self-registration: the office shares one link, residents fill in their own details, and the form
// waits under Registrations until the administrator admits the person.
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
} from "firebase/firestore";
import { db } from "../firebase";
import { nowISO, writeAudit } from "../audit";
import type { HostelSettings, Registration, RegistrationLink } from "../types";
import { normalizePhone } from "../utils-extra";
import { isISODate } from "../dates";

export type RegistrationInput = Omit<Registration, "id" | "token" | "status" | "residentId" | "handledAt" | "createdAt">;

export const registrationUrl = (token: string) => `${window.location.origin}/register/?k=${token}`;

function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
const publicInfo = (s: HostelSettings) => ({ hostelName: s.name, residentTypes: s.residentTypes, idTypes: s.idTypes });

/** The link in use, with the hostel name and lists it shows kept in step with Settings. */
export async function currentLink(settings: HostelSettings): Promise<RegistrationLink | null> {
  const s = await getDocs(query(collection(db, "registrationLinks"), where("active", "==", true), limit(1)));
  if (s.empty) return null;
  const link = { id: s.docs[0].id, ...s.docs[0].data() } as RegistrationLink;
  const info = publicInfo(settings);
  const shown = { hostelName: link.hostelName, residentTypes: link.residentTypes, idTypes: link.idTypes };
  if (JSON.stringify(info) !== JSON.stringify(shown)) await updateDoc(s.docs[0].ref, info);
  return { ...link, ...info };
}

async function deactivateAll(b: ReturnType<typeof writeBatch>) {
  const s = await getDocs(query(collection(db, "registrationLinks"), where("active", "==", true)));
  s.docs.forEach((d) => b.update(d.ref, { active: false }));
}

/** Create a link. Any earlier link stops working. */
export async function createLink(settings: HostelSettings): Promise<RegistrationLink> {
  const id = newToken();
  const data = { active: true, ...publicInfo(settings) };
  const b = writeBatch(db);
  await deactivateAll(b);
  b.set(doc(db, "registrationLinks", id), { ...data, createdAt: serverTimestamp() });
  writeAudit(b, "registration.link", "registration", "link", "Created a new registration link");
  await b.commit();
  return { id, ...data };
}

export async function turnOffLink() {
  const b = writeBatch(db);
  await deactivateAll(b);
  writeAudit(b, "registration.link", "registration", "link", "Turned off the registration link");
  await b.commit();
}

/** Public: what the form needs to show. Null when the link is wrong or switched off. */
export async function openLink(token: string): Promise<RegistrationLink | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  const s = await getDoc(doc(db, "registrationLinks", token));
  return s.exists() && s.data().active ? ({ id: s.id, ...s.data() } as RegistrationLink) : null;
}

/** Public: send the form. The security rules check every field again. */
export async function submitRegistration(token: string, r: RegistrationInput) {
  const phone = normalizePhone(r.phone);
  if (!r.fullName.trim()) throw new Error("Enter your full name.");
  if (phone.length < 10 || phone.length > 15) throw new Error("Enter a phone number with at least 10 digits.");
  for (const [label, v] of [["Second phone number", r.altPhone], ["Emergency contact phone", r.emergencyPhone]]) {
    const n = normalizePhone(v);
    if (n && (n.length < 10 || n.length > 15)) throw new Error(`${label} must have at least 10 digits.`);
  }
  if (!isISODate(r.joinDate)) throw new Error("Choose the date you will join.");
  if (r.days !== null && (!Number.isInteger(r.days) || r.days < 1 || r.days > 365)) throw new Error("Number of days must be between 1 and 365.");
  await setDoc(doc(collection(db, "registrations")), {
    token, fullName: r.fullName.trim(), phone, altPhone: normalizePhone(r.altPhone), type: r.type, occupation: r.occupation.trim(),
    address: r.address.trim(), emergencyName: r.emergencyName.trim(), emergencyPhone: normalizePhone(r.emergencyPhone),
    emergencyRelation: r.emergencyRelation.trim(), idType: r.idType, idNumber: r.idNumber.trim(), stay: r.stay, days: r.days,
    joinDate: r.joinDate, notes: r.notes.trim(), status: "new", residentId: null, handledAt: null, createdAt: serverTimestamp(),
  });
}

const byNewest = (a: Registration, b: Registration) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0);

export async function newRegistrations(): Promise<Registration[]> {
  const s = await getDocs(query(collection(db, "registrations"), where("status", "==", "new")));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as Registration).sort(byNewest);
}
export async function recentRegistrations(max = 200): Promise<Registration[]> {
  const s = await getDocs(query(collection(db, "registrations"), orderBy("createdAt", "desc"), limit(max)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as Registration);
}
export async function getRegistration(id: string): Promise<Registration | null> {
  const s = await getDoc(doc(db, "registrations", id));
  return s.exists() ? ({ id: s.id, ...s.data() } as Registration) : null;
}

/** The form has become (or already belongs to) a resident record. */
export async function acceptRegistration(id: string, residentId: string) {
  await updateDoc(doc(db, "registrations", id), { status: "accepted", residentId, handledAt: nowISO() });
}

export async function deleteRegistration(r: Registration) {
  await deleteDoc(doc(db, "registrations", r.id));
  const b = writeBatch(db);
  writeAudit(b, "registration.delete", "registration", r.id, `Deleted the registration form of ${r.fullName}`);
  await b.commit();
}
