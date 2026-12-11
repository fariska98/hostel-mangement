import type { Paise } from "./types";

/** Parse user/Excel input in rupees into integer paise without float arithmetic on strings. */
export function toPaise(input: unknown): Paise | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    return Math.round(input * 100);
  }
  const s = String(input).replace(/[,\s₹]|rs\.?|inr/gi, "").trim();
  if (s === "") return null;
  if (!/^-?\d*(\.\d{0,2})?$/.test(s) || s === "-" || s === ".") return null;
  const neg = s.startsWith("-");
  const [i = "0", f = ""] = s.replace("-", "").split(".");
  const v = parseInt(i || "0", 10) * 100 + parseInt((f + "00").slice(0, 2), 10);
  return neg ? -v : v;
}

const fmt0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const fmt2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatINR(paise: Paise | null | undefined): string {
  if (paise === null || paise === undefined) return "—";
  return paise % 100 === 0 ? fmt0.format(paise / 100) : fmt2.format(paise / 100);
}

/** Plain number string for inputs / exports, e.g. 450050 -> "4500.50" */
export function paiseToRupeesString(paise: Paise): string {
  const neg = paise < 0;
  const a = Math.abs(paise);
  const s = `${Math.floor(a / 100)}${a % 100 ? "." + String(a % 100).padStart(2, "0") : ""}`;
  return neg ? "-" + s : s;
}

/** Number in rupees for spreadsheet export (exact to 2 dp). */
export function paiseToNumber(paise: Paise): number {
  return Number(paiseToRupeesString(paise));
}

export function sumPaise(values: Paise[]): Paise {
  return values.reduce((a, b) => a + b, 0);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r) parts.push(r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? " " + ONES[r % 10] : ""}`);
  return parts.join(" ");
}
/** Indian-system amount in words, e.g. 125050 paise -> "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only" */
export function amountInWords(paise: Paise): string {
  const rupees = Math.floor(Math.abs(paise) / 100);
  const ps = Math.abs(paise) % 100;
  const words = (n: number): string => {
    if (n === 0) return "Zero";
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const rest = n % 1000;
    return [crore && `${words(crore)} Crore`, lakh && `${below1000(lakh)} Lakh`, thousand && `${below1000(thousand)} Thousand`, rest && below1000(rest)]
      .filter(Boolean)
      .join(" ");
  };
  return `Rupees ${words(rupees)}${ps ? ` and ${below1000(ps)} Paise` : ""} Only`;
}
