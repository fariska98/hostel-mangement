"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { MoreHorizontal } from "lucide-react";
import type { DepositTxn, Payment, RentCharge, Resident } from "@/lib/types";
import { chargesForResident, depositTxnsForResident, paymentsForResident, voidDepositTxn, voidPayment } from "@/lib/services/rent";
import { formatINR, paiseToNumber, sumPaise } from "@/lib/money";
import { formatDate, monthLabel } from "@/lib/dates";
import { errMsg } from "@/lib/utils-extra";
import { exportWorkbook } from "@/lib/export";
import { ChargeStatusBadge, EmptyState, LoadingBlock, Pill, TableWrap } from "./common";
import { AdjustChargeDialog, DepositDialog, EditPaymentDialog, PaymentDialog, ReasonDialog, ReceiptLink } from "./dialogs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function useResidentFinance(residentId: string | null) {
  const [data, setData] = useState<{ charges: RentCharge[]; payments: Payment[]; deposits: DepositTxn[] } | null>(null);
  const load = useCallback(async () => {
    if (!residentId) return;
    try {
      const [charges, payments, deposits] = await Promise.all([
        chargesForResident(residentId), paymentsForResident(residentId), depositTxnsForResident(residentId),
      ]);
      setData({ charges, payments, deposits });
    } catch (e) {
      toast.error(errMsg(e));
    }
  }, [residentId]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);
  return { data, reload: load };
}

export function exportStatement(resident: Resident, charges: RentCharge[], payments: Payment[]) {
  const ch = [...charges].sort((a, b) => a.month.localeCompare(b.month));
  let running = 0;
  exportWorkbook(`statement-${resident.code}.xlsx`, [
    {
      name: "Rent statement",
      rows: [
        ["Resident", `${resident.code} ${resident.fullName}`],
        [],
        ["Month", "Rent due", "Paid", "Balance", "Running balance", "Status"],
        ...ch.map((c) => {
          running += c.amountDue - c.amountPaid;
          return [monthLabel(c.month), paiseToNumber(c.amountDue), paiseToNumber(c.amountPaid), paiseToNumber(c.amountDue - c.amountPaid), paiseToNumber(running), c.status];
        }),
      ],
    },
    {
      name: "Payments",
      rows: [
        ["Receipt", "Date", "Rent month", "Amount", "Mode", "Reference", "Status", "Remarks"],
        ...payments.map((p) => [p.receiptNo, p.date, monthLabel(p.month), paiseToNumber(p.amount), p.mode, p.reference, p.status === "void" ? `VOID: ${p.voidReason}` : "valid", p.remarks]),
      ],
    },
  ]);
}

