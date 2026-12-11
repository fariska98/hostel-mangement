"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import type { Payment } from "@/lib/types";
import { paymentsInRange, voidPayment } from "@/lib/services/rent";
import { addDays, addMonths, currentMonth, firstDayOfMonth, formatDate, lastDayOfMonth, monthLabel, todayISO } from "@/lib/dates";
import { formatINR, paiseToNumber, sumPaise } from "@/lib/money";
import { errMsg } from "@/lib/utils-extra";
import { exportTable } from "@/lib/export";
import { EmptyState, ExportMenu, Field, LoadingBlock, NativeSelect, PageHeader, Pager, SearchInput, StatCard, usePagination } from "@/components/common";
import { EditPaymentDialog, PaymentDialog, ReasonDialog } from "@/components/dialogs";
import { PaymentTable } from "@/components/statement";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function PaymentsPage() {
  const { settings } = useStore(["settings", "residents"]);
  const [from, setFrom] = useState(firstDayOfMonth(currentMonth()));
  const [to, setTo] = useState(lastDayOfMonth(currentMonth()));
  const [items, setItems] = useState<Payment[] | null>(null);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("all");
  const [showVoid, setShowVoid] = useState(true);
  const [newPay, setNewPay] = useState(false);
  const [voiding, setVoiding] = useState<Payment | null>(null);
  const [editing, setEditing] = useState<Payment | null>(null);

  const load = useCallback(async () => {
    if (!from || !to || from > to) return;
    setItems(null);
    try {
      setItems(await paymentsInRange(from, to));
    } catch (e) {
      toast.error(errMsg(e));
      setItems([]);
    }
  }, [from, to]);
  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (items ?? []).filter((p) =>
      (showVoid || p.status === "valid") && (mode === "all" || p.mode === mode) &&
      (!s || p.residentName.toLowerCase().includes(s) || p.residentCode.toLowerCase().includes(s) || p.receiptNo.toLowerCase().includes(s) || p.reference.toLowerCase().includes(s)),
    );
  }, [items, q, mode, showVoid]);
  const pg = usePagination(filtered, 50);
  const valid = filtered.filter((p) => p.status === "valid");
  const byMode = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of valid) m.set(p.mode, (m.get(p.mode) ?? 0) + p.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [valid]);
  const modes = [...new Set([...settings.paymentModes, ...(items ?? []).map((p) => p.mode)])];

  const preset = (k: "today" | "week" | "month" | "last") => {
    const t = todayISO();
    if (k === "today") { setFrom(t); setTo(t); }
    if (k === "week") { setFrom(addDays(t, -6)); setTo(t); }
    if (k === "month") { setFrom(firstDayOfMonth(currentMonth())); setTo(lastDayOfMonth(currentMonth())); }
    if (k === "last") { const m = addMonths(currentMonth(), -1); setFrom(firstDayOfMonth(m)); setTo(lastDayOfMonth(m)); }
  };

  return (
    <>
      <PageHeader
        title="Payments"
        description="All rent receipts by payment date. Payments are never deleted – corrections and voids are logged."
        actions={
          <>
            <ExportMenu
              disabled={!filtered.length}
              onExport={(f) =>
                exportTable<Payment>(`payments-${from}-to-${to}`, [
                  { header: "Receipt no", value: (p) => p.receiptNo },
                  { header: "Payment date", value: (p) => p.date },
                  { header: "Resident ID", value: (p) => p.residentCode },
                  { header: "Resident", value: (p) => p.residentName },
                  { header: "Bed", value: (p) => p.bedCode },
                  { header: "Rent month", value: (p) => monthLabel(p.month) },
                  { header: "Amount", value: (p) => paiseToNumber(p.amount) },
                  { header: "Mode", value: (p) => p.mode },
                  { header: "Reference", value: (p) => p.reference },
                  { header: "Remarks", value: (p) => p.remarks },
                  { header: "Status", value: (p) => (p.status === "void" ? `VOID – ${p.voidReason}` : "valid") },
                ], filtered, f, "Payments")
              }
            />
            <Button onClick={() => setNewPay(true)}>Record payment</Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-2 print:hidden">
        <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={() => preset("today")}>Today</Button>
          <Button size="sm" variant="ghost" onClick={() => preset("week")}>7 days</Button>
          <Button size="sm" variant="ghost" onClick={() => preset("month")}>This month</Button>
          <Button size="sm" variant="ghost" onClick={() => preset("last")}>Last month</Button>
        </div>
      </div>
      <p className="mb-3 hidden text-sm print:block">{settings.name} – Payments {formatDate(from)} to {formatDate(to)}</p>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Total collected" value={formatINR(sumPaise(valid.map((p) => p.amount)))} tone="good" hint={`${valid.length} receipt(s)`} />
        {byMode.slice(0, 3).map(([m, v]) => <StatCard key={m} label={m} value={formatINR(v)} />)}
      </div>
      <div className="mb-3 grid gap-2 sm:grid-cols-4 print:hidden">
        <SearchInput value={q} onChange={setQ} placeholder="Resident, receipt no, reference…" className="sm:col-span-2" />
        <NativeSelect value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="all">All modes</option>
          {modes.map((m) => <option key={m}>{m}</option>)}
        </NativeSelect>
        <label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={showVoid} onChange={(e) => setShowVoid(e.target.checked)} /> Show voided</label>
      </div>
      {items === null ? <LoadingBlock /> : filtered.length === 0 ? <EmptyState title="No payments in this period" /> : (
        <>
          <PaymentTable payments={pg.slice} onVoid={setVoiding} onEdit={setEditing} />
          <Pager {...pg} />
        </>
      )}
      <PaymentDialog open={newPay} onOpenChange={setNewPay} onDone={load} />
      <EditPaymentDialog payment={editing} open={!!editing} onOpenChange={(o) => !o && setEditing(null)} onDone={load} />
      <ReasonDialog
        open={!!voiding}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={`Void receipt ${voiding?.receiptNo ?? ""}?`}
        description={voiding ? `${formatINR(voiding.amount)} from ${voiding.residentName} for ${monthLabel(voiding.month)}. The month's balance will increase again; the receipt is kept and marked VOID.` : ""}
        onSubmit={async (reason) => {
          await voidPayment(voiding!.id, reason);
          toast.success("Payment voided");
          load();
        }}
      />
    </>
  );
}
