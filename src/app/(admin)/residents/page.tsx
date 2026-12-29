"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Plus } from "lucide-react";
import { useStore } from "@/lib/store";
import type { Resident, ResidentStatus } from "@/lib/types";
import { paiseToNumber } from "@/lib/money";
import { stayRateLabel } from "@/lib/stays";
import { formatDate } from "@/lib/dates";
import { exportTable } from "@/lib/export";
import {
  Avatar, EmptyState, ExportMenu, LinkButton, LoadingBlock, NativeSelect, PageHeader, Pager, ResidentStatusBadge, SearchInput, TableWrap, usePagination,
} from "@/components/common";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ResidentsList />
    </Suspense>
  );
}

function ResidentsList() {
  const params = useSearchParams();
  const { residents, floors, rooms, settings, loading } = useStore();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ResidentStatus | "all">(() => {
    const st = params.get("status");
    return st === "vacated" || st === "archived" || st === "all" ? st : "active";
  });
  const [type, setType] = useState("all");
  const [floorId, setFloorId] = useState("all");
  const [roomId, setRoomId] = useState("all");
  const [review, setReview] = useState(params.get("review") === "1");

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    return residents.filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      if (type !== "all" && r.type !== type) return false;
      if (floorId !== "all" && r.current?.floorId !== floorId) return false;
      if (roomId !== "all" && r.current?.roomId !== roomId) return false;
      if (review && !r.needsReview) return false;
      if (!s) return true;
      return (
        r.nameLower.includes(s) || r.code.toLowerCase().includes(s) || (digits.length >= 3 && (r.phone.includes(digits) || r.altPhone.includes(digits))) ||
        (r.current?.bedCode ?? "").toLowerCase().includes(s) || (r.current?.roomNumber ?? "").toLowerCase() === s ||
        r.occupation.toLowerCase().includes(s) || (r.legacyId ?? "").toLowerCase() === s
      );
    });
  }, [residents, q, status, type, floorId, roomId, review]);
  const pg = usePagination(filtered, 25);

  function exportList(f: "csv" | "xlsx") {
    exportTable<Resident>("residents", [
      { header: "Resident ID", value: (r) => r.code },
      { header: "Full name", value: (r) => r.fullName },
      { header: "Phone", value: (r) => r.phone },
      { header: "Alternate contact", value: (r) => r.altPhone },
      { header: "Type", value: (r) => r.type },
      { header: "Occupation / institution", value: (r) => r.occupation },
      { header: "Address", value: (r) => r.address },
      { header: "Emergency contact", value: (r) => [r.emergencyName, r.emergencyPhone, r.emergencyRelation].filter(Boolean).join(" / ") },
      { header: "Status", value: (r) => r.status },
      { header: "Floor", value: (r) => r.current?.floorName },
      { header: "Room", value: (r) => r.current?.roomNumber },
      { header: "Bed", value: (r) => r.current?.bedCode },
      { header: "Admission date", value: (r) => r.admissionDate },
      { header: "Vacated date", value: (r) => r.vacatedDate },
      { header: "Monthly rent", value: (r) => (r.current && !r.current.term ? paiseToNumber(r.current.monthlyRent) : null) },
      { header: "Fixed-day stay", value: (r) => (r.current?.term ? stayRateLabel(r.current) : "") },
      { header: "Deposit balance", value: (r) => paiseToNumber(r.deposit.balance) },
      { header: "Notes", value: (r) => r.notes },
    ], filtered, f, "Residents");
  }

  if (loading) return <LoadingBlock />;
  const reviewCount = residents.filter((r) => r.needsReview && r.status !== "archived").length;

  return (
    <>
      <PageHeader
        title="Residents"
        description={`${residents.filter((r) => r.status === "active").length} active · ${residents.length} total records`}
        actions={
          <>
            <ExportMenu onExport={exportList} disabled={!filtered.length} />
            <LinkButton href="/residents/new/"><Plus /> New resident</LinkButton>
          </>
        }
      />
      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-6 print:hidden">
        <SearchInput value={q} onChange={setQ} placeholder="Name, ID, phone, bed…" className="sm:col-span-2" />
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as ResidentStatus | "all")}>
          <option value="active">Active</option>
          <option value="vacated">Vacated</option>
          <option value="archived">Archived</option>
          <option value="all">All statuses</option>
        </NativeSelect>
        <NativeSelect value={type} onChange={(e) => setType(e.target.value)}>
          <option value="all">All types</option>
          {settings.residentTypes.map((t) => <option key={t}>{t}</option>)}
        </NativeSelect>
        <NativeSelect value={floorId} onChange={(e) => { setFloorId(e.target.value); setRoomId("all"); }}>
          <option value="all">All floors</option>
          {floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </NativeSelect>
        <NativeSelect value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="all">All rooms</option>
          {rooms.filter((r) => floorId === "all" || r.floorId === floorId).map((r) => <option key={r.id} value={r.id}>Room {r.number}</option>)}
        </NativeSelect>
      </div>
      {reviewCount > 0 && (
        <label className="mb-3 flex w-fit items-center gap-2 rounded-lg bg-warning-soft px-3 py-1.5 text-xs text-warning-ink print:hidden">
          <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />
          <AlertTriangle className="size-3.5" /> Only records needing review ({reviewCount})
        </label>
      )}

      {filtered.length === 0 ? (
        <EmptyState title={residents.length ? "No residents match these filters" : "No residents yet"}>
          {!residents.length && <>Add a resident or <Link className="underline" href="/import/">import from Excel</Link>.</>}
        </EmptyState>
      ) : (
        <>
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Resident</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead className="hidden md:table-cell">Type</TableHead>
                  <TableHead>Bed</TableHead>
                  <TableHead className="hidden sm:table-cell text-right">Rent</TableHead>
                  <TableHead className="hidden lg:table-cell">Admitted</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pg.slice.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar name={r.fullName} seed={r.id} size={34} />
                        <div className="min-w-0">
                          <Link href={`/residents/view/?id=${r.id}`} className="font-medium hover:text-brand">{r.fullName}</Link>
                          <div className="text-xs text-muted-foreground">
                            {r.code}
                            {r.needsReview && <span className="ml-1.5 font-medium text-warning-ink">· needs review</span>}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">{r.phone || "—"}</TableCell>
                    <TableCell className="hidden md:table-cell">{r.type}</TableCell>
                    <TableCell>{r.current ? <span>{r.current.bedCode} <span className="text-xs text-muted-foreground">{r.current.floorName}</span></span> : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="hidden sm:table-cell text-right tabular-nums">{r.current ? stayRateLabel(r.current) : "—"}</TableCell>
                    <TableCell className="hidden lg:table-cell">{formatDate(r.admissionDate)}</TableCell>
                    <TableCell><ResidentStatusBadge status={r.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
          <Pager {...pg} />
        </>
      )}
    </>
  );
}
