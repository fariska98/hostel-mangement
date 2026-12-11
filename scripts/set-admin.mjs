// Usage: npm run set-admin -- admin@yourhostel.com
// Writes the administrator e-mail into firestore.rules and storage.rules. Deploy the rules afterwards.
import { readFileSync, writeFileSync } from "node:fs";

const email = (process.argv[2] || "").trim().toLowerCase();
if (!/^[^\s@"]+@[^\s@"]+\.[^\s@"]+$/.test(email)) {
  console.error("Usage: npm run set-admin -- admin@yourhostel.com");
  process.exit(1);
}
for (const f of ["firestore.rules", "storage.rules"]) {
  const src = readFileSync(f, "utf8");
  const out = src.replace(/request\.auth\.token\.email == "[^"]*"/g, `request.auth.token.email == "${email}"`);
  writeFileSync(f, out);
  console.log(`${f}: admin set to ${email}`);
}
console.log("Now deploy the rules:  npm run deploy:rules");
