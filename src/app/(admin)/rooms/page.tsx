"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import type { Bed, Floor, Resident, Room } from "@/lib/types";
import { saveFloor, saveRoom, setBedStatus, setFloorActive, setRoomActive } from "@/lib/services/inventory";
import { admitResident } from "@/lib/services/allocations";
import { formatINR, paiseToRupeesString, toPaise } from "@/lib/money";
import { formatDate, todayISO } from "@/lib/dates";
import { errMsg, naturalCompare } from "@/lib/utils-extra";
import {
  BED_STYLES, BedStatusBadge, ConfirmDialog, EmptyState, Field, KV, LoadingBlock, MoneyInput, NativeSelect, PageHeader, Spinner,
} from "@/components/common";
import { ResidentPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export default function RoomsPage() {
  const { floors, rooms, beds, residents, settings, loading } = useStore();
  const [showInactive, setShowInactive] = useState(false);
  const [floorFilter, setFloorFilter] = useState("all");
  const [floorDlg, setFloorDlg] = useState<Floor | "new" | null>(null);
  const [roomDlg, setRoomDlg] = useState<{ room: Room | null; floorId: string } | null>(null);
  const [bedDlg, setBedDlg] = useState<Bed | null>(null);
  const [toggle, setToggle] = useState<{ kind: "floor"; item: Floor } | { kind: "room"; item: Room } | null>(null);

  const resById = useMemo(() => new Map(residents.map((r) => [r.id, r])), [residents]);
  const visibleFloors = floors.filter((f) => (showInactive || f.active) && (floorFilter === "all" || f.id === floorFilter));
  const activeBeds = beds.filter((b) => b.active);
  const counts = {
    available: activeBeds.filter((b) => b.status === "available").length,
    occupied: activeBeds.filter((b) => b.status === "occupied").length,
    maintenance: activeBeds.filter((b) => b.status === "maintenance").length,
  };

  if (loading) return <LoadingBlock />;

  return (
    <>
      <PageHeader
        title="Rooms & Beds"
        description={`${activeBeds.length} beds · ${counts.occupied} occupied · ${counts.available} available · ${counts.maintenance} maintenance`}
        actions={
          <>
            <Button variant="outline" onClick={() => setFloorDlg("new")}><Plus /> Floor</Button>
            <Button onClick={() => setRoomDlg({ room: null, floorId: floors.find((f) => f.active)?.id ?? "" })} disabled={!floors.some((f) => f.active)}>
              <Plus /> Room
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3 text-xs">
        <NativeSelect value={floorFilter} onChange={(e) => setFloorFilter(e.target.value)} className="w-auto">
          <option value="all">All floors</option>
          {floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </NativeSelect>
        <label className="flex items-center gap-1.5 text-muted-foreground">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show deactivated
        </label>
        <div className="ml-auto flex flex-wrap gap-2">
          {(["available", "occupied", "maintenance"] as const).map((s) => (
            <span key={s} className="flex items-center gap-1.5"><span className={cn("size-3 rounded-[3px]", BED_STYLES[s].dot)} />{BED_STYLES[s].label}</span>
          ))}
        </div>
      </div>

      {floors.length === 0 && (
        <EmptyState title="No floors yet">
          Add a floor, then rooms with their bed capacity. Or use <Link href="/import/" className="underline">Excel Import</Link> to create rooms from your workbook.
        </EmptyState>
      )}

      <div className="grid gap-6">
        {visibleFloors.map((floor) => {
          const fRooms = rooms.filter((r) => r.floorId === floor.id && (showInactive || r.active)).sort((a, b) => naturalCompare(a.number, b.number));
          const fBeds = activeBeds.filter((b) => b.floorId === floor.id);
          return (
            <section key={floor.id} className={cn("rounded-xl border bg-card p-4", !floor.active && "opacity-60")}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{floor.name} {!floor.active && <span className="text-xs font-normal text-muted-foreground">(deactivated)</span>}</h2>
                  <p className="text-xs text-muted-foreground">
                    {fRooms.length} rooms · {fBeds.length} beds · {fBeds.filter((b) => b.status === "occupied").length} occupied · {fBeds.filter((b) => b.status === "available").length} free
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setRoomDlg({ room: null, floorId: floor.id })} disabled={!floor.active}><Plus /> Room</Button>
                  <Button size="sm" variant="ghost" onClick={() => setFloorDlg(floor)}><Pencil /> Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => setToggle({ kind: "floor", item: floor })}>{floor.active ? "Deactivate" : "Reactivate"}</Button>
                </div>
              </div>
              {fRooms.length === 0 ? <p className="py-4 text-sm text-muted-foreground">No rooms on this floor.</p> : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {fRooms.map((room) => {
                    const rb = beds.filter((b) => b.roomId === room.id && b.active).sort((a, b) => naturalCompare(a.label, b.label));
                    return (
                      <div key={room.id} className={cn("rounded-lg border p-3", !room.active && "opacity-60")}>
                        <div className="mb-2 flex items-start justify-between gap-2">
                          <button className="text-left" onClick={() => setRoomDlg({ room, floorId: room.floorId })}>
                            <div className="font-medium hover:underline">Room {room.number}</div>
                            <div className="text-xs text-muted-foreground">
                              {room.category} · {room.capacity} bed{room.capacity > 1 ? "s" : ""}
                              {room.defaultRent !== null && ` · ${formatINR(room.defaultRent)}`}
                            </div>
                          </button>
                          <span className="text-xs tabular-nums text-muted-foreground">{rb.filter((b) => b.status === "occupied").length}/{rb.length}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {rb.map((b) => {
                            const r = b.residentId ? resById.get(b.residentId) : undefined;
                            return (
                              <button
                                key={b.id}
                                onClick={() => setBedDlg(b)}
                                className={cn("min-w-0 rounded-md border-2 px-2.5 py-2 text-left text-[13px] transition-colors", BED_STYLES[b.status].tile)}
                                title={`${b.code} – ${BED_STYLES[b.status].label}${r ? `: ${r.fullName}` : ""}`}
                              >
                                <div className="flex items-center gap-1.5 font-semibold"><span className={cn("size-2 rounded-full", BED_STYLES[b.status].dot)} />{b.label}</div>
                                <div className="truncate">{r ? r.fullName : BED_STYLES[b.status].label}</div>
                              </button>
                            );
                          })}
                        </div>
                        {!room.active && <p className="mt-2 text-xs text-muted-foreground">Deactivated</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>

      <FloorDialog floor={floorDlg} floors={floors} onClose={() => setFloorDlg(null)} />
      <RoomDialog state={roomDlg} floors={floors} categories={settings.roomCategories} onClose={() => setRoomDlg(null)} onToggle={(room) => { setRoomDlg(null); setToggle({ kind: "room", item: room }); }} />
      <BedDialog bed={bedDlg} rooms={rooms} resident={bedDlg?.residentId ? resById.get(bedDlg.residentId) : undefined} onClose={() => setBedDlg(null)} />
      <ConfirmDialog
        open={!!toggle}
        onOpenChange={(o) => !o && setToggle(null)}
        title={toggle ? `${toggle.item.active ? "Deactivate" : "Reactivate"} ${toggle.kind === "floor" ? toggle.item.name : `room ${(toggle.item as Room).number}`}?` : ""}
        description={toggle?.item.active ? "Deactivated items are hidden from allocation and occupancy counts. History is kept. Occupied beds must be vacated first." : "It will be available for allocation again."}
        confirmLabel={toggle?.item.active ? "Deactivate" : "Reactivate"}
        destructive={toggle?.item.active}
        onConfirm={async () => {
          if (!toggle) return;
          try {
            if (toggle.kind === "floor") await setFloorActive(toggle.item, !toggle.item.active);
            else await setRoomActive(toggle.item as Room, !toggle.item.active);
            toast.success("Saved");
            setToggle(null);
          } catch (e) {
            toast.error(errMsg(e));
          }
        }}
      />
    </>
  );
}

function FloorDialog({ floor, floors, onClose }: { floor: Floor | "new" | null; floors: Floor[]; onClose: () => void }) {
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

function RoomDialog({ state, floors, categories, onClose, onToggle }: {
  state: { room: Room | null; floorId: string } | null; floors: Floor[]; categories: string[]; onClose: () => void; onToggle: (r: Room) => void;
}) {
  const [floorId, setFloorId] = useState("");
  const [number, setNumber] = useState("");
  const [category, setCategory] = useState("");
  const [capacity, setCapacity] = useState("2");
  const [rent, setRent] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!state) return;
    const r = state.room;
    setFloorId(r?.floorId ?? state.floorId);
    setNumber(r?.number ?? "");
    setCategory(r?.category ?? categories[0] ?? "");
    setCapacity(String(r?.capacity ?? 2));
    setRent(r?.defaultRent != null ? paiseToRupeesString(r.defaultRent) : "");
    setNotes(r?.notes ?? "");
  }, [state, categories]);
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
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const dr = rent.trim() ? toPaise(rent) : null;
              if (rent.trim() && dr === null) throw new Error("Default rent is not a valid amount.");
              await saveRoom({ id: state?.room?.id, floorId, number, category, capacity: Number(capacity), defaultRent: dr, notes });
              toast.success("Room saved");
              onClose();
            } catch (err) {
              toast.error(errMsg(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{state?.room ? `Edit room ${state.room.number}` : "Add room"}</DialogTitle>
            <DialogDescription>Beds are created automatically from the capacity (A, B, C…). Reducing capacity retires free beds only.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Floor" required>
              <NativeSelect value={floorId} onChange={(e) => setFloorId(e.target.value)} required>
                {floors.filter((f) => f.active || f.id === floorId).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Room number / name" required><Input value={number} onChange={(e) => setNumber(e.target.value)} required autoFocus /></Field>
            <Field label="Category" required>
              <NativeSelect value={category} onChange={(e) => presetCapacity(e.target.value)}>
                {cats.map((c) => <option key={c}>{c}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Bed capacity" required><Input type="number" min={1} max={50} value={capacity} onChange={(e) => setCapacity(e.target.value)} required /></Field>
          </div>
          <Field label="Default monthly rent per bed" hint="Pre-filled when admitting; can be changed per resident"><MoneyInput value={rent} onChange={setRent} /></Field>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <DialogFooter>
            {state?.room && (
              <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => onToggle(state.room!)} disabled={busy}>
                {state.room.active ? "Deactivate room" : "Reactivate room"}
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

function BedDialog({ bed, rooms, resident, onClose }: { bed: Bed | null; rooms: Room[]; resident?: Resident; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [admitting, setAdmitting] = useState(false);
  const [rid, setRid] = useState<string | null>(null);
  const [date, setDate] = useState(todayISO());
  const [rent, setRent] = useState("");
  const room = rooms.find((r) => r.id === bed?.roomId);
  useEffect(() => {
    setAdmitting(false);
    setRid(null);
    setDate(todayISO());
    setRent(room?.defaultRent != null ? paiseToRupeesString(room.defaultRent) : "");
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
          <DialogDescription>Room {room?.number} · {room?.category}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-3">
          <KV label="Status"><BedStatusBadge status={bed.status} /></KV>
          <KV label="Bed ID">{bed.code}</KV>
          {resident && (
            <>
              <KV label="Resident"><Link className="text-primary hover:underline" href={`/residents/view/?id=${resident.id}`}>{resident.fullName}</Link></KV>
              <KV label="Since">{formatDate(resident.current?.startDate)}</KV>
              <KV label="Monthly rent">{formatINR(resident.current?.monthlyRent)}</KV>
              <KV label="Phone">{resident.phone}</KV>
            </>
          )}
        </dl>
        {bed.status === "available" && admitting && (
          <div className="grid gap-3 rounded-lg border p-3">
            <Field label="Resident (without a bed)" required>
              <ResidentPicker value={rid} onChange={(r) => setRid(r?.id ?? null)} filter={(r) => !r.current && r.status !== "archived"} autoFocus />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Admission date" required><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
              <Field label="Monthly rent" required><MoneyInput value={rent} onChange={setRent} /></Field>
            </div>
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
                  const r = toPaise(rent);
                  if (r === null) throw new Error("Enter the monthly rent.");
                  await admitResident({ residentId: rid!, bedId: bed.id, startDate: date, monthlyRent: r });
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
