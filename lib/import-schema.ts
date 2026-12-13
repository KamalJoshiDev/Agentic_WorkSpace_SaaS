import type { ErdRelation, ErdSchema, ErdTable } from "@/lib/export-schema";

// Reads SQL (CREATE TABLE / ALTER TABLE) or a Prisma schema into the same shape the exporters
// use. A plain parser, not the AI: it can't invent tables and costs no agent prompts.

export const MAX_IMPORT_CHARS = 200_000;
export const MAX_IMPORT_TABLES = 100;

export type ImportResult = { schema: ErdSchema; warnings: string[] };

export function parseSchema(source: string): ImportResult {
  const isPrisma = /^\s*model\s+\w+\s*\{/m.test(source);
  const result = isPrisma ? parsePrisma(source) : parseSql(source);
  return finish(result.tables, result.relations, result.warnings);
}

type Parsed = { tables: ErdTable[]; relations: ErdRelation[]; warnings: string[] };

// Shared clean-up: resolve "REFERENCES t" with no column, drop relations that point nowhere,
// and flag the foreign-key columns.
function finish(tables: ErdTable[], relations: ErdRelation[], warnings: string[]): ImportResult {
  if (tables.length > MAX_IMPORT_TABLES) {
    warnings.push(`Only the first ${MAX_IMPORT_TABLES} of ${tables.length} tables are imported.`);
    tables = tables.slice(0, MAX_IMPORT_TABLES);
  }
  const find = (name: string) =>
    tables.find((t) => t.name === name) ?? tables.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const findColumn = (table: ErdTable, name: string) =>
    table.columns.find((c) => c.name === name) ?? table.columns.find((c) => c.name.toLowerCase() === name.toLowerCase());

  const resolved: ErdRelation[] = [];
  let skipped = 0;
  for (const r of relations) {
    const table = find(r.table);
    const refTable = find(r.refTable);
    const column = table && findColumn(table, r.column);
    const refColumn =
      refTable && (r.refColumn ? findColumn(refTable, r.refColumn) : refTable.columns.find((c) => c.isPK));
    if (!table || !refTable || !column || !refColumn) {
      skipped++;
      continue;
    }
    column.isFK = true;
    resolved.push({ table: table.name, column: column.name, refTable: refTable.name, refColumn: refColumn.name });
  }
  if (skipped) warnings.push(`${skipped} relationship(s) point to a table or column that isn't here, so they are left out.`);
  return { schema: { tables, relations: resolved }, warnings };
}

// ---------- SQL ----------

// Walks the text once, calling `visit` for every character outside quotes, with the paren depth.
function scan(text: string, visit: (char: string, index: number, depth: number) => void) {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"' || char === "`") quote = char;
    else {
      if (char === ")") depth--;
      visit(char, i, depth);
      if (char === "(") depth++;
    }
  }
}

function stripComments(sql: string) {
  // Quoted strings are matched first and kept, so "--" inside a default value survives.
  return sql.replace(/('(?:[^']|'')*'|"[^"]*"|`[^`]*`)|--[^\n]*|\/\*[\s\S]*?\*\//g, (_, quoted) => quoted ?? " ");
}

// Splits on a separator that isn't inside quotes or parentheses.
function split(text: string, separator: string) {
  const parts: string[] = [];
  let start = 0;
  scan(text, (char, i, depth) => {
    if (char === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  });
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

// An identifier: plain, "quoted", `backticked` or [bracketed], optionally schema-qualified.
const IDENT = String.raw`(?:"[^"]+"|\x60[^\x60]+\x60|\[[^\]]+\]|[\w$]+)`;
const NAME = `${IDENT}(?:\\s*\\.\\s*${IDENT})*`;

// Drops quotes and any schema prefix: public."users" becomes users.
function unquote(name: string) {
  const last = name.match(new RegExp(IDENT, "g"))?.at(-1) ?? name;
  return last.replace(/^["`[]|["`\]]$/g, "");
}

const columnList = (list: string) => split(list, ",").map((c) => unquote(c));

const FOREIGN_KEY = new RegExp(`^foreign\\s+key\\s*(?:${IDENT}\\s*)?\\(([^)]*)\\)\\s*references\\s+(${NAME})\\s*(?:\\(([^)]*)\\))?`, "i");
const PRIMARY_KEY = /^primary\s+key\s*(?:clustered\s*|nonclustered\s*)?\(([^)]*)\)/i;
// Where a column's type ends and its constraints begin.
const CONSTRAINT_WORD = /\s+(?=(?:not|null|primary|references|default|unique|check|constraint|collate|generated|auto_increment|autoincrement|identity|on|comment)\b)/i;

function tableConstraint(item: string, table: ErdTable, relations: ErdRelation[]) {
  const rest = item.replace(new RegExp(`^constraint\\s+${IDENT}\\s+`, "i"), "");
  const pk = rest.match(PRIMARY_KEY);
  if (pk) {
    const names = columnList(pk[1]).map((n) => n.toLowerCase());
    for (const c of table.columns) if (names.includes(c.name.toLowerCase())) c.isPK = true;
    return true;
  }
  const fk = rest.match(FOREIGN_KEY);
  if (fk) {
    const refs = fk[3] ? columnList(fk[3]) : [];
    columnList(fk[1]).forEach((column, i) =>
      relations.push({ table: table.name, column, refTable: unquote(fk[2]), refColumn: refs[i] ?? "" })
    );
    return true;
  }
  return /^(unique|check|exclude|key|index|fulltext|spatial|like)\b/i.test(rest);
}

function parseColumn(item: string, table: ErdTable, relations: ErdRelation[]) {
  const match = item.match(new RegExp(`^(${IDENT})\\s*([\\s\\S]*)$`));
  if (!match) return;
  const name = unquote(match[1]);
  const rest = match[2].replace(/\s+/g, " ").trim();
  const constraintAt = ` ${rest}`.search(CONSTRAINT_WORD);
  const type = (constraintAt === -1 ? rest : ` ${rest}`.slice(0, constraintAt)).trim();
  const constraints = constraintAt === -1 ? "" : ` ${rest}`.slice(constraintAt);

  table.columns.push({ name, dataType: type || "text", isPK: /\bprimary\s+key\b/i.test(constraints), isFK: false });
  const ref = constraints.match(new RegExp(`\\breferences\\s+(${NAME})\\s*(?:\\(([^)]*)\\))?`, "i"));
  if (ref) {
    relations.push({ table: table.name, column: name, refTable: unquote(ref[1]), refColumn: ref[2] ? columnList(ref[2])[0] : "" });
  }
}

function parseSql(source: string): Parsed {
  const tables: ErdTable[] = [];
  const relations: ErdRelation[] = [];
  const warnings: string[] = [];
  const alters: { table: string; action: string }[] = [];

  const create = new RegExp(
    `^create\\s+(?:or\\s+replace\\s+)?(?:(?:global|local|temp|temporary|unlogged)\\s+)*table\\s+(?:if\\s+not\\s+exists\\s+)?(${NAME})\\s*\\(`,
    "i"
  );
  const alter = new RegExp(`^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(${NAME})\\s+([\\s\\S]*)$`, "i");

  for (const statement of split(stripComments(source), ";")) {
    const header = statement.match(create);
    if (header) {
      // The body is everything up to the parenthesis that closes the one in the header.
      const rest = statement.slice(header[0].length);
      let end = -1;
      scan(rest, (char, i, depth) => {
        if (char === ")" && depth === -1 && end === -1) end = i;
      });
      if (end === -1) {
        warnings.push(`The table ${unquote(header[1])} is missing a closing parenthesis.`);
        continue;
      }
      const table: ErdTable = { name: unquote(header[1]), columns: [] };
      const constraints: string[] = [];
      for (const item of split(rest.slice(0, end), ",")) {
        if (/^(constraint|primary\s+key|foreign\s+key|unique|check|exclude|key|index|fulltext|spatial|like)\b/i.test(item)) {
          constraints.push(item);
        } else parseColumn(item, table, relations);
      }
      // Applied after the columns, since a constraint can be listed before the column it names.
      for (const item of constraints) tableConstraint(item, table, relations);
      tables.push(table);
      continue;
    }
    const change = statement.match(alter);
    if (change) alters.push({ table: unquote(change[1]), action: change[2] });
  }

  // ALTER TABLE ... ADD constraints (how pg_dump writes keys).
  for (const { table: name, action } of alters) {
    const table = tables.find((t) => t.name === name);
    if (!table) continue;
    for (const part of split(action, ",")) {
      if (/^add\s+/i.test(part)) tableConstraint(part.replace(/^add\s+/i, ""), table, relations);
    }
  }
  return { tables, relations, warnings };
}

// ---------- Prisma ----------

const SQL_TYPES: Record<string, string> = {
  String: "text",
  Int: "int",
  BigInt: "bigint",
  Boolean: "boolean",
  Float: "double precision",
  Decimal: "decimal",
  DateTime: "timestamptz",
  Json: "jsonb",
  Bytes: "bytea",
};

const names = (list: string) => list.split(",").map((n) => n.trim().replace(/\(.*\)$/, "")).filter(Boolean);

function parsePrisma(source: string): Parsed {
  const warnings: string[] = [];
  const blocks = [...source.matchAll(/^[ \t]*model\s+(\w+)\s*\{([\s\S]*?)^[ \t]*\}/gm)];
  const modelNames = new Set(blocks.map((b) => b[1]));

  // First pass: columns, and remember each field's column name (@map) for the relations.
  const models = blocks.map(([, model, body]) => {
    const lines = body
      .split("\n")
      .map((line) => line.replace(/("(?:[^"\\]|\\.)*")|\/\/.*$/g, (_, quoted) => quoted ?? "").trim())
      .filter(Boolean);
    const table: ErdTable = { name: model, columns: [] };
    const columnOf = new Map<string, string>();
    const relationLines: { type: string; attrs: string }[] = [];
    const idFields: string[] = [];

    for (const line of lines) {
      if (line.startsWith("@@")) {
        table.name = line.match(/^@@map\(\s*(?:name:\s*)?"([^"]+)"/)?.[1] ?? table.name;
        const id = line.match(/^@@id\(\s*(?:fields:\s*)?\[([^\]]*)\]/);
        if (id) idFields.push(...names(id[1]));
        continue;
      }
      const field = line.match(/^(\w+)\s+(\w+|Unsupported\("[^"]*"\))(\[\]|\?)?\s*(.*)$/);
      if (!field) continue;
      const [, name, type, modifier, attrs] = field;
      if (modelNames.has(type)) {
        relationLines.push({ type, attrs });
        continue;
      }
      const column = attrs.match(/@map\(\s*(?:name:\s*)?"([^"]+)"/)?.[1] ?? name;
      const native = attrs.match(/@db\.(\w+)(?:\(([^)]*)\))?/);
      let dataType = native
        ? native[1].toLowerCase() + (native[2] ? `(${native[2].replace(/\s/g, "")})` : "")
        : (SQL_TYPES[type] ?? type.replace(/^Unsupported\("(.*)"\)$/, "$1"));
      if (modifier === "[]") dataType += "[]";
      columnOf.set(name, column);
      table.columns.push({ name: column, dataType, isPK: /@id\b/.test(attrs), isFK: false });
    }
    for (const c of table.columns) if (idFields.some((f) => columnOf.get(f) === c.name)) c.isPK = true;
    return { model, table, columnOf, relationLines };
  });

  // Second pass: only the side that holds @relation(fields: [...]) owns the foreign key.
  const byModel = new Map(models.map((m) => [m.model, m]));
  const relations: ErdRelation[] = [];
  let manyToMany = false;
  for (const m of models) {
    for (const { type, attrs } of m.relationLines) {
      const target = byModel.get(type)!;
      const fields = attrs.match(/\bfields:\s*\[([^\]]*)\]/);
      const references = attrs.match(/\breferences:\s*\[([^\]]*)\]/);
      if (!fields || !references) {
        const back = target.relationLines.filter((l) => l.type === m.model);
        if (back.length && back.every((l) => !/\bfields:/.test(l.attrs)) && !/\bfields:/.test(attrs)) manyToMany = true;
        continue;
      }
      const refs = names(references[1]);
      names(fields[1]).forEach((field, i) =>
        relations.push({
          table: m.table.name,
          column: m.columnOf.get(field) ?? field,
          refTable: target.table.name,
          refColumn: target.columnOf.get(refs[i]) ?? refs[i] ?? "",
        })
      );
    }
  }
  if (manyToMany) warnings.push("Implicit many-to-many relations have no join table in the schema, so they aren't drawn.");
  return { tables: models.map((m) => m.table), relations, warnings };
}