/** Month-by-month rent statement + payment history, with corrections. */
export function RentStatement({ resident, data, reload }: { resident: Resident; data: { charges: RentCharge[]; payments: Payment[] } | null; reload: () => void }) {
  const [pay, setPay] = useState<string | null | undefined>(undefined);
  const [adjust, setAdjust] = useState<RentCharge | null>(null);
  const [voiding, setVoiding] = useState<Payment | null>(null);
  const [editing, setEditing] = useState<Payment | null>(null);
  if (!data) return <LoadingBlock />;
  const charges = [...data.charges].sort((a, b) => a.month.localeCompare(b.month));
  const rows = charges
    .reduce<{ c: RentCharge; running: number }[]>((acc, c) => [...acc, { c, running: (acc.at(-1)?.running ?? 0) + c.amountDue - c.amountPaid }], [])
    .reverse();
  const totalDue = sumPaise(charges.map((c) => c.amountDue));
  const totalPaid = sumPaise(charges.map((c) => c.amountPaid));

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-4 text-sm">
          <span>Billed <b>{formatINR(totalDue)}</b></span>
          <span>Paid <b className="text-positive">{formatINR(totalPaid)}</b></span>
          <span>Outstanding <b className={totalDue - totalPaid > 0 ? "text-negative" : ""}>{formatINR(totalDue - totalPaid)}</b></span>
        </div>
        <div className="flex gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => exportStatement(resident, data.charges, data.payments)}>Export statement</Button>
          <Button size="sm" onClick={() => setPay(null)}>Record payment</Button>
        </div>
      </div>
      {rows.length === 0 ? <EmptyState title="No rent billed yet">Rent is billed when the monthly ledger is generated or when a payment is recorded.</EmptyState> : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Month</TableHead>
                <TableHead className="text-right">Rent due</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Running</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="print:hidden" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ c, running }) => (
                <TableRow key={c.id}>
                  <TableCell>
                    {monthLabel(c.month)}
                    {c.adjustments?.length > 0 && <div className="text-xs text-muted-foreground" title={c.adjustments.map((a) => `${formatINR(a.from)} → ${formatINR(a.to)}: ${a.reason}`).join("\n")}>corrected</div>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(c.amountDue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(c.amountPaid)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(c.amountDue - c.amountPaid)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(running)}</TableCell>
                  <TableCell><ChargeStatusBadge status={c.status} /></TableCell>
                  <TableCell className="text-right print:hidden">
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Actions" />}><MoreHorizontal /></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {c.amountDue > c.amountPaid && <DropdownMenuItem onClick={() => setPay(c.month)}>Record payment</DropdownMenuItem>}
                        <DropdownMenuItem onClick={() => setAdjust(c)}>Correct rent due…</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}

      <div>
        <h3 className="mb-2 text-sm font-medium">Payment history</h3>
        {data.payments.length === 0 ? <p className="text-sm text-muted-foreground">No payments recorded.</p> : (
          <PaymentTable payments={data.payments} onVoid={setVoiding} onEdit={setEditing} showResident={false} />
        )}
      </div>

      <PaymentDialog open={pay !== undefined} onOpenChange={(o) => !o && setPay(undefined)} residentId={resident.id} month={pay ?? undefined} onDone={reload} />
      <AdjustChargeDialog charge={adjust} open={!!adjust} onOpenChange={(o) => !o && setAdjust(null)} onDone={reload} />
      <EditPaymentDialog payment={editing} open={!!editing} onOpenChange={(o) => !o && setEditing(null)} onDone={reload} />
      <ReasonDialog
        open={!!voiding}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={`Void receipt ${voiding?.receiptNo ?? ""}?`}
        description={voiding ? `${formatINR(voiding.amount)} for ${monthLabel(voiding.month)} will be removed from the month's paid amount. The receipt stays on record marked VOID.` : ""}
        onSubmit={async (reason) => {
          await voidPayment(voiding!.id, reason);
          toast.success("Payment voided");
          reload();
        }}
      />
    </div>
  );
}

