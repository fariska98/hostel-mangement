"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowRight, Pencil, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import type { Bed, Floor, Room } from "@/lib/types";
import { setFloorActive, setRoomActive } from "@/lib/services/inventory";
import { DECK_LABEL, dayRentLabel, isDormRoom, roomRentLabel } from "@/lib/stays";
import { errMsg, naturalCompare } from "@/lib/utils-extra";
import { BED_STYLES, ConfirmDialog, EmptyState, LoadingBlock, NativeSelect, PageHeader } from "@/components/common";
import { BedDialog, FloorDialog, RoomDialog } from "@/components/room-dialogs";
import { Button } from "@/components/ui/button";

export default function RoomsPage() {
  const { floors, rooms: allRooms, beds, residents, settings, loading } = useStore();
  // Dormitories have their own page.
  const rooms = allRooms.filter((r) => !isDormRoom(r));
  const roomIds = new Set(rooms.map((r) => r.id));
  const dormCount = allRooms.filter((r) => r.active && isDormRoom(r)).length;
  const [showInactive, setShowInactive] = useState(false);
  const [floorFilter, setFloorFilter] = useState("all");
  const [floorDlg, setFloorDlg] = useState<Floor | "new" | null>(null);
  const [roomDlg, setRoomDlg] = useState<{ room: Room | null; floorId: string } | null>(null);
  const [bedDlg, setBedDlg] = useState<Bed | null>(null);
  const [toggle, setToggle] = useState<{ kind: "floor"; item: Floor } | { kind: "room"; item: Room } | null>(null);

  const resById = useMemo(() => new Map(residents.map((r) => [r.id, r])), [residents]);
  const visibleFloors = floors.filter((f) => (showInactive || f.active) && (floorFilter === "all" || f.id === floorFilter));
  const activeBeds = beds.filter((b) => b.active && roomIds.has(b.roomId));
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
                              {roomRentLabel(room) && ` · ${roomRentLabel(room)}`}
                              {dayRentLabel(room) && <div>{dayRentLabel(room)} a day</div>}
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
                                <div className="flex items-center gap-1.5 font-semibold"><span className={cn("size-2 rounded-full", BED_STYLES[b.status].dot)} />{b.label}{b.deck && <span className="font-normal">{DECK_LABEL[b.deck]}</span>}</div>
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

      {dormCount > 0 && (
        <Link href="/dormitory/" className="mt-6 inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-ink">
          {dormCount} dormitor{dormCount === 1 ? "y is" : "ies are"} on the Dormitory page <ArrowRight className="size-3.5" />
        </Link>
      )}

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
