import type { Editor, TLAsset, TLBinding, TLShape } from "tldraw";
import type { Block, BlockNoteEditor } from "@blocknote/core";
import { saveVersion } from "@/actions/versions";

// Capturing and restoring a workspace version on the live editors.

type Editors = { canvasEditor: Editor | null; docEditor: BlockNoteEditor | null };
export type CanvasSnapshot = { shapes: TLShape[]; bindings: TLBinding[]; assets: TLAsset[] };

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// Returns null when there is nothing worth saving (both sides empty or closed). Copies everything
// right away, so whatever changes the editors next can't leak into the snapshot.
export function captureVersion({ canvasEditor, docEditor }: Editors) {
  let canvas: CanvasSnapshot | null = null;
  if (canvasEditor) {
    const shapes = canvasEditor.getCurrentPageShapes();
    const bindings = new Map<string, TLBinding>();
    for (const shape of shapes) {
      for (const binding of canvasEditor.getBindingsInvolvingShape(shape)) bindings.set(binding.id, binding);
    }
    canvas = structuredClone({ shapes, bindings: [...bindings.values()], assets: canvasEditor.getAssets() });
  }
  const doc = docEditor ? structuredClone(docEditor.document) : null;

  const shapeCount = canvas?.shapes.length ?? 0;
  const tableCount = canvas?.shapes.filter((s) => s.type === "entity-table").length ?? 0;
  const docHasText = !!doc && (doc.length > 1 || (Array.isArray(doc[0]?.content) && doc[0].content.length > 0));
  if (shapeCount === 0 && !docHasText) return null;

  const summary = [
    canvas && `Canvas: ${count(shapeCount, "item")}${tableCount ? ` (${count(tableCount, "table")})` : ""}`,
    doc && `Doc: ${count(docHasText ? doc.length : 0, "line")}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return { canvas, doc, summary };
}

// Saves the current state under `label`. Resolves to false when there was nothing new to save.
export async function saveCurrentVersion(
  workspaceId: string,
  editors: Editors,
  label: string,
  { skipIfSaved = false } = {}
) {
  const version = captureVersion(editors);
  if (!version) return false;
  // Sent as plain JSON: editor records aren't all plain objects, which Server Actions reject.
  return saveVersion(workspaceId, JSON.parse(JSON.stringify({ ...version, label: label.slice(0, 120), skipIfSaved })));
}

// Puts a saved version back. A side that wasn't saved, or isn't open now, is left as it is.
export function applyVersion(
  { canvasEditor, docEditor }: Editors,
  version: { canvas: unknown; doc: unknown }
) {
  const canvas = version.canvas as CanvasSnapshot | null;
  if (canvasEditor && canvas) {
    canvasEditor.markHistoryStoppingPoint("restore-version");
    canvasEditor.run(
      () => {
        canvasEditor.deleteShapes(canvasEditor.getCurrentPageShapes());
        // Written straight to the store, so shapes come back with the same ids, parents and order.
        canvasEditor.store.put([...canvas.assets, ...canvas.shapes, ...canvas.bindings]);
      },
      { ignoreShapeLock: true }
    );
  }
  const doc = version.doc as Block[] | null;
  if (docEditor && doc?.length) docEditor.replaceBlocks(docEditor.document, doc);
}
