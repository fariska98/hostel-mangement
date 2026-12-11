"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, BedDouble, CalendarClock, CircleDollarSign, LogOut, Users } from "lucide-react";
import { useStore } from "@/lib/store";
import { chargesForMonth, generateLedger, outstandingTotal, unpaidCharges } from "@/lib/services/rent";
import type { RentCharge } from "@/lib/types";
import { addDays, currentMonth, daysBetween, formatDate, monthLabel, todayISO } from "@/lib/dates";
import { formatINR, sumPaise } from "@/lib/money";
import { errMsg } from "@/lib/utils-extra";
import { EmptyState, LinkButton, LoadingBlock, PageHeader, Pill, Spinner, StatCard } from "@/components/common";
import { Button } from "@/components/ui/button";
import { PaymentDialog } from "@/components/dialogs";

export default function DashboardPage() {
  const { beds, residents, rooms, floors, loading } = useStore();
  const month = currentMonth();
  const [charges, setCharges] = useState<RentCharge[] | null>(null);
  const [unpaid, setUnpaid] = useState<RentCharge[] | null>(null);
  const [outstanding, setOutstanding] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [pay, setPay] = useState<{ residentId: string; month: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, u, o] = await Promise.all([chargesForMonth(month), unpaidCharges(300), outstandingTotal()]);
      setCharges(c);
      setUnpaid(u);
      setOutstanding(o);
    } catch (e) {
      toast.error(errMsg(e));
    }
  }, [month]);
  useEffect(() => {
    load();
  }, [load]);

  const active = residents.filter((r) => r.status === "active");
  const staying = active.filter((r) => r.current);
  const activeBeds = beds.filter((b) => b.active);
  const occupied = activeBeds.filter((b) => b.status === "occupied").length;
  const available = activeBeds.filter((b) => b.status === "available").length;
  const maintenance = activeBeds.filter((b) => b.status === "maintenance").length;
  const expected = charges ? sumPaise(charges.map((c) => c.amountDue)) : 0;
  const collected = charges ? sumPaise(charges.map((c) => c.amountPaid)) : 0;
  const billedIds = new Set((charges ?? []).map((c) => c.residentId));
  const unbilled = staying.filter((r) => !billedIds.has(r.id));
  const estimate = sumPaise(staying.map((r) => r.current!.monthlyRent));

  const today = todayISO();
  const moveOuts = active
    .filter((r) => r.expectedVacateDate && r.expectedVacateDate <= addDays(today, 30))
    .sort((a, b) => a.expectedVacateDate!.localeCompare(b.expectedVacateDate!));
  const recentVacated = residents
    .filter((r) => r.status === "vacated" && r.vacatedDate && r.vacatedDate >= addDays(today, -30))
    .sort((a, b) => b.vacatedDate!.localeCompare(a.vacatedDate!));
  const review = residents.filter((r) => r.needsReview && r.status !== "archived");

  const dueByResident = useMemo(() => {
    const m = new Map<string, { name: string; code: string; bed: string; balance: number; months: string[]; oldest: string }>();
    for (const c of unpaid ?? []) {
      const bal = c.amountDue - c.amountPaid;
      if (bal <= 0) continue;
      const e = m.get(c.residentId) ?? { name: c.residentName, code: c.residentCode, bed: c.bedCode, balance: 0, months: [], oldest: c.month };
      e.balance += bal;
      e.months.push(c.month);
      if (c.month < e.oldest) e.oldest = c.month;
      m.set(c.residentId, e);
    }
    return [...m.entries()].sort((a, b) => b[1].balance - a[1].balance);
  }, [unpaid]);

  const freeByRoom = useMemo(() => {
    const out: { room: string; floor: string; labels: string[]; category: string }[] = [];
    for (const r of rooms.filter((r) => r.active)) {
      const free = beds.filter((b) => b.roomId === r.id && b.active && b.status === "available");
      if (free.length) out.push({ room: r.number, floor: floors.find((f) => f.id === r.floorId)?.name ?? "", labels: free.map((b) => b.label), category: r.category });
    }
    return out;
  }, [rooms, beds, floors]);

  async function generate() {
    setGenerating(true);
    try {
      const n = await generateLedger(month);
      toast.success(n ? `Rent ledger generated for ${n} resident(s)` : "Ledger already up to date");
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setGenerating(false);
    }
  }

  if (loading) return <LoadingBlock />;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`${monthLabel(month)} · ${formatDate(today)}`}
        actions={
          <>
            <LinkButton variant="outline" href="/residents/new/">New admission</LinkButton>
            <Button onClick={() => setPay({ residentId: "", month })}>Record payment</Button>
          </>
        }
      />

      {floors.length === 0 && (
        <div className="mb-5 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100">
          <b>Getting started:</b> set the hostel name in <Link className="underline" href="/settings/">Settings</Link>, add floors, rooms and beds under{" "}
          <Link className="underline" href="/rooms/">Rooms &amp; Beds</Link> – or import your existing Excel workbook from{" "}
          <Link className="underline" href="/import/">Excel Import</Link>.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Total beds" value={activeBeds.length} hint={`${rooms.filter((r) => r.active).length} rooms`} icon={<BedDouble className="size-4" />} />
        <StatCard label="Occupied beds" value={occupied} tone="info" hint={activeBeds.length ? `${Math.round((occupied / activeBeds.length) * 100)}% occupancy` : undefined} />
        <StatCard label="Available beds" value={available} tone="good" hint={maintenance ? `${maintenance} under maintenance` : "None under maintenance"} />
        <StatCard label="Residents staying" value={staying.length} icon={<Users className="size-4" />} hint={`${active.length - staying.length} active without bed`} />
        <StatCard label={`Rent expected – ${monthLabel(month)}`} value={charges ? formatINR(expected) : <Spinner />} hint={unbilled.length ? `${unbilled.length} not billed yet (≈ ${formatINR(estimate)} total)` : "All residents billed"} icon={<CircleDollarSign className="size-4" />} />
        <StatCard label="Collected this month" value={charges ? formatINR(collected) : <Spinner />} tone="good" hint={expected ? `${Math.round((collected / expected) * 100)}% of expected` : undefined} />
        <StatCard label="Outstanding this month" value={charges ? formatINR(expected - collected) : <Spinner />} tone={expected - collected > 0 ? "bad" : "good"} />
        <StatCard label="Total outstanding (all months)" value={outstanding === null ? <Spinner /> : formatINR(outstanding)} tone={outstanding ? "bad" : "good"} />
      </div>

      {charges && unbilled.length > 0 && (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900 dark:bg-amber-950">
          <p className="text-sm text-amber-900 dark:text-amber-100">
            <b>{unbilled.length}</b> staying resident(s) have no rent entry for {monthLabel(month)} yet.
          </p>
          <Button onClick={generate} disabled={generating}>
            {generating && <Spinner />} Generate {monthLabel(month)} ledger
          </Button>
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4 text-red-600" /> Rent due</h2>
            <Link href="/rent/" className="text-xs text-primary hover:underline">Rent ledger →</Link>
          </div>
          {unpaid === null ? <LoadingBlock /> : dueByResident.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No outstanding rent 🎉</p>
          ) : (
            <ul className="divide-y">
              {dueByResident.slice(0, 8).map(([id, d]) => (
                <li key={id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <Link href={`/residents/view/?id=${id}`} className="font-medium hover:underline">{d.name}</Link>
                    <div className="truncate text-xs text-muted-foreground">
                      {d.code} · {d.bed || "no bed"} · {d.months.length} month(s) since {monthLabel(d.oldest)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-medium tabular-nums text-red-700">{formatINR(d.balance)}</span>
                    <Button size="xs" variant="outline" onClick={() => setPay({ residentId: id, month: d.oldest })}>Pay</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {dueByResident.length > 8 && <p className="mt-2 text-xs text-muted-foreground">+ {dueByResident.length - 8} more residents with dues</p>}
        </section>

        <section className="rounded-xl border bg-card p-4">
          <h2 className="mb-3 flex items-center gap-2 font-medium"><CalendarClock className="size-4 text-amber-600" /> Upcoming move-outs (next 30 days)</h2>
          {moveOuts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No move-out notices recorded.</p>
          ) : (
            <ul className="divide-y">
              {moveOuts.map((r) => {
                const d = daysBetween(today, r.expectedVacateDate!);
                return (
                  <li key={r.id} className="flex items-center justify-between py-2 text-sm">
                    <Link href={`/residents/view/?id=${r.id}`} className="hover:underline">
                      {r.fullName} <span className="text-xs text-muted-foreground">{r.current?.bedCode}</span>
                    </Link>
                    <span className={d < 0 ? "text-red-700" : "text-muted-foreground"}>
                      {formatDate(r.expectedVacateDate)} {d < 0 ? "(overdue)" : d === 0 ? "(today)" : `(in ${d}d)`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <h3 className="mt-4 mb-2 flex items-center gap-2 text-sm font-medium"><LogOut className="size-4 text-muted-foreground" /> Recently vacated (30 days)</h3>
          {recentVacated.length === 0 ? <p className="text-sm text-muted-foreground">None</p> : (
            <ul className="grid gap-1 text-sm">
              {recentVacated.slice(0, 6).map((r) => (
                <li key={r.id} className="flex justify-between">
                  <Link href={`/residents/view/?id=${r.id}`} className="hover:underline">{r.fullName}</Link>
                  <span className="text-muted-foreground">{formatDate(r.vacatedDate)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border bg-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-medium"><BedDouble className="size-4 text-emerald-600" /> Available beds</h2>
            <Link href="/rooms/" className="text-xs text-primary hover:underline">Layout →</Link>
          </div>
          {freeByRoom.length === 0 ? <EmptyState title="No free beds" /> : (
            <ul className="grid gap-1.5 text-sm">
              {freeByRoom.slice(0, 12).map((x) => (
                <li key={x.room} className="flex items-center justify-between gap-2">
                  <span>Room {x.room} <span className="text-xs text-muted-foreground">{x.floor} · {x.category}</span></span>
                  <span className="flex flex-wrap justify-end gap-1">{x.labels.map((l) => <Pill key={l} className="bg-emerald-100 text-emerald-800">{l}</Pill>)}</span>
                </li>
              ))}
              {freeByRoom.length > 12 && <li className="text-xs text-muted-foreground">+ {freeByRoom.length - 12} more rooms</li>}
            </ul>
          )}
        </section>

        <section className="rounded-xl border bg-card p-4">
          <h2 className="mb-3 font-medium">Floor occupancy</h2>
          <div className="grid gap-3">
            {floors.filter((f) => f.active).map((f) => {
              const fb = activeBeds.filter((b) => b.floorId === f.id);
              const occ = fb.filter((b) => b.status === "occupied").length;
              const pct = fb.length ? Math.round((occ / fb.length) * 100) : 0;
              return (
                <div key={f.id}>
                  <div className="mb-1 flex justify-between text-xs"><span>{f.name}</span><span className="tabular-nums text-muted-foreground">{occ}/{fb.length} · {pct}%</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-sky-500" style={{ width: `${pct}%` }} /></div>
                </div>
              );
            })}
            {floors.length === 0 && <p className="text-sm text-muted-foreground">No floors yet.</p>}
          </div>
          {review.length > 0 && (
            <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              <b>{review.length}</b> imported record(s) need review.{" "}
              <Link href="/residents/?review=1" className="underline">Review now</Link>
            </div>
          )}
        </section>
      </div>

      <PaymentDialog
        open={!!pay}
        onOpenChange={(o) => !o && setPay(null)}
        residentId={pay?.residentId || null}
        month={pay?.month}
        onDone={load}
      />
    </>
  );
}
