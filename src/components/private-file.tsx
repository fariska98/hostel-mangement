"use client";

import { useEffect, useState } from "react";
import { UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { fileObjectURL } from "@/lib/services/files";

/** Displays a photo stored privately in Firebase Storage (downloaded with the admin's credentials). */
export function PrivateImage({ path, alt, className }: { path: string | null; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setUrl(null);
    setFailed(false);
    if (path) fileObjectURL(path).then((u) => live && setUrl(u)).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [path]);
  if (!path || failed || !url)
    return (
      <div className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}>
        <UserRound className="size-1/2" />
      </div>
    );
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} className={cn("object-cover", className)} />;
}

export async function openPrivateFile(path: string) {
  const w = window.open("", "_blank");
  const url = await fileObjectURL(path);
  if (w) w.location.href = url;
  else window.location.href = url;
}
