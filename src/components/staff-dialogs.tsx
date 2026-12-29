"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Employee, Expense } from "@/lib/types";
import { useStore } from "@/lib/store";
import { expensesForEmployee, recordExpense, salaryFor, SALARY_CATEGORY, saveEmployee, setEmployeeLeft } from "@/lib/services/staff";
import { formatINR, paiseToRupeesString, toPaise } from "@/lib/money";
import { currentMonth, formatDate, monthLabel, todayISO } from "@/lib/dates";
import { errMsg } from "@/lib/utils-extra";
import { Field, LoadingBlock, MoneyInput, NativeSelect } from "./common";
import { Shell, useBusy } from "./dialogs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// Each dialog is mounted only while open, so its fields start from its props.
type Props = { onClose: () => void; onDone: () => void };

export function EmployeeDialog({ employee, onClose, onDone }: Props & { employee: Employee | null }) {
  const { settings } = useStore(["settings"]);
  const lastSalary = employee ? employee.salaries[employee.salaries.length - 1].amount : null;
  const [f, setF] = useState({
    name: employee?.name ?? "", role: employee?.role ?? settings.employeeRoles[0] ?? "", phone: employee?.phone ?? "", joinDate: employee?.joinDate ?? todayISO(),
    salary: lastSalary !== null ? paiseToRupeesString(lastSalary) : "", salaryFrom: currentMonth(), notes: employee?.notes ?? "",
  });
  const { busy, run } = useBusy();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const roles = f.role && !settings.employeeRoles.includes(f.role) ? [...settings.employeeRoles, f.role] : settings.employeeRoles;
  const salaryChanged = lastSalary !== null && toPaise(f.salary) !== lastSalary;
  return (
    <Shell
      open onOpenChange={(o) => !o && onClose()} busy={busy} submitLabel="Save" title={employee ? `Edit ${employee.name}` : "Add employee"}
      onSubmit={() => run(async () => {
        const salary = toPaise(f.salary);
        if (salary === null) throw new Error("Enter the monthly salary.");
        await saveEmployee({ ...f, salary }, employee);
        toast.success("Employee saved");
        onClose();
        onDone();
      })}
    >
      <Field label="Name" required><Input value={f.name} onChange={set("name")} required autoFocus /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Job" required hint="Edit this list in Settings"><NativeSelect value={f.role} onChange={set("role")}>{roles.map((r) => <option key={r}>{r}</option>)}</NativeSelect></Field>
        <Field label="Phone"><Input type="tel" value={f.phone} onChange={set("phone")} /></Field>
        <Field label="Joined on" required><Input type="date" value={f.joinDate} onChange={set("joinDate")} required /></Field>
        <Field label="Monthly salary" required><MoneyInput value={f.salary} onChange={(salary) => setF({ ...f, salary })} required /></Field>
        {salaryChanged && (
          <Field label="New salary starts from" required hint="Earlier months keep the old salary" className="sm:col-span-2"><Input type="month" value={f.salaryFrom} onChange={set("salaryFrom")} required /></Field>
        )}
      </div>
      <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
    </Shell>
  );
}

export function SalaryDialog({ employee, month: initialMonth, onClose, onDone }: Props & { employee: Employee; month: string }) {
  const { settings } = useStore(["settings"]);
  const [month, setMonth] = useState(initialMonth);
  const [paid, setPaid] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState(settings.paymentModes[0] ?? "Cash");
  const [description, setDescription] = useState("");
  const { busy, run } = useBusy();
  const salary = salaryFor(employee, month);
  useEffect(() => {
    let live = true;
    setPaid(null);
    expensesForEmployee(employee.id)
      .then((xs) => {
        if (!live) return;
        const p = xs.filter((x) => x.salaryMonth === month && x.status === "valid").reduce((a, x) => a + x.amount, 0);
        setPaid(p);
        setAmount(salary > p ? paiseToRupeesString(salary - p) : "");
      })
      .catch((e) => toast.error(errMsg(e)));
    return () => { live = false; };
  }, [employee.id, month, salary]);
  return (
    <Shell
      open onOpenChange={(o) => !o && onClose()} busy={busy} submitLabel="Save payment" title={`Pay ${employee.name}`} submitDisabled={paid === null}
      description="Pay the full salary, a part of it, or an advance. It is also added to Expenses."
      onSubmit={() => run(async () => {
        const a = toPaise(amount);
        if (a === null) throw new Error("Enter the amount.");
        await recordExpense({ category: SALARY_CATEGORY, description, amount: a, date, mode, paidTo: employee.name, reference: "", employee, salaryMonth: month });
        toast.success(`${formatINR(a)} paid to ${employee.name}`);
        onClose();
        onDone();
      })}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Salary month" required><Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} required /></Field>
        <Field label="Paid on" required><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
      </div>
      <p className="flex flex-wrap gap-x-4 rounded-lg bg-muted/60 px-3 py-2 text-sm">
        <span>Salary <b>{formatINR(salary)}</b></span>
        <span>Paid <b>{paid === null ? "…" : formatINR(paid)}</b></span>
        <span>Balance <b>{paid === null ? "…" : formatINR(Math.max(0, salary - paid))}</b></span>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount" required><MoneyInput value={amount} onChange={setAmount} required /></Field>
        <Field label="Payment mode"><NativeSelect value={mode} onChange={(e) => setMode(e.target.value)}>{settings.paymentModes.map((m) => <option key={m}>{m}</option>)}</NativeSelect></Field>
      </div>
      <Field label="Remarks"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. advance" /></Field>
    </Shell>
  );
}

