// Creates the administrator account in the local Auth emulator (password: admin12345).
// The e-mail is read from firestore.rules so it always matches the rules being emulated.
import { readFileSync } from "node:fs";

const rules = readFileSync("firestore.rules", "utf8");
const email = rules.match(/request\.auth\.token\.email == "([^"]+)"/)[1];
const password = process.argv[2] || "admin12345";
const res = await fetch("http://127.0.0.1:9098/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, returnSecureToken: true }),
});
const body = await res.json();
if (!res.ok && !String(body?.error?.message).includes("EMAIL_EXISTS")) {
  console.error("Failed:", body);
  process.exit(1);
}
console.log(`Emulator admin ready: ${email} / ${password}`);
