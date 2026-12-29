"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeftRight, BedDouble, Camera, ChevronDown, FileText, LogOut, Pencil, Trash2, Upload } from "lucide-react";
import { useStore } from "@/lib/store";
import type { Allocation } from "@/lib/types";
import { allocationsForResident } from "@/lib/services/allocations";
import { addResidentDocument, markReviewed, removeResidentDocument, setResidentPhoto, setResidentStatus } from "@/lib/services/residents";
import { deleteFile, uploadDocument, uploadPhoto } from "@/lib/services/files";
import { formatINR } from "@/lib/money";
import { daysBetween, formatDate, monthLabel, todayISO } from "@/lib/dates";
import { daysLeftLabel, isEnding, stayPeriodLabel } from "@/lib/stays";
import { errMsg } from "@/lib/utils-extra";
import { Avatar, ConfirmDialog, EmptyState, KV, LinkButton, LoadingBlock, Pill, ResidentStatusBadge, Spinner, TableWrap } from "@/components/common";
import { AdmitDialog, ExtendStayDialog, NoticeDialog, PaymentDialog, RentChangeDialog, TransferDialog, VacateDialog, DepositDialog } from "@/components/dialogs";
import { DepositPanel, RentStatement, useResidentFinance } from "@/components/statement";
import { PrivateImage, openPrivateFile } from "@/components/private-file";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ResidentView />
    </Suspense>
  );
}

type DialogKind = "extend" | "admit" | "transfer" | "vacate" | "rent" | "notice" | "pay" | "deposit" | "archive" | "restore" | null;

