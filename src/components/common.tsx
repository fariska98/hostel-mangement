"use client";

import { cloneElement, isValidElement, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import type { VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronLeft, ChevronRight, Download, Loader2, Printer, Search } from "lucide-react";
import type { BedStatus, ChargeStatus, ResidentStatus } from "@/lib/types";
import { addMonths, currentMonth } from "@/lib/dates";

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between print:mb-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-foreground sm:text-[32px] sm:leading-10">{title}</h1>
        {description && <p className="mt-1 text-[15px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
    </div>
  );
}

const TONES = {
  default: "text-foreground",
  good: "text-positive",
  warn: "text-warning-ink",
  bad: "text-negative",
  info: "text-brand",
} as const;
type Tone = keyof typeof TONES;

/** One headline figure: grey label above, the value in ink (or a status colour when it carries good/bad). */
export function StatCard({ label, value, hint, tone = "default" }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: Tone; icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-card px-5 py-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-2xl font-semibold tabular-nums", TONES[tone])}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Several figures in one container, split by hairlines (one card instead of a row of tiles). */
export function StatStrip({ items, className }: {
  items: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: Tone }[]; className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-2 overflow-hidden rounded-lg border bg-card sm:grid-cols-(--cols)", className)} style={{ "--cols": `repeat(${items.length}, minmax(0, 1fr))` } as React.CSSProperties}>
      {items.map((it, i) => (
        <div key={i} className={cn("border-border px-5 py-4", i > 0 && "sm:border-l", i % 2 === 1 && "border-l", i >= 2 && "border-t sm:border-t-0")}>
          <div className="text-sm text-muted-foreground">{it.label}</div>
          <div className={cn("mt-1 text-2xl font-semibold tabular-nums", TONES[it.tone ?? "default"])}>{it.value}</div>
          {it.hint && <div className="mt-1 text-xs text-muted-foreground">{it.hint}</div>}
        </div>
      ))}
    </div>
  );
}

const pill = "inline-flex flex-none items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap";
// Bed states keep one colour each everywhere (layout, dashboard bed map, badges, legends).
export const BED_STYLES: Record<BedStatus, { label: string; cls: string; tile: string; dot: string }> = {
  available: { label: "Available", cls: "bg-positive-soft text-positive-ink", tile: "border-transparent bg-positive-soft text-positive-ink hover:border-positive", dot: "bg-positive" },
  occupied: { label: "Occupied", cls: "bg-brand-soft text-brand-ink", tile: "border-transparent bg-brand-track text-brand-ink hover:border-brand", dot: "bg-brand" },
  maintenance: { label: "Maintenance", cls: "bg-warning-soft text-warning-ink", tile: "border-transparent bg-warning-soft text-warning-ink hover:border-warning", dot: "bg-warning" },
};
export function BedStatusBadge({ status }: { status: BedStatus }) {
  return <span className={cn(pill, BED_STYLES[status].cls)}>{BED_STYLES[status].label}</span>;
}
export function ResidentStatusBadge({ status }: { status: ResidentStatus }) {
  const m = {
    active: ["Active", "bg-positive-soft text-positive-ink"],
    vacated: ["Vacated", "bg-secondary text-[#374151]"],
    archived: ["Archived", "bg-secondary text-muted-foreground"],
  }[status];
  return <span className={cn(pill, m[1])}>{m[0]}</span>;
}
export function ChargeStatusBadge({ status }: { status: ChargeStatus | "none" }) {
  const m = {
    paid: ["Paid", "bg-positive-soft text-positive-ink"],
    partial: ["Partial", "bg-warning-soft text-warning-ink"],
    due: ["Unpaid", "bg-negative-soft text-negative-ink"],
    none: ["Not billed", "bg-secondary text-muted-foreground"],
  }[status];
  return <span className={cn(pill, m[1])}>{m[0]}</span>;
}
export function Pill({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn(pill, "bg-secondary text-muted-foreground", className)}>{children}</span>;
}

// Each resident keeps one pale tint of their own, so people are told apart at a glance in lists.
// Identity only: these tints never carry meaning and never appear in charts.
const PERSON_TINTS = [
  ["#fde2ec", "#7a1f45"], ["#dff3e8", "#14532d"], ["#fdebd3", "#8a3b0a"], ["#dceefb", "#0c4a6e"],
  ["#f3e3d3", "#6b3a1a"], ["#d9f2f2", "#134e4a"], ["#fbe3dc", "#7c2d12"], ["#e7efd6", "#3f5212"],
];
function hashText(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? "")).toUpperCase();
}
export function Avatar({ name, seed, size = 32, className }: { name: string; seed?: string; size?: number; className?: string }) {
  const [bg, fg] = PERSON_TINTS[hashText(seed ?? name) % PERSON_TINTS.length];
  return (
    <span
      aria-hidden
      className={cn("inline-flex flex-none items-center justify-center rounded-full font-semibold", className)}
      style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.38) }}
    >
      {initials(name)}
    </span>
  );
}

