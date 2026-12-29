"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { useStore } from "@/lib/store";
import type { Employee, Expense } from "@/lib/types";
import { expensesInRange, listEmployees, voidExpense } from "@/lib/services/staff";
import { paymentsInRange } from "@/lib/services/rent";
import { currentMonth, firstDayOfMonth, formatDate, lastDayOfMonth, monthLabel } from "@/lib/dates";
import { formatINR, paiseToNumber, sumPaise } from "@/lib/money";
import { errMsg } from "@/lib/utils-extra";
import { exportTable } from "@/lib/export";
import { EmptyState, ExportMenu, LoadingBlock, MonthNav, NativeSelect, PageHeader, Pager, Pill, SearchInput, StatStrip, TableWrap, usePagination } from "@/components/common";
import { ReasonDialog } from "@/components/dialogs";
import { ExpenseDialog } from "@/components/staff-dialogs";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const detail = (x: Expense) =>
  [x.salaryMonth && `${x.employeeName}, ${monthLabel(x.salaryMonth)}`, !x.salaryMonth && x.employeeName, x.description, x.reference].filter(Boolean).join(" · ");

export default function ExpensesPage() {
  const { loading } = useStore(["settings"]);
  const [month, setMonth] = useState(currentMonth());
  const [items, setItems] = useState<Expense[] | null>(null);
  const [received, setReceived] = useState<number | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [category, setCategory] = useState("all");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<Expense | null>(null);

  const load = useCallback(async () => {
    const [from, to] = [firstDayOfMonth(month), lastDayOfMonth(month)];
    const [x, p, e] = await Promise.allSettled([expensesInRange(from, to), paymentsInRange(from, to), listEmployees()]);
    setItems(x.status === "fulfilled" ? x.value : []);
    setReceived(p.status === "fulfilled" ? sumPaise(p.value.filter((r) => r.status === "valid").map((r) => r.amount)) : null);
    if (e.status === "fulfilled") setEmployees(e.value);
    const failed = [x, p, e].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (failed) toast.error(errMsg(failed.reason));
  }, [month]);
  useEffect(() => {
    setItems(null);
    setCategory("all");
    load();
  }, [load]);

  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of items ?? []) if (x.status === "valid") m.set(x.category, (m.get(x.category) ?? 0) + x.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (items ?? []).filter((x) => (category === "all" || x.category === category) && (!s || `${x.category} ${x.paidTo} ${detail(x)}`.toLowerCase().includes(s)));
  }, [items, category, q]);
  const pg = usePagination(filtered, 50);

  if (loading) return <LoadingBlock />;
  const total = sumPaise(byCategory.map(([, v]) => v));
  const salaries = sumPaise((items ?? []).filter((x) => x.kind === "salary" && x.status === "valid").map((x) => x.amount));
  const left = received === null ? null : received - total;

  return (
    <>
      <PageHeader
        title="Expenses"
        description="Electricity, food, repairs, salaries and every other cost of the hostel."
        actions={
          <>
            <ExportMenu disabled={!filtered.length} onExport={(f) => exportTable<Expense>(`expenses-${month}`, [
              { header: "Date", value: (x) => x.date }, { header: "Category", value: (x) => x.category }, { header: "Employee", value: (x) => x.employeeName },
              { header: "Salary month", value: (x) => (x.salaryMonth ? monthLabel(x.salaryMonth) : "") }, { header: "Details", value: (x) => x.description },
              { header: "Paid to", value: (x) => x.paidTo }, { header: "Reference", value: (x) => x.reference }, { header: "Mode", value: (x) => x.mode },
              { header: "Amount", value: (x) => paiseToNumber(x.amount) }, { header: "Status", value: (x) => (x.status === "void" ? `VOID: ${x.voidReason}` : "valid") },
            ], filtered, f, monthLabel(month))} />
            <Button onClick={() => setAdding(true)}><Plus /> Expense</Button>
          </>
        }
      />
      <MonthNav month={month} onChange={setMonth} />
      {items === null ? <LoadingBlock /> : (
        <>
          <StatStrip className="mb-6" items={[
            { label: "Rent received", value: received === null ? "—" : formatINR(received), hint: "Payments dated this month" },
            { label: "Expenses", value: formatINR(total) },
            { label: "Of which salaries", value: formatINR(salaries) },
            { label: "Left after expenses", value: left === null ? "—" : formatINR(left), tone: left === null ? "default" : left < 0 ? "bad" : "good" },
          ]} />
          {items.length === 0 ? <EmptyState title={`No expenses in ${monthLabel(month)}`}>Add the first bill or purchase. Salaries paid on the Employees page also appear here.</EmptyState> : (
            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
              <div className="min-w-0 xl:order-none">
                <div className="mb-3 grid gap-2 sm:grid-cols-3 print:hidden">
                  <SearchInput value={q} onChange={setQ} placeholder="Paid to, details…" className="sm:col-span-2" />
                  <NativeSelect aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="all">All categories</option>
                    {[...new Set(items.map((x) => x.category))].sort().map((c) => <option key={c}>{c}</option>)}
                  </NativeSelect>
                </div>
                <TableWrap>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Expense</TableHead>
                        <TableHead className="hidden sm:table-cell">Paid to</TableHead>
                        <TableHead className="hidden md:table-cell">Mode</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead className="print:hidden" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pg.slice.map((x) => (
                        <TableRow key={x.id} className={cn(x.status === "void" && "text-muted-foreground")}>
                          <TableCell className="whitespace-nowrap">{formatDate(x.date)}</TableCell>
                          <TableCell className="whitespace-normal">
                            <span className="font-medium">{x.category}</span> {x.status === "void" && <Pill>Void: {x.voidReason}</Pill>}
                            {detail(x) && <div className="text-xs text-muted-foreground">{detail(x)}</div>}
                          </TableCell>
                          <TableCell className="hidden sm:table-cell">{x.paidTo || "—"}</TableCell>
                          <TableCell className="hidden md:table-cell">{x.mode}</TableCell>
                          <TableCell className={cn("text-right font-medium tabular-nums", x.status === "void" && "line-through")}>{formatINR(x.amount)}</TableCell>
                          <TableCell className="text-right print:hidden">{x.status === "valid" && <Button size="xs" variant="ghost" onClick={() => setVoiding(x)}>Void</Button>}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableWrap>
                <Pager {...pg} />
              </div>
              <section className="rounded-lg border bg-card p-5">
                <h2 className="mb-3 font-semibold">Where the money went</h2>
                <ul className="grid gap-3">
                  {byCategory.map(([c, v]) => (
                    <li key={c}>
                      <div className="flex justify-between gap-3 text-sm"><span>{c}</span><span className="font-medium tabular-nums">{formatINR(v)}</span></div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full bg-brand" style={{ width: `${(v / byCategory[0][1]) * 100}%` }} /></div>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}
        </>
      )}
      {adding && <ExpenseDialog employees={employees.filter((e) => !e.leftDate)} onClose={() => setAdding(false)} onDone={load} />}
      <ReasonDialog
        open={!!voiding} onOpenChange={(o) => !o && setVoiding(null)} title="Void this expense?"
        description={voiding ? `${voiding.category}, ${formatINR(voiding.amount)} on ${formatDate(voiding.date)}. It will no longer be counted.` : ""}
        onSubmit={async (reason) => {
          await voidExpense(voiding!.id, reason);
          toast.success("Expense voided");
          load();
        }}
      />
    </>
  );
}
