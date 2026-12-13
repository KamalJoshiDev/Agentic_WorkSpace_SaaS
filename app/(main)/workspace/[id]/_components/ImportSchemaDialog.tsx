"use client";

import { useMemo, useState } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspaceEditors } from "@/components/WorkspaceEditorsContext";
import { executeDocTool } from "@/lib/agent-doc";
import { drawSchema } from "@/lib/import-canvas";
import { MAX_IMPORT_CHARS, parseSchema } from "@/lib/import-schema";
import { schemaToMarkdown } from "@/lib/schema-doc";
import { saveCurrentVersion } from "@/lib/versions";

// Paste or upload SQL / Prisma and get the ERD on the canvas. Parsing happens in the browser,
// with a preview of what was found before anything is drawn.
export function ImportSchemaDialog({ workspaceId }: { workspaceId: string }) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  const [writeDoc, setWriteDoc] = useState(true);
  const { canvasEditor, docEditor } = useWorkspaceEditors();

  const parsed = useMemo(() => (source.trim() ? parseSchema(source) : null), [source]);
  const tables = parsed?.schema.tables ?? [];

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_CHARS) return void toast.error("That file is too large to import");
    setSource(await file.text());
  };

  const handleImport = () => {
    if (!canvasEditor || !parsed || tables.length === 0) return;
    // Captured before anything is drawn; saving finishes in the background.
    saveCurrentVersion(workspaceId, { canvasEditor, docEditor }, "Before you imported a schema").catch(() =>
      toast.error("Couldn't save a version before importing")
    );
    try {
      drawSchema(canvasEditor, parsed.schema);
      // Added at the end of the doc (or fills an empty one), so nothing already written is lost.
      if (writeDoc && docEditor) {
        executeDocTool(docEditor, "insertDocContent", { markdown: schemaToMarkdown(parsed.schema) });
      }
      toast.success(`Imported ${tables.length} table(s)`);
      setSource("");
      setOpen(false);
    } catch {
      toast.error("Couldn't draw that schema");
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5" aria-label="Import schema" title="Import schema">
          <Upload className="size-4" />
          <span className="hidden 2xl:inline">Import</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader className="pr-8">
          <DialogTitle>Import a database schema</DialogTitle>
          <DialogDescription>
            Paste SQL (CREATE TABLE) or a Prisma schema. The tables and relationships are drawn on the canvas and can be written up in the doc.
          </DialogDescription>
        </DialogHeader>

        <Textarea
          value={source}
          onChange={(e) => setSource(e.target.value)}
          maxLength={MAX_IMPORT_CHARS}
          spellCheck={false}
          placeholder={"CREATE TABLE users (\n  id uuid PRIMARY KEY,\n  email text\n);"}
          className="max-h-72 min-h-48 font-mono text-xs"
        />

        <input
          type="file"
          accept=".sql,.prisma,.txt"
          aria-label="Choose a schema file"
          onChange={(e) => readFile(e.target.files?.[0])}
          className="text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-foreground/15 file:bg-transparent file:px-2.5 file:py-1 file:text-foreground"
        />

        {parsed && (
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              {tables.length === 0
                ? "No tables found. Check that this is CREATE TABLE SQL or a Prisma schema with models."
                : `Found ${tables.length} table(s) and ${parsed.schema.relations.length} relationship(s): ${tables.map((t) => t.name).join(", ")}`}
            </p>
            {parsed.warnings.map((warning) => (
              <p key={warning} className="text-primary">
                {warning}
              </p>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="import-write-doc" className="flex flex-col items-start gap-1">
            Also write it up in the doc
            <span className="text-xs font-normal text-muted-foreground">
              {docEditor ? "Adds a section listing each table, column and relationship." : "Switch to the Both view to use this."}
            </span>
          </Label>
          <Switch id="import-write-doc" checked={writeDoc && !!docEditor} disabled={!docEditor} onCheckedChange={setWriteDoc} />
        </div>

        <Button onClick={handleImport} disabled={!canvasEditor || tables.length === 0}>
          {canvasEditor ? "Draw on canvas" : "Switch to the Both or Canvas view to import"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
