// Creates the administrator account in the local Auth emulator: admin@example.com / admin12345.
// The account gets the same user ID that firestore.rules names as admin, so the emulated rules apply
// exactly as in production.
import { readFileSync } from "node:fs";

const rules = readFileSync("firestore.rules", "utf8");
const uid = rules.match(/request\.auth\.uid == "([^"]+)"/)[1];
const email = "admin@example.com";
const password = process.argv[2] || "admin12345";
const base = "http://127.0.0.1:9098/identitytoolkit.googleapis.com/v1/projects/demo-hostel/accounts";
const headers = { "Content-Type": "application/json", Authorization: "Bearer owner" };

// Remove an earlier emulator admin with this e-mail but a different UID (e.g. after set-admin).
const found = await fetch(`${base}:lookup`, { method: "POST", headers, body: JSON.stringify({ email: [email] }) }).then((r) => r.json());
for (const u of found.users ?? []) {
  if (u.localId !== uid) await fetch(`${base}:delete`, { method: "POST", headers, body: JSON.stringify({ localId: u.localId }) });
}
if ((found.users ?? []).some((u) => u.localId === uid)) {
  console.log(`Emulator admin already exists: ${email} (uid ${uid})`);
  process.exit(0);
}
const res = await fetch(base, { method: "POST", headers, body: JSON.stringify({ localId: uid, email, password }) });
const body = await res.json();
if (!res.ok) {
  console.error("Failed:", body);
  process.exit(1);
}
console.log(`Emulator admin ready: ${email} / ${password} (uid ${uid})`);
