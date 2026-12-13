"use client";

import { useState, useSyncExternalStore } from "react";
import { Copy, Lock, RotateCcw, Share2 } from "lucide-react";
import { toast } from "sonner";
import { setWorkspaceSharing } from "@/actions/workspace";
import { useFetch } from "@/hooks/use-fetch";
import { useUpgradeDialog } from "@/components/UpgradeDialog";
import { UPGRADE_REASONS, type LimitError } from "@/lib/plan-limits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

// window only exists in the browser, so read the site origin through React's external-store API,
// which renders "" on the server and the real origin once hydrated.
const noopSubscribe = () => () => {};
const getOrigin = () => window.location.origin;
const getServerOrigin = () => "";

export function ShareDialog({
  workspaceId,
  workspaceName,
  initialShareToken,
  canShare,
}: {
  workspaceId: string;
  workspaceName: string;
  initialShareToken: string | null;
  // From the workspace owner's plan, checked on the server (sharing is enforced there too).
  canShare: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [shareToken, setShareToken] = useState(initialShareToken);
  const { fn: setSharingFn, loading } = useFetch(setWorkspaceSharing);
  const origin = useSyncExternalStore(noopSubscribe, getOrigin, getServerOrigin);
  const shareUrl = `${origin}/shared/${shareToken}`;

  const openUpgrade = useUpgradeDialog();

  // Close this dialog first: two modal dialogs at once fight over focus.
  const showUpgrade = (reason: LimitError) => {
    setOpen(false);
    openUpgrade(UPGRADE_REASONS[reason]);
  };

  const updateSharing = async (enabled: boolean) => {
    if (enabled && !canShare) return showUpgrade("sharing");
    const result = await setSharingFn(workspaceId, enabled);
    if (!result) return;
    if ("limit" in result) return showUpgrade(result.limit);
    setShareToken(result.shareToken);
  };

  const copyLink = async () => {
    await navigator.clipboard.writeText(shareUrl);
    toast.success("Link copied");
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <Share2 className="size-4" />
          Share
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader className="pr-8">
          <DialogTitle>Share &ldquo;{workspaceName}&rdquo;</DialogTitle>
          <DialogDescription>
            Anyone in your organization can already open this workspace.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="share-link" className="flex flex-col items-start gap-1">
              <span className="flex items-center gap-1.5">
                Public link
                {!canShare && <Lock className="size-3 text-muted-foreground" />}
              </span>
              <span className="text-xs font-normal text-muted-foreground">
                Anyone with the link can view the doc and canvas, without signing in.
              </span>
            </Label>
            <Switch
              id="share-link"
              checked={shareToken !== null}
              onCheckedChange={updateSharing}
              disabled={loading ?? false}
            />
          </div>

          {shareToken && (
            <div className="flex items-center gap-2">
              <Input readOnly value={shareUrl} className="text-xs" />
              <Button variant="outline" size="icon" onClick={copyLink} aria-label="Copy link">
                <Copy className="size-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => updateSharing(true)}
                disabled={loading ?? false}
                aria-label="Reset link"
                title="Reset link (the old link stops working)"
              >
                <RotateCcw className="size-4" />
              </Button>
            </div>
          )}
        </div>

      </DialogContent>
    </Dialog>
  );
}
