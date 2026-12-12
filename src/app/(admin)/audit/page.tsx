"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { QueryDocumentSnapshot } from "firebase/firestore";
import type { AuditLog } from "@/lib/types";
import { auditPage } from "@/lib/services/rent";
import { errMsg } from "@/lib/utils-extra";
import { EmptyState, LoadingBlock, PageHeader, Pill, SearchInput, Spinner, TableWrap } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function AuditPage() {
  const [items, setItems] = useState<AuditLog[] | null>(null);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");

  async function more(reset = false) {
    setBusy(true);
    try {
      const r = await auditPage(reset ? null : cursor);
      setItems((prev) => [...(reset ? [] : prev ?? []), ...(r.items as AuditLog[])]);
      setCursor(r.last);
      setDone(r.done);
    } catch (e) {
      toast.error(errMsg(e));
      setItems((p) => p ?? []);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    more(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const s = q.trim().toLowerCase();
  const shown = (items ?? []).filter((a) => !s || a.summary.toLowerCase().includes(s) || a.action.includes(s));

  return (
    <>
      <PageHeader title="Audit Log" description="Every change to residents, allocations, rent, payments and settings. Entries cannot be edited or deleted." />
      <SearchInput value={q} onChange={setQ} placeholder="Filter loaded entries…" className="mb-3 max-w-sm" />
      {items === null ? <LoadingBlock /> : shown.length === 0 ? <EmptyState title="No entries" /> : (
        <TableWrap>
          <Table>
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Action</TableHead><TableHead>Details</TableHead><TableHead className="hidden md:table-cell">By</TableHead></TableRow></TableHeader>
            <TableBody>
              {shown.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="whitespace-nowrap text-xs">{a.at?.toDate().toLocaleString("en-IN") ?? "…"}</TableCell>
                  <TableCell><Pill>{a.action}</Pill></TableCell>
                  <TableCell className="max-w-xl whitespace-normal text-sm">
                    {a.summary}
                    {a.details?.changes ? (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {Object.entries(a.details.changes as Record<string, [unknown, unknown]>).map(([k, [o, n]]) => (
                          <div key={k}>{k}: <s>{String(o ?? "—")}</s> → {String(n ?? "—")}</div>
                        ))}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground md:table-cell">{a.by}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
      {!done && items && (
        <div className="mt-3 flex justify-center">
          <Button variant="outline" onClick={() => more()} disabled={busy}>{busy && <Spinner />} Load older entries</Button>
        </div>
      )}
    </>
  );
}
