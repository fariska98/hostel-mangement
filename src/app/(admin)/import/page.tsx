"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { AlertTriangle, CheckCircle2, CircleX, Copy, FileSpreadsheet, Upload } from "lucide-react";

// One flag line in the review: the icon says the kind (error / duplicate / warning / ok), the text says what.
function Flag({ kind, children }: { kind: "error" | "dup" | "warn" | "ok"; children: React.ReactNode }) {
  const m = {
    error: [CircleX, "text-negative", "Error"],
    dup: [Copy, "text-brand", "Duplicate"],
    warn: [AlertTriangle, "text-warning-ink", "Warning"],
    ok: [CheckCircle2, "text-positive", "OK"],
  } as const;
  const [Icon, cls, sr] = m[kind];
  return (
    <div className={`flex items-start gap-1.5 ${cls}`}>
      <Icon className="mt-0.5 size-3.5 flex-none" aria-hidden /><span className="sr-only">{sr}: </span><span>{children}</span>
    </div>
  );
}
import { db } from "@/lib/firebase";
import { useStore } from "@/lib/store";
import type { ImportBatch } from "@/lib/types";
import {
  autoMap, detectMonthColumns, parsePaymentRowsLong, parsePaymentRowsWide, parseResidentRows, planResidentImport, readWorkbook,
  runPaymentImport, runResidentImport, str, PAYMENT_FIELDS, RESIDENT_FIELDS, type FieldDef, type PaymentRow, type ResidentRow, type SheetData,
} from "@/lib/importer";
import { formatINR, paiseToNumber } from "@/lib/money";
import { monthLabel } from "@/lib/dates";
import { errMsg } from "@/lib/utils-extra";
import { exportWorkbook } from "@/lib/export";
import { EmptyState, Field, LoadingBlock, NativeSelect, PageHeader, Pager, Pill, Spinner, StatCard, TableWrap, usePagination } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Kind = "residents" | "payments-long" | "payments-wide";
type Step = "upload" | "map" | "review" | "done";

