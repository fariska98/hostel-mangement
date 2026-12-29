"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import type { Allocation, RentCharge, Resident } from "@/lib/types";
import { chargesInRange } from "@/lib/services/rent";
import { allocationsInRange } from "@/lib/services/allocations";
import { addMonths, currentMonth, firstDayOfMonth, formatDate, monthLabel, monthRange, todayISO } from "@/lib/dates";
import { formatINR, paiseToNumber, sumPaise } from "@/lib/money";
import { stayRateLabel } from "@/lib/stays";
import { errMsg, naturalCompare } from "@/lib/utils-extra";
import { exportTable, exportWorkbook } from "@/lib/export";
import { EmptyState, ExportMenu, Field, LoadingBlock, NativeSelect, PageHeader, ResidentStatusBadge, StatCard, TableWrap } from "@/components/common";
import { ResidentPicker } from "@/components/pickers";
import { RentStatement, useResidentFinance } from "@/components/statement";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const REPORTS = [
  ["residents", "Residents"],
  ["occupancy", "Occupancy"],
  ["collection", "Rent collection"],
  ["statement", "Resident statement"],
  ["deposits", "Deposits"],
  ["movement", "Admissions & moves"],
] as const;

export default function ReportsPage() {
  // A link may open a given report (/reports/?tab=collection). Rendered only after sign-in, so window exists.
  const [tab, setTab] = useState<string>(() => {
    const t = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("tab");
    return REPORTS.some(([id]) => id === t) ? t! : "residents";
  });
  const { settings, loading } = useStore();
  if (loading) return <LoadingBlock />;
  return (
    <>
      <PageHeader title="Reports" description="Filter, print or export to Excel / CSV." />
      <p className="mb-2 hidden text-sm font-semibold print:block">{settings.name} · printed {formatDate(todayISO())}</p>
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
        <div className="overflow-x-auto print:hidden">
          <TabsList>{REPORTS.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList>
        </div>
        <TabsContent value="residents" className="mt-4"><ResidentsReport /></TabsContent>
        <TabsContent value="occupancy" className="mt-4"><OccupancyReport /></TabsContent>
        <TabsContent value="collection" className="mt-4"><CollectionReport /></TabsContent>
        <TabsContent value="statement" className="mt-4"><StatementReport /></TabsContent>
        <TabsContent value="deposits" className="mt-4"><DepositReport /></TabsContent>
        <TabsContent value="movement" className="mt-4"><MovementReport /></TabsContent>
      </Tabs>
    </>
  );
}

function Toolbar({ children, onExport, disabled }: { children?: React.ReactNode; onExport: (f: "csv" | "xlsx") => void; disabled?: boolean }) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-2 print:hidden">
      {children}
      <div className="ml-auto flex gap-2"><ExportMenu onExport={onExport} disabled={disabled} /></div>
    </div>
  );
}

