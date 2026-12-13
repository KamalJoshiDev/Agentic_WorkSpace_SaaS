import type { ErdSchema } from "@/lib/export-schema";

// Reference documentation for a schema, as Markdown: one table of columns per database table,
// then the relationships. Built from the parsed schema, so it only states what's in it.
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

export function schemaToMarkdown({ tables, relations }: ErdSchema): string {
  const lines = ["## Database schema", "", `${tables.length} table(s) and ${relations.length} relationship(s).`];

  for (const table of tables) {
    lines.push("", `### ${cell(table.name)}`, "", "| Column | Type | Key | References |", "| --- | --- | --- | --- |");
    for (const column of table.columns) {
      const key = [column.isPK && "PK", column.isFK && "FK"].filter(Boolean).join(", ");
      const references = relations
        .filter((r) => r.table === table.name && r.column === column.name)
        .map((r) => `${r.refTable}.${r.refColumn}`)
        .join(", ");
      lines.push(`| ${cell(column.name)} | ${cell(column.dataType)} | ${key || " "} | ${cell(references) || " "} |`);
    }
  }

  if (relations.length) {
    lines.push("", "### Relationships", "");
    for (const r of relations) lines.push(`- **${r.table}.${r.column}** points to **${r.refTable}.${r.refColumn}**`);
  }
  return lines.join("\n") + "\n";
}
