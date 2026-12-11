"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Printer } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { useStore } from "@/lib/store";
import { getDepositTxn, getPayment, getCharge } from "@/lib/services/rent";
import type { DepositTxn, Payment, RentCharge, Resident } from "@/lib/types";
import { getResident } from "@/lib/services/residents";
import { amountInWords, formatINR } from "@/lib/money";
import { formatDate, monthLabel } from "@/lib/dates";
import { errMsg } from "@/lib/utils-extra";
import { EmptyState, LoadingBlock } from "@/components/common";
import { Button } from "@/components/ui/button";

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <Receipt />
    </Suspense>
  );
}

interface Data {
  receiptNo: string;
  date: string;
  amount: number;
  mode: string;
  reference: string;
  remarks: string;
  purpose: string;
  void: string | null;
  resident: Resident | null;
  residentName: string;
  residentCode: string;
  bedCode: string;
  charge: RentCharge | null;
}

function Receipt() {
  const params = useSearchParams();
  const type = params.get("type") === "deposit" ? "deposit" : "payment";
  const id = params.get("id") ?? "";
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const { settings, loading } = useStore(["settings"]);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) router.replace("/login/");
  }, [authLoading, user, router]);

  useEffect(() => {
    if (!user || !id) return;
    (async () => {
      try {
        if (type === "payment") {
          const p = (await getPayment(id)) as Payment | null;
          if (!p) throw new Error("Receipt not found.");
          const [resident, charge] = await Promise.all([getResident(p.residentId), getCharge(p.residentId, p.month)]);
          setData({
            receiptNo: p.receiptNo, date: p.date, amount: p.amount, mode: p.mode, reference: p.reference, remarks: p.remarks,
            purpose: `Hostel rent for ${monthLabel(p.month)}`, void: p.status === "void" ? p.voidReason : null, resident,
            residentName: p.residentName, residentCode: p.residentCode, bedCode: p.bedCode, charge,
          });
        } else {
          const t = (await getDepositTxn(id)) as DepositTxn | null;
          if (!t || !t.receiptNo) throw new Error("Receipt not found.");
          const resident = await getResident(t.residentId);
          setData({
            receiptNo: t.receiptNo, date: t.date, amount: t.amount, mode: t.mode, reference: t.reference, remarks: t.remarks,
            purpose: "Advance / security deposit", void: t.status === "void" ? t.voidReason : null, resident,
            residentName: t.residentName, residentCode: t.residentCode, bedCode: resident?.current?.bedCode ?? "", charge: null,
          });
        }
      } catch (e) {
        setError(errMsg(e));
      }
    })();
  }, [user, id, type]);

  if (authLoading || loading || (!data && !error)) return <LoadingBlock />;
  if (error || !data) return <div className="p-6"><EmptyState title={error ?? "Receipt not found"} /></div>;

  return (
    <div className="mx-auto max-w-2xl p-4 print:max-w-none print:p-0">
      <div className="mb-4 flex justify-between gap-2 print:hidden">
        <Link href="/payments/" className="text-sm text-muted-foreground hover:underline">← Back</Link>
        <Button onClick={() => window.print()}><Printer /> Print / Save as PDF</Button>
      </div>
      <article className="relative overflow-hidden rounded-xl border bg-white p-6 text-zinc-900 shadow-sm sm:p-8 print:rounded-none print:border-zinc-400 print:shadow-none">
        {data.void && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="-rotate-12 rounded-lg border-4 border-red-500/60 px-6 py-2 text-6xl font-black text-red-500/50">VOID</span>
          </div>
        )}
        <header className="flex flex-col gap-1 border-b border-zinc-300 pb-4 text-center">
          <h1 className="text-xl font-bold tracking-tight">{settings.name || "Hostel"}</h1>
          {settings.address && <p className="text-xs whitespace-pre-line text-zinc-600">{settings.address}</p>}
          {(settings.phone || settings.email) && <p className="text-xs text-zinc-600">{[settings.phone && `Ph: ${settings.phone}`, settings.email].filter(Boolean).join(" · ")}</p>}
          <p className="mt-2 text-sm font-semibold tracking-widest text-zinc-700 uppercase">{type === "deposit" ? "Deposit Receipt" : "Rent Receipt"}</p>
        </header>
        <div className="mt-4 flex justify-between text-sm">
          <span>Receipt No: <b>{data.receiptNo}</b></span>
          <span>Date: <b>{formatDate(data.date)}</b></span>
        </div>
        <dl className="mt-5 grid gap-3 text-sm">
          <Row label="Received from">
            <b>{data.residentName}</b> <span className="text-zinc-500">({data.residentCode})</span>
            {data.resident?.phone && <span className="text-zinc-500"> · {data.resident.phone}</span>}
          </Row>
          {data.bedCode && <Row label="Room / bed">{data.bedCode}</Row>}
          <Row label="Towards">{data.purpose}</Row>
          <Row label="Amount"><b className="text-base">{formatINR(data.amount)}</b></Row>
          <Row label="In words"><i>{amountInWords(data.amount)}</i></Row>
          <Row label="Payment mode">{data.mode}{data.reference && ` · Ref: ${data.reference}`}</Row>
          {data.remarks && !data.remarks.startsWith("Imported from") && <Row label="Remarks">{data.remarks}</Row>}
          {data.charge && !data.void && (
            <Row label="Month status">
              Rent {formatINR(data.charge.amountDue)} · paid to date {formatINR(data.charge.amountPaid)} · balance{" "}
              <b>{formatINR(Math.max(0, data.charge.amountDue - data.charge.amountPaid))}</b>
            </Row>
          )}
          {data.void && <Row label="Void reason"><span className="text-red-700">{data.void}</span></Row>}
        </dl>
        <footer className="mt-10 flex items-end justify-between gap-4 text-xs text-zinc-500">
          <p className="max-w-xs">{settings.receiptFooter}</p>
          <div className="text-center">
            <div className="mb-1 h-10 w-40 border-b border-zinc-400" />
            Authorised signatory
          </div>
        </footer>
      </article>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-2 border-b border-dashed border-zinc-200 pb-2">
      <dt className="text-zinc-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
