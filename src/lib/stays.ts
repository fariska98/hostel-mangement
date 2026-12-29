// Dormitory rooms and fixed-day stays. A dormitory is an ordinary room whose category says so, which
// means beds, occupancy and history work the same way; it only gets its own screen and its own terms.
import { addDays, daysBetween, formatDate, todayISO } from "./dates";
import { formatINR } from "./money";
import type { Bed, CurrentStay, Resident, Room } from "./types";

export const DORM_CATEGORY = "Dormitory";
export const isDormCategory = (category: string) => /dorm/i.test(category);
export const isDormRoom = (room: Pick<Room, "category"> | null | undefined) => !!room && isDormCategory(room.category);
export const roomTitle = (room: Pick<Room, "category" | "number">) =>
  isDormRoom(room) ? (/dorm/i.test(room.number) ? room.number : `Dormitory ${room.number}`) : `Room ${room.number}`;

/** Last day of a stay: 15 days from the 1st ends on the 15th. */
export const termEndDate = (startDate: string, days: number) => addDays(startDate, days - 1);

/** Residents billed every month. Fixed-day stays are billed once, for the whole stay. */
export const isBilledMonthly = (r: Pick<Resident, "current">) => !!r.current && !r.current.term;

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

/** "₹5,000", or "₹5,000 bottom, ₹4,500 top" where the two differ. */
export function roomRentLabel(room: Room) {
  if (room.upperRent == null) return room.defaultRent === null ? "" : formatINR(room.defaultRent);
  return [room.defaultRent !== null && `${formatINR(room.defaultRent)} bottom`, `${formatINR(room.upperRent)} top`].filter(Boolean).join(", ");
}