export function ExpenseDialog({ employees, employeeId: initialEmployee = "", onClose, onDone }: Props & { employees: Employee[]; employeeId?: string }) {
  const { settings } = useStore(["settings"]);
  const [category, setCategory] = useState(initialEmployee ? "Other" : "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState(settings.paymentModes[0] ?? "Cash");
  const [paidTo, setPaidTo] = useState("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [employeeId, setEmployeeId] = useState(initialEmployee);
  const { busy, run } = useBusy();
  const categories = category && !settings.expenseCategories.includes(category) ? [...settings.expenseCategories, category] : settings.expenseCategories;
  return (
    <Shell
      open onOpenChange={(o) => !o && onClose()} busy={busy} submitLabel="Save expense" title="Add expense"
      description="Bills, purchases, repairs and other costs. Pay salaries from the Employees page."
      onSubmit={() => run(async () => {
        const a = toPaise(amount);
        if (a === null) throw new Error("Enter the amount.");
        await recordExpense({ category, description, amount: a, date, mode, paidTo, reference, employee: employees.find((e) => e.id === employeeId) ?? null, salaryMonth: null });
        toast.success(`${category}: ${formatINR(a)} saved`);
        onClose();
        onDone();
      })}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category" required hint="Edit this list in Settings">
          <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)} required>
            <option value="">Choose…</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Amount" required><MoneyInput value={amount} onChange={setAmount} required /></Field>
        <Field label="Date" required><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        <Field label="Payment mode"><NativeSelect value={mode} onChange={(e) => setMode(e.target.value)}>{settings.paymentModes.map((m) => <option key={m}>{m}</option>)}</NativeSelect></Field>
        <Field label="Paid to"><Input value={paidTo} onChange={(e) => setPaidTo(e.target.value)} placeholder="KSEB, shop name…" /></Field>
        <Field label="Bill / reference no."><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      </div>
      <Field label="Details"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. December bill" /></Field>
      {employees.length > 0 && (
        <Field label="Spent on an employee" hint="For costs such as medical or travel. Leave empty otherwise.">
          <NativeSelect value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">No</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.role})</option>)}
          </NativeSelect>
        </Field>
      )}
    </Shell>
  );
}

export function LeftDialog({ employee, onClose, onDone }: Props & { employee: Employee }) {
  const [date, setDate] = useState(todayISO());
  const { busy, run } = useBusy();
  return (
    <Shell
      open onOpenChange={(o) => !o && onClose()} busy={busy} submitLabel="Save" title={`${employee.name} has left`} description="Their record and payments are kept. Salary is not counted for later months."
      onSubmit={() => run(async () => {
        await setEmployeeLeft(employee, date);
        toast.success("Saved");
        onClose();
        onDone();
      })}
    >
      <Field label="Last working day" required><Input type="date" min={employee.joinDate} value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
    </Shell>
  );
}

export function EmployeeHistoryDialog({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const [items, setItems] = useState<Expense[] | null>(null);
  useEffect(() => {
    expensesForEmployee(employee.id).then(setItems).catch((e) => { toast.error(errMsg(e)); setItems([]); });
  }, [employee.id]);
  const valid = (items ?? []).filter((x) => x.status === "valid");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{employee.name}: payments</DialogTitle>
          <DialogDescription>{employee.role} · joined {formatDate(employee.joinDate)}{employee.leftDate ? ` · left ${formatDate(employee.leftDate)}` : ""}</DialogDescription>
        </DialogHeader>
        {!items ? <LoadingBlock /> : valid.length === 0 ? <p className="py-6 text-center text-muted-foreground">No payments yet.</p> : (
          <ul className="max-h-[60dvh] divide-y overflow-y-auto">
            {valid.map((x) => (
              <li key={x.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium">{x.salaryMonth ? `Salary, ${monthLabel(x.salaryMonth)}` : x.category}</div>
                  <div className="text-xs text-muted-foreground">{[formatDate(x.date), x.mode, x.description].filter(Boolean).join(" · ")}</div>
                </div>
                <span className="font-medium tabular-nums">{formatINR(x.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
