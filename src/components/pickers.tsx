"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import type { Bed, Resident, Room } from "@/lib/types";
import { Input } from "@/components/ui/input";
import { NativeSelect, BED_STYLES } from "./common";
import { Choice } from "./stay-terms";
import { DECK_LABEL, bedRates, deckSuffix, isDormRoom, roomRentLabel, roomTitle } from "@/lib/stays";
import { formatINR } from "@/lib/money";
import { naturalCompare } from "@/lib/utils-extra";

export function ResidentPicker({ value, onChange, filter, placeholder = "Search by name, ID or phone…", autoFocus }: {
  value: string | null; onChange: (r: Resident | null) => void; filter?: (r: Resident) => boolean; placeholder?: string; autoFocus?: boolean;
}) {
  const { residents } = useStore(["residents"]);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const selected = residents.find((r) => r.id === value) ?? null;
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return residents
      .filter((r) => (filter ? filter(r) : r.status !== "archived"))
      .filter((r) => !s || r.nameLower.includes(s) || r.code.toLowerCase().includes(s) || r.phone.includes(s) || (r.current?.bedCode ?? "").toLowerCase().includes(s))
      .slice(0, 30);
  }, [residents, q, filter]);

  if (selected && !open)
    return (
      <button
        type="button"
        onClick={() => { setOpen(true); setQ(""); }}
        className="flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-input px-2.5 text-left text-sm hover:bg-muted"
      >
        <span className="truncate">
          <span className="font-medium">{selected.fullName}</span>{" "}
          <span className="text-muted-foreground">{selected.code}{selected.current ? ` · ${selected.current.bedCode}` : ""}</span>
        </span>
        <span className="text-xs text-muted-foreground">Change</span>
      </button>
    );

  return (
    <div className="relative">
      <Input
        autoFocus={autoFocus || open}
        value={q}
        placeholder={placeholder}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && (
        <div className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border bg-popover p-1 shadow-md">
          {list.length === 0 && <div className="px-2 py-3 text-center text-xs text-muted-foreground">No matching residents</div>}
          {list.map((r) => (
            <button
              type="button"
              key={r.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(r); setOpen(false); setQ(""); }}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
            >
              <span className="truncate">
                {r.fullName} <span className="text-xs text-muted-foreground">{r.code} · {r.phone}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{r.current?.bedCode ?? r.status}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Floor → room → bed chooser that only allows available, active beds. Rooms and dormitories are listed apart. */
export function BedPicker({ value, onChange, excludeBedId, initialKind = "room" }: {
  value: string | null; onChange: (bed: Bed, room: Room) => void; excludeBedId?: string; initialKind?: "room" | "dormitory";
}) {
  const store = useStore(["floors", "rooms", "beds"]);
  const [kind, setKind] = useState(initialKind);
  const hasDorms = store.rooms.some((r) => r.active && isDormRoom(r));
  const rooms = store.rooms.filter((r) => isDormRoom(r) === (hasDorms && kind === "dormitory"));
  const roomIds = new Set(rooms.map((r) => r.id));
  const beds = store.beds.filter((b) => roomIds.has(b.roomId));
  const activeFloors = store.floors.filter((f) => f.active);
  const [floorId, setFloorId] = useState<string>("");
  const [onlyFree, setOnlyFree] = useState(true);
  // Start on a floor that actually has a free bed of this kind.
  const fId = floorId || (activeFloors.find((f) => beds.some((b) => b.floorId === f.id && b.active && b.status === "available")) ?? activeFloors[0])?.id || "";
  const roomList = rooms
    .filter((r) => r.active && r.floorId === fId)
    .map((r) => ({ room: r, beds: beds.filter((b) => b.roomId === r.id && b.active && b.id !== excludeBedId).sort((a, b) => naturalCompare(a.label, b.label)) }))
    .filter((x) => !onlyFree || x.beds.some((b) => b.status === "available"));
  const freeOnFloor = beds.filter((b) => b.floorId === fId && b.active && b.status === "available" && b.id !== excludeBedId).length;

  if (!activeFloors.length) return <p className="text-sm text-muted-foreground">No floors/rooms set up yet. Add them under Rooms &amp; Beds.</p>;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {hasDorms && <Choice label="Where" value={kind} onChange={(k) => { setKind(k); setFloorId(""); }} options={[["room", "Rooms"], ["dormitory", "Dormitory"]]} />}
        <NativeSelect value={fId} onChange={(e) => setFloorId(e.target.value)} className="w-auto">
          {activeFloors.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name} ({beds.filter((b) => b.floorId === f.id && b.active && b.status === "available" && b.id !== excludeBedId).length} free)
            </option>
          ))}
        </NativeSelect>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} /> Only rooms with free beds
        </label>
      </div>
      <div className="grid max-h-72 gap-2 overflow-y-auto pr-1">
        {roomList.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{freeOnFloor ? "No rooms" : "No free beds on this floor"}</p>}
        {roomList.map(({ room, beds: rb }) => (
          <div key={room.id} className="rounded-lg border p-2">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-medium">{roomTitle(room)}</span>
              <span className="text-muted-foreground">
                {room.category}
                {roomRentLabel(room) && ` · ${roomRentLabel(room)}`}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {rb.map((b) => {
                const free = b.status === "available";
                return (
                  <button
                    type="button"
                    key={b.id}
                    disabled={!free}
                    onClick={() => onChange(b, room)}
                    title={free ? `Select bed ${b.code}${deckSuffix(b)}` : BED_STYLES[b.status].label}
                    className={cn(
                      "min-w-12 rounded-md border px-2 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      BED_STYLES[b.status].tile,
                      value === b.id && "ring-2 ring-primary ring-offset-1",
                    )}
                  >
                    {b.label}
                    {b.deck && (
                      <span className="block font-normal">
                        {DECK_LABEL[b.deck]}{bedRates(room, b).monthly !== null && ` ${formatINR(bedRates(room, b).monthly)}`}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