// ───────────────── Residents ─────────────────
function ResidentsReport() {
  const { residents, floors, settings } = useStore();
  const [status, setStatus] = useState("active");
  const [type, setType] = useState("all");
  const [floorId, setFloorId] = useState("all");
  const rows = residents
    .filter((r) => (status === "all" || r.status === status) && (type === "all" || r.type === type) && (floorId === "all" || r.current?.floorId === floorId))
    .sort((a, b) => naturalCompare(a.current?.bedCode ?? "zz", b.current?.bedCode ?? "zz") || a.fullName.localeCompare(b.fullName));
  return (
    <>
      <Toolbar
        disabled={!rows.length}
        onExport={(f) =>
          exportTable<Resident>("resident-report", [
            { header: "Resident ID", value: (r) => r.code }, { header: "Name", value: (r) => r.fullName }, { header: "Phone", value: (r) => r.phone },
            { header: "Alternate", value: (r) => r.altPhone }, { header: "Type", value: (r) => r.type }, { header: "Occupation / institution", value: (r) => r.occupation },
            { header: "Address", value: (r) => r.address }, { header: "Emergency name", value: (r) => r.emergencyName }, { header: "Emergency phone", value: (r) => r.emergencyPhone },
            { header: "ID type", value: (r) => r.idType }, { header: "Status", value: (r) => r.status }, { header: "Floor", value: (r) => r.current?.floorName },
            { header: "Bed", value: (r) => r.current?.bedCode }, { header: "Admission date", value: (r) => r.admissionDate }, { header: "Vacated date", value: (r) => r.vacatedDate },
            { header: "Monthly rent", value: (r) => (r.current && !r.current.term ? paiseToNumber(r.current.monthlyRent) : null) }, { header: "Fixed-day stay", value: (r) => (r.current?.term ? stayRateLabel(r.current) : "") }, { header: "Deposit balance", value: (r) => paiseToNumber(r.deposit.balance) },
          ], rows, f, "Residents")
        }
      >
        <Field label="Status">
          <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Current residents</option><option value="vacated">Vacated</option><option value="archived">Archived</option><option value="all">All</option>
          </NativeSelect>
        </Field>
        <Field label="Type">
          <NativeSelect value={type} onChange={(e) => setType(e.target.value)}>
            <option value="all">All types</option>{settings.residentTypes.map((t) => <option key={t}>{t}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Floor">
          <NativeSelect value={floorId} onChange={(e) => setFloorId(e.target.value)}>
            <option value="all">All floors</option>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </NativeSelect>
        </Field>
      </Toolbar>
      <h2 className="mb-2 hidden font-semibold print:block">Resident list ({rows.length})</h2>
      {rows.length === 0 ? <EmptyState title="No residents" /> : (
        <TableWrap>
          <Table>
            <TableHeader><TableRow>
              <TableHead>ID</TableHead><TableHead>Name</TableHead><TableHead>Phone</TableHead><TableHead>Type</TableHead>
              <TableHead>Bed</TableHead><TableHead>Admitted</TableHead><TableHead className="text-right">Rent</TableHead><TableHead>Status</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.code}</TableCell>
                  <TableCell><Link className="hover:underline" href={`/residents/view/?id=${r.id}`}>{r.fullName}</Link><div className="text-xs text-muted-foreground">{r.occupation}</div></TableCell>
                  <TableCell>{r.phone}</TableCell><TableCell>{r.type}</TableCell><TableCell>{r.current?.bedCode ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(r.admissionDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.current ? stayRateLabel(r.current) : "—"}</TableCell>
                  <TableCell><ResidentStatusBadge status={r.status} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </>
  );
}

// ───────────────── Occupancy ─────────────────
function OccupancyReport() {
  const { floors, rooms, beds, residents } = useStore();
  const [floorId, setFloorId] = useState("all");
  const resById = new Map(residents.map((r) => [r.id, r]));
  const roomRows = rooms
    .filter((r) => r.active && (floorId === "all" || r.floorId === floorId))
    .map((room) => {
      const rb = beds.filter((b) => b.roomId === room.id && b.active);
      return {
        room, floor: floors.find((f) => f.id === room.floorId)?.name ?? "", capacity: rb.length,
        occupied: rb.filter((b) => b.status === "occupied").length, available: rb.filter((b) => b.status === "available").length,
        maintenance: rb.filter((b) => b.status === "maintenance").length,
        availableBeds: rb.filter((b) => b.status === "available").map((b) => b.label).join(", "),
        residents: rb.filter((b) => b.residentId).map((b) => `${b.label}: ${resById.get(b.residentId!)?.fullName ?? "?"}`).join("; "),
      };
    })
    .sort((a, b) => a.floor.localeCompare(b.floor) || naturalCompare(a.room.number, b.room.number));
  const floorRows = floors.filter((f) => f.active && (floorId === "all" || f.id === floorId)).map((f) => {
    const rr = roomRows.filter((r) => r.room.floorId === f.id);
    return { name: f.name, rooms: rr.length, capacity: sumPaise(rr.map((r) => r.capacity)), occupied: sumPaise(rr.map((r) => r.occupied)), available: sumPaise(rr.map((r) => r.available)), maintenance: sumPaise(rr.map((r) => r.maintenance)) };
  });
  const tot = { capacity: sumPaise(floorRows.map((f) => f.capacity)), occupied: sumPaise(floorRows.map((f) => f.occupied)), available: sumPaise(floorRows.map((f) => f.available)), maintenance: sumPaise(floorRows.map((f) => f.maintenance)) };
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  return (
    <>
      <Toolbar
        disabled={!roomRows.length}
        onExport={(f) => {
          if (f === "csv") {
            exportTable("occupancy-rooms", [
              { header: "Floor", value: (r: (typeof roomRows)[0]) => r.floor }, { header: "Room", value: (r) => r.room.number }, { header: "Category", value: (r) => r.room.category },
              { header: "Beds", value: (r) => r.capacity }, { header: "Occupied", value: (r) => r.occupied }, { header: "Available", value: (r) => r.available },
              { header: "Maintenance", value: (r) => r.maintenance }, { header: "Available beds", value: (r) => r.availableBeds }, { header: "Residents", value: (r) => r.residents },
            ], roomRows, "csv");
          } else {
            exportWorkbook(`occupancy-${todayISO()}.xlsx`, [
              { name: "Floor-wise", rows: [["Floor", "Rooms", "Beds", "Occupied", "Available", "Maintenance", "Occupancy %"], ...floorRows.map((r) => [r.name, r.rooms, r.capacity, r.occupied, r.available, r.maintenance, pct(r.occupied, r.capacity)]), ["Total", roomRows.length, tot.capacity, tot.occupied, tot.available, tot.maintenance, pct(tot.occupied, tot.capacity)]] },
              { name: "Room-wise", rows: [["Floor", "Room", "Category", "Beds", "Occupied", "Available", "Maintenance", "Available beds", "Residents"], ...roomRows.map((r) => [r.floor, r.room.number, r.room.category, r.capacity, r.occupied, r.available, r.maintenance, r.availableBeds, r.residents])] },
            ]);
          }
        }}
      >
        <Field label="Floor">
          <NativeSelect value={floorId} onChange={(e) => setFloorId(e.target.value)}>
            <option value="all">All floors</option>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </NativeSelect>
        </Field>
      </Toolbar>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Beds" value={tot.capacity} /><StatCard label="Occupied" value={tot.occupied} tone="info" hint={pct(tot.occupied, tot.capacity)} />
        <StatCard label="Available" value={tot.available} tone="good" /><StatCard label="Maintenance" value={tot.maintenance} tone="warn" />
      </div>
      <h2 className="mb-2 text-sm font-medium">Floor-wise</h2>
      <TableWrap className="mb-6">
        <Table>
          <TableHeader><TableRow><TableHead>Floor</TableHead><TableHead className="text-right">Rooms</TableHead><TableHead className="text-right">Beds</TableHead><TableHead className="text-right">Occupied</TableHead><TableHead className="text-right">Available</TableHead><TableHead className="text-right">Maint.</TableHead><TableHead className="text-right">Occupancy</TableHead></TableRow></TableHeader>
          <TableBody>{floorRows.map((r) => (
            <TableRow key={r.name}><TableCell>{r.name}</TableCell><TableCell className="text-right">{r.rooms}</TableCell><TableCell className="text-right">{r.capacity}</TableCell><TableCell className="text-right">{r.occupied}</TableCell><TableCell className="text-right">{r.available}</TableCell><TableCell className="text-right">{r.maintenance}</TableCell><TableCell className="text-right">{pct(r.occupied, r.capacity)}</TableCell></TableRow>
          ))}</TableBody>
        </Table>
      </TableWrap>
      <h2 className="mb-2 text-sm font-medium">Room-wise</h2>
      <TableWrap>
        <Table>
          <TableHeader><TableRow><TableHead>Room</TableHead><TableHead>Category</TableHead><TableHead className="text-right">Beds</TableHead><TableHead className="text-right">Occ.</TableHead><TableHead className="text-right">Free</TableHead><TableHead>Free beds</TableHead><TableHead className="hidden md:table-cell">Residents</TableHead></TableRow></TableHeader>
          <TableBody>{roomRows.map((r) => (
            <TableRow key={r.room.id}>
              <TableCell><b>{r.room.number}</b> <span className="text-xs text-muted-foreground">{r.floor}</span></TableCell><TableCell>{r.room.category}</TableCell>
              <TableCell className="text-right">{r.capacity}</TableCell><TableCell className="text-right">{r.occupied}</TableCell><TableCell className="text-right">{r.available}</TableCell>
              <TableCell>{r.availableBeds || "—"}</TableCell><TableCell className="hidden max-w-md whitespace-normal text-xs md:table-cell">{r.residents || "—"}</TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      </TableWrap>
    </>
  );
}

// ───────────────── Rent collection ─────────────────
function CollectionReport() {
  const { floors, residents } = useStore();
  const [from, setFrom] = useState(addMonths(currentMonth(), -5));
  const [to, setTo] = useState(currentMonth());
  const [floorId, setFloorId] = useState("all");
  const [resStatus, setResStatus] = useState("all");
  const [charges, setCharges] = useState<RentCharge[] | null>(null);
  const load = useCallback(async () => {
    if (!from || !to || from > to) return;
    setCharges(null);
    try {
      setCharges(await chargesInRange(from, to));
    } catch (e) {
      toast.error(errMsg(e));
      setCharges([]);
    }
  }, [from, to]);
  useEffect(() => {
    load();
  }, [load]);
  const statusOf = new Map(residents.map((r) => [r.id, r.status]));
  const list = (charges ?? []).filter((c) => (floorId === "all" || c.floorId === floorId) && (resStatus === "all" || statusOf.get(c.residentId) === resStatus));
  const months = monthRange(from, to).map((m) => {
    const cs = list.filter((c) => c.month === m);
    return { month: m, count: cs.length, due: sumPaise(cs.map((c) => c.amountDue)), paid: sumPaise(cs.map((c) => c.amountPaid)), unpaid: cs.filter((c) => c.status !== "paid").length };
  });
  const perMap = new Map<string, { name: string; code: string; bed: string; due: number; paid: number; months: number }>();
  for (const c of list) {
    const e = perMap.get(c.residentId) ?? { name: c.residentName, code: c.residentCode, bed: c.bedCode, due: 0, paid: 0, months: 0 };
    perMap.set(c.residentId, { ...e, due: e.due + c.amountDue, paid: e.paid + c.amountPaid, months: e.months + 1 });
  }
  const perResident = [...perMap.entries()].sort((a, b) => (b[1].due - b[1].paid) - (a[1].due - a[1].paid));
  const T = { due: sumPaise(months.map((m) => m.due)), paid: sumPaise(months.map((m) => m.paid)) };
  return (
    <>
      <Toolbar
        disabled={!list.length}
        onExport={(f) => {
          const monthRows = [["Month", "Residents billed", "Expected", "Collected", "Outstanding", "Unpaid/partial"], ...months.map((m) => [monthLabel(m.month), m.count, paiseToNumber(m.due), paiseToNumber(m.paid), paiseToNumber(m.due - m.paid), m.unpaid]), ["Total", "", paiseToNumber(T.due), paiseToNumber(T.paid), paiseToNumber(T.due - T.paid), ""]];
          if (f === "csv") exportTable("rent-collection", [{ header: "Month", value: (r: (typeof months)[0]) => monthLabel(r.month) }, { header: "Billed", value: (r) => r.count }, { header: "Expected", value: (r) => paiseToNumber(r.due) }, { header: "Collected", value: (r) => paiseToNumber(r.paid) }, { header: "Outstanding", value: (r) => paiseToNumber(r.due - r.paid) }], months, "csv");
          else exportWorkbook(`rent-collection-${from}-to-${to}.xlsx`, [
            { name: "By month", rows: monthRows },
            { name: "By resident", rows: [["Resident ID", "Resident", "Bed", "Months", "Expected", "Collected", "Outstanding"], ...perResident.map(([, r]) => [r.code, r.name, r.bed, r.months, paiseToNumber(r.due), paiseToNumber(r.paid), paiseToNumber(r.due - r.paid)])] },
            { name: "Detail", rows: [["Month", "Resident ID", "Resident", "Bed", "Due", "Paid", "Balance", "Status"], ...list.sort((a, b) => a.month.localeCompare(b.month)).map((c) => [monthLabel(c.month), c.residentCode, c.residentName, c.bedCode, paiseToNumber(c.amountDue), paiseToNumber(c.amountPaid), paiseToNumber(c.amountDue - c.amountPaid), c.status])] },
          ]);
        }}
      >
        <Field label="From month"><Input type="month" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label="To month"><Input type="month" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
        <Field label="Floor"><NativeSelect value={floorId} onChange={(e) => setFloorId(e.target.value)}><option value="all">All floors</option>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</NativeSelect></Field>
        <Field label="Resident status"><NativeSelect value={resStatus} onChange={(e) => setResStatus(e.target.value)}><option value="all">All</option><option value="active">Active</option><option value="vacated">Vacated</option></NativeSelect></Field>
      </Toolbar>
      <h2 className="mb-2 hidden font-semibold print:block">Rent collection {monthLabel(from)} – {monthLabel(to)}</h2>
      {charges === null ? <LoadingBlock /> : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3">
            <StatCard label="Total expected" value={formatINR(T.due)} /><StatCard label="Collected" value={formatINR(T.paid)} tone="good" hint={T.due ? `${Math.round((T.paid / T.due) * 100)}%` : undefined} />
            <StatCard label="Outstanding" value={formatINR(T.due - T.paid)} tone={T.due - T.paid > 0 ? "bad" : "good"} />
          </div>
          <TableWrap className="mb-6">
            <Table>
              <TableHeader><TableRow><TableHead>Month</TableHead><TableHead className="text-right">Billed</TableHead><TableHead className="text-right">Expected</TableHead><TableHead className="text-right">Collected</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead className="text-right">Not fully paid</TableHead></TableRow></TableHeader>
              <TableBody>{months.map((m) => (
                <TableRow key={m.month}><TableCell>{monthLabel(m.month)}</TableCell><TableCell className="text-right">{m.count}</TableCell><TableCell className="text-right tabular-nums">{formatINR(m.due)}</TableCell><TableCell className="text-right tabular-nums">{formatINR(m.paid)}</TableCell><TableCell className="text-right tabular-nums">{formatINR(m.due - m.paid)}</TableCell><TableCell className="text-right">{m.unpaid}</TableCell></TableRow>
              ))}</TableBody>
              <TableFooter><TableRow><TableCell colSpan={2}>Total</TableCell><TableCell className="text-right tabular-nums">{formatINR(T.due)}</TableCell><TableCell className="text-right tabular-nums">{formatINR(T.paid)}</TableCell><TableCell className="text-right tabular-nums">{formatINR(T.due - T.paid)}</TableCell><TableCell /></TableRow></TableFooter>
            </Table>
          </TableWrap>
          <h2 className="mb-2 text-sm font-medium">By resident (highest outstanding first)</h2>
          {perResident.length === 0 ? <EmptyState title="No rent billed in this period" /> : (
            <TableWrap>
              <Table>
                <TableHeader><TableRow><TableHead>Resident</TableHead><TableHead>Bed</TableHead><TableHead className="text-right">Months</TableHead><TableHead className="text-right">Expected</TableHead><TableHead className="text-right">Collected</TableHead><TableHead className="text-right">Outstanding</TableHead></TableRow></TableHeader>
                <TableBody>{perResident.map(([id, r]) => (
                  <TableRow key={id}><TableCell><Link className="hover:underline" href={`/residents/view/?id=${id}`}>{r.name}</Link> <span className="text-xs text-muted-foreground">{r.code}</span></TableCell><TableCell>{r.bed || "—"}</TableCell><TableCell className="text-right">{r.months}</TableCell><TableCell className="text-right tabular-nums">{formatINR(r.due)}</TableCell><TableCell className="text-right tabular-nums">{formatINR(r.paid)}</TableCell><TableCell className={`text-right tabular-nums ${r.due - r.paid > 0 ? "font-medium text-negative" : ""}`}>{formatINR(r.due - r.paid)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </TableWrap>
          )}
        </>
      )}
    </>
  );
}

// ───────────────── Resident statement ─────────────────
function StatementReport() {
  const { residents } = useStore();
  const [rid, setRid] = useState<string | null>(null);
  const r = residents.find((x) => x.id === rid) ?? null;
  const fin = useResidentFinance(rid);
  return (
    <>
      <div className="mb-4 max-w-md print:hidden">
        <Field label="Resident"><ResidentPicker value={rid} onChange={(x) => setRid(x?.id ?? null)} filter={() => true} /></Field>
      </div>
      {!r ? <EmptyState title="Choose a resident to see their rent statement and payment history" /> : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold">{r.fullName} <span className="text-sm font-normal text-muted-foreground">{r.code}</span></h2>
              <p className="text-xs text-muted-foreground">{r.current ? `Bed ${r.current.bedCode} · ${stayRateLabel(r.current)}` : r.status} · deposit balance {formatINR(r.deposit.balance)}</p>
            </div>
            <Button variant="outline" onClick={() => window.print()} className="print:hidden">Print</Button>
          </div>
          <RentStatement resident={r} data={fin.data} reload={fin.reload} />
        </>
      )}
    </>
  );
}

// ───────────────── Deposits ─────────────────
function DepositReport() {
  const { residents } = useStore();
  const [onlyBalance, setOnlyBalance] = useState(true);
  const rows = residents.filter((r) => !onlyBalance || r.deposit.balance !== 0).sort((a, b) => b.deposit.balance - a.deposit.balance);
  const t = (k: keyof Resident["deposit"]) => sumPaise(rows.map((r) => r.deposit[k]));
  return (
    <>
      <Toolbar
        disabled={!rows.length}
        onExport={(f) => exportTable<Resident>("deposit-balance-report", [
          { header: "Resident ID", value: (r) => r.code }, { header: "Resident", value: (r) => r.fullName }, { header: "Status", value: (r) => r.status },
          { header: "Opening", value: (r) => paiseToNumber(r.deposit.opening) }, { header: "Received", value: (r) => paiseToNumber(r.deposit.received) },
          { header: "Adjusted", value: (r) => paiseToNumber(r.deposit.adjusted) }, { header: "Refunded", value: (r) => paiseToNumber(r.deposit.refunded) },
          { header: "Current balance", value: (r) => paiseToNumber(r.deposit.balance) },
        ], rows, f, "Deposits")}
      >
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyBalance} onChange={(e) => setOnlyBalance(e.target.checked)} /> Only residents with a balance</label>
      </Toolbar>
      <TableWrap>
        <Table>
          <TableHeader><TableRow><TableHead>Resident</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Opening</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Adjusted</TableHead><TableHead className="text-right">Refunded</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map((r) => (
            <TableRow key={r.id}><TableCell>{r.fullName} <span className="text-xs text-muted-foreground">{r.code}</span></TableCell><TableCell><ResidentStatusBadge status={r.status} /></TableCell>
              <TableCell className="text-right tabular-nums">{formatINR(r.deposit.opening)}</TableCell><TableCell className="text-right tabular-nums">{formatINR(r.deposit.received)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatINR(r.deposit.adjusted)}</TableCell><TableCell className="text-right tabular-nums">{formatINR(r.deposit.refunded)}</TableCell>
              <TableCell className="text-right font-medium tabular-nums">{formatINR(r.deposit.balance)}</TableCell></TableRow>
          ))}</TableBody>
          <TableFooter><TableRow><TableCell colSpan={2}>Total</TableCell><TableCell className="text-right tabular-nums">{formatINR(t("opening"))}</TableCell><TableCell className="text-right tabular-nums">{formatINR(t("received"))}</TableCell><TableCell className="text-right tabular-nums">{formatINR(t("adjusted"))}</TableCell><TableCell className="text-right tabular-nums">{formatINR(t("refunded"))}</TableCell><TableCell className="text-right tabular-nums">{formatINR(t("balance"))}</TableCell></TableRow></TableFooter>
        </Table>
      </TableWrap>
    </>
  );
}

// ───────────────── Movement history ─────────────────
interface Move { date: string; kind: "Admission" | "Transfer" | "Vacated"; residentId: string; name: string; code: string; from: string; to: string; floorId: string; note: string }
function MovementReport() {
  const { floors } = useStore();
  const [from, setFrom] = useState(firstDayOfMonth(addMonths(currentMonth(), -2)));
  const [to, setTo] = useState(todayISO());
  const [kind, setKind] = useState("all");
  const [floorId, setFloorId] = useState("all");
  const [allocs, setAllocs] = useState<Allocation[] | null>(null);
  useEffect(() => {
    if (!from || !to || from > to) return;
    setAllocs(null);
    allocationsInRange(from, to).then(setAllocs).catch((e) => { toast.error(errMsg(e)); setAllocs([]); });
  }, [from, to]);
  const moves = useMemo(() => {
    const out: Move[] = [];
    const all = allocs ?? [];
    for (const a of all) {
      if (a.startDate >= from && a.startDate <= to && a.startReason !== "transfer")
        out.push({ date: a.startDate, kind: "Admission", residentId: a.residentId, name: a.residentName, code: a.residentCode, from: "", to: a.bedCode, floorId: a.floorId, note: a.startReason === "import" ? "Imported" : "" });
      if (a.endDate && a.endDate >= from && a.endDate <= to) {
        if (a.endReason === "vacate") out.push({ date: a.endDate, kind: "Vacated", residentId: a.residentId, name: a.residentName, code: a.residentCode, from: a.bedCode, to: "", floorId: a.floorId, note: a.endNote });
        if (a.endReason === "transfer") {
          const next = all.find((b) => b.residentId === a.residentId && b.startReason === "transfer" && b.startDate === a.endDate);
          out.push({ date: a.endDate, kind: "Transfer", residentId: a.residentId, name: a.residentName, code: a.residentCode, from: a.bedCode, to: next?.bedCode ?? "?", floorId: a.floorId, note: a.endNote });
        }
      }
    }
    return out
      .filter((m) => (kind === "all" || m.kind === kind) && (floorId === "all" || m.floorId === floorId))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [allocs, from, to, kind, floorId]);
  return (
    <>
      <Toolbar
        disabled={!moves.length}
        onExport={(f) => exportTable<Move>(`admissions-moves-${from}-to-${to}`, [
          { header: "Date", value: (m) => m.date }, { header: "Event", value: (m) => m.kind }, { header: "Resident ID", value: (m) => m.code },
          { header: "Resident", value: (m) => m.name }, { header: "From bed", value: (m) => m.from }, { header: "To bed", value: (m) => m.to }, { header: "Note", value: (m) => m.note },
        ], moves, f, "History")}
      >
        <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
        <Field label="Event"><NativeSelect value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">All</option><option>Admission</option><option>Transfer</option><option>Vacated</option></NativeSelect></Field>
        <Field label="Floor"><NativeSelect value={floorId} onChange={(e) => setFloorId(e.target.value)}><option value="all">All floors</option>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</NativeSelect></Field>
      </Toolbar>
      {allocs === null ? <LoadingBlock /> : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3">
            {(["Admission", "Transfer", "Vacated"] as const).map((k) => <StatCard key={k} label={{ Admission: "Admissions", Transfer: "Transfers", Vacated: "Vacated" }[k]} value={moves.filter((m) => m.kind === k).length} />)}
          </div>
          {moves.length === 0 ? <EmptyState title="No admissions, transfers or move-outs in this period" /> : (
            <TableWrap>
              <Table>
                <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Event</TableHead><TableHead>Resident</TableHead><TableHead>From</TableHead><TableHead>To</TableHead><TableHead className="hidden md:table-cell">Note</TableHead></TableRow></TableHeader>
                <TableBody>{moves.map((m, i) => (
                  <TableRow key={i}><TableCell className="whitespace-nowrap">{formatDate(m.date)}</TableCell><TableCell>{m.kind}</TableCell>
                    <TableCell><Link className="hover:underline" href={`/residents/view/?id=${m.residentId}`}>{m.name}</Link> <span className="text-xs text-muted-foreground">{m.code}</span></TableCell>
                    <TableCell>{m.from || "—"}</TableCell><TableCell>{m.to || "—"}</TableCell><TableCell className="hidden md:table-cell">{m.note || "—"}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </TableWrap>
          )}
        </>
      )}
    </>
  );
}