function ResidentView() {
  const id = useSearchParams().get("id") ?? "";
  const { residents, loading } = useStore();
  const resident = residents.find((r) => r.id === id);
  const [dlg, setDlg] = useState<DialogKind>(null);
  const [allocs, setAllocs] = useState<Allocation[] | null>(null);
  const [tab, setTab] = useState("profile");
  const fin = useResidentFinance(id || null);
  const photoInput = useRef<HTMLInputElement>(null);
  const docInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [removeDoc, setRemoveDoc] = useState<{ id: string; name: string; path: string } | null>(null);

  const loadAllocs = useCallback(() => {
    if (id) allocationsForResident(id).then(setAllocs).catch((e) => toast.error(errMsg(e)));
  }, [id]);
  useEffect(loadAllocs, [loadAllocs]);
  const afterChange = () => {
    loadAllocs();
    fin.reload();
  };

  if (loading) return <LoadingBlock />;
  if (!resident) return <EmptyState title="Resident not found"><Link className="underline" href="/residents/">Back to residents</Link></EmptyState>;
  const r = resident;
  const cur = r.current;

  async function onPhoto(f: File | undefined) {
    if (!f) return;
    setUploading("photo");
    try {
      const old = r.photoPath;
      const path = await uploadPhoto(r.id, f);
      await setResidentPhoto(r.id, path);
      if (old) deleteFile(old).catch(() => {});
      toast.success("Photo updated");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setUploading(null);
      if (photoInput.current) photoInput.current.value = "";
    }
  }
  async function onDocs(files: FileList | null) {
    if (!files?.length) return;
    setUploading("docs");
    try {
      for (const f of Array.from(files)) {
        const d = await uploadDocument(r.id, f);
        await addResidentDocument(r.id, d);
      }
      toast.success("Document(s) uploaded");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setUploading(null);
      if (docInput.current) docInput.current.value = "";
    }
  }

  const outstanding = fin.data ? fin.data.charges.reduce((a, c) => a + Math.max(0, c.amountDue - c.amountPaid), 0) : null;
  const stayDays = cur ? daysBetween(cur.startDate, todayISO()) : null;

  return (
    <>
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="relative">
            {r.photoPath
              ? <PrivateImage path={r.photoPath} alt={r.fullName} className="size-20 rounded-xl border sm:size-24" />
              : <Avatar name={r.fullName} seed={r.id} size={88} className="rounded-xl" />}
            <button
              className="absolute -right-1.5 -bottom-1.5 flex size-7 items-center justify-center rounded-full border bg-surface hover:bg-brand-soft print:hidden"
              onClick={() => photoInput.current?.click()}
              title="Upload photo"
              disabled={!!uploading}
            >
              {uploading === "photo" ? <Spinner className="size-3.5" /> : <Camera className="size-3.5" />}
            </button>
            <input ref={photoInput} type="file" accept="image/*" className="hidden" onChange={(e) => onPhoto(e.target.files?.[0])} />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold sm:text-2xl">{r.fullName}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>{r.code}</span>
              {r.legacyId && <span>· old ID {r.legacyId}</span>}
              <ResidentStatusBadge status={r.status} />
              {r.type && <Pill>{r.type}</Pill>}
            </div>
            <div className="mt-2 text-sm">
              {cur ? (
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="flex items-center gap-1"><BedDouble className="size-4 text-brand" /> Bed <b>{cur.bedCode}</b> · {cur.floorName}</span>
                  {cur.term ? (
                    <>
                      <span><b>{formatINR(cur.term.amount)}</b> for {cur.term.days} days</span>
                      <span className="text-muted-foreground">{stayPeriodLabel(cur)}</span>
                      <Pill className={isEnding(r) ? "bg-warning-soft text-warning-ink" : undefined}>{daysLeftLabel(cur.term.endDate)}</Pill>
                    </>
                  ) : (
                    <>
                      <span>Rent <b>{formatINR(cur.monthlyRent)}</b>/month</span>
                      <span className="text-muted-foreground">since {formatDate(cur.startDate)} ({stayDays} days)</span>
                    </>
                  )}
                </span>
              ) : (
                <span className="text-muted-foreground">{r.status === "vacated" ? `Vacated on ${formatDate(r.vacatedDate)}` : "No bed allocated"}</span>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {cur ? (
            <>
              {cur.term && <Button variant="outline" onClick={() => setDlg("extend")}>Extend stay</Button>}
              <Button variant="outline" onClick={() => setDlg("transfer")}><ArrowLeftRight /> Transfer</Button>
              <Button variant="outline" onClick={() => setDlg("vacate")}><LogOut /> Vacate</Button>
            </>
          ) : r.status !== "archived" ? (
            <Button onClick={() => setDlg("admit")}><BedDouble /> {r.status === "vacated" ? "Re-admit" : "Admit to bed"}</Button>
          ) : null}
          <Button onClick={() => setDlg("pay")} variant={cur ? "default" : "outline"}>Record payment</Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>More <ChevronDown /></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem render={<Link href={`/residents/edit/?id=${r.id}`} />}><Pencil /> Edit profile</DropdownMenuItem>
              {cur && !cur.term && <DropdownMenuItem onClick={() => setDlg("rent")}>Change monthly rent</DropdownMenuItem>}
              {cur && !cur.term && <DropdownMenuItem onClick={() => setDlg("notice")}>Move-out notice</DropdownMenuItem>}
              <DropdownMenuItem onClick={() => setDlg("deposit")}>Deposit / advance entry</DropdownMenuItem>
              <DropdownMenuSeparator />
              {r.status === "vacated" && <DropdownMenuItem onClick={() => setDlg("archive")}>Archive record</DropdownMenuItem>}
              {r.status === "archived" && <DropdownMenuItem onClick={() => setDlg("restore")}>Restore from archive</DropdownMenuItem>}
              {r.status === "active" && !cur && <DropdownMenuItem onClick={() => setDlg("archive")}>Archive record</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {r.needsReview && (
        <div className="mb-4 rounded-xl border border-[#fcd98a] bg-warning-soft p-3 text-sm text-warning-ink">
          <div className="flex items-center justify-between gap-2">
            <b className="flex items-center gap-1.5"><AlertTriangle className="size-4" /> Imported record needs review</b>
            <Button size="xs" variant="outline" onClick={() => markReviewed(r.id).then(() => toast.success("Marked as reviewed")).catch((e) => toast.error(errMsg(e)))}>Mark reviewed</Button>
          </div>
          <ul className="mt-1 list-disc pl-5 text-xs">{r.reviewNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      )}
      {r.expectedVacateDate && cur && !cur.term && (
        <div className="mb-4 rounded-lg bg-muted px-3 py-2 text-sm">Expected move-out: <b>{formatDate(r.expectedVacateDate)}</b></div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border bg-card p-3"><div className="text-xs text-muted-foreground">Outstanding rent</div><div className={`mt-1 text-lg font-semibold tabular-nums ${outstanding ? "text-negative" : ""}`}>{outstanding === null ? "…" : formatINR(outstanding)}</div></div>
        <div className="rounded-xl border bg-card p-3"><div className="text-xs text-muted-foreground">Deposit balance</div><div className="mt-1 text-lg font-semibold tabular-nums">{formatINR(r.deposit.balance)}</div></div>
        <div className="rounded-xl border bg-card p-3"><div className="text-xs text-muted-foreground">Last payment</div><div className="mt-1 text-sm font-medium">{fin.data?.payments.find((p) => p.status === "valid") ? `${formatINR(fin.data.payments.find((p) => p.status === "valid")!.amount)} · ${formatDate(fin.data.payments.find((p) => p.status === "valid")!.date)}` : "—"}</div></div>
        <div className="rounded-xl border bg-card p-3"><div className="text-xs text-muted-foreground">Stays</div><div className="mt-1 text-lg font-semibold">{allocs?.length ?? "…"}</div></div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
        <div className="overflow-x-auto print:hidden">
          <TabsList>
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="rent">Rent &amp; payments</TabsTrigger>
            <TabsTrigger value="deposit">Deposits</TabsTrigger>
            <TabsTrigger value="history">Stay history</TabsTrigger>
            <TabsTrigger value="docs">Documents ({r.documents.length})</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="profile" className="mt-3">
          <div className="rounded-xl border bg-card p-4 sm:p-5">
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <KV label="Phone">{r.phone}</KV>
              <KV label="Alternate contact">{r.altPhone}</KV>
              <KV label="Resident type">{r.type}</KV>
              <KV label="Occupation / institution">{r.occupation}</KV>
              <KV label="Admission date">{formatDate(r.admissionDate)}</KV>
              <KV label="Status">{r.status}{r.vacatedDate ? ` (vacated ${formatDate(r.vacatedDate)}${r.vacateReason ? ` – ${r.vacateReason}` : ""})` : ""}</KV>
              <KV label="Address">{r.address}</KV>
              <KV label="Emergency contact">{[r.emergencyName, r.emergencyPhone, r.emergencyRelation && `(${r.emergencyRelation})`].filter(Boolean).join(" ")}</KV>
              <KV label="Identity document">{r.idType ? `${r.idType}${r.idNumber ? ` · ${r.idNumber}` : ""}` : ""}</KV>
              <KV label="Notes">{r.notes}</KV>
            </dl>
            {r.importRaw && (
              <details className="mt-5 text-xs">
                <summary className="cursor-pointer text-muted-foreground">Original values from Excel import</summary>
                <dl className="mt-2 grid gap-2 sm:grid-cols-3">
                  {Object.entries(r.importRaw).filter(([, v]) => v).map(([k, v]) => <KV key={k} label={k}>{v}</KV>)}
                </dl>
              </details>
            )}
          </div>
        </TabsContent>

        <TabsContent value="rent" className="mt-3">
          <RentStatement resident={r} data={fin.data} reload={fin.reload} />
        </TabsContent>

        <TabsContent value="deposit" className="mt-3">
          <DepositPanel resident={r} deposits={fin.data?.deposits ?? null} reload={fin.reload} />
        </TabsContent>

        <TabsContent value="history" className="mt-3">
          {!allocs ? <LoadingBlock /> : allocs.length === 0 ? <EmptyState title="No stays recorded" /> : (
            <TableWrap>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Bed</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead className="text-right">Rent</TableHead>
                    <TableHead>How started</TableHead>
                    <TableHead>How ended</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allocs.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell><b>{a.bedCode}</b> <span className="text-xs text-muted-foreground">{a.floorName}</span></TableCell>
                      <TableCell>{formatDate(a.startDate)}</TableCell>
                      <TableCell>{a.endDate ? formatDate(a.endDate) : <Pill className="bg-positive-soft text-positive-ink">current</Pill>}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {a.term ? `${formatINR(a.term.amount)} for ${a.term.days} days` : formatINR(a.monthlyRent)}
                        {a.rentChanges?.length > 0 && (
                          <div className="text-xs text-muted-foreground">{a.rentChanges.map((c) => `${formatINR(c.from)}→${formatINR(c.to)} from ${monthLabel(c.effectiveMonth)}`).join("; ")}</div>
                        )}
                      </TableCell>
                      <TableCell className="capitalize">{a.startReason}</TableCell>
                      <TableCell>{a.endReason ? <span><span className="capitalize">{a.endReason}</span>{a.endNote ? ` – ${a.endNote}` : ""}</span> : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>

        <TabsContent value="docs" className="mt-3">
          <div className="rounded-xl border bg-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">PDF, JPG, PNG up to 5 MB. Files are private – only the signed-in administrator can open them.</p>
              <Button size="sm" onClick={() => docInput.current?.click()} disabled={!!uploading}>
                {uploading === "docs" ? <Spinner /> : <Upload />} Upload document
              </Button>
              <input ref={docInput} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => onDocs(e.target.files)} />
            </div>
            {r.documents.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No documents uploaded.</p> : (
              <ul className="divide-y">
                {r.documents.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                    <button className="flex min-w-0 items-center gap-2 text-left text-sm hover:underline" onClick={() => openPrivateFile(d.path).catch((e) => toast.error(errMsg(e)))}>
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{d.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{Math.round(d.size / 1024)} KB · {d.uploadedAt.slice(0, 10)}</span>
                    </button>
                    <Button size="icon-sm" variant="ghost" onClick={() => setRemoveDoc(d)} aria-label="Remove document"><Trash2 /></Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <ExtendStayDialog resident={r} open={dlg === "extend"} onOpenChange={(o) => !o && setDlg(null)} onDone={afterChange} />
      <AdmitDialog resident={r} open={dlg === "admit"} onOpenChange={(o) => !o && setDlg(null)} onDone={afterChange} />
      <TransferDialog resident={r} open={dlg === "transfer"} onOpenChange={(o) => !o && setDlg(null)} onDone={afterChange} />
      <VacateDialog resident={r} open={dlg === "vacate"} onOpenChange={(o) => !o && setDlg(null)} onDone={afterChange} />
      <RentChangeDialog resident={r} open={dlg === "rent"} onOpenChange={(o) => !o && setDlg(null)} onDone={afterChange} />
      <NoticeDialog resident={r} open={dlg === "notice"} onOpenChange={(o) => !o && setDlg(null)} />
      <PaymentDialog residentId={r.id} open={dlg === "pay"} onOpenChange={(o) => !o && setDlg(null)} onDone={fin.reload} />
      <DepositDialog resident={r} open={dlg === "deposit"} onOpenChange={(o) => !o && setDlg(null)} onDone={fin.reload} />
      <ConfirmDialog
        open={dlg === "archive" || dlg === "restore"}
        onOpenChange={(o) => !o && setDlg(null)}
        title={dlg === "archive" ? "Archive this resident?" : "Restore this resident?"}
        description={dlg === "archive" ? "Archived records are hidden from the default lists. All history and payments are kept." : "The record will be listed as vacated again."}
        confirmLabel={dlg === "archive" ? "Archive" : "Restore"}
        onConfirm={async () => {
          try {
            await setResidentStatus(r.id, dlg === "archive" ? "archived" : "vacated");
            toast.success("Saved");
            setDlg(null);
          } catch (e) {
            toast.error(errMsg(e));
          }
        }}
      />
      <ConfirmDialog
        open={!!removeDoc}
        onOpenChange={(o) => !o && setRemoveDoc(null)}
        title="Remove this document?"
        description={`"${removeDoc?.name}" will be deleted from storage. This cannot be undone.`}
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          try {
            await removeResidentDocument(r.id, removeDoc!.id);
            await deleteFile(removeDoc!.path);
            toast.success("Document removed");
            setRemoveDoc(null);
          } catch (e) {
            toast.error(errMsg(e));
          }
        }}
      />
      <div className="mt-8 print:hidden">
        <LinkButton variant="ghost" href="/residents/">← All residents</LinkButton>
      </div>
    </>
  );
}
