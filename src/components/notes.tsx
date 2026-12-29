"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { StickyNote } from "lucide-react";
import type { Resident } from "@/lib/types";
import { setResidentNotes } from "@/lib/services/residents";
import { errMsg } from "@/lib/utils-extra";
import { Field, Spinner } from "./common";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Note icon, shown only for residents who have a note. */
export function NoteButton({ resident, onOpen }: { resident: Resident | undefined; onOpen: (r: Resident) => void }) {
  if (!resident?.notes) return null;
  return (
    <Button
      type="button" variant="ghost" size="icon-xs" onClick={() => onOpen(resident)} title="Read note" aria-label={`Read note for ${resident.fullName}`}
      className="bg-warning-soft align-middle text-warning-ink hover:bg-warning-soft hover:text-warning-ink hover:ring-1 hover:ring-warning print:hidden"
    >
      <StickyNote />
    </Button>
  );
}

/** Reads the note in a popup; opens straight in edit mode when there is none yet. */
export function NoteDialog({ resident, onClose }: { resident: Resident | null; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!resident) return;
    setEditing(!resident.notes);
    setText(resident.notes ?? "");
  }, [resident]);
  if (!resident) return null;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await setResidentNotes(resident!.id, text);
      toast.success(text.trim() ? "Note saved" : "Note removed");
      onClose();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Note: {resident.fullName}</DialogTitle>
          <DialogDescription>{[resident.code, resident.current?.bedCode, resident.phone].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>
        {editing ? (
          <form onSubmit={save} className="grid gap-4">
            <Field label="Note" hint="For example, who pays the rent and the number to call.">
              <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy && <Spinner />} Save note</Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <p className="max-h-[50dvh] overflow-y-auto rounded-lg bg-warning-soft px-4 py-3 text-[15px] leading-relaxed break-words whitespace-pre-wrap text-warning-ink">{resident.notes}</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(true)}>Edit note</Button>
              <Button type="button" onClick={onClose}>Close</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
