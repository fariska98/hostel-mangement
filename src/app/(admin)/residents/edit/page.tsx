"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { updateResident, type ResidentInput } from "@/lib/services/residents";
import { errMsg } from "@/lib/utils-extra";
import { EmptyState, LoadingBlock, PageHeader, Spinner } from "@/components/common";
import { ResidentFields, residentToInput } from "@/components/resident-form";
import { Button } from "@/components/ui/button";

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <EditResident />
    </Suspense>
  );
}

function EditResident() {
  const id = useSearchParams().get("id") ?? "";
  const router = useRouter();
  const { residents, loading } = useStore(["settings", "residents"]);
  const resident = residents.find((r) => r.id === id);
  const [form, setForm] = useState<ResidentInput | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (resident && !form) setForm(residentToInput(resident));
  }, [resident, form]);

  if (loading) return <LoadingBlock />;
  if (!resident) return <EmptyState title="Resident not found" />;
  if (!form) return <LoadingBlock />;

  return (
    <form
      className="mx-auto grid max-w-4xl gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await updateResident(id, form);
          toast.success("Profile updated");
          router.push(`/residents/view/?id=${id}`);
        } catch (err) {
          toast.error(errMsg(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <PageHeader title={`Edit ${resident.fullName}`} description={`${resident.code} · changes are recorded in the audit log`} />
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <ResidentFields value={form} onChange={setForm} hideAdmission={!!resident.current} />
      </div>
      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy && <Spinner />} Save changes</Button>
      </div>
    </form>
  );
}
