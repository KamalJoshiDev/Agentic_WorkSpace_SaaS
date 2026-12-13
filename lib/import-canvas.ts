import { createShapeId, type Editor } from "tldraw";
import { createArrowBetween, rowAnchor } from "@/lib/agent-canvas";
import { TABLE_WIDTH, getTableHeight, newRow, type EntityTableShape } from "@/components/EntityTable/EntityTableShape";
import type { ErdSchema } from "@/lib/export-schema";

const GAP_X = 180;
const GAP_Y = 80;
const MAX_COLUMN_HEIGHT = 1400;

// Referenced tables go on the left and the tables pointing at them to their right, so arrows
// mostly run one way. Returns each table's distance from a table that references nothing.
function levels(schema: ErdSchema) {
  const level = new Map(schema.tables.map((t) => [t.name, 0]));
  // Repeated relaxation, capped at the table count so a cycle of references can't loop forever.
  for (let pass = 0; pass < schema.tables.length; pass++) {
    let changed = false;
    for (const r of schema.relations) {
      const next = level.get(r.refTable)! + 1;
      if (r.table !== r.refTable && next > level.get(r.table)! && next < schema.tables.length) {
        level.set(r.table, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return level;
}

// Draws the parsed schema as ERD tables and arrows, to the right of whatever is already there.
export function drawSchema(editor: Editor, schema: ErdSchema) {
  const level = levels(schema);
  const existing = editor.getCurrentPageBounds();
  const left = existing ? existing.maxX + GAP_X : 0;
  const top = existing ? existing.y : 0;

  const created = new Map<string, EntityTableShape["id"]>();
  // One history mark, so a single Ctrl+Z removes the whole import.
  editor.markHistoryStoppingPoint("import-schema");
  editor.run(() => {
    let x = left;
    let y = top;
    let currentLevel: number | null = null;
    for (const table of [...schema.tables].sort((a, b) => level.get(a.name)! - level.get(b.name)!)) {
      const height = getTableHeight(table.columns.length);
      const tableLevel = level.get(table.name)!;
      // A new column for each level, or when this one has grown too tall.
      if (currentLevel !== null && (tableLevel !== currentLevel || y - top + height > MAX_COLUMN_HEIGHT)) {
        x += TABLE_WIDTH + GAP_X;
        y = top;
      }
      currentLevel = tableLevel;

      const id = createShapeId();
      created.set(table.name, id);
      editor.createShape<EntityTableShape>({
        id,
        type: "entity-table",
        x,
        y,
        props: { w: TABLE_WIDTH, h: height, tableName: table.name, rows: table.columns.map((c) => newRow(c)) },
      });
      y += height + GAP_Y;
    }

    // Arrows run from the primary-key side to the foreign-key side, as the agent draws them.
    for (const r of schema.relations) {
      const from = editor.getShape(created.get(r.refTable)!) as EntityTableShape;
      const to = editor.getShape(created.get(r.table)!) as EntityTableShape;
      createArrowBetween(
        editor,
        createShapeId(),
        { id: from.id, anchor: rowAnchor(from, r.refColumn) },
        { id: to.id, anchor: rowAnchor(to, r.column) }
      );
    }
  });

  editor.zoomToFit({ animation: { duration: 300 } });
}