/** The product's mark: three floors of beds, drawn in the brand colour. */
export function BrandMark({ size = 32, inverted = false }: { size?: number; inverted?: boolean }) {
  const bg = inverted ? "#ffffff" : "#b8336a";
  const fg = inverted ? "#b8336a" : "#ffffff";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="flex-none">
      <rect width="32" height="32" rx="8" fill={bg} />
      {[7, 14, 21].map((y, row) => [7, 14, 21].map((x, col) => (
        <rect key={`${row}-${col}`} x={x} y={y} width="5" height="5" rx="1.2" fill={fg} opacity={row === 0 && col === 2 ? 0.45 : 1} />
      )))}
    </svg>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-4 animate-spin", className)} />;
}
export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
      <Spinner /> {label}
    </div>
  );
}
export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/70 px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-2 text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}

export function Field({ label, htmlFor, required, hint, error, children, className }: {
  label: string; htmlFor?: string; required?: boolean; hint?: React.ReactNode; error?: string | null; children: React.ReactNode; className?: string;
}) {
  // Tie the label (and hint/error) to the field: a lone child element without an id gets one.
  const autoId = useId();
  const child = isValidElement<{ id?: string; "aria-describedby"?: string }>(children) ? children : null;
  const id = htmlFor ?? child?.props.id ?? (child ? autoId : undefined);
  const noteId = error || hint ? `${autoId}-note` : undefined;
  const field = child && (!child.props.id || noteId)
    ? cloneElement(child, { id, "aria-describedby": [child.props["aria-describedby"], noteId].filter(Boolean).join(" ") || undefined })
    : children;
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={id} className="text-[13px] font-medium">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </Label>
      {field}
      {error ? <p id={noteId} className="text-xs text-destructive">{error}</p> : hint ? <p id={noteId} className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-9 w-full min-w-0 rounded-lg border border-input bg-surface px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-brand-track disabled:opacity-50 dark:bg-input/30",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function MoneyInput({ value, onChange, className, ...props }: Omit<React.ComponentProps<"input">, "onChange" | "value"> & { value: string; onChange: (v: string) => void }) {
  return (
    <div className={cn("relative", className)}>
      <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
      <Input
        inputMode="decimal"
        className="pl-6 tabular-nums"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
        {...props}
      />
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = "Search…", className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input className="pl-8" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} type="search" />
    </div>
  );
}

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
      <Button variant="outline" size="icon" onClick={() => onChange(addMonths(month, -1))} aria-label="Previous month"><ChevronLeft /></Button>
      <Input type="month" aria-label="Month" value={month} onChange={(e) => e.target.value && onChange(e.target.value)} className="w-40" />
      <Button variant="outline" size="icon" onClick={() => onChange(addMonths(month, 1))} aria-label="Next month"><ChevronRight /></Button>
      {month !== currentMonth() && <Button variant="ghost" size="sm" onClick={() => onChange(currentMonth())}>This month</Button>}
    </div>
  );
}

export function usePagination<T>(items: T[], pageSize = 25) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  useEffect(() => {
    if (page > pages) setPage(1);
  }, [page, pages]);
  const slice = useMemo(() => items.slice((page - 1) * pageSize, page * pageSize), [items, page, pageSize]);
  return { page, pages, setPage, slice, total: items.length, pageSize };
}

export function Pager({ page, pages, setPage, total, pageSize }: { page: number; pages: number; setPage: (p: number) => void; total: number; pageSize: number }) {
  if (total <= pageSize) return total ? <p className="mt-3 text-xs text-muted-foreground print:hidden">{total} record(s)</p> : null;
  return (
    <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground print:hidden">
      <span>
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
          <ChevronLeft />
        </Button>
        <span className="px-2 tabular-nums">
          {page} / {pages}
        </span>
        <Button variant="outline" size="icon-sm" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page">
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", destructive, onConfirm, children }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: React.ReactNode; confirmLabel?: string;
  destructive?: boolean; onConfirm: () => Promise<void> | void; children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />} {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ExportMenu({ onExport, disabled, printable = true }: { onExport: (f: "csv" | "xlsx") => void; disabled?: boolean; printable?: boolean }) {
  return (
    <>
      {printable && (
        <Button variant="outline" onClick={() => window.print()}>
          <Printer /> Print
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" disabled={disabled} />}>
          <Download /> Export
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => onExport("xlsx")}>Excel (.xlsx)</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onExport("csv")}>CSV (.csv)</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** Simple responsive table wrapper with horizontal scroll on small screens. */
export function TableWrap({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("overflow-x-auto rounded-lg border bg-card print:overflow-visible print:border-0", className)}>{children}</div>;
}

export function LinkButton({ href, variant, size, className, children, ...props }: Omit<React.ComponentProps<typeof Link>, "href"> & { href: string } & VariantProps<typeof buttonVariants>) {
  return (
    <Link href={href} className={cn(buttonVariants({ variant, size }), className)} {...props}>
      {children}
    </Link>
  );
}

export function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}
