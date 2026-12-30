"use client";

// How a person pays for a bed: a monthly rent, or one price for a number of days.
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Field, MoneyInput } from "./common";
import { formatDate, isISODate, monthLabel, monthOf } from "@/lib/dates";
import { formatINR, paiseToRupeesString, toPaise } from "@/lib/money";
import { bedRates, partMonthRent, termEndDate } from "@/lib/stays";
import type { Bed, Paise, Room } from "@/lib/types";

export interface StayTerms {
  /** Null until chosen: some days in a dormitory, monthly in a room. */
  mode: "days" | "monthly" | null;
  days: string;
  amount: string;
  rent: string;
  /** Rent for the month of joining when typed by hand; null follows the days. */
  first: string | null;
  /** What the chosen bed suggested. A figure typed over it is kept when another bed or length is chosen. */
  dayRate: Paise | null;
  autoRent: string;
  autoAmount: string;
}
/** `days` as asked for by the person: a number, null for monthly, left out when not known. */
export const emptyTerms = (days?: number | null): StayTerms => ({
  mode: days === undefined ? null : days ? "days" : "monthly", days: String(days ?? 15), amount: "", rent: "", first: null, dayRate: null, autoRent: "", autoAmount: "",
});
const modeOf = (t: StayTerms, dorm: boolean) => t.mode ?? (dorm ? "days" : "monthly");

/** Price of a number of days at a daily rate, for a money field. Empty when there is no rate. */
export function daysPrice(days: string, rate: Paise | null) {
  const n = Number(days);
  return rate !== null && Number.isInteger(n) && n >= 1 && n <= 365 ? paiseToRupeesString(rate * n) : "";
}

const withDays = (t: StayTerms, days: string): StayTerms => {
  const autoAmount = daysPrice(days, t.dayRate);
  return { ...t, days, autoAmount, amount: t.amount === t.autoAmount ? autoAmount : t.amount };
};

/** Fill in the usual price of the chosen bed (top and bottom beds can differ). */
export function withBedRent(t: StayTerms, room: Room, bed: Bed): StayTerms {
  const { monthly, daily } = bedRates(room, bed);
  const autoRent = monthly !== null ? paiseToRupeesString(monthly) : "";
  return withDays({ ...t, dayRate: daily, autoRent, rent: t.rent === t.autoRent ? autoRent : t.rent }, t.days);
}

/** Values for admitResident. Throws a readable message when something is missing. */
export function parseTerms(t: StayTerms, dorm: boolean, startDate: string) {
  if (modeOf(t, dorm) === "days") {
    const days = Number(t.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("Enter the number of days, from 1 to 365.");
    const amount = toPaise(t.amount);
    if (amount === null) throw new Error("Enter the amount for the whole stay.");
    return { monthlyRent: 0, term: { days, amount }, firstRent: null };
  }
  const monthlyRent = toPaise(t.rent);
  if (monthlyRent === null) throw new Error("Enter the agreed monthly rent.");
  const part = partMonthRent(startDate, monthlyRent);
  const first = part && t.first !== null ? toPaise(t.first) : null;
  if (part && t.first !== null && first === null) throw new Error("Enter the rent for the month of joining.");
  return { monthlyRent, term: null, firstRent: first === part?.amount ? null : first };
}

const PRESETS = [7, 10, 15, 30];

export function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-fit flex-wrap gap-1 rounded-lg bg-muted p-1">
      {options.map(([v, l]) => (
        <button
          key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={cn("rounded-md px-3 py-1 text-sm transition-colors", value === v ? "bg-surface font-medium text-brand-ink shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export function DayPresets({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {PRESETS.map((d) => (
        <button
          key={d} type="button" aria-pressed={value === String(d)} onClick={() => onChange(String(d))}
          className={cn("rounded-full border px-3 py-1 text-xs transition-colors", value === String(d) ? "border-brand bg-brand-soft font-medium text-brand-ink" : "hover:bg-muted")}
        >
          {d} days
        </button>
      ))}
    </div>
  );
}

export function StayTermsFields({ value, onChange, dorm, startDate }: { value: StayTerms; onChange: (v: StayTerms) => void; dorm: boolean; startDate: string }) {
  const days = Number(value.days);
  const end = isISODate(startDate) && Number.isInteger(days) && days >= 1 && days <= 365 ? termEndDate(startDate, days) : null;
  const mode = modeOf(value, dorm);
  const rent = toPaise(value.rent);
  const part = rent !== null && rent > 0 ? partMonthRent(startDate, rent) : null;
  return (
    <div className="grid gap-3">
      <Choice label="Billing" value={mode} onChange={(m) => onChange({ ...value, mode: m })} options={dorm ? [["days", "For some days"], ["monthly", "Monthly"]] : [["monthly", "Monthly"], ["days", "For some days"]]} />
      {mode === "monthly" ? (
        <div className={cn("grid items-start gap-3", part && "grid-cols-2")}>
          <Field label="Monthly rent" required hint="Billed every month in the rent ledger">
            <MoneyInput value={value.rent} onChange={(r) => onChange({ ...value, rent: r })} required />
          </Field>
          {part && (
            <Field label={`Rent for ${monthLabel(monthOf(startDate))}`} required hint={`${part.days} day${part.days === 1 ? "" : "s"} at ${formatINR(Math.round(rent! / 30))} a day = ${formatINR(part.amount)}`}>
              <MoneyInput value={value.first ?? paiseToRupeesString(part.amount)} onChange={(first) => onChange({ ...value, first })} required />
            </Field>
          )}
        </div>
      ) : (
        <>
          <DayPresets value={value.days} onChange={(d) => onChange(withDays(value, d))} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Number of days" required hint={end ? `Last day ${formatDate(end)}` : undefined}>
              <Input type="number" min={1} max={365} value={value.days} onChange={(e) => onChange(withDays(value, e.target.value))} required />
            </Field>
            <Field label="Amount for the whole stay" required hint={value.dayRate !== null ? `Usual price ${formatINR(value.dayRate)} a day. Billed once` : "Billed once"}>
              <MoneyInput value={value.amount} onChange={(amount) => onChange({ ...value, amount })} required />
            </Field>
          </div>
        </>
      )}
    </div>
  );
}
