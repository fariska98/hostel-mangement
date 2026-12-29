"use client";

// The dashboard answers one question first: has this month's rent come in, and who still owes?
// Then: where are the free beds (the bed map, this app's own picture of the building), and who is
// arriving or leaving.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlarmClock, ArrowRight } from "lucide-react";
import { useStore } from "@/lib/store";
import { chargesForMonth, generateLedger, outstandingTotal, unpaidCharges } from "@/lib/services/rent";
import { newRegistrations } from "@/lib/services/registrations";
import { daysLeft, daysLeftLabel, isBilledMonthly, isDormRoom, isEnding, roomTitle } from "@/lib/stays";
import type { Bed, RentCharge, Resident } from "@/lib/types";
import { addDays, currentMonth, daysBetween, formatDate, monthLabel, todayISO } from "@/lib/dates";
import { formatINR, sumPaise } from "@/lib/money";
import { errMsg, naturalCompare } from "@/lib/utils-extra";
import { Avatar, BED_STYLES, LinkButton, LoadingBlock, PageHeader, Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { ExtendStayDialog, PaymentDialog, VacateDialog } from "@/components/dialogs";
import { NoteButton, NoteDialog } from "@/components/notes";
import { RegistrationLinkBox } from "@/components/registration-link";
import { cn } from "@/lib/utils";

function Card({ title, aside, children, className, tinted }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string; tinted?: boolean }) {
  return (
    <section className={cn("rounded-lg border", tinted ? "border-brand-track bg-brand-soft" : "bg-card", className)}>
      <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 pt-4 pb-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-ink">
      {children} <ArrowRight className="size-3.5" />
    </Link>
  );
}

