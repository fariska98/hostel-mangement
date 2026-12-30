"use client";

// Everyone who has left the hostel, latest first, with where they stayed and any money still open.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import type { Allocation, RentCharge, Resident } from "@/lib/types";
import { lastStays } from "@/lib/services/allocations";
import { unpaidCharges } from "@/lib/services/rent";
import { formatINR, paiseToNumber } from "@/lib/money";
import { formatDate, todayISO } from "@/lib/dates";
import { isDormRoom } from "@/lib/stays";
import { errMsg } from "@/lib/utils-extra";
import { exportTable } from "@/lib/export";
import {
  Avatar, EmptyState, ExportMenu, Field, LoadingBlock, NativeSelect, PageHeader, Pager, Pill, SearchInput, StatStrip, TableWrap, usePagination,
} from "@/components/common";
import { AdmitDialog, PaymentDialog } from "@/components/dialogs";
import { NoteButton, NoteDialog } from "@/components/notes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export default function VacatedPage() {
  const { residents, rooms, settings, loading } = useStore();
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [place, setPlace] = useState<"all" | "room" | "dorm">("all");
  const [money, setMoney] = useState<"all" | "unpaid" | "deposit">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [archived, setArchived] = useState(false);
  const [stays, setStays] = useState<Map<string, Allocation> | null>(null);
  const [unpaid, setUnpaid] = useState<RentCharge[] | null>(null);
  const [admit, setAdmit] = useState<Resident | null>(null);
  const [pay, setPay] = useState<{ residentId: string; month: string } | null>(null);
  const [note, setNote] = useState<Resident | null>(null);

  const load = useCallback(() => {
    lastStays().then(setStays).catch((e) => toast.error(errMsg(e)));
    unpaidCharges(2000).then(setUnpaid).catch((e) => toast.error(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  // Unpaid charges come oldest month first, so the first one found is the month to pay next.
  const dues = useMemo(() => {
    const m = new Map<string, { balance: number; month: string }>();
    for (const c of unpaid ?? []) {
      const e = m.get(c.residentId);
      m.set(c.residentId, { balance: (e?.balance ?? 0) + c.amountDue - c.amountPaid, month: e?.month ?? c.month });
    }
    return m;
  }, [unpaid]);

  const archivedCount = useMemo(() => residents.filter((r) => r.status === "archived").length, [residents]);
  // Old imported records can have no leaving date; they go last.
  const people = useMemo(
    () => residents
      .filter((r) => r.status === "vacated" || (archived && r.status === "archived"))
      .sort((a, b) => (b.vacatedDate ?? "").localeCompare(a.vacatedDate ?? "") || a.nameLower.localeCompare(b.nameLower)),
    [residents, archived],
  );
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    const dorms = new Set(rooms.filter(isDormRoom).map((r) => r.id));
    return people.filter((r) => {
      const stay = stays?.get(r.id);
      if (type !== "all" && r.type !== type) return false;
      if (place !== "all" && (!stay || dorms.has(stay.roomId) !== (place === "dorm"))) return false;
      if (money === "unpaid" && !dues.has(r.id)) return false;
      if (money === "deposit" && r.deposit.balance <= 0) return false;
      if (from && (r.vacatedDate ?? "") < from) return false;
      if (to && (!r.vacatedDate || r.vacatedDate > to)) return false;
      return !s || r.nameLower.includes(s) || r.code.toLowerCase().includes(s) || r.occupation.toLowerCase().includes(s) ||
        (digits.length >= 3 && (r.phone.includes(digits) || r.altPhone.includes(digits))) || (stay?.bedCode ?? "").toLowerCase().includes(s);
    });
  }, [people, rooms, stays, dues, q, type, place, money, from, to]);
  const pg = usePagination(list, 25);

  if (loading) return <LoadingBlock />;

  const month = todayISO().slice(0, 7);
  const owed = people.reduce((a, r) => a + (dues.get(r.id)?.balance ?? 0), 0);
  const held = people.reduce((a, r) => a + r.deposit.balance, 0);
  const ready = stays !== null && unpaid !== null;

  return (
    <>
      <PageHeader
        title="Vacated"
        description="Everyone who has left the hostel, latest first"
        actions={
          <ExportMenu
            disabled={!list.length || !ready}
            onExport={(f) => exportTable<Resident>("vacated", [
              { header: "Resident ID", value: (r) => r.code }, { header: "Name", value: (r) => r.fullName }, { header: "Type", value: (r) => r.type },
              { header: "Phone", value: (r) => r.phone }, { header: "Alternate contact", value: (r) => r.altPhone },
              { header: "Occupation / institution", value: (r) => r.occupation }, { header: "Address", value: (r) => r.address },
              { header: "Emergency contact", value: (r) => [r.emergencyName, r.emergencyPhone, r.emergencyRelation].filter(Boolean).join(" / ") },
              { header: "Last bed", value: (r) => stays?.get(r.id)?.bedCode }, { header: "Floor", value: (r) => stays?.get(r.id)?.floorName },
              { header: "Joined", value: (r) => r.admissionDate }, { header: "Left", value: (r) => r.vacatedDate }, { header: "Reason", value: (r) => r.vacateReason },
              { header: "Unpaid rent", value: (r) => paiseToNumber(dues.get(r.id)?.balance ?? 0) },
              { header: "Deposit held", value: (r) => paiseToNumber(r.deposit.balance) }, { header: "Notes", value: (r) => r.notes },
            ], list, f, "Vacated")}
          />
        }
      />

      <StatStrip className="mb-6" items={[
        { label: "Left in all", value: people.length },
        { label: "Left this month", value: people.filter((r) => r.vacatedDate?.startsWith(month)).length },
        { label: "Unpaid rent", value: unpaid === null ? "…" : formatINR(owed), tone: owed ? "bad" : "default" },
        { label: "Deposits held", value: formatINR(held), tone: held ? "warn" : "default", hint: "Not yet returned or adjusted" },
      ]} />

      <div className="mb-3 grid grid-cols-2 items-end gap-2 lg:grid-cols-7 print:hidden">
        <SearchInput value={q} onChange={setQ} placeholder="Name, phone, ID or bed…" className="col-span-2" />
        <NativeSelect aria-label="Resident type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="all">All types</option>
          {settings.residentTypes.map((t) => <option key={t}>{t}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Stayed in" value={place} onChange={(e) => setPlace(e.target.value as typeof place)}>
          <option value="all">All places</option>
          <option value="room">Rooms</option>
          <option value="dorm">Dormitory</option>
        </NativeSelect>
        <NativeSelect aria-label="Money" value={money} onChange={(e) => setMoney(e.target.value as typeof money)} className="col-span-2 lg:col-span-1">
          <option value="all">All dues</option>
          <option value="unpaid">Unpaid rent</option>
          <option value="deposit">Deposit held</option>
        </NativeSelect>
        <Field label="Left from"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Left up to"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      {archivedCount > 0 && (
        <label className="mb-3 flex w-fit items-center gap-2 text-sm text-muted-foreground print:hidden">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Also show archived records ({archivedCount})
        </label>
      )}

      {list.length === 0 ? (
        <EmptyState title={people.length ? "Nobody matches these filters" : "Nobody has left yet"}>
          {!people.length && "When someone is vacated, their record moves here with all its details."}
        </EmptyState>
      ) : (
        <>
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Person</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Last bed</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead>Left</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead className="text-right">Unpaid</TableHead>
                  <TableHead className="text-right">Deposit held</TableHead>
                  <TableHead className="print:hidden" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pg.slice.map((r) => {
                  const due = dues.get(r.id);
                  const stay = stays?.get(r.id);
                  return (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Avatar name={r.fullName} seed={r.id} size={34} />
                          <div className="min-w-0">
                            <Link href={`/residents/view/?id=${r.id}`} className="font-medium hover:text-brand">{r.fullName}</Link>{" "}
                            <NoteButton resident={r} onOpen={setNote} />
                            <div className="text-xs text-muted-foreground">{r.code} · {r.type}</div>
                            {r.status === "archived" && <Pill>Archived</Pill>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums">{r.phone || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {stays === null ? "…" : stay?.bedCode || "—"}
                        {stay?.floorName && <div className="text-xs text-muted-foreground">{stay.floorName}</div>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{formatDate(r.admissionDate)}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDate(r.vacatedDate)}</TableCell>
                      <TableCell className="max-w-48 whitespace-normal">{r.vacateReason || "—"}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", due && "font-medium text-negative")}>{unpaid === null ? "…" : formatINR(due?.balance ?? 0)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatINR(r.deposit.balance)}</TableCell>
                      <TableCell className="text-right whitespace-nowrap print:hidden">
                        {due && <Button size="xs" variant="outline" onClick={() => setPay({ residentId: r.id, month: due.month })}>Pay</Button>}{" "}
                        {r.status === "vacated" && <Button size="xs" variant="outline" onClick={() => setAdmit(r)}>Re-admit</Button>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableWrap>
          <Pager {...pg} />
        </>
      )}

      {admit && <AdmitDialog open resident={admit} onOpenChange={(o) => !o && setAdmit(null)} onDone={load} />}
      <PaymentDialog open={!!pay} onOpenChange={(o) => !o && setPay(null)} residentId={pay?.residentId} month={pay?.month} onDone={load} />
      <NoteDialog resident={note} onClose={() => setNote(null)} />
    </>
  );
}
