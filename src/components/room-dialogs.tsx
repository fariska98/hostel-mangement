"use client";

// Dialogs for floors, rooms and beds, shared by the Rooms & Beds and Dormitory pages.
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getState, useStore } from "@/lib/store";
import type { Bed, BedDeck, Floor, Resident, Room } from "@/lib/types";
import { planBeds, saveFloor, saveRoom, setBedStatus } from "@/lib/services/inventory";
import { admitResident } from "@/lib/services/allocations";
import { formatINR, paiseToRupeesString, toPaise } from "@/lib/money";
import { formatDate, todayISO } from "@/lib/dates";
import { DECK_LABEL, DORM_CATEGORY, bedRates, isDormCategory, isDormRoom, roomTitle, stayPeriodLabel } from "@/lib/stays";
import { errMsg } from "@/lib/utils-extra";
import { BedStatusBadge, Field, KV, MoneyInput, NativeSelect, Spinner } from "@/components/common";
import { ResidentPicker } from "@/components/pickers";
import { StayTermsFields, emptyTerms, parseTerms, withBedRent } from "@/components/stay-terms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function FloorDialog({ floor, floors, onClose }: { floor: Floor | "new" | null; floors: Floor[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [order, setOrder] = useState("1");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (floor === "new") {
      setName("");
      setOrder(String(floors.length + 1));
      setNotes("");
    } else if (floor) {
      setName(floor.name);
      setOrder(String(floor.order));
      setNotes(floor.notes);
    }
  }, [floor, floors.length]);
  return (
    <Dialog open={!!floor} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await saveFloor({ id: floor === "new" ? undefined : floor?.id, name, order: Number(order) || 0, notes });
              toast.success("Floor saved");
              onClose();
            } catch (err) {
              toast.error(errMsg(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <DialogHeader><DialogTitle>{floor === "new" ? "Add floor" : "Edit floor"}</DialogTitle></DialogHeader>
          <Field label="Floor name" required><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ground Floor" required autoFocus /></Field>
          <Field label="Display order" hint="Lower numbers are shown first"><Input type="number" value={order} onChange={(e) => setOrder(e.target.value)} /></Field>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Spinner />} Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Position = BedDeck | "single";
const NEXT_POSITION: Record<Position, Position> = { lower: "upper", upper: "single", single: "lower" };
const RENT_FIELDS = { defaultRent: "", upperRent: "", dayRent: "", upperDayRent: "" };

/** Add or edit a room, or with `dorm` a dormitory. Each offers only its own kind of category. */
export function RoomDialog({ state, floors, categories: allCategories, dorm = false, onClose, onToggle }: {
  state: { room: Room | null; floorId: string } | null; floors: Floor[]; categories: string[]; dorm?: boolean; onClose: () => void; onToggle: (r: Room) => void;
}) {
  const own = allCategories.filter((c) => isDormCategory(c) === dorm);
  const categories = own.length ? own : [dorm ? DORM_CATEGORY : "Room"];
  const firstCategory = categories[0] ?? "";
  const thing = dorm ? "dormitory" : "room";
  const [floorId, setFloorId] = useState("");
  const [number, setNumber] = useState("");
  const [category, setCategory] = useState("");
  const [capacity, setCapacity] = useState("2");
  const [rents, setRents] = useState(RENT_FIELDS);
  const [double, setDouble] = useState(false);
  const [positions, setPositions] = useState<Record<string, Position>>({});
  const { beds } = useStore(["beds"]);
  const roomBeds = beds.filter((b) => b.roomId === state?.room?.id);
  const n = Number(capacity);
  const labels = Number.isInteger(n) && n >= 1 && n <= 50 ? planBeds(roomBeds, n).labels : [];
  // Beds not set by hand pair up: A bottom, B top, C bottom…
  const positionOf = (label: string): Position => positions[label] ?? (labels.indexOf(label) % 2 ? "upper" : "lower");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!state) return;
    const r = state.room;
    const saved = (getState().beds ?? []).filter((b) => b.roomId === r?.id && b.active);
    const decked = saved.some((b) => b.deck);
    setDouble(decked);
    setPositions(decked ? Object.fromEntries(saved.map((b) => [b.label, b.deck ?? "single"])) : {});
    setFloorId(r?.floorId ?? state.floorId);
    setNumber(r?.number ?? "");
    setCategory(r?.category ?? firstCategory);
    setCapacity(String(r?.capacity ?? (dorm ? 10 : 2)));
    const money = (v: number | null | undefined) => (v != null ? paiseToRupeesString(v) : "");
    setRents({ defaultRent: money(r?.defaultRent), upperRent: money(r?.upperRent), dayRent: money(r?.dayRent), upperDayRent: money(r?.upperDayRent) });
    setNotes(r?.notes ?? "");
  }, [state, firstCategory, dorm]);
  const presetCapacity = (c: string) => {
    setCategory(c);
    const m = c.match(/^(\d+)/);
    if (m && !state?.room) setCapacity(m[1]);
  };
  const cats = category && !categories.includes(category) ? [...categories, category] : categories;
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid max-h-[85dvh] gap-4 overflow-y-auto"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const money = (v: string) => {
                const p = v.trim() ? toPaise(v) : null;
                if (v.trim() && p === null) throw new Error(`"${v}" is not a valid amount.`);
                return p;
              };
              await saveRoom({
                id: state?.room?.id, floorId, number, category, capacity: n, notes, defaultRent: money(rents.defaultRent),
                upperRent: double ? money(rents.upperRent) : null, dayRent: dorm ? money(rents.dayRent) : null,
                upperDayRent: dorm && double ? money(rents.upperDayRent) : null,
                decks: Object.fromEntries(labels.map((l) => { const p = positionOf(l); return [l, double && p !== "single" ? p : null]; })),
              });
              toast.success(dorm ? "Dormitory saved" : "Room saved");
              onClose();
            } catch (err) {
              toast.error(errMsg(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{state?.room ? `Edit ${thing} ${state.room.number}` : `Add ${thing}`}</DialogTitle>
            <DialogDescription>Beds are created automatically from the capacity (A, B, C…). Reducing capacity retires free beds only.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Floor" required>
              <NativeSelect value={floorId} onChange={(e) => setFloorId(e.target.value)} required>
                {floors.filter((f) => f.active || f.id === floorId).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </NativeSelect>
            </Field>
            <Field label={dorm ? "Dormitory name / number" : "Room number / name"} required hint={dorm ? "Used in bed names, e.g. D1-A" : undefined}><Input value={number} onChange={(e) => setNumber(e.target.value)} required autoFocus /></Field>
            <Field label="Category" required>
              <NativeSelect value={category} onChange={(e) => presetCapacity(e.target.value)}>
                {cats.map((c) => <option key={c}>{c}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Bed capacity" required><Input type="number" min={1} max={50} value={capacity} onChange={(e) => setCapacity(e.target.value)} required /></Field>
          </div>
          <div className="grid gap-3 rounded-lg border p-3">
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" checked={double} onChange={(e) => setDouble(e.target.checked)} /> Has double-decker beds
            </label>
            {double && (
              <>
                <p className="text-xs text-muted-foreground">Click a bed to change it: bottom, top or single. Single beds cost the same as bottom beds.</p>
                <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                  {labels.map((l) => {
                    const pos = positionOf(l);
                    return (
                      <button
                        key={l} type="button" onClick={() => setPositions({ ...positions, [l]: NEXT_POSITION[pos] })}
                        className={cn("rounded-md border px-2.5 py-1 text-xs", pos === "upper" ? "border-brand bg-brand-soft text-brand-ink" : pos === "single" ? "border-dashed" : "bg-muted")}
                      >
                        <b>{l}</b> {pos === "single" ? "Single" : DECK_LABEL[pos]}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            <div className="grid grid-cols-2 items-start gap-3">
              <Field label={double ? "Bottom bed, monthly rent" : "Monthly rent per bed"} className={double ? undefined : "col-span-2"}>
                <MoneyInput value={rents.defaultRent} onChange={(v) => setRents({ ...rents, defaultRent: v })} />
              </Field>
              {double && (
                <Field label="Top bed, monthly rent"><MoneyInput value={rents.upperRent} onChange={(v) => setRents({ ...rents, upperRent: v })} /></Field>
              )}
              {dorm && (
                <Field label={double ? "Bottom bed, price per day" : "Price per day per bed"} className={double ? undefined : "col-span-2"}>
                  <MoneyInput value={rents.dayRent} onChange={(v) => setRents({ ...rents, dayRent: v })} />
                </Field>
              )}
              {dorm && double && (
                <Field label="Top bed, price per day"><MoneyInput value={rents.upperDayRent} onChange={(v) => setRents({ ...rents, upperDayRent: v })} /></Field>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Filled in when you admit someone, and can be changed for each person. People already staying keep their rent.
              {double && " Leave the top bed empty if it costs the same."}
            </p>
          </div>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <DialogFooter>
            {state?.room && (
              <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => onToggle(state.room!)} disabled={busy}>
                {state.room.active ? "Deactivate" : "Reactivate"} {thing}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Spinner />} Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BedDialog({ bed, rooms, resident, onClose }: { bed: Bed | null; rooms: Room[]; resident?: Resident; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [admitting, setAdmitting] = useState(false);
  const [rid, setRid] = useState<string | null>(null);
  const [date, setDate] = useState(todayISO());
  const [terms, setTerms] = useState(emptyTerms());
  const room = rooms.find((r) => r.id === bed?.roomId);
  const dorm = isDormRoom(room);
  useEffect(() => {
    setAdmitting(false);
    setRid(null);
    setDate(todayISO());
    setTerms(room && bed ? withBedRent(emptyTerms(), room, bed) : emptyTerms());
  }, [bed, room]);
  if (!bed) return null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      onClose();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!bed} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Bed {bed.code}</DialogTitle>
          <DialogDescription>{room ? `${roomTitle(room)} · ${room.category}` : ""}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-3">
          <KV label="Status"><BedStatusBadge status={bed.status} /></KV>
          <KV label="Bed ID">{bed.code}</KV>
          {bed.deck && <KV label="Position">{DECK_LABEL[bed.deck]} of a double-decker</KV>}
          {room && !resident && bedRates(room, bed).monthly !== null && <KV label="Usual monthly rent">{formatINR(bedRates(room, bed).monthly)}</KV>}
          {room && !resident && dorm && bedRates(room, bed).daily !== null && <KV label="Usual price per day">{formatINR(bedRates(room, bed).daily)}</KV>}
          {resident && (
            <>
              <KV label="Resident"><Link className="text-primary hover:underline" href={`/residents/view/?id=${resident.id}`}>{resident.fullName}</Link></KV>
              <KV label="Since">{formatDate(resident.current?.startDate)}</KV>
              {resident.current?.term
                ? <KV label={`${resident.current.term.days}-day stay`}>{stayPeriodLabel(resident.current)}, {formatINR(resident.current.term.amount)}</KV>
                : <KV label="Monthly rent">{formatINR(resident.current?.monthlyRent)}</KV>}
              <KV label="Phone">{resident.phone}</KV>
            </>
          )}
        </dl>
        {bed.status === "available" && admitting && (
          <div className="grid gap-3 rounded-lg border p-3">
            <Field label="Resident (without a bed)" required>
              <ResidentPicker value={rid} onChange={(r) => setRid(r?.id ?? null)} filter={(r) => !r.current && r.status !== "archived"} autoFocus />
            </Field>
            <Field label="Admission date" required><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <StayTermsFields value={terms} onChange={setTerms} dorm={dorm} startDate={date} />
            <p className="text-xs text-muted-foreground">New person? <Link href="/residents/new/" className="underline">Create a resident record</Link> first.</p>
          </div>
        )}
        <DialogFooter>
          {bed.status === "available" && !admitting && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => run(() => setBedStatus(bed.id, "maintenance").then(() => { toast.success("Marked under maintenance"); }))}>Mark maintenance</Button>
              <Button onClick={() => setAdmitting(true)}>Admit resident here</Button>
            </>
          )}
          {bed.status === "available" && admitting && (
            <Button
              disabled={busy || !rid}
              onClick={() =>
                run(async () => {
                  await admitResident({ residentId: rid!, bedId: bed.id, startDate: date, ...parseTerms(terms, dorm) });
                  toast.success(`Admitted to ${bed.code}`);
                })
              }
            >
              {busy && <Spinner />} Confirm admission
            </Button>
          )}
          {bed.status === "maintenance" && (
            <Button disabled={busy} onClick={() => run(() => setBedStatus(bed.id, "available").then(() => { toast.success("Bed is available again"); }))}>
              {busy && <Spinner />} Mark available
            </Button>
          )}
          {bed.status === "occupied" && resident && (
            <Link href={`/residents/view/?id=${resident.id}`} className="text-sm text-primary hover:underline">Open resident to transfer or vacate →</Link>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
