"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BedDouble, BookOpenCheck, Building2, ClipboardList, FileSpreadsheet, History, LayoutDashboard, LogOut, Menu,
  PiggyBank, ReceiptIndianRupee, Settings, Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "./auth-provider";
import { useStore } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { LoadingBlock } from "./common";
import { useEmulators } from "@/lib/firebase";

const NAV = [
  { href: "/dashboard/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/rooms/", label: "Rooms & Beds", icon: BedDouble },
  { href: "/residents/", label: "Residents", icon: Users },
  { href: "/rent/", label: "Rent Ledger", icon: BookOpenCheck },
  { href: "/payments/", label: "Payments", icon: ReceiptIndianRupee },
  { href: "/deposits/", label: "Deposits", icon: PiggyBank },
  { href: "/reports/", label: "Reports", icon: ClipboardList },
  { href: "/import/", label: "Excel Import", icon: FileSpreadsheet },
  { href: "/audit/", label: "Audit Log", icon: History },
  { href: "/settings/", label: "Settings", icon: Settings },
];

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="grid gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = path === href || path.startsWith(href) || (href === "/residents/" && path.startsWith("/residents"));
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand() {
  const { settings } = useStore(["settings"]);
  return (
    <div className="flex items-center gap-2.5 px-3">
      <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <Building2 className="size-4" />
      </div>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{settings.name || "Hostel Manager"}</div>
        <div className="text-[11px] text-muted-foreground">Admin panel</div>
      </div>
    </div>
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

  const footer = (
    <div className="grid gap-2 border-t px-3 pt-3">
      <div className="truncate text-xs text-muted-foreground" title={user.email ?? ""}>{user.email}</div>
      <Button variant="outline" size="sm" onClick={() => logout().then(() => router.replace("/login/"))}>
        <LogOut /> Sign out
      </Button>
    </div>
  );

  return (
    <div className="flex min-h-dvh w-full">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-5 border-r bg-sidebar py-4 lg:flex print:hidden">
        <Brand />
        <div className="flex-1 overflow-y-auto px-2">
          <NavLinks />
        </div>
        {footer}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur lg:hidden print:hidden">
          <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <Brand />
        </header>
        {useEmulators && (
          <div className="bg-amber-100 px-4 py-1 text-center text-xs text-amber-900 print:hidden">
            Local emulator mode – data is not saved to the live Firebase project.
          </div>
        )}
        <main className="w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 lg:px-8 print:max-w-none print:p-0">{children}</main>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="flex w-72 flex-col gap-5 py-4">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Brand />
          <div className="flex-1 overflow-y-auto px-2">
            <NavLinks onNavigate={() => setOpen(false)} />
          </div>
          {footer}
        </SheetContent>
      </Sheet>
    </div>
  );
}
