"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import type { DepositTxn, Resident } from "@/lib/types";
import { depositTxnsInRange } from "@/lib/services/rent";
import { addMonths, currentMonth, firstDayOfMonth, formatDate, todayISO } from "@/lib/dates";
import { formatINR, paiseToNumber, sumPaise } from "@/lib/money";
import { errMsg } from "@/lib/utils-extra";
import { exportTable } from "@/lib/export";
import {
  EmptyState, ExportMenu, Field, LoadingBlock, NativeSelect, PageHeader, Pager, Pill, ResidentStatusBadge, SearchInput, StatCard, TableWrap, usePagination,
} from "@/components/common";
import { DepositDialog, ReceiptLink } from "@/components/dialogs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const LABEL = { opening: "Opening", received: "Received", adjusted: "Adjusted", refunded: "Refunded" } as const;

export default function DepositsPage() {
  const { residents, loading } = useStore(["settings", "residents"]);
  const [tab, setTab] = useState("balances");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("withBalance");
  const [entry, setEntry] = useState<Resident | null>(null);
  const [from, setFrom] = useState(firstDayOfMonth(addMonths(currentMonth(), -2)));
  const [to, setTo] = useState(todayISO());
  const [txns, setTxns] = useState<DepositTxn[] | null>(null);

  const loadTxns = useCallback(async () => {
    setTxns(null);
    try {
      setTxns(await depositTxnsInRange(from, to));
    } catch (e) {
      toast.error(errMsg(e));
      setTxns([]);
    }
  }, [from, to]);
  useEffect(() => {
    if (tab === "txns") loadTxns();
  }, [tab, loadTxns]);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return residents
      .filter((r) => (status === "withBalance" ? r.deposit.balance !== 0 : status === "all" ? true : r.status === status))
      .filter((r) => !s || r.nameLower.includes(s) || r.code.toLowerCase().includes(s) || r.phone.includes(s));
  }, [residents, q, status]);
  const pg = usePagination(rows, 50);
  const total = (k: keyof Resident["deposit"]) => sumPaise(residents.map((r) => r.deposit[k]));
  const vacatedHeld = sumPaise(residents.filter((r) => r.status !== "active" && r.deposit.balance > 0).map((r) => r.deposit.balance));

  if (loading) return <LoadingBlock />;
  return (
    <>
      <PageHeader title="Deposits & Advances" description="Tracked separately from monthly rent (opening + received − adjusted − refunded = balance)." />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Total balance held" value={formatINR(total("balance"))} tone="info" />
        <StatCard label="Opening balances" value={formatINR(total("opening"))} />
        <StatCard label="Received" value={formatINR(total("received"))} tone="good" />
        <StatCard label="Adjusted + refunded" value={formatINR(total("adjusted") + total("refunded"))} />
        <StatCard label="Held for vacated residents" value={formatINR(vacatedHeld)} tone={vacatedHeld ? "warn" : "default"} hint={vacatedHeld ? "Refund or adjust pending" : undefined} />
      </div>
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
        <TabsList className="print:hidden">
          <TabsTrigger value="balances">Balances by resident</TabsTrigger>
          <TabsTrigger value="txns">Transactions</TabsTrigger>
        </TabsList>
        <TabsContent value="balances" className="mt-3">
          <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
            <SearchInput value={q} onChange={setQ} className="w-full sm:w-64" />
            <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto">
              <option value="withBalance">With a balance</option>
              <option value="active">Active residents</option>
              <option value="vacated">Vacated residents</option>
              <option value="all">All residents</option>
            </NativeSelect>
            <div className="ml-auto flex gap-2">
              <ExportMenu
                disabled={!rows.length}
                onExport={(f) =>
                  exportTable<Resident>("deposit-balances", [
                    { header: "Resident ID", value: (r) => r.code },
                    { header: "Resident", value: (r) => r.fullName },
                    { header: "Status", value: (r) => r.status },
                    { header: "Bed", value: (r) => r.current?.bedCode },
                    { header: "Opening", value: (r) => paiseToNumber(r.deposit.opening) },
                    { header: "Received", value: (r) => paiseToNumber(r.deposit.received) },
                    { header: "Adjusted", value: (r) => paiseToNumber(r.deposit.adjusted) },
                    { header: "Refunded", value: (r) => paiseToNumber(r.deposit.refunded) },
                    { header: "Balance", value: (r) => paiseToNumber(r.deposit.balance) },
                  ], rows, f, "Deposits")
                }
              />
            </div>
          </div>
          {rows.length === 0 ? <EmptyState title="No residents with a deposit balance" /> : (
            <>
              <TableWrap>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Resident</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden text-right md:table-cell">Opening</TableHead>
                      <TableHead className="hidden text-right md:table-cell">Received</TableHead>
                      <TableHead className="hidden text-right md:table-cell">Adjusted</TableHead>
                      <TableHead className="hidden text-right md:table-cell">Refunded</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                      <TableHead className="print:hidden" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pg.slice.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell><Link className="font-medium hover:underline" href={`/residents/view/?id=${r.id}`}>{r.fullName}</Link><div className="text-xs text-muted-foreground">{r.code} {r.current && `· ${r.current.bedCode}`}</div></TableCell>
                        <TableCell><ResidentStatusBadge status={r.status} /></TableCell>
                        <TableCell className="hidden text-right tabular-nums md:table-cell">{formatINR(r.deposit.opening)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums md:table-cell">{formatINR(r.deposit.received)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums md:table-cell">{formatINR(r.deposit.adjusted)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums md:table-cell">{formatINR(r.deposit.refunded)}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{formatINR(r.deposit.balance)}</TableCell>
                        <TableCell className="text-right print:hidden"><Button size="xs" variant="outline" onClick={() => setEntry(r)}>Entry</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={2}>Total ({rows.length})</TableCell>
                      <TableCell className="hidden md:table-cell" colSpan={4} />
                      <TableCell className="text-right tabular-nums">{formatINR(sumPaise(rows.map((r) => r.deposit.balance)))}</TableCell>
                      <TableCell className="print:hidden" />
                    </TableRow>
                  </TableFooter>
                </Table>
              </TableWrap>
              <Pager {...pg} />
            </>
          )}
        </TabsContent>
        <TabsContent value="txns" className="mt-3">
          <div className="mb-3 flex flex-wrap items-end gap-2 print:hidden">
            <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></Field>
            <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></Field>
            <div className="ml-auto flex gap-2">
              <ExportMenu
                disabled={!txns?.length}
                onExport={(f) =>
                  exportTable<DepositTxn>(`deposit-transactions-${from}-to-${to}`, [
                    { header: "Date", value: (t) => t.date },
                    { header: "Resident ID", value: (t) => t.residentCode },
                    { header: "Resident", value: (t) => t.residentName },
                    { header: "Type", value: (t) => t.type },
                    { header: "Amount", value: (t) => paiseToNumber(t.amount) },
                    { header: "Mode", value: (t) => t.mode },
                    { header: "Receipt", value: (t) => t.receiptNo },
                    { header: "Remarks", value: (t) => t.remarks },
                    { header: "Status", value: (t) => (t.status === "void" ? `VOID – ${t.voidReason}` : "valid") },
                  ], txns ?? [], f, "Deposit transactions")
                }
              />
            </div>
          </div>
          {txns === null ? <LoadingBlock /> : txns.length === 0 ? <EmptyState title="No deposit transactions in this period" /> : (
            <TableWrap>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Resident</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden sm:table-cell">Mode / receipt</TableHead>
                    <TableHead className="hidden md:table-cell">Remarks</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {txns.map((t) => (
                    <TableRow key={t.id} className={t.status === "void" ? "text-muted-foreground" : undefined}>
                      <TableCell className="whitespace-nowrap">{formatDate(t.date)}</TableCell>
                      <TableCell><Link href={`/residents/view/?id=${t.residentId}`} className="hover:underline">{t.residentName}</Link></TableCell>
                      <TableCell>{LABEL[t.type]} {t.status === "void" && <Pill className="bg-negative-soft text-negative">VOID</Pill>}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatINR(t.amount)}</TableCell>
                      <TableCell className="hidden sm:table-cell">{t.mode}{t.receiptNo && <> · <ReceiptLink type="deposit" id={t.id}>{t.receiptNo}</ReceiptLink></>}</TableCell>
                      <TableCell className="hidden max-w-xs truncate md:table-cell">{t.remarks || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>
      </Tabs>
      {entry && <DepositDialog resident={entry} open={!!entry} onOpenChange={(o) => !o && setEntry(null)} onDone={() => tab === "txns" && loadTxns()} />}
    </>
  );
}