export default function ImportPage() {
  const { loading } = useStore();
  const [fileName, setFileName] = useState("");
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [kind, setKind] = useState<Kind>("residents");
  const [step, setStep] = useState<Step>("upload");
  const [map, setMap] = useState<Record<string, string>>({});
  const [residentCol, setResidentCol] = useState("");
  const [monthCols, setMonthCols] = useState<Record<string, string>>({});
  const [resRows, setResRows] = useState<ResidentRow[]>([]);
  const [payRows, setPayRows] = useState<PaymentRow[]>([]);
  const [opts, setOpts] = useState({ skipDuplicates: true, importFlagged: true, autoCreateRooms: true, defaultFloorName: "Ground Floor" });
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ reconciliation: Record<string, unknown>; kind: Kind } | null>(null);
  const [history, setHistory] = useState<ImportBatch[] | null>(null);

  const sheet = sheets.find((s) => s.name === sheetName);
  const fields: FieldDef[] = kind === "residents" ? RESIDENT_FIELDS : PAYMENT_FIELDS;

  useEffect(() => {
    getDocs(query(collection(db, "importBatches"), orderBy("createdAt", "desc"), limit(10)))
      .then((s) => setHistory(s.docs.map((d) => ({ id: d.id, ...d.data() }) as ImportBatch)))
      .catch(() => setHistory([]));
  }, [result]);

  async function onFile(f: File | undefined) {
    if (!f) return;
    try {
      const data = readWorkbook(await f.arrayBuffer());
      const nonEmpty = data.filter((s) => s.rows.length);
      if (!nonEmpty.length) throw new Error("No data rows found in this workbook.");
      setFileName(f.name);
      setSheets(nonEmpty);
      setSheetName(nonEmpty[0].name);
      setStep("upload");
      setResult(null);
    } catch (e) {
      toast.error(`Could not read the file: ${errMsg(e)}`);
    }
  }

  function toMapping() {
    if (!sheet) return;
    setMap(autoMap(fields, sheet.headers));
    if (kind === "payments-wide") {
      const mc = detectMonthColumns(sheet.headers);
      setMonthCols(mc);
      const nameCol = autoMap(PAYMENT_FIELDS, sheet.headers.filter((h) => !mc[h])).residentKey ?? sheet.headers[0];
      setResidentCol(nameCol);
    }
    setStep("map");
  }

  function validate() {
    if (!sheet) return;
    if (kind === "residents") {
      if (!map.fullName) return toast.error("Map the Full name column.");
      setResRows(parseResidentRows(sheet, map));
    } else if (kind === "payments-long") {
      for (const f of PAYMENT_FIELDS.filter((f) => f.required)) if (!map[f.key]) return toast.error(`Map the “${f.label}” column.`);
      setPayRows(parsePaymentRowsLong(sheet, map));
    } else {
      if (!residentCol) return toast.error("Choose the resident column.");
      if (!Object.keys(monthCols).length) return toast.error("Select at least one month column.");
      setPayRows(parsePaymentRowsWide(sheet, residentCol, monthCols));
    }
    setStep("review");
  }

  async function runImport() {
    if (!sheet) return;
    setBusy("Starting…");
    try {
      const meta = { fileName, sheetName, sourceRowCount: sheet.rows.length };
      const r = kind === "residents"
        ? await runResidentImport(resRows, opts, meta, setBusy)
        : await runPaymentImport(payRows, opts.importFlagged, meta, setBusy);
      setResult({ reconciliation: r.reconciliation, kind });
      setStep("done");
      toast.success("Import complete");
    } catch (e) {
      toast.error(`Import failed: ${errMsg(e)}. Rows written before the error are kept – check the reconciliation before retrying.`);
    } finally {
      setBusy(null);
    }
  }

  // Keep the workbook loaded so the next sheet (usually the payments sheet) can be imported
  // without choosing the file again; move the selection to the following sheet.
  function reset() {
    const i = sheets.findIndex((s) => s.name === sheetName);
    if (sheets.length > 1) setSheetName(sheets[(i + 1) % sheets.length].name);
    setStep("upload");
    setResult(null);
    setResRows([]);
    setPayRows([]);
  }

  if (loading) return <LoadingBlock />;

  return (
    <>
      <PageHeader
        title="Excel Import"
        description="Migrate historical data from the existing workbook. Nothing is written until you review and confirm."
        actions={<Button variant="outline" onClick={downloadTemplates}><FileSpreadsheet /> Download templates</Button>}
      />
      <ol className="mb-5 flex flex-wrap gap-2 text-xs">
        {(["upload", "map", "review", "done"] as Step[]).map((s, i) => (
          <li key={s} className={`rounded-full px-3 py-1 ${step === s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
            {i + 1}. {{ upload: "Choose file & sheet", map: "Map columns", review: "Review & validate", done: "Reconcile" }[s]}
          </li>
        ))}
      </ol>

      {step === "upload" && (
        <div className="grid gap-4">
          <div className="rounded-xl border bg-card p-5">
            <div className="mb-3 text-sm text-muted-foreground">
              Recommended order: <b>1.</b> back up the original workbook, <b>2.</b> import residents (creates rooms &amp; beds), <b>3.</b> import rent / payment history.
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 text-center hover:bg-muted/50">
              <Upload className="size-6 text-muted-foreground" />
              <span className="text-sm font-medium">{fileName || "Choose an Excel workbook (.xlsx, .xls) or CSV"}</span>
              <input type="file" accept=".xlsx,.xls,.xlsm,.csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
          </div>
          {sheets.length > 0 && sheet && (
            <div className="rounded-xl border bg-card p-5">
              <div className="mb-4 grid gap-3 sm:grid-cols-3">
                <Field label="Sheet">
                  <NativeSelect value={sheetName} onChange={(e) => setSheetName(e.target.value)}>
                    {sheets.map((s) => <option key={s.name} value={s.name}>{s.name} ({s.rows.length} rows)</option>)}
                  </NativeSelect>
                </Field>
                <Field label="This sheet contains" className="sm:col-span-2">
                  <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                    <option value="residents">Residents (with room / bed / rent / deposit)</option>
                    <option value="payments-long">Rent payments – one row per payment</option>
                    <option value="payments-wide">Rent payments – one row per resident, one column per month</option>
                  </NativeSelect>
                </Field>
              </div>
              <p className="mb-2 text-xs text-muted-foreground">First rows of “{sheet.name}” (header row detected automatically):</p>
              <SheetPreview sheet={sheet} />
              <div className="mt-4 flex justify-end"><Button onClick={toMapping}>Next: map columns</Button></div>
            </div>
          )}
          <ImportHistory history={history} />
        </div>
      )}

      {step === "map" && sheet && (
        <div className="rounded-xl border bg-card p-5">
          {kind === "payments-wide" ? (
            <div className="grid gap-4">
              <Field label="Resident column (ID, phone or name)" required className="max-w-sm">
                <NativeSelect value={residentCol} onChange={(e) => setResidentCol(e.target.value)}>
                  {sheet.headers.map((h) => <option key={h}>{h}</option>)}
                </NativeSelect>
              </Field>
              <div>
                <p className="mb-2 text-sm font-medium">Month columns – each cell is the amount paid for that month</p>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {sheet.headers.filter((h) => h !== residentCol).map((h) => (
                    <div key={h} className="flex items-center gap-2 rounded-lg border p-2">
                      <input type="checkbox" checked={h in monthCols} onChange={(e) => {
                        const n = { ...monthCols };
                        if (e.target.checked) n[h] = n[h] ?? ""; else delete n[h];
                        setMonthCols(n);
                      }} />
                      <span className="min-w-0 flex-1 truncate text-sm" title={h}>{h}</span>
                      {h in monthCols && <Input type="month" className="w-36" value={monthCols[h]} onChange={(e) => setMonthCols({ ...monthCols, [h]: e.target.value })} />}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <>
              <p className="mb-4 text-sm text-muted-foreground">Match each field to a column in your sheet. Columns were matched automatically by name – please check them.</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {fields.map((f) => (
                  <Field key={f.key} label={f.label} required={f.required}>
                    <NativeSelect value={map[f.key] ?? ""} onChange={(e) => setMap({ ...map, [f.key]: e.target.value })}>
                      <option value="">— not in sheet —</option>
                      {sheet.headers.map((h) => <option key={h}>{h}</option>)}
                    </NativeSelect>
                    {map[f.key] && <span className="truncate text-xs text-muted-foreground">e.g. {sheet.rows.slice(0, 3).map((r) => str(r[map[f.key]])).filter(Boolean).join(" · ") || "(empty)"}</span>}
                  </Field>
                ))}
              </div>
            </>
          )}
          <div className="mt-5 flex justify-between">
            <Button variant="outline" onClick={() => setStep("upload")}>Back</Button>
            <Button onClick={validate}>Validate rows</Button>
          </div>
        </div>
      )}

      {step === "review" && kind === "residents" && (
        <ResidentReview rows={resRows} opts={opts} setOpts={setOpts} onBack={() => setStep("map")} onImport={runImport} busy={busy} />
      )}
      {step === "review" && kind !== "residents" && (
        <PaymentReview rows={payRows} importFlagged={opts.importFlagged} setImportFlagged={(v) => setOpts({ ...opts, importFlagged: v })} onBack={() => setStep("map")} onImport={runImport} busy={busy} />
      )}

      {step === "done" && result && (
        <Reconciliation result={result} fileName={fileName} sheetName={sheetName} resRows={resRows} payRows={payRows} onAgain={reset} />
      )}
    </>
  );
}

function SheetPreview({ sheet }: { sheet: SheetData }) {
  return (
    <TableWrap>
      <Table>
        <TableHeader><TableRow>{sheet.headers.map((h) => <TableHead key={h} className="whitespace-nowrap">{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {sheet.rows.slice(0, 5).map((r, i) => (
            <TableRow key={i}>{sheet.headers.map((h) => <TableCell key={h} className="max-w-48 truncate whitespace-nowrap">{str(r[h])}</TableCell>)}</TableRow>
          ))}
        </TableBody>
      </Table>
    </TableWrap>
  );
}

function ResidentReview({ rows, opts, setOpts, onBack, onImport, busy }: {
  rows: ResidentRow[]; opts: { skipDuplicates: boolean; importFlagged: boolean; autoCreateRooms: boolean; defaultFloorName: string };
  setOpts: (o: typeof opts) => void; onBack: () => void; onImport: () => void; busy: string | null;
}) {
  const [filter, setFilter] = useState<"issues" | "all" | "errors" | "dups">("issues");
  const plan = useMemo(() => planResidentImport(rows, opts), [rows, opts]);
  const shown = rows.filter((r) => filter === "all" || (filter === "errors" ? r.errors.length : filter === "dups" ? r.duplicateOf : r.issues.length || r.errors.length || r.duplicateOf));
  const pg = usePagination(shown, 25);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Rows in sheet" value={rows.length} />
        <StatCard label="Will be imported" value={plan.selected.length} tone="good" />
        <StatCard label="With warnings" value={rows.filter((r) => !r.errors.length && r.issues.length).length} tone="warn" hint="Imported as “needs review” if allowed" />
        <StatCard label="Already in system" value={rows.filter((r) => r.duplicateOf).length} tone="info" hint="Matched by phone / old ID" />
        <StatCard label="Skipped (no name)" value={rows.filter((r) => r.errors.length).length} tone="bad" />
      </div>
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={opts.skipDuplicates} onChange={(e) => setOpts({ ...opts, skipDuplicates: e.target.checked })} /> Skip rows matching existing residents</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={opts.importFlagged} onChange={(e) => setOpts({ ...opts, importFlagged: e.target.checked })} /> Import rows with warnings (flagged for review)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={opts.autoCreateRooms} onChange={(e) => setOpts({ ...opts, autoCreateRooms: e.target.checked })} /> Create missing rooms &amp; beds automatically</label>
        <Field label="Floor for new rooms without a floor column"><Input value={opts.defaultFloorName} onChange={(e) => setOpts({ ...opts, defaultFloorName: e.target.value })} /></Field>
        {opts.autoCreateRooms && plan.missingRooms.length > 0 && (
          <div className="text-sm sm:col-span-2">
            <b>{plan.missingRooms.length}</b> room(s) will be created:{" "}
            <span className="text-muted-foreground">{plan.missingRooms.slice(0, 30).map((m) => `${m.number} (${m.floor}, ${Math.max(m.needed, m.labels.size, 1)} beds)`).join(", ")}{plan.missingRooms.length > 30 ? "…" : ""}</span>
            <div className="text-xs text-muted-foreground">Capacity = number of active residents (or bed labels) found for the room. Adjust capacity and category afterwards under Rooms &amp; Beds.</div>
          </div>
        )}
        {plan.capacityShort.length > 0 && (
          <div className="rounded-lg bg-warning-soft p-2 text-xs text-warning-ink sm:col-span-2">
            {plan.capacityShort.join(" · ")} – extra residents will be imported without a bed and flagged. Increase room capacity first to avoid this.
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="w-auto">
          <option value="issues">Rows with warnings, errors or duplicates</option>
          <option value="errors">Skipped rows</option>
          <option value="dups">Already in system</option>
          <option value="all">All rows</option>
        </NativeSelect>
        <span className="text-xs text-muted-foreground">{shown.length} row(s)</span>
      </div>
      {shown.length === 0 ? <EmptyState title="No rows in this view" /> : (
        <>
          <TableWrap>
            <Table>
              <TableHeader><TableRow><TableHead>Row</TableHead><TableHead>Name</TableHead><TableHead>Phone</TableHead><TableHead>Room/bed</TableHead><TableHead>Admitted</TableHead><TableHead className="text-right">Rent</TableHead><TableHead className="text-right">Deposit</TableHead><TableHead>Status</TableHead><TableHead>Flags</TableHead></TableRow></TableHeader>
              <TableBody>
                {pg.slice.map((r) => (
                  <TableRow key={r.rowNo}>
                    <TableCell>{r.rowNo}</TableCell>
                    <TableCell className="font-medium">{r.fullName || "—"}</TableCell>
                    <TableCell>{r.phone || "—"}</TableCell>
                    <TableCell>{r.room ? `${r.room}${r.bed ? ` / ${r.bed}` : ""}` : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.admissionDate ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.monthlyRent !== null ? formatINR(r.monthlyRent) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.deposit !== null ? formatINR(r.deposit) : "—"}</TableCell>
                    <TableCell>{r.status}</TableCell>
                    <TableCell className="max-w-sm whitespace-normal text-xs">
                      {r.errors.map((e) => <Flag key={e} kind="error">{e}</Flag>)}
                      {r.duplicateOf && <Flag kind="dup">Same as existing {r.duplicateOf}</Flag>}
                      {r.issues.map((e) => <Flag key={e} kind="warn">{e}</Flag>)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
          <Pager {...pg} />
        </>
      )}
      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} disabled={!!busy}>Back</Button>
        <Button onClick={onImport} disabled={!!busy || plan.selected.length === 0}>{busy ? <><Spinner /> {busy}</> : `Import ${plan.selected.length} resident(s)`}</Button>
      </div>
    </div>
  );
}

function PaymentReview({ rows, importFlagged, setImportFlagged, onBack, onImport, busy }: {
  rows: PaymentRow[]; importFlagged: boolean; setImportFlagged: (v: boolean) => void; onBack: () => void; onImport: () => void; busy: string | null;
}) {
  const [filter, setFilter] = useState<"problems" | "all">("problems");
  const ok = rows.filter((r) => !r.errors.length && (importFlagged || !r.issues.length));
  const shown = rows.filter((r) => filter === "all" || r.errors.length || r.issues.length);
  const pg = usePagination(shown, 25);
  const sum = (rs: PaymentRow[]) => rs.reduce((a, r) => a + (r.amount && r.amount > 0 ? r.amount : 0), 0);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Payment lines" value={rows.length} hint={formatINR(sum(rows))} />
        <StatCard label="Will be imported" value={ok.length} tone="good" hint={formatINR(sum(ok))} />
        <StatCard label="Unmatched / invalid" value={rows.filter((r) => r.errors.length).length} tone="bad" hint={formatINR(sum(rows.filter((r) => r.errors.length)))} />
        <StatCard label="With warnings" value={rows.filter((r) => !r.errors.length && r.issues.length).length} tone="warn" />
      </div>
      <div className="rounded-xl border bg-card p-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={importFlagged} onChange={(e) => setImportFlagged(e.target.checked)} /> Import rows with warnings</label>
        <p className="mt-2 text-xs text-muted-foreground">
          Each resident-month becomes a rent entry. Rent due is taken from the “Rent due” column if mapped, else the resident&apos;s current rent, else assumed equal to the amount paid.
          Unmatched residents are skipped – fix names / phones in the sheet or import residents first.
        </p>
      </div>
      <NativeSelect value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="w-auto">
        <option value="problems">Rows with problems</option><option value="all">All rows</option>
      </NativeSelect>
      {shown.length === 0 ? <EmptyState title="No problems found" /> : (
        <>
          <TableWrap>
            <Table>
              <TableHeader><TableRow><TableHead>Row</TableHead><TableHead>Resident</TableHead><TableHead>Month</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Date</TableHead><TableHead>Mode</TableHead><TableHead>Flags</TableHead></TableRow></TableHeader>
              <TableBody>
                {pg.slice.map((r, i) => (
                  <TableRow key={`${r.rowNo}-${i}`}>
                    <TableCell>{r.rowNo}</TableCell><TableCell>{r.residentLabel}</TableCell><TableCell>{r.month ? monthLabel(r.month) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.amount !== null ? formatINR(r.amount) : "—"}</TableCell><TableCell>{r.date ?? "—"}</TableCell><TableCell>{r.mode}</TableCell>
                    <TableCell className="text-xs">{r.errors.map((e) => <Flag key={e} kind="error">{e}</Flag>)}{r.issues.map((e) => <Flag key={e} kind="warn">{e}</Flag>)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
          <Pager {...pg} />
        </>
      )}
      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} disabled={!!busy}>Back</Button>
        <Button onClick={onImport} disabled={!!busy || ok.length === 0}>{busy ? <><Spinner /> {busy}</> : `Import ${ok.length} payment(s)`}</Button>
      </div>
    </div>
  );
}

const LABELS: Record<string, string> = {
  sourceRows: "Data rows in source sheet", rowsWithoutName: "Rows skipped – no name", skippedExistingDuplicates: "Skipped – already in system",
  skippedFlagged: "Skipped – had warnings", residentsImported: "Residents imported", flaggedForReview: "Imported but flagged for review",
  activeInSource: "Active residents in source", vacatedInSource: "Vacated residents in source", allocatedToBeds: "Allocated to beds",
  activeWithoutBed: "Active but not allocated", vacatedWithHistory: "Vacated with stay history", roomsCreated: "Rooms created",
  monthlyRentSource: "Monthly rent total – source", monthlyRentImported: "Monthly rent total – imported", depositSource: "Deposit total – source",
  depositImported: "Deposit total – imported", paymentLines: "Payment lines found", unmatchedOrInvalid: "Lines unmatched / invalid",
  unmatchedAmount: "Amount in unmatched lines", paymentsImported: "Payments imported", sourceTotal: "Amount total – source",
  importedTotal: "Amount total – imported", rentMonthsTouched: "Resident-months updated", monthsCovered: "Months covered",
  monthsWherePaidExceedsDue: "Months where paid > due", monthsWithDueAssumedEqualToPaid: "Months with rent due assumed = paid",
};
const MONEY = new Set(["monthlyRentSource", "monthlyRentImported", "depositSource", "depositImported", "unmatchedAmount", "sourceTotal", "importedTotal"]);
const PAIRS: [string, string][] = [["monthlyRentSource", "monthlyRentImported"], ["depositSource", "depositImported"], ["sourceTotal", "importedTotal"]];

function Reconciliation({ result, fileName, sheetName, resRows, payRows, onAgain }: {
  result: { reconciliation: Record<string, unknown>; kind: Kind }; fileName: string; sheetName: string; resRows: ResidentRow[]; payRows: PaymentRow[]; onAgain: () => void;
}) {
  const rec = result.reconciliation;
  const fmt = (k: string, v: unknown) => (MONEY.has(k) ? formatINR(v as number) : String(v));
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-2 rounded-xl border border-[#a7e3c4] bg-positive-soft p-4 text-positive-ink">
        <CheckCircle2 className="size-5" /> Import finished: {fileName} / {sheetName}
      </div>
      <div className="rounded-xl border bg-card p-4">
        <h2 className="mb-3 font-medium">Reconciliation with the source workbook</h2>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {Object.entries(rec).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-dashed py-1 text-sm">
              <dt className="text-muted-foreground">{LABELS[k] ?? k}</dt><dd className="font-medium tabular-nums">{fmt(k, v)}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 grid gap-1 text-sm">
          {PAIRS.filter(([a]) => a in rec).map(([a, b]) => {
            const diff = (rec[a] as number) - (rec[b] as number);
            return (
              <Flag key={a} kind={diff ? "warn" : "ok"}>
                {diff ? `${LABELS[a].split(" – ")[0]} differs by ${formatINR(Math.abs(diff))}, explained by the skipped or unmatched rows above.` : `${LABELS[a].split(" – ")[0]} matches the source.`}
              </Flag>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => {
          const sheets: { name: string; rows: (string | number | null)[][] }[] = [{ name: "Summary", rows: [["Item", "Value"], ...Object.entries(rec).map(([k, v]) => [LABELS[k] ?? k, MONEY.has(k) ? paiseToNumber(v as number) : String(v)])] }];
          if (result.kind === "residents") sheets.push({ name: "Rows with flags", rows: [["Row", "Name", "Phone", "Room", "Status", "Errors", "Warnings", "Existing"], ...resRows.filter((r) => r.errors.length || r.issues.length || r.duplicateOf).map((r) => [r.rowNo, r.fullName, r.phone, r.room, r.status, r.errors.join("; "), r.issues.join("; "), r.duplicateOf ?? ""])] });
          else sheets.push({ name: "Rows with flags", rows: [["Row", "Resident", "Month", "Amount", "Errors", "Warnings"], ...payRows.filter((r) => r.errors.length || r.issues.length).map((r) => [r.rowNo, r.residentKey, r.month ?? "", r.amount !== null ? paiseToNumber(r.amount) : "", r.errors.join("; "), r.issues.join("; ")])] });
          exportWorkbook(`import-reconciliation-${new Date().toISOString().slice(0, 10)}.xlsx`, sheets);
        }}>Download reconciliation</Button>
        {result.kind === "residents" && <Link href="/residents/?review=1" className="inline-flex h-8 items-center rounded-lg border px-2.5 text-sm hover:bg-muted">Review flagged residents</Link>}
        <Button onClick={onAgain}>Import another sheet</Button>
      </div>
    </div>
  );
}

function ImportHistory({ history }: { history: ImportBatch[] | null }) {
  if (!history?.length) return null;
  return (
    <div className="rounded-xl border bg-card p-4">
      <h2 className="mb-2 text-sm font-medium">Previous imports</h2>
      <ul className="divide-y text-sm">
        {history.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{h.fileName} / {h.sheetName} <Pill>{h.kind}</Pill></span>
            <span className="text-xs text-muted-foreground">
              {h.kind === "residents" ? `${h.reconciliation.residentsImported} residents` : `${h.reconciliation.paymentsImported} payments`} · {h.createdAt?.toDate().toLocaleString("en-IN") ?? ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function downloadTemplates() {
  exportWorkbook("hostel-import-templates.xlsx", [
    {
      name: "Residents",
      rows: [
        ["Resident ID", "Name", "Phone", "Alternate Phone", "Type", "Institution", "Address", "Guardian Name", "Guardian Phone", "ID Type", "ID Number", "Date of Joining", "Status", "Vacated Date", "Floor", "Room No", "Bed", "Monthly Rent", "Deposit", "Remarks"],
        ["H-001", "Arun Kumar", "9876543210", "", "Student", "ABC College", "Kozhikode", "Ravi Kumar", "9876500000", "Aadhaar", "XXXX-XXXX-1234", "05/06/2024", "Active", "", "Ground Floor", "101", "A", 4500, 5000, ""],
      ],
    },
    { name: "Payments (rows)", rows: [["Resident", "Month", "Amount Paid", "Rent Due", "Payment Date", "Mode", "Reference", "Receipt No"], ["9876543210", "Jun 2024", 4500, 4500, "07/06/2024", "UPI", "UTR123", "101"]] },
    { name: "Payments (months)", rows: [["Name", "Jun 2024", "Jul 2024", "Aug 2024"], ["Arun Kumar", 4500, 4500, 2000]] },
  ]);
}
