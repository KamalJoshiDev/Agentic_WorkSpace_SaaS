"use client";

import { useState } from "react";
import { Database, Download, FileCode2, FileText, Image as ImageIcon, LayoutGrid, Lock, Network } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceEditors } from "@/components/WorkspaceEditorsContext";
import { useUpgradeDialog } from "@/components/UpgradeDialog";
import { UPGRADE_REASONS } from "@/lib/plan-limits";
import { downloadBlob, downloadText, safeFileName } from "@/lib/download";
import { extractSchema, toMermaid, toPrisma, toSql } from "@/lib/export-schema";

// Every export in one menu. Doc and canvas exports read the live editors, so each item needs its
// panel open; the schema ones read the ERD tables on the canvas.
export function ExportMenu({
  workspaceName,
  canExportPdf,
}: {
  workspaceName: string;
  // From the workspace owner's plan, checked on the server. Only the PDF exports are paid.
  canExportPdf: boolean;
}) {
  const [exporting, setExporting] = useState(false);
  const openUpgrade = useUpgradeDialog();
  const { canvasEditor, docEditor } = useWorkspaceEditors();
  const fileBase = safeFileName(workspaceName);

  const exportImage = async (format: "png" | "svg") => {
    if (!canvasEditor) return;
    const shapeIds = [...canvasEditor.getCurrentPageShapeIds()];
    if (shapeIds.length === 0) return void toast.error("The canvas is empty");
    try {
      // Always a light background: exports usually go into READMEs and slides, which are light.
      const { blob } = await canvasEditor.toImage(shapeIds, {
        format,
        background: true,
        padding: 32,
        scale: 2,
        darkMode: false,
      });
      downloadBlob(blob, `${fileBase}.${format}`);
    } catch {
      toast.error("Couldn't export the canvas");
    }
  };

  const exportMarkdown = () => {
    if (!docEditor) return;
    const markdown = docEditor.blocksToMarkdownLossy(docEditor.document).trim();
    if (!markdown) return void toast.error("The doc is empty");
    downloadText(markdown + "\n", `${fileBase}.md`, "text/markdown");
  };

  const exportSchema = (format: "sql" | "prisma" | "mermaid") => {
    if (!canvasEditor) return;
    const schema = extractSchema(canvasEditor);
    if (schema.tables.length === 0) return void toast.error("There are no ERD tables on the canvas");
    const [text, extension] =
      format === "sql" ? [toSql(schema), "sql"] : format === "prisma" ? [toPrisma(schema), "prisma"] : [toMermaid(schema), "mmd"];
    downloadText(text, `${fileBase}.${extension}`);
    if (schema.tables.length > 1 && schema.relations.length === 0) {
      toast.info("No relationships found. Draw arrows between the key columns to include them.");
    }
  };

  // BlockNote's own exporter builds a real text PDF from the live doc. The PDF libraries are
  // loaded only on click, since they're too big to ship with the page.
  const exportDocPdf = async () => {
    if (!docEditor) return;
    setExporting(true);
    try {
      const [{ PDFExporter, pdfDefaultSchemaMappings }, { pdf }] = await Promise.all([
        import("@blocknote/xl-pdf-exporter/react-pdf"),
        import("@react-pdf/renderer"),
      ]);
      const exporter = new PDFExporter(docEditor.schema, pdfDefaultSchemaMappings);
      const pdfDocument = await exporter.toReactPDFDocument(docEditor.document);
      downloadBlob(await pdf(pdfDocument).toBlob(), `${fileBase} - doc.pdf`);
    } catch {
      toast.error("Couldn't export the doc");
    } finally {
      setExporting(false);
    }
  };

  // Renders the canvas to a high-res PNG, then wraps it in a single PDF page of the same size.
  const exportCanvasPdf = async () => {
    if (!canvasEditor) return;
    const shapeIds = [...canvasEditor.getCurrentPageShapeIds()];
    if (shapeIds.length === 0) return void toast.error("The canvas is empty");

    setExporting(true);
    try {
      const { url, width, height } = await canvasEditor.toImageDataUrl(shapeIds, {
        format: "png",
        background: true,
        padding: 32,
        scale: 2,
      });
      const { jsPDF } = await import("jspdf");
      // Page size is half the image's pixels, so the 2x render stays crisp when zoomed.
      const [pageWidth, pageHeight] = [width / 2, height / 2];
      const pdf = new jsPDF({
        orientation: pageWidth > pageHeight ? "landscape" : "portrait",
        unit: "px",
        format: [pageWidth, pageHeight],
        hotfixes: ["px_scaling"],
      });
      pdf.addImage(url, "PNG", 0, 0, pageWidth, pageHeight);
      pdf.save(`${fileBase} - canvas.pdf`);
    } catch {
      toast.error("Couldn't export the canvas");
    } finally {
      setExporting(false);
    }
  };

  // On the free plan the PDF items stay clickable and open the upgrade dialog instead.
  const pdfItem = (run: () => void, ready: boolean) => ({
    disabled: canExportPdf && (!ready || exporting),
    onSelect: canExportPdf ? run : () => openUpgrade(UPGRADE_REASONS.pdfExport),
  });
  const pdfLock = !canExportPdf && <Lock className="ml-auto size-3 text-muted-foreground" />;

  const noCanvas = !canvasEditor;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5" aria-label="Export" title="Export">
          <Download className="size-4" />
          <span className="hidden 2xl:inline">{exporting ? "Exporting..." : "Export"}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Canvas</DropdownMenuLabel>
        <DropdownMenuItem disabled={noCanvas} onSelect={() => exportImage("png")}>
          <ImageIcon className="size-4" /> PNG image
        </DropdownMenuItem>
        <DropdownMenuItem disabled={noCanvas} onSelect={() => exportImage("svg")}>
          <ImageIcon className="size-4" /> SVG image
        </DropdownMenuItem>
        <DropdownMenuItem {...pdfItem(exportCanvasPdf, !noCanvas)}>
          <LayoutGrid className="size-4" /> Diagram as PDF {pdfLock}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Doc</DropdownMenuLabel>
        <DropdownMenuItem disabled={!docEditor} onSelect={exportMarkdown}>
          <FileText className="size-4" /> Markdown
        </DropdownMenuItem>
        <DropdownMenuItem {...pdfItem(exportDocPdf, !!docEditor)}>
          <FileText className="size-4" /> Document as PDF {pdfLock}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Database diagram</DropdownMenuLabel>
        <DropdownMenuItem disabled={noCanvas} onSelect={() => exportSchema("sql")}>
          <Database className="size-4" /> SQL (CREATE TABLE)
        </DropdownMenuItem>
        <DropdownMenuItem disabled={noCanvas} onSelect={() => exportSchema("prisma")}>
          <FileCode2 className="size-4" /> Prisma schema
        </DropdownMenuItem>
        <DropdownMenuItem disabled={noCanvas} onSelect={() => exportSchema("mermaid")}>
          <Network className="size-4" /> Mermaid diagram
        </DropdownMenuItem>
        {(noCanvas || !docEditor) && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            Switch to the Both view to export {noCanvas ? "the canvas" : "the doc"}.
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
