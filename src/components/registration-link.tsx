"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Share2 } from "lucide-react";
import { useStore } from "@/lib/store";
import type { RegistrationLink } from "@/lib/types";
import { createLink, currentLink, registrationUrl, turnOffLink } from "@/lib/services/registrations";
import { errMsg } from "@/lib/utils-extra";
import { ConfirmDialog, Spinner } from "./common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** The one link residents use to send their own details. `manage` adds replacing it and turning it off. */
export function RegistrationLinkBox({ manage = false }: { manage?: boolean }) {
  const { settings, loading } = useStore(["settings"]);
  const [link, setLink] = useState<RegistrationLink | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"replace" | "off" | null>(null);

  useEffect(() => {
    if (loading) return;
    currentLink(settings).then(setLink).catch((e) => { toast.error(errMsg(e)); setLink(null); });
  }, [loading, settings]);

  async function run(fn: () => Promise<RegistrationLink | null>, done: string) {
    setBusy(true);
    try {
      setLink(await fn());
      toast.success(done);
      setConfirm(null);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (link === undefined) return <div className="py-2"><Spinner /></div>;
  if (link === null)
    return (
      <Button disabled={busy} onClick={() => run(() => createLink(settings), "Link created. You can share it now.")}>
        {busy && <Spinner />} Create link
      </Button>
    );

  const url = registrationUrl(link.id);
  const message = `${settings.name ? `${settings.name}: ` : ""}please fill in your details before you join: ${url}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Could not copy. Select the link and copy it yourself.");
    }
  }
  async function share() {
    // Phones open their own share sheet; computers without one go to WhatsApp.
    if (navigator.share) {
      try {
        await navigator.share({ text: message });
      } catch {
        // The person closed the share sheet.
      }
    } else window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  }

  return (
    <div className="grid gap-3">
      <Input readOnly value={url} aria-label="Registration link" onFocus={(e) => e.target.select()} className="text-xs" />
      <div className="flex flex-wrap gap-2">
        <Button onClick={share}><Share2 /> Share</Button>
        <Button variant="outline" onClick={copy}><Copy /> Copy link</Button>
        {manage && (
          <>
            <Button variant="ghost" onClick={() => setConfirm("replace")}>Make a new link</Button>
            <Button variant="ghost" onClick={() => setConfirm("off")}>Turn off</Button>
          </>
        )}
      </div>
      <ConfirmDialog
        open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === "off" ? "Turn off the registration link?" : "Make a new link?"}
        description="The link you have already shared will stop working. Forms already received are kept."
        confirmLabel={confirm === "off" ? "Turn off" : "Make new link"} destructive={confirm === "off"}
        onConfirm={() => confirm === "off"
          ? run(async () => { await turnOffLink(); return null; }, "Link turned off")
          : run(() => createLink(settings), "New link created")}
      />
    </div>
  );
}
