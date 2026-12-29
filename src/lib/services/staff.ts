// Employees, their salaries, and every other cost of running the hostel. A salary payment is an expense
// tied to an employee and a salary month, so the Expenses page always shows the full cost.
import { collection, doc, getDocs, orderBy, query, runTransaction, serverTimestamp, where, writeBatch } from "firebase/firestore";
import { db } from "../firebase";
import { nowISO, writeAudit } from "../audit";
import type { Employee, Expense, Paise } from "../types";
import { firstDayOfMonth, isISODate, isMonth, lastDayOfMonth, monthLabel, monthOf } from "../dates";
import { formatINR } from "../money";
import { normalizePhone } from "../utils-extra";

export const SALARY_CATEGORY = "Salary";

export function salaryFor(e: Employee, month: string): Paise {
  let amount = e.salaries[0]?.amount ?? 0;
  for (const s of e.salaries) if (s.effectiveMonth <= month) amount = s.amount;
  return amount;
}
export const workedIn = (e: Employee, month: string) =>
  e.joinDate <= lastDayOfMonth(month) && (!e.leftDate || e.leftDate >= firstDayOfMonth(month));

export async function listEmployees(): Promise<Employee[]> {
  const s = await getDocs(collection(db, "employees"));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }) as Employee).sort((a, b) => a.name.localeCompare(b.name));
}

export interface EmployeeInput {
  name: string;
  role: string;
  phone: string;
  joinDate: string;
  salary: Paise;
  /** When editing: the first month the new salary applies to. */
  salaryFrom: string;
  notes: string;
}

export async function saveEmployee(p: EmployeeInput, existing: Employee | null) {
  const name = p.name.trim();
  if (!name) throw new Error("Enter the employee's name.");
  if (!isISODate(p.joinDate)) throw new Error("Enter a valid joining date.");
  if (!Number.isInteger(p.salary) || p.salary < 0) throw new Error("Enter a valid monthly salary.");
  const phone = normalizePhone(p.phone);
  if (phone && phone.length < 10) throw new Error("Phone number must have at least 10 digits.");

  let salaries = existing?.salaries ?? [{ effectiveMonth: monthOf(p.joinDate), amount: p.salary }];
  if (existing && p.salary !== salaries[salaries.length - 1].amount) {
    if (!isMonth(p.salaryFrom)) throw new Error("Choose the month the new salary starts.");
    // Earlier months keep the salary they had.
    salaries = [...salaries.filter((s) => s.effectiveMonth < p.salaryFrom), { effectiveMonth: p.salaryFrom, amount: p.salary }];
  }
  const ref = existing ? doc(db, "employees", existing.id) : doc(collection(db, "employees"));
  const data = { name, role: p.role, phone, joinDate: p.joinDate, notes: p.notes.trim(), salaries };
  const b = writeBatch(db);
  if (existing) b.update(ref, data);
  else b.set(ref, { ...data, leftDate: null, createdAt: serverTimestamp() });
  writeAudit(b, existing ? "employee.update" : "employee.create", "employee", ref.id,
    `${existing ? "Updated" : "Added"} employee ${name} (${p.role}), salary ${formatINR(p.salary)}/month`);
  await b.commit();
}

export async function setEmployeeLeft(e: Employee, leftDate: string | null) {
  if (leftDate !== null && (!isISODate(leftDate) || leftDate < e.joinDate)) throw new Error("Enter a valid last working day, on or after the joining date.");
  const b = writeBatch(db);
  b.update(doc(db, "employees", e.id), { leftDate });
  writeAudit(b, "employee.status", "employee", e.id, leftDate ? `${e.name} left on ${leftDate}` : `${e.name} is working again`);
  await b.commit();
}

export interface ExpenseInput {
  category: string;
  description: string;
  amount: Paise;
  date: string;
  mode: string;
  paidTo: string;
  reference: string;
  employee: Employee | null;
  /** Set for a salary payment or advance: the month it is for. */
  salaryMonth: string | null;
}

export async function recordExpense(p: ExpenseInput) {
  if (!Number.isInteger(p.amount) || p.amount <= 0) throw new Error("Amount must be greater than zero.");
  if (!isISODate(p.date)) throw new Error("Enter a valid date.");
  if (!p.category) throw new Error("Choose a category.");
  if (p.salaryMonth !== null && (!p.employee || !isMonth(p.salaryMonth))) throw new Error("Choose the employee and the salary month.");
  const ref = doc(collection(db, "expenses"));
  const data: Omit<Expense, "id"> = {
    kind: p.salaryMonth !== null ? "salary" : "general", category: p.category, description: p.description.trim(), amount: p.amount,
    date: p.date, mode: p.mode, paidTo: p.paidTo.trim(), reference: p.reference.trim(), employeeId: p.employee?.id ?? null,
    employeeName: p.employee?.name ?? "", salaryMonth: p.salaryMonth, status: "valid", voidReason: "", voidedAt: null,
    createdAt: serverTimestamp() as never,
  };
  const b = writeBatch(db);
  b.set(ref, data);
  writeAudit(b, "expense.create", "expense", ref.id,
    `${p.category}: ${formatINR(p.amount)}${p.employee ? ` for ${p.employee.name}` : ""}${p.salaryMonth ? ` (${monthLabel(p.salaryMonth)})` : ""}`);
  await b.commit();
}

export async function voidExpense(id: string, reason: string) {
  if (!reason.trim()) throw new Error("A reason is required.");
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "expenses", id);
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error("Entry not found.");
    const e = s.data() as Expense;
    if (e.status === "void") throw new Error("Entry is already void.");
    tx.update(ref, { status: "void", voidReason: reason.trim(), voidedAt: nowISO() });
    writeAudit(tx, "expense.void", "expense", id, `Voided ${e.category} ${formatINR(e.amount)} of ${e.date}: ${reason.trim()}`);
  });
}

const rows = (s: Awaited<ReturnType<typeof getDocs>>) => s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, "id">) }));

export async function expensesInRange(from: string, to: string): Promise<Expense[]> {
  return rows(await getDocs(query(collection(db, "expenses"), where("date", ">=", from), where("date", "<=", to), orderBy("date", "desc"))));
}
export async function salariesForMonth(month: string): Promise<Expense[]> {
  return rows(await getDocs(query(collection(db, "expenses"), where("salaryMonth", "==", month))));
}
export async function expensesForEmployee(employeeId: string): Promise<Expense[]> {
  return rows(await getDocs(query(collection(db, "expenses"), where("employeeId", "==", employeeId)))).sort((a, b) => b.date.localeCompare(a.date));
}
