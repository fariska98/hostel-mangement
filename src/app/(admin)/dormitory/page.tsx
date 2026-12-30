"use client";

// Everyone staying in a dormitory, in one list. Stays are usually for a number of days, so the list is
// ordered by who has to leave first.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { MoreHorizontal, Pencil, Plus } from "lucide-react";
import { useStore } from "@/lib/store";
import type { Bed, RentCharge, Resident, Room } from "@/lib/types";
import { unpaidCharges } from "@/lib/services/rent";
import { setRoomActive } from "@/lib/services/inventory";
import { formatINR, paiseToNumber } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { DECK_LABEL, dayRentLabel, daysLeft, daysLeftLabel, deckSuffix, isDormRoom, isEnding, roomRentLabel, roomTitle, stayRateLabel } from "@/lib/stays";
import { errMsg, naturalCompare } from "@/lib/utils-extra";
import { exportTable } from "@/lib/export";
import {
  Avatar, BED_STYLES, ConfirmDialog, EmptyState, ExportMenu, LinkButton, LoadingBlock, NativeSelect, PageHeader, Pill, SearchInput, StatStrip, TableWrap,
} from "@/components/common";
import { ExtendStayDialog, PaymentDialog, TransferDialog, VacateDialog } from "@/components/dialogs";
import { BedDialog, FloorDialog, RoomDialog } from "@/components/room-dialogs";
import { NoteButton, NoteDialog } from "@/components/notes";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

type Dlg = { kind: "extend" | "vacate" | "transfer"; resident: Resident } | null;