export function PaymentTable({ payments, onVoid, onEdit, showResident = true }: {
  payments: Payment[]; onVoid?: (p: Payment) => void; onEdit?: (p: Payment) => void; showResident?: boolean;
}) {
  return (
    <TableWrap>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Receipt</TableHead>
            <TableHead>Date</TableHead>
            {showResident && <TableHead>Resident</TableHead>}
            <TableHead>Month</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="hidden md:table-cell">Mode</TableHead>
            <TableHead className="hidden lg:table-cell">Reference / remarks</TableHead>
            {(onVoid || onEdit) && <TableHead className="print:hidden" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {payments.map((p) => (
            <TableRow key={p.id} className={p.status === "void" ? "text-muted-foreground" : undefined}>
              <TableCell>
                <ReceiptLink type="payment" id={p.id}>{p.receiptNo}</ReceiptLink>
                {p.status === "void" && <Pill className="ml-1.5 bg-negative-soft text-negative" >VOID</Pill>}
                {p.edits?.length > 0 && <div className="text-xs text-muted-foreground">corrected</div>}
              </TableCell>
              <TableCell className="whitespace-nowrap">{formatDate(p.date)}</TableCell>
              {showResident && <TableCell><div>{p.residentName}</div><div className="text-xs text-muted-foreground">{p.residentCode} {p.bedCode && `· ${p.bedCode}`}</div></TableCell>}
              <TableCell className="whitespace-nowrap">{monthLabel(p.month)}</TableCell>
              <TableCell className={`text-right tabular-nums ${p.status === "void" ? "line-through" : ""}`}>{formatINR(p.amount)}</TableCell>
              <TableCell className="hidden md:table-cell">{p.mode}</TableCell>
              <TableCell className="hidden max-w-xs truncate lg:table-cell" title={[p.reference, p.remarks, p.voidReason && `Void: ${p.voidReason}`].filter(Boolean).join(" · ")}>
                {[p.reference, p.remarks, p.voidReason && `Void: ${p.voidReason}`].filter(Boolean).join(" · ") || "—"}
              </TableCell>
              {(onVoid || onEdit) && (
                <TableCell className="text-right print:hidden">
                  {p.status === "valid" && (
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Actions" />}><MoreHorizontal /></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => window.open(`/receipt/?type=payment&id=${p.id}`, "_blank")}>Print receipt</DropdownMenuItem>
                        {onEdit && <DropdownMenuItem onClick={() => onEdit(p)}>Correct details…</DropdownMenuItem>}
                        {onVoid && <DropdownMenuItem variant="destructive" onClick={() => onVoid(p)}>Void payment…</DropdownMenuItem>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableWrap>
  );
}

const DEP_LABEL = { opening: "Opening balance", received: "Received", adjusted: "Adjusted", refunded: "Refunded" } as const;

export function DepositPanel({ resident, deposits, reload }: { resident: Resident; deposits: DepositTxn[] | null; reload: () => void }) {
  const [open, setOpen] = useState<null | DepositTxn["type"]>(null);
  const [voiding, setVoiding] = useState<DepositTxn | null>(null);
  const d = resident.deposit;
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[["Opening", d.opening], ["Received", d.received], ["Adjusted", d.adjusted], ["Refunded", d.refunded], ["Current balance", d.balance]].map(([l, v]) => (
          <div key={l as string} className="rounded-lg border p-3">
            <div className="text-xs text-muted-foreground">{l}</div>
            <div className={`mt-1 font-semibold tabular-nums ${l === "Current balance" ? "text-primary" : ""}`}>{formatINR(v as number)}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button size="sm" onClick={() => setOpen("received")}>Receive deposit</Button>
        <Button size="sm" variant="outline" onClick={() => setOpen("adjusted")} disabled={d.balance <= 0}>Adjust against rent</Button>
        <Button size="sm" variant="outline" onClick={() => setOpen("refunded")} disabled={d.balance <= 0}>Refund</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen("opening")}>Opening balance</Button>
      </div>
      {!deposits ? <LoadingBlock /> : deposits.length === 0 ? <p className="text-sm text-muted-foreground">No deposit entries.</p> : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="hidden sm:table-cell">Mode / receipt</TableHead>
                <TableHead className="hidden md:table-cell">Remarks</TableHead>
                <TableHead className="print:hidden" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {deposits.map((t) => (
                <TableRow key={t.id} className={t.status === "void" ? "text-muted-foreground" : undefined}>
                  <TableCell className="whitespace-nowrap">{formatDate(t.date)}</TableCell>
                  <TableCell>{DEP_LABEL[t.type]} {t.status === "void" && <Pill className="bg-negative-soft text-negative">VOID</Pill>}</TableCell>
                  <TableCell className={`text-right tabular-nums ${t.status === "void" ? "line-through" : ""}`}>{t.type === "adjusted" || t.type === "refunded" ? "−" : "+"}{formatINR(t.amount)}</TableCell>
                  <TableCell className="hidden sm:table-cell">{t.mode}{t.receiptNo && <> · <ReceiptLink type="deposit" id={t.id}>{t.receiptNo}</ReceiptLink></>}</TableCell>
                  <TableCell className="hidden max-w-xs truncate md:table-cell">{[t.remarks, t.voidReason && `Void: ${t.voidReason}`].filter(Boolean).join(" · ") || "—"}</TableCell>
                  <TableCell className="text-right print:hidden">
                    {t.status === "valid" && <Button size="xs" variant="ghost" onClick={() => setVoiding(t)}>Void</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={2}>Current balance</TableCell>
                <TableCell className="text-right tabular-nums">{formatINR(d.balance)}</TableCell>
                <TableCell colSpan={3} />
              </TableRow>
            </TableFooter>
          </Table>
        </TableWrap>
      )}
      <DepositDialog resident={resident} type={open ?? undefined} open={!!open} onOpenChange={(o) => !o && setOpen(null)} onDone={reload} />
      <ReasonDialog
        open={!!voiding}
        onOpenChange={(o) => !o && setVoiding(null)}
        title="Void deposit entry?"
        description={voiding ? `${DEP_LABEL[voiding.type]} of ${formatINR(voiding.amount)} on ${formatDate(voiding.date)} will be reversed from the balance${voiding.linkedPaymentId ? " and the linked rent payment voided" : ""}.` : ""}
        onSubmit={async (reason) => {
          try {
            await voidDepositTxn(voiding!.id, reason);
            toast.success("Entry voided");
            reload();
          } catch (e) {
            throw new Error(errMsg(e));
          }
        }}
      />
    </div>
  );
}
