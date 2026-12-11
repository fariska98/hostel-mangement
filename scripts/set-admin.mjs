// Usage: npm run set-admin -- <admin uid>
// Writes the administrator's Firebase Auth user ID into firestore.rules and storage.rules.
// Find the UID in Firebase console → Authentication → Users (the "User UID" column).
// A UID is used rather than an e-mail so the rules (which may be in a public repo) reveal nothing
// personal, and so nobody can claim admin by signing up with the admin's e-mail first.
import { readFileSync, writeFileSync } from "node:fs";

const uid = (process.argv[2] || "").trim();
if (!/^[A-Za-z0-9_-]{6,128}$/.test(uid)) {
  console.error("Usage: npm run set-admin -- <admin uid>   (from Firebase console → Authentication → Users)");
  process.exit(1);
}
for (const f of ["firestore.rules", "storage.rules"]) {
  const src = readFileSync(f, "utf8");
  const out = src.replace(/request\.auth\.uid == "[^"]*"/g, `request.auth.uid == "${uid}"`);
  if (out === src && !src.includes(`"${uid}"`)) {
    console.error(`${f}: admin check not found`);
    process.exit(1);
  }
  writeFileSync(f, out);
  console.log(`${f}: admin set to ${uid}`);
}
console.log("Now deploy the rules:  npm run deploy:rules");
