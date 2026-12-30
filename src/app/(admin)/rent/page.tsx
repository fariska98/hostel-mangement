"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { MoreHorizontal } from "lucide-react";
import { useStore } from "@/lib/store";
import type { ChargeStatus, RentCharge, Resident } from "@/lib/types";
import { chargesForMonth, generateLedger } from "@/lib/services/rent";
import { currentMonth, lastDayOfMonth, monthLabel } from "@/lib/dates";
import { isBilledMonthly, rentForMonth } from "@/lib/stays";
import { formatINR, paiseToNumber, sumPaise } from "@/lib/money";
import { errMsg, naturalCompare } from "@/lib/utils-extra";
import { exportTable } from "@/lib/export";
import {
  ChargeStatusBadge, ConfirmDialog, EmptyState, ExportMenu, LoadingBlock, MonthNav, NativeSelect, PageHeader, Pager, SearchInput, StatCard, TableWrap, usePagination,
} from "@/components/common";
import { AdjustChargeDialog, PaymentDialog } from "@/components/dialogs";
import { Button } from "@/components/ui/button";
import { NoteButton, NoteDialog } from "@/components/notes";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function RentLedgerPage() {
  const { residents, floors, settings, loading } = useStore();
  const [month, setMonth] = useState(currentMonth());
  const [charges, setCharges] = useState<RentCharge[] | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ChargeStatus | "all" | "open">("all");
  const [floorId, setFloorId] = useState("all");
  const [pay, setPay] = useState<{ residentId: string; month: string } | null>(null);
  const [adjust, setAdjust] = useState<RentCharge | null>(null);
  const [confirmGen, setConfirmGen] = useState(false);
  const [note, setNote] = useState<Resident | null>(null);
  const resById = useMemo(() => new Map(residents.map((r) => [r.id, r])), [residents]);

  const load = useCallback(async () => {
    setCharges(null);
    try {
      setCharges(await chargesForMonth(month));
    } catch (e) {
      toast.error(errMsg(e));
      setCharges([]);
    }
  }, [month]);
  useEffect(() => {
    load();
  }, [load]);

  const billed = new Set((charges ?? []).map((c) => c.residentId));
  const unbilled = residents.filter((r) => r.status === "active" && isBilledMonthly(r) && r.current!.startDate <= lastDayOfMonth(month) && !billed.has(r.id));
  const toBill = unbilled.map((r) => rentForMonth(r, month));
  const byDays = toBill.filter((x) => x.days !== null).length;

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (charges ?? [])
      .filter((c) => status === "all" || (status === "open" ? c.status !== "paid" : c.status === status))
      .filter((c) => floorId === "all" || c.floorId === floorId)
      .filter((c) => !s || c.residentName.toLowerCase().includes(s) || c.residentCode.toLowerCase().includes(s) || c.bedCode.toLowerCase().includes(s))
      .sort((a, b) => naturalCompare(a.bedCode || "zzz", b.bedCode || "zzz") || a.residentName.localeCompare(b.residentName));
  }, [charges, q, status, floorId]);
  const pg = usePagination(filtered, 50);

  const all = charges ?? [];
  const due = sumPaise(all.map((c) => c.amountDue));
  const paid = sumPaise(all.map((c) => c.amountPaid));
  const today = new Date();
  const overdue = month < currentMonth() || (month === currentMonth() && today.getDate() > settings.rentDueDay);

  if (loading) return <LoadingBlock />;

  return (
    <>
      <PageHeader
        title="Rent Ledger"
        description="Rent by calendar month; people who join during a month pay for their days. Partial and multiple payments per month are supported."
        actions={
          <>
            <ExportMenu
              disabled={!filtered.length}
              onExport={(f) =>
                exportTable<RentCharge>(`rent-ledger-${month}`, [
                  { header: "Month", value: (c) => monthLabel(c.month) },
                  { header: "Resident ID", value: (c) => c.residentCode },
                  { header: "Resident", value: (c) => c.residentName },
                  { header: "Room", value: (c) => c.roomNumber },
                  { header: "Bed", value: (c) => c.bedCode },
                  { header: "Rent due", value: (c) => paiseToNumber(c.amountDue) },
                  { header: "Paid", value: (c) => paiseToNumber(c.amountPaid) },
                  { header: "Balance", value: (c) => paiseToNumber(c.amountDue - c.amountPaid) },
                  { header: "Status", value: (c) => c.status },
                  { header: "Notes", value: (c) => resById.get(c.residentId)?.notes },
                ], filtered, f, monthLabel(month))
              }
            />
            <Button onClick={() => setPay({ residentId: "", month })}>Record payment</Button>
          </>
        }
      />

      <MonthNav month={month} onChange={setMonth} />
      <h2 className="mb-3 hidden text-lg font-semibold print:block">{settings.name} – Rent ledger {monthLabel(month)}</h2>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Rent expected" value={formatINR(due)} hint={`${all.length} resident(s) billed`} />
        <StatCard label="Collected" value={formatINR(paid)} tone="good" hint={due ? `${Math.round((paid / due) * 100)}%` : undefined} />
        <StatCard label="Outstanding" value={formatINR(due - paid)} tone={due - paid > 0 ? "bad" : "good"} hint={overdue && due - paid > 0 ? "Past due day" : undefined} />
        <StatCard label="Paid / partial / unpaid" value={`${all.filter((c) => c.status === "paid").length} / ${all.filter((c) => c.status === "partial").length} / ${all.filter((c) => c.status === "due").length}`} />
      </div>

      {charges && unbilled.length > 0 && (
        <div className="mb-4 flex flex-col gap-3 rounded-xl border border-[#fcd98a] bg-warning-soft p-4 sm:flex-row sm:items-center sm:justify-between print:hidden">
          <div className="text-sm text-warning-ink">
            <b>{unbilled.length}</b> staying resident(s) are not billed for {monthLabel(month)} ({formatINR(sumPaise(toBill.map((x) => x.amount)))}).
            <div className="mt-1 text-xs opacity-80">{unbilled.slice(0, 6).map((r) => r.fullName).join(", ")}{unbilled.length > 6 ? "…" : ""}</div>
          </div>
          <Button onClick={() => setConfirmGen(true)}>Generate ledger</Button>
        </div>
      )}

      <div className="mb-3 grid gap-2 sm:grid-cols-4 print:hidden">
        <SearchInput value={q} onChange={setQ} placeholder="Resident or bed…" className="sm:col-span-2" />
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="all">All statuses</option>
          <option value="open">Unpaid + partial</option>
          <option value="due">Unpaid</option>
          <option value="partial">Partial</option>
          <option value="paid">Paid</option>
        </NativeSelect>
        <NativeSelect value={floorId} onChange={(e) => setFloorId(e.target.value)}>
          <option value="all">All floors</option>
          {floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </NativeSelect>
      </div>

      {charges === null ? <LoadingBlock /> : all.length === 0 ? (
        <EmptyState title={`No rent billed for ${monthLabel(month)}`}>
          {unbilled.length ? "Generate the ledger to bill every staying resident their rent." : "No staying residents for this month."}
        </EmptyState>
      ) : (
        <>
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Resident</TableHead>
                  <TableHead>Bed</TableHead>
                  <TableHead className="text-right">Rent due</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="print:hidden" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pg.slice.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Link href={`/residents/view/?id=${c.residentId}`} className="font-medium hover:underline">{c.residentName}</Link>{" "}
                      <NoteButton resident={resById.get(c.residentId)} onOpen={setNote} />
                      <div className="text-xs text-muted-foreground">{c.residentCode}{c.source === "stay" ? " · fixed-day stay" : ""}{c.days ? ` · joined this month, ${c.days} day${c.days === 1 ? "" : "s"}` : ""}{c.adjustments?.length ? " · corrected" : ""}</div>
                    </TableCell>
                    <TableCell>{c.bedCode || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatINR(c.amountDue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatINR(c.amountPaid)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatINR(c.amountDue - c.amountPaid)}</TableCell>
                    <TableCell><ChargeStatusBadge status={c.status} /></TableCell>
                    <TableCell className="text-right whitespace-nowrap print:hidden">
                      {c.status !== "paid" && <Button size="xs" variant="outline" onClick={() => setPay({ residentId: c.residentId, month: c.month })}>Pay</Button>}
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />}><MoreHorizontal /></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {resById.has(c.residentId) && (
                            <DropdownMenuItem onClick={() => setNote(resById.get(c.residentId)!)}>{resById.get(c.residentId)!.notes ? "Open note" : "Add note…"}</DropdownMenuItem>
                          )}
                          <DropdownMenuItem onClick={() => setAdjust(c)}>Correct rent due…</DropdownMenuItem>
                          <DropdownMenuItem render={<Link href={`/residents/view/?id=${c.residentId}`} />}>Open resident</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2}>Total ({filtered.length})</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(sumPaise(filtered.map((c) => c.amountDue)))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(sumPaise(filtered.map((c) => c.amountPaid)))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(sumPaise(filtered.map((c) => c.amountDue - c.amountPaid)))}</TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              </TableFooter>
            </Table>
          </TableWrap>
          <Pager {...pg} />
        </>
      )}

      <ConfirmDialog
        open={confirmGen}
        onOpenChange={setConfirmGen}
        title={`Generate rent ledger for ${monthLabel(month)}?`}
        description={`${unbilled.length} resident(s) will be billed ${formatINR(sumPaise(toBill.map((x) => x.amount)))} in total.${byDays ? ` ${byDays} joined during ${monthLabel(month)} and will be billed only for their days.` : ""} You can correct any amount afterwards.`}
        confirmLabel="Generate"
        onConfirm={async () => {
          try {
            const n = await generateLedger(month);
            toast.success(`${n} rent entr${n === 1 ? "y" : "ies"} created`);
            setConfirmGen(false);
            load();
          } catch (e) {
            toast.error(errMsg(e));
          }
        }}
      />
      <PaymentDialog open={!!pay} onOpenChange={(o) => !o && setPay(null)} residentId={pay?.residentId || null} month={pay?.month} onDone={load} />
      <NoteDialog resident={note} onClose={() => setNote(null)} />
      <AdjustChargeDialog charge={adjust} open={!!adjust} onOpenChange={(o) => !o && setAdjust(null)} onDone={load} />
    </>
  );
}
