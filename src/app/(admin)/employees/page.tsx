"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { MoreHorizontal, Plus } from "lucide-react";
import { useStore } from "@/lib/store";
import type { Employee, Expense } from "@/lib/types";
import { listEmployees, salariesForMonth, salaryFor, setEmployeeLeft, workedIn } from "@/lib/services/staff";
import { currentMonth, formatDate, monthLabel } from "@/lib/dates";
import { formatINR, paiseToNumber, sumPaise } from "@/lib/money";
import { errMsg } from "@/lib/utils-extra";
import { exportTable } from "@/lib/export";
import { Avatar, EmptyState, ExportMenu, LoadingBlock, MonthNav, PageHeader, Pill, StatStrip, TableWrap } from "@/components/common";
import { EmployeeDialog, EmployeeHistoryDialog, ExpenseDialog, LeftDialog, SalaryDialog } from "@/components/staff-dialogs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Dlg = { kind: "new" } | { kind: "edit" | "pay" | "expense" | "left" | "history"; employee: Employee } | null;

export default function EmployeesPage() {
  const { loading } = useStore(["settings"]);
  const [month, setMonth] = useState(currentMonth());
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [paid, setPaid] = useState<Expense[] | null>(null);
  const [showLeft, setShowLeft] = useState(false);
  const [dlg, setDlg] = useState<Dlg>(null);

  const load = useCallback(async () => {
    try {
      const [e, p] = await Promise.all([listEmployees(), salariesForMonth(month)]);
      setEmployees(e);
      setPaid(p);
    } catch (err) {
      toast.error(errMsg(err));
      setEmployees((x) => x ?? []);
      setPaid((x) => x ?? []);
    }
  }, [month]);
  useEffect(() => {
    load();
  }, [load]);

  if (loading || !employees || !paid) return <LoadingBlock />;

  const paidTo = (id: string) => sumPaise(paid.filter((p) => p.employeeId === id && p.status === "valid" && p.salaryMonth === month).map((p) => p.amount));
  const rows = employees
    .filter((e) => workedIn(e, month) || (showLeft && e.leftDate))
    .map((e) => {
      const salary = workedIn(e, month) ? salaryFor(e, month) : 0;
      const got = paidTo(e.id);
      return { e, salary, got, balance: Math.max(0, salary - got) };
    });
  const total = sumPaise(rows.map((r) => r.salary));
  const got = sumPaise(rows.map((r) => r.got));
  const balance = sumPaise(rows.map((r) => r.balance));
  const leftCount = employees.filter((e) => e.leftDate && !workedIn(e, month)).length;
  const close = () => setDlg(null);

  return (
    <>
      <PageHeader
        title="Employees"
        description="Cooks, cleaners and other staff, with their salary for each month."
        actions={
          <>
            <ExportMenu disabled={!rows.length} onExport={(f) => exportTable<(typeof rows)[0]>(`employees-${month}`, [
              { header: "Name", value: (r) => r.e.name }, { header: "Job", value: (r) => r.e.role }, { header: "Phone", value: (r) => r.e.phone },
              { header: "Joined", value: (r) => r.e.joinDate }, { header: "Left", value: (r) => r.e.leftDate }, { header: "Salary", value: (r) => paiseToNumber(r.salary) },
              { header: "Paid", value: (r) => paiseToNumber(r.got) }, { header: "Balance", value: (r) => paiseToNumber(r.balance) },
            ], rows, f, monthLabel(month))} />
            <Button onClick={() => setDlg({ kind: "new" })}><Plus /> Employee</Button>
          </>
        }
      />
      <MonthNav month={month} onChange={setMonth} />
      <StatStrip className="mb-6" items={[
        { label: "Employees", value: rows.filter((r) => workedIn(r.e, month)).length },
        { label: `${monthLabel(month)} salaries`, value: formatINR(total) },
        { label: "Paid", value: formatINR(got), tone: "good" },
        { label: "Still to pay", value: formatINR(balance), tone: balance ? "bad" : "default" },
      ]} />
      {leftCount > 0 && (
        <label className="mb-3 flex w-fit items-center gap-2 text-sm text-muted-foreground print:hidden">
          <input type="checkbox" checked={showLeft} onChange={(e) => setShowLeft(e.target.checked)} /> Show employees who have left ({leftCount})
        </label>
      )}
      {rows.length === 0 ? (
        <EmptyState title={employees.length ? `Nobody was employed in ${monthLabel(month)}` : "No employees yet"}>
          {!employees.length && "Add the cook, the cleaner and other staff to track their salaries."}
        </EmptyState>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead className="hidden md:table-cell">Joined</TableHead>
                <TableHead className="text-right">Salary</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead className="print:hidden" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ e, salary, got: g, balance: b }) => (
                <TableRow key={e.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar name={e.name} seed={e.id} size={34} />
                      <div>
                        <button className="font-medium hover:text-brand" onClick={() => setDlg({ kind: "history", employee: e })}>{e.name}</button>
                        <div className="text-xs text-muted-foreground">{e.role}{e.leftDate && <> · <Pill>Left {formatDate(e.leftDate)}</Pill></>}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">{e.phone || "—"}</TableCell>
                  <TableCell className="hidden md:table-cell">{formatDate(e.joinDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(salary)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(g)}</TableCell>
                  <TableCell className={`text-right font-medium tabular-nums ${b ? "text-negative" : "text-positive"}`}>{formatINR(b)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap print:hidden">
                    <Button size="xs" variant="outline" onClick={() => setDlg({ kind: "pay", employee: e })}>Pay</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${e.name}`} />}><MoreHorizontal /></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setDlg({ kind: "history", employee: e })}>Payment history</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setDlg({ kind: "expense", employee: e })}>Add other expense…</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setDlg({ kind: "edit", employee: e })}>Edit…</DropdownMenuItem>
                        {e.leftDate
                          ? <DropdownMenuItem onClick={() => setEmployeeLeft(e, null).then(load).catch((err) => toast.error(errMsg(err)))}>Working again</DropdownMenuItem>
                          : <DropdownMenuItem onClick={() => setDlg({ kind: "left", employee: e })}>Has left…</DropdownMenuItem>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}

      {dlg?.kind === "new" && <EmployeeDialog employee={null} onClose={close} onDone={load} />}
      {dlg?.kind === "edit" && <EmployeeDialog employee={dlg.employee} onClose={close} onDone={load} />}
      {dlg?.kind === "pay" && <SalaryDialog employee={dlg.employee} month={month} onClose={close} onDone={load} />}
      {dlg?.kind === "expense" && <ExpenseDialog employees={employees} employeeId={dlg.employee.id} onClose={close} onDone={load} />}
      {dlg?.kind === "left" && <LeftDialog employee={dlg.employee} onClose={close} onDone={load} />}
      {dlg?.kind === "history" && <EmployeeHistoryDialog employee={dlg.employee} onClose={close} />}
    </>
  );
}
