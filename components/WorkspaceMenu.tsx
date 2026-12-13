"use client";

import { useState } from "react";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { deleteWorkspace } from "@/actions/workspace";
import { useFetch } from "@/hooks/use-fetch";
import { WorkspaceDialog } from "@/components/WorkspaceDialog";
import type { WorkspaceCardData } from "@/components/WorkspaceCard";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// The "..." menu on a workspace card (board and dashboard): edit, or delete after confirming.
// The server only lets the creator or an org admin delete.
export function WorkspaceMenu({ workspace }: { workspace: WorkspaceCardData }) {
  const [openDialog, setOpenDialog] = useState<"edit" | "delete" | null>(null);
  const { fn: deleteWorkspaceFn, loading: isDeleting } = useFetch(deleteWorkspace);

  const handleDelete = async (e: React.MouseEvent) => {
    // Keep the dialog open until the delete finishes (AlertDialogAction closes it by default).
    e.preventDefault();
    await deleteWorkspaceFn(workspace.id);
    setOpenDialog(null);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Workspace options"
            // Always visible on touch screens, which have no hover.
            className="absolute top-2 right-2 size-7 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpenDialog("edit")}>
            <Pencil className="size-4" />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setOpenDialog("delete")}>
            <Trash2 className="size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <WorkspaceDialog
        workspace={workspace}
        open={openDialog === "edit"}
        onOpenChange={(open) => !open && setOpenDialog(null)}
      />

      <AlertDialog open={openDialog === "delete"} onOpenChange={(open) => !open && setOpenDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{workspace.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the workspace, including its doc, canvas, chat and version history. It can&apos;t be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDelete} disabled={!!isDeleting}>
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
