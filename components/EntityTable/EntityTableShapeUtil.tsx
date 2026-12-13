import { HTMLContainer, Rectangle2d, ShapeUtil, resizeBox, type SvgExportContext, type TLResizeInfo } from "tldraw";
import { HEADER_HEIGHT, ROW_HEIGHT, TABLE_WIDTH, entityTableProps, getTableHeight, type EntityTableShape } from "@/components/EntityTable/EntityTableShape";
import { EntityTableComponent } from "@/components/EntityTable/EntityTableComponent";

export class EntityTableShapeUtil extends ShapeUtil<EntityTableShape> {
  static override type = "entity-table" as const;
  static override props = entityTableProps;

  getDefaultProps(): EntityTableShape["props"] {
    return { w: TABLE_WIDTH, h: getTableHeight(0), tableName: "new_table", rows: [] };
  }

  getGeometry(shape: EntityTableShape) {
    return new Rectangle2d({ width: shape.props.w, height: getTableHeight(shape.props.rows.length), isFilled: true });
  }

  // Only width is resizable: height is clamped back to fit the rows (see getTableHeight).
  override canResize() {
    return true;
  }

  override onResize(shape: EntityTableShape, info: TLResizeInfo<EntityTableShape>) {
    const resized = resizeBox(shape, info, { minWidth: TABLE_WIDTH });
    return { ...resized, props: { ...resized.props, h: getTableHeight(shape.props.rows.length) } };
  }

  override canEdit() {
    return true;
  }

  // Lets arrows bind to the table; snapping them to a row happens in snapArrowToRow.ts.
  override canBind() {
    return true;
  }

  component(shape: EntityTableShape) {
    return (
      <HTMLContainer>
        <EntityTableComponent shape={shape} />
      </HTMLContainer>
    );
  }

  // The table as plain SVG for PNG/SVG exports. The on-screen version is HTML styled by Tailwind,
  // which wouldn't carry into a standalone image, so exports draw it natively in fixed colors.
  override toSvg(shape: EntityTableShape, ctx: SvgExportContext) {
    const c = ctx.isDarkMode ? SVG_DARK : SVG_LIGHT;
    const { w, tableName, rows } = shape.props;
    const height = getTableHeight(rows.length);
    const font = "system-ui, -apple-system, 'Segoe UI', sans-serif";
    return (
      <g fontFamily={font}>
        <rect width={w} height={height} rx={6} fill={c.card} stroke={c.border} />
        <path d={`M0 ${HEADER_HEIGHT} V6 a6 6 0 0 1 6 -6 H${w - 6} a6 6 0 0 1 6 6 V${HEADER_HEIGHT} Z`} fill={c.header} />
        <text x={10} y={HEADER_HEIGHT / 2} dominantBaseline="central" fontSize={14} fontWeight={600} fill={c.text}>
          {tableName}
        </text>
        {rows.map((row, i) => {
          const y = HEADER_HEIGHT + i * ROW_HEIGHT;
          const mid = y + ROW_HEIGHT / 2;
          // Badges sit in fixed slots so names line up whether or not a row has keys.
          const nameX = 10 + (row.isPK ? 26 : 0) + (row.isFK ? 26 : 0);
          return (
            <g key={row.id}>
              <line x1={0} x2={w} y1={y} y2={y} stroke={c.border} />
              {row.isPK && <KeyTag x={10} y={mid} label="PK" color={c.badge} />}
              {row.isFK && <KeyTag x={10 + (row.isPK ? 26 : 0)} y={mid} label="FK" color={c.badge} />}
              <text x={nameX} y={mid} dominantBaseline="central" fontSize={12} fill={c.text}>
                {row.name || "unnamed column"}
              </text>
              <text x={w - 10} y={mid} dominantBaseline="central" textAnchor="end" fontSize={12} fill={c.muted}>
                {row.dataType}
              </text>
            </g>
          );
        })}
      </g>
    );
  }

  getIndicatorPath(shape: EntityTableShape) {
    const path = new Path2D();
    path.rect(0, 0, shape.props.w, getTableHeight(shape.props.rows.length));
    return path;
  }
}

const SVG_LIGHT = { card: "#ffffff", border: "#d4d4d8", header: "#fcebd3", text: "#18181b", muted: "#71717a", badge: "#c2410c" };
const SVG_DARK = { card: "#1f1f23", border: "#3f3f46", header: "#4a3520", text: "#fafafa", muted: "#a1a1aa", badge: "#f59e0b" };

function KeyTag({ x, y, label, color }: { x: number; y: number; label: string; color: string }) {
  return (
    <g>
      <rect x={x} y={y - 7} width={22} height={14} rx={3} fill="none" stroke={color} />
      <text x={x + 11} y={y} dominantBaseline="central" textAnchor="middle" fontSize={9} fontWeight={600} fill={color}>
        {label}
      </text>
    </g>
  );
}