export default function DormitoryPage() {
  const { floors, rooms, beds, residents, settings, loading } = useStore();
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [show, setShow] = useState<"all" | "ending" | "days" | "monthly">("all");
  const [unpaid, setUnpaid] = useState<RentCharge[] | null>(null);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [pay, setPay] = useState<{ residentId: string; month?: string } | null>(null);
  const [note, setNote] = useState<Resident | null>(null);
  const [roomDlg, setRoomDlg] = useState<{ room: Room | null; floorId: string } | null>(null);
  const [newFloor, setNewFloor] = useState(false);
  const [toggle, setToggle] = useState<Room | null>(null);
  const [bedDlg, setBedDlg] = useState<Bed | null>(null);

  const load = useCallback(() => {
    unpaidCharges().then(setUnpaid).catch((e) => toast.error(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  const dorms = useMemo(() => rooms.filter(isDormRoom).sort((a, b) => Number(b.active) - Number(a.active) || naturalCompare(a.number, b.number)), [rooms]);
  const people = useMemo(() => {
    const ids = new Set(dorms.map((r) => r.id));
    // Fixed-day stays first, soonest last day on top; monthly residents after them by bed.
    return residents
      .filter((r) => r.current && ids.has(r.current.roomId))
      .sort((a, b) => (a.current!.term?.endDate ?? "9999").localeCompare(b.current!.term?.endDate ?? "9999") || naturalCompare(a.current!.bedCode, b.current!.bedCode));
  }, [dorms, residents]);

  // Unpaid charges come oldest month first, so the first one found is the month to pay next.
  const dues = useMemo(() => {
    const m = new Map<string, { balance: number; month: string }>();
    for (const c of unpaid ?? []) {
      const e = m.get(c.residentId);
      m.set(c.residentId, { balance: (e?.balance ?? 0) + c.amountDue - c.amountPaid, month: e?.month ?? c.month });
    }
    return m;
  }, [unpaid]);

  if (loading) return <LoadingBlock />;

  const s = q.trim().toLowerCase();
  const list = people.filter((r) =>
    (type === "all" || r.type === type) &&
    (show === "all" || (show === "ending" ? isEnding(r) : show === "days" ? !!r.current!.term : !r.current!.term)) &&
    (!s || r.nameLower.includes(s) || r.code.toLowerCase().includes(s) || r.phone.includes(s) || r.current!.bedCode.toLowerCase().includes(s)));
  const ending = people.filter((r) => isEnding(r)).length;
  const activeIds = new Set(dorms.filter((r) => r.active).map((r) => r.id));
  const dormBeds = beds.filter((b) => b.active && activeIds.has(b.roomId));
  const free = dormBeds.filter((b) => b.status === "available").length;
  const owed = people.reduce((a, r) => a + (dues.get(r.id)?.balance ?? 0), 0);
  const byId = new Map(residents.map((r) => [r.id, r]));
  const bedById = new Map(beds.map((b) => [b.id, b]));
  const firstFloor = floors.find((f) => f.active)?.id;

  return (
    <>
      <PageHeader
        title="Dormitory"
        description={`${people.length} staying · ${free} of ${dormBeds.length} beds free`}
        actions={
          <>
            {firstFloor
              ? <Button variant="outline" onClick={() => setRoomDlg({ room: null, floorId: firstFloor })}><Plus /> Dormitory</Button>
              : <Button variant="outline" onClick={() => setNewFloor(true)}><Plus /> Floor</Button>}
            <ExportMenu
              disabled={!list.length}
              onExport={(f) => exportTable<Resident>("dormitory", [
                { header: "Resident ID", value: (r) => r.code }, { header: "Name", value: (r) => r.fullName }, { header: "Phone", value: (r) => r.phone },
                { header: "Type", value: (r) => r.type }, { header: "Bed", value: (r) => r.current!.bedCode + deckSuffix(bedById.get(r.current!.bedId)) },
                { header: "From", value: (r) => r.current!.term?.startDate ?? r.current!.startDate }, { header: "Last day", value: (r) => r.current!.term?.endDate },
                { header: "Days", value: (r) => r.current!.term?.days ?? "Monthly" },
                { header: "Amount", value: (r) => paiseToNumber(r.current!.term?.amount ?? r.current!.monthlyRent) },
                { header: "Balance due", value: (r) => paiseToNumber(dues.get(r.id)?.balance ?? 0) }, { header: "Notes", value: (r) => r.notes },
              ], list, f, "Dormitory")}
            />
            {dorms.length > 0 && <LinkButton href="/residents/new/?stay=dormitory"><Plus /> New person</LinkButton>}
          </>
        }
      />

      {dorms.length === 0 ? (
        <EmptyState title="No dormitory yet">
          {firstFloor
            ? "Add a dormitory with its number of beds. People can then stay there for some days or by the month."
            : "Add a floor first, then the dormitory on it."}
        </EmptyState>
      ) : (
        <>
          <StatStrip className="mb-6" items={[
            { label: "Staying now", value: people.length },
            { label: "Free beds", value: free, tone: free ? "good" : "default" },
            { label: "Time ending", value: ending, tone: ending ? "warn" : "default", hint: "Last day tomorrow, today or already over" },
            { label: "Unpaid", value: unpaid === null ? "…" : formatINR(owed), tone: owed ? "bad" : "default" },
          ]} />

          <div className="mb-3 grid gap-2 sm:grid-cols-4 print:hidden">
            <SearchInput value={q} onChange={setQ} placeholder="Name, phone, ID or bed…" className="sm:col-span-2" />
            <NativeSelect aria-label="Resident type" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="all">Students, workers, all</option>
              {settings.residentTypes.map((t) => <option key={t}>{t}</option>)}
            </NativeSelect>
            <NativeSelect aria-label="Stay" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
              <option value="all">All stays</option>
              <option value="ending">Time ending</option>
              <option value="days">For some days</option>
              <option value="monthly">Monthly</option>
            </NativeSelect>
          </div>

          {list.length === 0 ? <EmptyState title={people.length ? "Nobody matches these filters" : "Nobody is staying in the dormitory"} /> : (
            <TableWrap>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Person</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Bed</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>Last day</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                    <TableHead className="print:hidden" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((r) => {
                    const c = r.current!;
                    const due = dues.get(r.id);
                    return (
                      <TableRow key={r.id}>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <Avatar name={r.fullName} seed={r.id} size={34} />
                            <div className="min-w-0">
                              <Link href={`/residents/view/?id=${r.id}`} className="font-medium hover:text-brand">{r.fullName}</Link>{" "}
                              <NoteButton resident={r} onOpen={setNote} />
                              <div className="text-xs text-muted-foreground">{r.code} · {r.type}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="tabular-nums">{r.phone || "—"}</TableCell>
                        <TableCell className="whitespace-nowrap">{c.bedCode}<span className="text-muted-foreground">{deckSuffix(bedById.get(c.bedId))}</span></TableCell>
                        <TableCell className="whitespace-nowrap">{formatDate(c.term?.startDate ?? c.startDate)}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          {c.term ? (
                            <>
                              {formatDate(c.term.endDate)}
                              <div className={cn("text-xs", daysLeft(c.term.endDate) < 0 ? "font-medium text-negative" : isEnding(r) ? "font-medium text-warning-ink" : "text-muted-foreground")}>
                                {daysLeftLabel(c.term.endDate)}
                              </div>
                            </>
                          ) : <Pill>Monthly</Pill>}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap tabular-nums">{stayRateLabel(c)}</TableCell>
                        <TableCell className={cn("text-right tabular-nums", due && "font-medium text-negative")}>{unpaid === null ? "…" : formatINR(due?.balance ?? 0)}</TableCell>
                        <TableCell className="text-right whitespace-nowrap print:hidden">
                          {due && <Button size="xs" variant="outline" onClick={() => setPay({ residentId: r.id, month: due.month })}>Pay</Button>}{" "}
                          {c.term && <Button size="xs" variant="outline" onClick={() => setDlg({ kind: "extend", resident: r })}>Extend</Button>}
                          <DropdownMenu>
                            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${r.fullName}`} />}><MoreHorizontal /></DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => setDlg({ kind: "vacate", resident: r })}>Vacate…</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setDlg({ kind: "transfer", resident: r })}>Move to another bed…</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setNote(r)}>{r.notes ? "Open note" : "Add note…"}</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableWrap>
          )}

          <h2 className="mt-8 mb-3 text-lg font-semibold print:hidden">Beds</h2>
          <div className="grid gap-4 print:hidden">
            {dorms.map((d) => {
              const db = beds.filter((b) => b.roomId === d.id && b.active).sort((a, b) => naturalCompare(a.label, b.label));
              return (
                <section key={d.id} className={cn("rounded-lg border bg-card p-4", !d.active && "opacity-60")}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div>
                      <h3 className="font-medium">{roomTitle(d)}{!d.active && " (deactivated)"}</h3>
                      <p className="text-xs text-muted-foreground">
                        {floors.find((f) => f.id === d.floorId)?.name} · {db.filter((b) => b.status === "occupied").length} of {db.length} beds taken{roomRentLabel(d) && ` · ${roomRentLabel(d)} a month`}{dayRentLabel(d) && ` · ${dayRentLabel(d)} a day`}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => setRoomDlg({ room: d, floorId: d.floorId })}><Pencil /> Edit</Button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
                    {db.map((b) => {
                      const r = b.residentId ? byId.get(b.residentId) : undefined;
                      return (
                        <button key={b.id} onClick={() => setBedDlg(b)} className={cn("min-w-0 rounded-md border-2 px-2.5 py-2 text-left text-[13px] transition-colors", BED_STYLES[b.status].tile)}>
                          <div className="flex items-center gap-1.5 font-semibold"><span className={cn("size-2 rounded-full", BED_STYLES[b.status].dot)} />{b.label}{b.deck && <span className="font-normal">{DECK_LABEL[b.deck]}</span>}</div>
                          <div className="truncate">{r?.fullName ?? BED_STYLES[b.status].label}</div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      {dlg?.kind === "extend" && <ExtendStayDialog open resident={dlg.resident} onOpenChange={(o) => !o && setDlg(null)} onDone={load} />}
      {dlg?.kind === "vacate" && <VacateDialog open resident={dlg.resident} onOpenChange={(o) => !o && setDlg(null)} onDone={load} />}
      {dlg?.kind === "transfer" && <TransferDialog open resident={dlg.resident} onOpenChange={(o) => !o && setDlg(null)} onDone={load} />}
      <PaymentDialog open={!!pay} onOpenChange={(o) => !o && setPay(null)} residentId={pay?.residentId} month={pay?.month} onDone={load} />
      <NoteDialog resident={note} onClose={() => setNote(null)} />
      <FloorDialog floor={newFloor ? "new" : null} floors={floors} onClose={() => setNewFloor(false)} />
      <RoomDialog dorm state={roomDlg} floors={floors} categories={settings.roomCategories} onClose={() => setRoomDlg(null)} onToggle={(r) => { setRoomDlg(null); setToggle(r); }} />
      <BedDialog bed={bedDlg} rooms={rooms} resident={bedDlg?.residentId ? byId.get(bedDlg.residentId) : undefined} onClose={() => { setBedDlg(null); load(); }} />
      <ConfirmDialog
        open={!!toggle} onOpenChange={(o) => !o && setToggle(null)}
        title={toggle ? `${toggle.active ? "Deactivate" : "Reactivate"} ${roomTitle(toggle)}?` : ""}
        description={toggle?.active ? "Its beds can no longer be given out. History is kept. Everyone staying there must be vacated or moved first." : "Its beds can be given out again."}
        confirmLabel={toggle?.active ? "Deactivate" : "Reactivate"} destructive={toggle?.active}
        onConfirm={async () => {
          try {
            await setRoomActive(toggle!, !toggle!.active);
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
