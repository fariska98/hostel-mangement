"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BedDouble, BedSingle, BookOpenCheck, BriefcaseBusiness, ClipboardList, ClipboardPen, FileSpreadsheet, History, LayoutDashboard, LogOut, Menu,
  PiggyBank, ReceiptIndianRupee, Settings, UserRoundX, Users, WalletCards,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "./auth-provider";
import { useStore } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { BrandMark, LoadingBlock, initials } from "./common";
import { useEmulators } from "@/lib/firebase";

const GROUPS = [
  {
    label: null,
    items: [
      { href: "/dashboard/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/rooms/", label: "Rooms & Beds", icon: BedDouble },
      { href: "/dormitory/", label: "Dormitory", icon: BedSingle },
      { href: "/residents/", label: "Residents", icon: Users },
      { href: "/vacated/", label: "Vacated", icon: UserRoundX },
      { href: "/registrations/", label: "Registrations", icon: ClipboardPen },
    ],
  },
  {
    label: "Money",
    items: [
      { href: "/rent/", label: "Rent Ledger", icon: BookOpenCheck },
      { href: "/payments/", label: "Payments", icon: ReceiptIndianRupee },
      { href: "/deposits/", label: "Deposits", icon: PiggyBank },
      { href: "/expenses/", label: "Expenses", icon: WalletCards },
      { href: "/employees/", label: "Employees", icon: BriefcaseBusiness },
    ],
  },
  {
    label: "Records",
    items: [
      { href: "/reports/", label: "Reports", icon: ClipboardList },
      { href: "/import/", label: "Excel Import", icon: FileSpreadsheet },
      { href: "/audit/", label: "Audit Log", icon: History },
    ],
  },
];

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const link = ({ href, label, icon: Icon }: { href: string; label: string; icon: typeof Users }) => {
    const active = path === href || path.startsWith(href) || (href === "/residents/" && path.startsWith("/residents"));
    return (
      <Link
        key={href}
        href={href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm transition-colors",
          active
            ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
            : "text-sidebar-foreground hover:bg-brand-soft hover:text-brand-ink",
        )}
      >
        <Icon className={cn("size-4", active ? "text-brand" : "text-muted-foreground")} strokeWidth={1.75} />
        {label}
      </Link>
    );
  };
  return (
    <nav className="grid gap-5" aria-label="Main">
      {GROUPS.map((g, i) => (
        <div key={i} className="grid gap-0.5">
          {g.label && <div className="px-3 pb-1 text-xs text-muted-foreground">{g.label}</div>}
          {g.items.map(link)}
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  const { settings } = useStore(["settings"]);
  return (
    <Link href="/dashboard/" className="flex min-w-0 items-center gap-2.5 rounded-lg px-1">
      <BrandMark size={34} />
      <div className="min-w-0">
        <div className="truncate text-[15px] font-semibold leading-5">{settings.name || "Hostel Manager"}</div>
        <div className="text-xs text-muted-foreground">Hostel office</div>
      </div>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace("/login/");
  }, [loading, user, router]);

  if (loading || !user) return <LoadingBlock label="Checking sign-in…" />;

  const email = user.email ?? "";
  const signOut = () => logout().then(() => router.replace("/login/"));
  const footer = (
    <div className="grid gap-1 px-3">
      <Link
        href="/settings/"
        onClick={() => setOpen(false)}
        className="flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm text-sidebar-foreground transition-colors hover:bg-brand-soft hover:text-brand-ink"
      >
        <Settings className="size-4 text-muted-foreground" strokeWidth={1.75} /> Settings
      </Link>
      <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
        <span className="flex size-8 flex-none items-center justify-center rounded-full bg-brand-track text-xs font-semibold text-brand-ink" aria-hidden>
          {initials(email.split("@")[0].replace(/[._-]+/g, " ")) || "A"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium" title={email}>{email}</div>
          <div className="text-xs text-muted-foreground">Administrator</div>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={signOut} aria-label="Sign out" title="Sign out" className="hover:bg-brand-soft hover:text-brand-ink">
          <LogOut />
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh w-full">
      <aside className="sticky top-0 hidden h-dvh w-[240px] shrink-0 flex-col gap-6 border-r border-sidebar-border bg-sidebar py-5 lg:flex print:hidden">
        <div className="px-4"><Brand /></div>
        <div className="flex-1 overflow-y-auto px-3">
          <NavLinks />
        </div>
        {footer}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-sidebar-border bg-background px-3 lg:hidden print:hidden">
          <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <Brand />
        </header>
        {useEmulators && (
          <div className="bg-warning-soft px-4 py-1 text-center text-xs text-warning-ink print:hidden">
            Local emulator mode – data is not saved to the live Firebase project.
          </div>
        )}
        <main className="w-full max-w-[1360px] flex-1 px-4 pt-6 pb-10 sm:px-8 sm:pt-9 print:max-w-none print:p-0">{children}</main>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="flex w-72 flex-col gap-6 bg-sidebar py-5">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="px-4"><Brand /></div>
          <div className="flex-1 overflow-y-auto px-3">
            <NavLinks onNavigate={() => setOpen(false)} />
          </div>
          {footer}
        </SheetContent>
      </Sheet>
    </div>
  );
}
