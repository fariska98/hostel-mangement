"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import type { Registration } from "@/lib/types";
import { acceptRegistration, deleteRegistration, recentRegistrations } from "@/lib/services/registrations";
import { formatDate, toISODate } from "@/lib/dates";
import { errMsg, normalizePhone } from "@/lib/utils-extra";
import { Avatar, ConfirmDialog, EmptyState, KV, LinkButton, LoadingBlock, PageHeader } from "@/components/common";
import { RegistrationLinkBox } from "@/components/registration-link";
import { Button } from "@/components/ui/button";

export default function RegistrationsPage() {
  const { residents, loading } = useStore(["settings", "residents"]);
  const [items, setItems] = useState<Registration[] | null>(null);
  const [remove, setRemove] = useState<Registration | null>(null);
  const load = useCallback(() => {
    recentRegistrations().then(setItems).catch((e) => { toast.error(errMsg(e)); setItems([]); });
  }, []);
  useEffect(load, [load]);

  if (loading || !items) return <LoadingBlock />;
  const waiting = items.filter((r) => r.status === "new");
  const done = items.filter((r) => r.status === "accepted");

  return (
    <>
      <PageHeader title="Registrations" description="Forms filled in by residents through your link. Admit them to create their record." />
      <section className="mb-6 max-w-2xl rounded-lg border bg-card p-5">
        <h2 className="mb-1 text-lg font-semibold">Link to share</h2>
        <p className="mb-4 text-sm text-muted-foreground">Send this link to anyone who is going to stay. They fill in the form without signing in, and only you can see it.</p>
        <RegistrationLinkBox manage />
      </section>

      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Waiting ({waiting.length})</h2>
        <Button variant="outline" size="sm" onClick={load}>Refresh</Button>
      </div>
      {waiting.length === 0 ? <EmptyState title="No new forms">Forms appear here as soon as someone sends one.</EmptyState> : (
        <ul className="grid gap-4">
          {waiting.map((r) => {
            const existing = residents.find((x) => x.status !== "archived" && normalizePhone(x.phone) === r.phone);
            return (
              <li key={r.id} className="rounded-lg border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Avatar name={r.fullName} seed={r.id} size={40} />
                    <div>
                      <h3 className="font-semibold">{r.fullName}</h3>
                      <p className="text-sm text-muted-foreground">
                        {r.stay === "dormitory" ? "Dormitory" : "Room"}, {r.days ? `${r.days} days` : "monthly"}, from {formatDate(r.joinDate)}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => setRemove(r)}>Delete</Button>
                    {existing ? (
                      <Button
                        onClick={async () => {
                          try {
                            await acceptRegistration(r.id, existing.id);
                            load();
                          } catch (e) {
                            toast.error(errMsg(e));
                          }
                        }}
                      >
                        Mark as done
                      </Button>
                    ) : <LinkButton href={`/residents/new/?reg=${r.id}`}>Admit</LinkButton>}
                  </div>
                </div>
                {existing && (
                  <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-ink">
                    This phone number already belongs to{" "}
                    <Link href={`/residents/view/?id=${existing.id}`} className="font-medium underline underline-offset-2">{existing.fullName} ({existing.code})</Link>
                    {existing.current ? ", who is staying now." : ". Open that record to re-admit them."}
                  </p>
                )}
                <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  <KV label="Phone">{r.phone}</KV>
                  <KV label="Second phone">{r.altPhone}</KV>
                  <KV label="Type">{r.type}</KV>
                  <KV label="College / workplace">{r.occupation}</KV>
                  <KV label="Address">{r.address}</KV>
                  <KV label="Emergency contact">{[r.emergencyName, r.emergencyPhone, r.emergencyRelation && `(${r.emergencyRelation})`].filter(Boolean).join(" ")}</KV>
                  <KV label="Identity document">{[r.idType, r.idNumber].filter(Boolean).join(" · ")}</KV>
                  <KV label="Note">{r.notes}</KV>
                </dl>
                <p className="mt-3 text-xs text-muted-foreground">Sent on {r.createdAt ? formatDate(toISODate(r.createdAt.toDate())) : "—"}</p>
              </li>
            );
          })}
        </ul>
      )}

      {done.length > 0 && (
        <details className="mt-8">
          <summary className="cursor-pointer text-sm font-medium">Already admitted ({done.length})</summary>
          <ul className="mt-3 divide-y rounded-lg border bg-card">
            {done.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <Link href={`/residents/view/?id=${r.residentId}`} className="font-medium hover:text-brand">{r.fullName}</Link>
                <span className="text-muted-foreground tabular-nums">{r.phone}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <ConfirmDialog
        open={!!remove} onOpenChange={(o) => !o && setRemove(null)} title={`Delete the form of ${remove?.fullName ?? ""}?`}
        description="The details they sent are removed for good. Use this for wrong or repeated forms." confirmLabel="Delete" destructive
        onConfirm={async () => {
          try {
            await deleteRegistration(remove!);
            setRemove(null);
            load();
          } catch (e) {
            toast.error(errMsg(e));
          }
        }}
      />
    </>
  );
}
