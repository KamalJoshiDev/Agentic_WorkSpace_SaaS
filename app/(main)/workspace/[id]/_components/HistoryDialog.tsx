"use client";

import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { History, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { getVersion, listVersions } from "@/actions/versions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useWorkspaceEditors } from "@/components/WorkspaceEditorsContext";
import { applyVersion, saveCurrentVersion } from "@/lib/versions";

type Version = Awaited<ReturnType<typeof listVersions>>[number];

export function HistoryDialog({ workspaceId }: { workspaceId: string }) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editors = useWorkspaceEditors();

  const load = async () => {
    setLoadFailed(false);
    try {
      setVersions(await listVersions(workspaceId));
    } catch {
      setLoadFailed(true);
    }
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setConfirmId(null);
    if (next) load();
  };

  const handleSave = async () => {
    setBusy(true);
    try {
      const saved = await saveCurrentVersion(workspaceId, editors, "Saved by you");
      if (saved) toast.success("Saved a copy");
      else toast.info("Nothing has changed since the last copy");
      await load();
    } catch {
      toast.error("Couldn't save the version");
    }
    setBusy(false);
  };

  const handleRestore = async (version: Version) => {
    setBusy(true);
    try {
      const snapshot = await getVersion(workspaceId, version.id);
      if (!snapshot) throw new Error("Version not found");
      // Saved first, so restoring can itself be undone. If that fails, nothing is overwritten.
      const backupOf = version.label.startsWith("Backup") ? "an older backup" : `"${version.label}"`;
      await saveCurrentVersion(workspaceId, editors, `Backup: what you had before restoring ${backupOf}`, {
        skipIfSaved: true,
      });
      applyVersion(editors, snapshot);
      toast.success("Restored. What you had before is still in History.");
      setOpen(false);
    } catch {
      toast.error("Couldn't restore that version");
    }
    setConfirmId(null);
    setBusy(false);
  };

  const { canvasEditor, docEditor } = editors;
  const bothOpen = !!canvasEditor && !!docEditor;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5" aria-label="Version history" title="Version history">
          <History className="size-4" />
          <span className="hidden 2xl:inline">History</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader className="pr-8">
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>
            Go back to an earlier copy of your doc and canvas. Copies are made automatically before and after you ask the agent, and before an
            import or restore. Newest is at the top.
          </DialogDescription>
        </DialogHeader>

        {!bothOpen && (
          <p className="text-xs text-muted-foreground">
            Only the open side is saved or restored. Switch to the Both view to cover the doc and canvas.
          </p>
        )}

        <Button variant="outline" className="gap-1.5" onClick={handleSave} disabled={busy}>
          <Save className="size-4" />
          Save a copy of what&apos;s on screen now
        </Button>

        <div className="max-h-80 space-y-2 overflow-y-auto">
          {loadFailed && <p className="text-sm text-destructive">Couldn&apos;t load the history. Close this and try again.</p>}
          {!loadFailed && versions === null && <p className="text-sm text-muted-foreground">Loading...</p>}
          {!loadFailed && versions?.length === 0 && <p className="text-sm text-muted-foreground">No copies yet. Save one, or ask the agent something.</p>}
          {versions?.map((version) => (
            <div key={version.id} className="flex items-center gap-3 rounded-lg border border-foreground/10 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm font-medium" title={version.label}>
                  {version.label}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatDistanceToNow(version.createdAt, { addSuffix: true })}
                  {version.createdBy ? ` by ${version.createdBy}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">{version.summary}</p>
              </div>
              {confirmId === version.id ? (
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="destructive" onClick={() => handleRestore(version)} disabled={busy}>
                    Yes, restore
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmId(null)} disabled={busy}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="ghost" className="shrink-0 gap-1.5" onClick={() => setConfirmId(version.id)} disabled={busy}>
                  <RotateCcw className="size-3.5" />
                  Restore
                </Button>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
