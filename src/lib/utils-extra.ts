export function errMsg(e: unknown): string {
  if (e instanceof Error) {
    const code = (e as { code?: string }).code;
    if (code === "permission-denied") return "Permission denied. Only the administrator account can make this change.";
    if (code === "unavailable") return "Network unavailable. Check your internet connection and try again.";
    // A missing or still-building composite index (new project, or just after a deploy). The console
    // link in Firebase's message is for developers; the indexes ship with the app, so it only needs time.
    if (code === "failed-precondition" && /index/i.test(e.message)) {
      return "The database is still preparing this view (it can take a few minutes after setup). Please try again shortly.";
    }
    return e.message.replace(/^Firebase(Error)?:\s*/, "");
  }
  return String(e);
}

export function normalizePhone(p: string): string {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length > 10 && d.startsWith("91") ? d.slice(-10) : d;
}

export function bedLabelFor(index: number): string {
  // 0 -> A, 25 -> Z, 26 -> AA ...
  let s = "";
  let n = index;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function naturalCompare(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}
