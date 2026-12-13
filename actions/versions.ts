"use server";

import { z } from "zod";
import { canAccessWorkspace } from "@/lib/workspace-access";
import { checkUser } from "@/actions/check-user";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/lib/generated/prisma/client";

// Older versions beyond this are deleted, so history can't grow without limit.
const KEEP_VERSIONS = 30;
const MAX_SNAPSHOT_CHARS = 3_000_000;

const versionSchema = z.object({
  label: z.string().trim().min(1).max(120),
  summary: z.string().max(200),
  canvas: z
    .object({ shapes: z.array(z.looseObject({})), bindings: z.array(z.looseObject({})), assets: z.array(z.looseObject({})) })
    .nullable(),
  doc: z.array(z.looseObject({})).nullable(),
  // For restore backups: skip if any kept version already holds this content, not just the newest.
  skipIfSaved: z.boolean().optional(),
});

async function requireAccess(workspaceId: string) {
  if (!(await canAccessWorkspace(workspaceId))) throw new Error("Workspace not found");
}

// Returns false when nothing was saved because it matches the newest version already.
export async function saveVersion(workspaceId: string, input: unknown) {
  await requireAccess(workspaceId);
  const data = versionSchema.parse(input);
  const content = JSON.stringify([data.canvas, data.doc]);
  if (content.length > MAX_SNAPSHOT_CHARS) throw new Error("This workspace is too large to snapshot");

  // The summary is a cheap first filter, so only likely matches have their content loaded.
  const candidates = await prisma.workspaceVersion.findMany({
    where: { workspaceId, ...(data.skipIfSaved && { summary: data.summary }) },
    orderBy: { createdAt: "desc" },
    take: data.skipIfSaved ? KEEP_VERSIONS : 1,
    select: { canvas: true, doc: true },
  });
  // Postgres reorders JSON keys, so compare with keys sorted on both sides.
  const snapshot = stable([data.canvas, data.doc]);
  if (candidates.some((v) => stable([v.canvas, v.doc]) === snapshot)) return false;

  const user = await checkUser();
  await prisma.workspaceVersion.create({
    data: {
      workspaceId,
      label: data.label,
      summary: data.summary,
      createdBy: user?.name ?? user?.email ?? null,
      canvas: data.canvas ? (data.canvas as Prisma.InputJsonValue) : Prisma.DbNull,
      doc: data.doc ? (data.doc as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  });

  const old = await prisma.workspaceVersion.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
    skip: KEEP_VERSIONS,
    select: { id: true },
  });
  if (old.length) await prisma.workspaceVersion.deleteMany({ where: { id: { in: old.map((v) => v.id) } } });
  return true;
}

const stable = (value: unknown) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v
  );

// The list leaves out the snapshots themselves, which can be large.
export async function listVersions(workspaceId: string) {
  await requireAccess(workspaceId);
  return prisma.workspaceVersion.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
    take: KEEP_VERSIONS,
    select: { id: true, label: true, summary: true, createdBy: true, createdAt: true },
  });
}

export async function getVersion(workspaceId: string, versionId: string) {
  await requireAccess(workspaceId);
  // Scoped by workspace, so an id from another workspace finds nothing.
  return prisma.workspaceVersion.findFirst({ where: { id: versionId, workspaceId }, select: { canvas: true, doc: true } });
}
