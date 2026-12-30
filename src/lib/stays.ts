// Dormitory rooms, fixed-day stays and the rent for a part month. A dormitory is an ordinary room whose category says so, which
// means beds, occupancy and history work the same way; it only gets its own screen and its own terms.
import { addDays, daysBetween, formatDate, isISODate, lastDayOfMonth, monthOf, todayISO } from "./dates";
import { formatINR } from "./money";
import type { Bed, CurrentStay, Paise, Resident, Room } from "./types";

export const DORM_CATEGORY = "Dormitory";
export const isDormCategory = (category: string) => /dorm/i.test(category);
export const isDormRoom = (room: Pick<Room, "category"> | null | undefined) => !!room && isDormCategory(room.category);
export const roomTitle = (room: Pick<Room, "category" | "number">) =>
  isDormRoom(room) ? (/dorm/i.test(room.number) ? room.number : `Dormitory ${room.number}`) : `Room ${room.number}`;

/** Last day of a stay: 15 days from the 1st ends on the 15th. */
export const termEndDate = (startDate: string, days: number) => addDays(startDate, days - 1);

/** Residents billed every month. Fixed-day stays are billed once, for the whole stay. */
export const isBilledMonthly = (r: Pick<Resident, "current">) => !!r.current && !r.current.term;

/**
 * Rent for the month someone joins in, for the days they stay, counting the day they join: joining on
 * 20 Nov is 11 of 30 days, on 20 Dec 12 of 31. Joining on the 1st is a full month (null).
 * Rounded to whole rupees.
 */
export function partMonthRent(startDate: string, monthlyRent: Paise): { days: number; monthDays: number; amount: Paise } | null {
  const day = isISODate(startDate) ? Number(startDate.slice(8)) : 1;
  if (day === 1) return null;
  const monthDays = Number(lastDayOfMonth(monthOf(startDate)).slice(8));
  const days = monthDays - day + 1;
  return { days, monthDays, amount: Math.round((monthlyRent * days) / (monthDays * 100)) * 100 };
}

/** What a monthly resident owes for `month`: the full rent, or a share of it in the month they joined. */
export function rentForMonth(r: Pick<Resident, "current" | "admissionDate">, month: string): { amount: Paise; days: number | null } {
  const c = r.current;
  if (!c || c.term) return { amount: 0, days: null };
  // The admission date, not the start in this bed: moving to another bed is not joining again.
  const start = c.monthlyFrom ?? r.admissionDate;
  const part = start && monthOf(start) === month ? partMonthRent(start, c.monthlyRent) : null;
  if (!part) return { amount: c.monthlyRent, days: null };
  return { amount: c.firstRent?.month === month ? c.firstRent.amount : part.amount, days: part.days };
}

/**
 * What a monthly resident owes for the month they leave in: the days stayed, counting the day they leave.
 * Leaving on the last day is the same as staying on. Null for a fixed-day stay, which is billed once.
 */
export function rentUntil(r: Pick<Resident, "current" | "admissionDate">, leaving: string): { days: number; monthDays: number; amount: Paise; earlier: Paise } | null {
  const c = r.current;
  if (!c || c.term || !isISODate(leaving)) return null;
  const month = monthOf(leaving);
  const start = c.monthlyFrom ?? r.admissionDate;
  const from = start && monthOf(start) === month ? Number(start.slice(8)) : 1;
  const monthDays = Number(lastDayOfMonth(month).slice(8));
  const last = Number(leaving.slice(8));
  const days = Math.max(1, last - from + 1);
  const amount = last === monthDays ? rentForMonth(r, month).amount : Math.round((c.monthlyRent * days) / (monthDays * 100)) * 100;
  const earlier = c.earlierRent?.month === month ? c.earlierRent.amount : 0;
  return { days, monthDays, amount: amount + earlier, earlier };
}

export const daysLeft = (endDate: string, today = todayISO()) => daysBetween(today, endDate);
/** True from the day before the last day (day 14 of 15) until the person is extended or vacated. */
export const isEnding = (r: Pick<Resident, "current">, today = todayISO()) =>
  !!r.current?.term && daysLeft(r.current.term.endDate, today) <= 1;

export function daysLeftLabel(endDate: string, today = todayISO()) {
  const d = daysLeft(endDate, today);
  if (d < 0) return `${-d} day${d === -1 ? "" : "s"} over`;
  if (d === 0) return "Last day today";
  if (d === 1) return "Last day tomorrow";
  return `${d} days left`;
}

/** "₹5,000/month" or "₹1,500 for 15 days". */
export const stayRateLabel = (c: CurrentStay) =>
  c.term ? `${formatINR(c.term.amount)} for ${c.term.days} days` : `${formatINR(c.monthlyRent)}/month`;
export const stayPeriodLabel = (c: CurrentStay) =>
  c.term ? `${formatDate(c.term.startDate)} to ${formatDate(c.term.endDate)}` : `since ${formatDate(c.startDate)}`;

export const DECK_LABEL = { lower: "Bottom", upper: "Top" } as const;
export const deckSuffix = (bed: Pick<Bed, "deck"> | null | undefined) => (bed?.deck ? ` (${DECK_LABEL[bed.deck].toLowerCase()})` : "");

/** Usual price of one bed. A top bed without its own price costs the same as the others. */
export function bedRates(room: Room, bed: Pick<Bed, "deck">) {
  const upper = bed.deck === "upper";
  return {
    monthly: (upper ? room.upperRent : null) ?? room.defaultRent,
    daily: (upper ? room.upperDayRent : null) ?? room.dayRent ?? null,
  };
}

const priceLabel = (all: Paise | null, top: Paise | null) =>
  top === null ? (all === null ? "" : formatINR(all)) : [all !== null && `${formatINR(all)} bottom`, `${formatINR(top)} top`].filter(Boolean).join(", ");
/** "₹5,000", or "₹5,000 bottom, ₹4,500 top" where the two differ. */
export const roomRentLabel = (room: Room) => priceLabel(room.defaultRent, room.upperRent ?? null);
export const dayRentLabel = (room: Room) => priceLabel(room.dayRent ?? null, room.upperDayRent ?? null);