export default function DashboardPage() {
  const { beds, residents, rooms, floors, loading } = useStore();
  const month = currentMonth();
  const [charges, setCharges] = useState<RentCharge[] | null>(null);
  const [unpaid, setUnpaid] = useState<RentCharge[] | null>(null);
  const [outstanding, setOutstanding] = useState<number | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [pay, setPay] = useState<{ residentId: string; month: string } | null>(null);
  const [newForms, setNewForms] = useState<number | null>(null);
  const [stay, setStay] = useState<{ kind: "extend" | "vacate"; resident: Resident } | null>(null);
  const [note, setNote] = useState<Resident | null>(null);
  useEffect(() => {
    newRegistrations().then((r) => setNewForms(r.length)).catch(() => setNewForms(null));
  }, []);

  const load = useCallback(async () => {
    // Load each figure on its own, so one slow or failing query never leaves the whole page spinning.
    const [c, u, o] = await Promise.allSettled([chargesForMonth(month), unpaidCharges(300), outstandingTotal()]);
    setCharges(c.status === "fulfilled" ? c.value : []);
    setUnpaid(u.status === "fulfilled" ? u.value : []);
    if (o.status === "fulfilled") setOutstanding(o.value);
    else if (u.status === "fulfilled" && u.value.length < 300)
      // Every unpaid month is already loaded, so the total can be added up here.
      setOutstanding(sumPaise(u.value.map((x) => Math.max(0, x.amountDue - x.amountPaid))));
    else setOutstanding(null);
    const firstError = [c, u].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    setFailed(firstError ? errMsg(firstError.reason) : null);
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
  const toCollect = expected - collected;
  const earlier = outstanding !== null && charges ? Math.max(0, outstanding - toCollect) : null;
  const billedIds = new Set((charges ?? []).map((c) => c.residentId));
  const unbilled = staying.filter((r) => isBilledMonthly(r) && !billedIds.has(r.id));
  const pct = expected ? Math.round((collected / expected) * 100) : 0;

  const today = todayISO();
  // Fixed-day stays from the day before their last day until they are extended or vacated.
  const ending = staying.filter((r) => isEnding(r, today)).sort((a, b) => a.current!.term!.endDate.localeCompare(b.current!.term!.endDate));
  const resById = new Map(residents.map((r) => [r.id, r]));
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
    // Oldest debt first, then the largest.
    return [...m.entries()].sort((a, b) => a[1].oldest.localeCompare(b[1].oldest) || b[1].balance - a[1].balance);
  }, [unpaid]);

  const freeByRoom = useMemo(() => {
    const out: { id: string; room: string; floor: string; labels: string[]; category: string }[] = [];
    for (const r of rooms.filter((r) => r.active).sort((a, b) => naturalCompare(a.number, b.number))) {
      const free = beds.filter((b) => b.roomId === r.id && b.active && b.status === "available");
      if (free.length) out.push({ id: r.id, room: roomTitle(r), floor: floors.find((f) => f.id === r.floorId)?.name ?? "", labels: free.map((b) => b.label).sort(), category: r.category });
    }
    return out;
  }, [rooms, beds, floors]);

  const floorMap = useMemo(() => {
    const byId = new Map(residents.map((r) => [r.id, r.fullName]));
    return floors
      .filter((f) => f.active)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || naturalCompare(a.name, b.name))
      .map((f) => {
        const fRooms = rooms.filter((r) => r.floorId === f.id && r.active).sort((a, b) => naturalCompare(a.number, b.number));
        const groups = fRooms.map((r) => ({
          id: r.id,
          room: r.number,
          title: roomTitle(r),
          href: isDormRoom(r) ? "/dormitory/" : "/rooms/",
          beds: beds.filter((b) => b.roomId === r.id && b.active).sort((a, b) => naturalCompare(a.label, b.label)),
        }));
        const all = groups.flatMap((g) => g.beds);
        return { id: f.id, name: f.name, groups, total: all.length, occ: all.filter((b) => b.status === "occupied").length, byId };
      });
  }, [floors, rooms, beds, residents]);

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

  const finding = !charges
    ? `${monthLabel(month)} · ${formatDate(today)}`
    : expected === 0
      ? `No rent billed for ${monthLabel(month)} yet · ${formatDate(today)}`
      : toCollect > 0
        ? `${formatINR(toCollect)} of ${monthLabel(month)} rent still to collect · ${formatDate(today)}`
        : `All ${monthLabel(month)} rent collected · ${formatDate(today)}`;
  const DUE_ROWS = 6;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={finding}
        actions={
          <>
            <LinkButton variant="outline" href="/residents/new/">New admission</LinkButton>
            <Button onClick={() => setPay({ residentId: "", month })}>Record payment</Button>
          </>
        }
      />

      {floors.length === 0 && (
        <div className="mb-6 rounded-lg bg-brand-soft px-5 py-4 text-[15px] text-brand-ink">
          <b>Getting started:</b> set the hostel name in <Link className="font-medium underline underline-offset-2" href="/settings/">Settings</Link>, add floors, rooms and beds under{" "}
          <Link className="font-medium underline underline-offset-2" href="/rooms/">Rooms &amp; Beds</Link>, or import your existing Excel workbook from{" "}
          <Link className="font-medium underline underline-offset-2" href="/import/">Excel Import</Link>.
        </div>
      )}

      {failed && (
        <div role="alert" className="mb-6 flex flex-col gap-3 rounded-lg bg-negative-soft px-5 py-4 text-[15px] text-negative-ink sm:flex-row sm:items-center sm:justify-between">
          <span>{failed}</span>
          <Button variant="outline" onClick={load}>Try again</Button>
        </div>
      )}

      {ending.length > 0 && (
        <section role="alert" className="mb-6 rounded-lg border border-[#fcd98a] bg-warning-soft">
          <h2 className="flex items-center gap-2 px-5 pt-4 pb-3 text-lg font-semibold text-warning-ink">
            <AlarmClock className="size-5" /> {ending.length === 1 ? "1 stay is ending" : `${ending.length} stays are ending`}
          </h2>
          <ul className="pb-2">
            {ending.map((r) => {
              const { term, bedCode } = r.current!;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#fcd98a] px-5 py-2.5">
                  <div className="min-w-0 flex-1 basis-48">
                    <Link href={`/residents/view/?id=${r.id}`} className="font-medium hover:text-brand">{r.fullName}</Link>
                    <div className="text-[13px] text-warning-ink">Bed {bedCode} · {term!.days} days · {r.phone}</div>
                  </div>
                  <div className="text-sm">
                    <div className={cn("font-semibold", daysLeft(term!.endDate, today) < 0 ? "text-negative" : "text-warning-ink")}>{daysLeftLabel(term!.endDate, today)}</div>
                    <div className="text-[13px] text-warning-ink">{formatDate(term!.endDate)}</div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setStay({ kind: "extend", resident: r })}>Extend</Button>
                    <Button variant="outline" size="sm" onClick={() => setStay({ kind: "vacate", resident: r })}>Vacate</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 grid-cols-1 gap-6">
          {/* 1. The month's money: the answer figure, its progress against the plan, and the split of what is owed. */}
          <Card tinted title={`${monthLabel(month)} rent`} aside={<MoreLink href="/rent/">Rent ledger</MoreLink>}>
            <div className="px-5 pb-5">
              {!charges ? <div className="py-8"><Spinner className="mx-auto" /></div> : (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-[34px] leading-10 font-bold tracking-[-0.02em] tabular-nums">{formatINR(collected)}</span>
                    <span className="text-[15px] text-muted-foreground">collected of <span className="font-medium text-foreground tabular-nums">{formatINR(expected)}</span> billed</span>
                  </div>
                  <div className="mt-4 h-3 overflow-hidden rounded-full bg-surface" role="img" aria-label={`${pct}% of billed rent collected`}>
                    <div className="h-full rounded-full bg-brand" style={{ width: `${expected ? Math.min(100, (collected / expected) * 100) : 0}%` }} />
                  </div>
                  <div className="mt-1.5 flex justify-between text-xs text-muted-foreground tabular-nums">
                    <span>{pct}% collected</span>
                    <span>{formatINR(expected)} billed</span>
                  </div>
                  <dl className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-brand-track">
                    <div className="sm:pr-5">
                      <dt className="text-sm text-muted-foreground">Still to collect this month</dt>
                      <dd className={cn("mt-1 text-2xl font-semibold tabular-nums", toCollect > 0 ? "text-negative" : "text-positive")}>{formatINR(toCollect)}</dd>
                    </div>
                    <div className="sm:px-5">
                      <dt className="text-sm text-muted-foreground">Unpaid from earlier months</dt>
                      <dd className={cn("mt-1 text-2xl font-semibold tabular-nums", earlier ? "text-negative" : "text-foreground")}>{earlier === null ? "—" : formatINR(earlier)}</dd>
                    </div>
                    <div className="sm:pl-5">
                      <dt className="text-sm text-muted-foreground">Residents who owe rent</dt>
                      <dd className="mt-1 text-2xl font-semibold tabular-nums">{unpaid === null ? "—" : dueByResident.length}<span className="ml-1 text-sm font-normal text-muted-foreground">of {staying.length} staying</span></dd>
                    </div>
                  </dl>
                  {unbilled.length > 0 && (
                    <div className="mt-5 flex flex-col gap-3 rounded-lg bg-warning-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-sm text-warning-ink">
                        <b>{unbilled.length}</b> staying resident(s) have no {monthLabel(month)} rent entry yet.
                      </p>
                      <Button onClick={generate} disabled={generating}>
                        {generating && <Spinner />} Bill {monthLabel(month)} rent
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </Card>

          {/* 2. Who still owes: the job this screen exists for, one click per resident. */}
          <Card
            title="Who still owes"
            aside={dueByResident.length > DUE_ROWS ? <MoreLink href="/reports/?tab=collection">All {dueByResident.length} residents</MoreLink> : <span className="text-sm text-muted-foreground">Oldest unpaid first</span>}
          >
            {unpaid === null ? <div className="pb-6"><LoadingBlock /></div> : dueByResident.length === 0 ? (
              <p className="px-5 pb-6 text-[15px] text-muted-foreground">No rent outstanding. Every billed month is paid.</p>
            ) : (
              <ul className="pb-2">
                {dueByResident.slice(0, DUE_ROWS).map(([id, d]) => (
                  <li key={id} className="flex items-center gap-3 border-t border-[#f2ecef] px-5 py-2.5">
                    <Avatar name={d.name} seed={id} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <Link href={`/residents/view/?id=${id}`} className="truncate font-medium hover:text-brand">{d.name}</Link>
                        <NoteButton resident={resById.get(id)} onOpen={setNote} />
                      </div>
                      <div className="truncate text-[13px] text-muted-foreground">
                        {d.bed || "No bed"} · {d.months.length === 1 ? monthLabel(d.oldest) : `${d.months.length} months since ${monthLabel(d.oldest)}`}
                      </div>
                    </div>
                    <span className="text-right font-semibold tabular-nums text-negative sm:w-24">{formatINR(d.balance)}</span>
                    <Button variant="outline" size="sm" className="sm:w-16" onClick={() => setPay({ residentId: id, month: d.oldest })}>Pay</Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* 3. The building, bed by bed: this app's own picture. */}
          <Card
            title="Beds"
            aside={
              <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" aria-label="Legend">
                {([["occupied", occupied], ["available", available], ["maintenance", maintenance]] as const)
                  .filter(([k, n]) => n > 0 || k !== "maintenance")
                  .map(([k, n]) => (
                    <li key={k} className="flex items-center gap-1.5">
                      <span className={cn("size-3 rounded-[3px]", BED_STYLES[k].dot)} aria-hidden />
                      <span className="text-muted-foreground">{BED_STYLES[k].label}</span>
                      <span className="font-semibold tabular-nums">{n}</span>
                    </li>
                  ))}
              </ul>
            }
          >
            <div className="grid grid-cols-1 gap-4 px-5 pb-5">
              {floorMap.length === 0 && <p className="text-[15px] text-muted-foreground">No floors yet. Add them under <Link href="/rooms/" className="font-medium text-brand">Rooms &amp; Beds</Link>.</p>}
              {floorMap.map((f) => (
                <div key={f.id} className="grid grid-cols-1 gap-3 border-t border-[#f2ecef] pt-4 first:border-0 first:pt-0 md:grid-cols-[148px_minmax(0,1fr)]">
                  <div>
                    <div className="font-medium">{f.name}</div>
                    <div className="text-[13px] text-muted-foreground tabular-nums">{f.occ} of {f.total} beds taken</div>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-3">
                    {f.groups.map((g) => (
                      <Link key={g.id} href={g.href} className="group grid justify-items-start gap-1" title={g.title}>
                        <div className="flex flex-wrap gap-[3px]">
                          {g.beds.map((b: Bed) => (
                            <span
                              key={b.id}
                              title={`${b.code} · ${b.status === "occupied" ? f.byId.get(b.residentId ?? "") ?? "Occupied" : BED_STYLES[b.status].label}`}
                              className={cn("size-6 rounded-[5px] transition-transform group-hover:-translate-y-0.5", BED_STYLES[b.status].dot)}
                            />
                          ))}
                          {g.beds.length === 0 && <span className="size-6 rounded-[5px] bg-muted" />}
                        </div>
                        <span className="text-xs text-muted-foreground tabular-nums group-hover:text-brand-ink">{g.room}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Rail: what changes in the building. */}
        <div className="grid min-w-0 grid-cols-1 gap-6">
          <Card title="Registration link" aside={<MoreLink href="/registrations/">{newForms ? `${newForms} new form${newForms === 1 ? "" : "s"}` : "All forms"}</MoreLink>}>
            <div className="px-5 pb-5">
              <p className="mb-3 text-sm text-muted-foreground">Share this link with new residents. The details they fill in come straight to you.</p>
              <RegistrationLinkBox />
            </div>
          </Card>

          <Card title="Free beds" aside={<span className="text-sm text-muted-foreground tabular-nums">{available} free</span>}>
            {freeByRoom.length === 0 ? <p className="px-5 pb-5 text-[15px] text-muted-foreground">Every bed is taken.</p> : (
              <ul className="pb-2">
                {freeByRoom.slice(0, 5).map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-3 border-t border-[#f2ecef] px-5 py-2.5">
                    <div className="min-w-0">
                      <div className="font-medium">{x.room}</div>
                      <div className="truncate text-[13px] text-muted-foreground">{x.floor} · {x.category}</div>
                    </div>
                    <span className="flex flex-wrap justify-end gap-1">
                      {x.labels.map((l) => (
                        <span key={l} className="inline-flex size-7 items-center justify-center rounded-md bg-positive-soft text-[13px] font-semibold text-positive-ink">{l}</span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {freeByRoom.length > 5 && <div className="px-5 pb-4"><MoreLink href="/rooms/">{freeByRoom.length - 5} more rooms</MoreLink></div>}
          </Card>

          <Card title="Leaving soon" aside={<span className="text-sm text-muted-foreground">Next 30 days</span>}>
            {moveOuts.length === 0 ? (
              <p className="px-5 pb-5 text-[15px] text-muted-foreground">No move-out notices recorded.</p>
            ) : (
              <ul className="pb-2">
                {moveOuts.slice(0, 6).map((r) => {
                  const d = daysBetween(today, r.expectedVacateDate!);
                  return (
                    <li key={r.id} className="flex items-center gap-3 border-t border-[#f2ecef] px-5 py-2.5">
                      <Avatar name={r.fullName} seed={r.id} size={32} />
                      <Link href={`/residents/view/?id=${r.id}`} className="min-w-0 flex-1 truncate font-medium hover:text-brand">{r.fullName}</Link>
                      <span className={cn("text-right text-[13px] tabular-nums", d < 0 ? "font-medium text-negative" : "text-muted-foreground")}>
                        {d < 0 ? `${-d}d overdue` : d === 0 ? "Today" : formatDate(r.expectedVacateDate)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title="Left recently" aside={<span className="text-sm text-muted-foreground">Last 30 days</span>}>
            {recentVacated.length === 0 ? <p className="px-5 pb-5 text-[15px] text-muted-foreground">Nobody has left in the last 30 days.</p> : (
              <ul className="pb-2">
                {recentVacated.slice(0, 5).map((r) => (
                  <li key={r.id} className="flex items-center gap-3 border-t border-[#f2ecef] px-5 py-2.5">
                    <Avatar name={r.fullName} seed={r.id} size={32} />
                    <Link href={`/residents/view/?id=${r.id}`} className="min-w-0 flex-1 truncate font-medium hover:text-brand">{r.fullName}</Link>
                    <span className="text-[13px] text-muted-foreground tabular-nums">{formatDate(r.vacatedDate)}</span>
                  </li>
                ))}
              </ul>
            )}
            {recentVacated.length > 5 && <div className="px-5 pb-4"><MoreLink href="/residents/?status=vacated">{recentVacated.length - 5} more</MoreLink></div>}
          </Card>

          {review.length > 0 && (
            <div className="rounded-lg bg-warning-soft px-5 py-4 text-sm text-warning-ink">
              <b>{review.length}</b> imported record(s) need a check.{" "}
              <Link href="/residents/?review=1" className="font-medium underline underline-offset-2">Review them</Link>
            </div>
          )}
        </div>
      </div>

      {stay?.kind === "extend" && <ExtendStayDialog open resident={stay.resident} onOpenChange={(o) => !o && setStay(null)} onDone={load} />}
      {stay?.kind === "vacate" && <VacateDialog open resident={stay.resident} onOpenChange={(o) => !o && setStay(null)} onDone={load} />}
      <NoteDialog resident={note} onClose={() => setNote(null)} />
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
