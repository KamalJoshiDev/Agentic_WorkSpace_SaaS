"use server";

import { z } from "zod";
import { canAccessWorkspace } from "@/lib/workspace-access";
import { prisma } from "@/lib/prisma";
import { cleanParts } from "@/lib/agent-history";
import type { Prisma } from "@/lib/generated/prisma/client";

const messagesSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(100),
      role: z.enum(["user", "assistant"]),
      parts: z.array(z.looseObject({ type: z.string() })).max(500),
    })
  )
  .max(4);

// Called by the client when the agent finishes a turn, with the user's message and the agent's
// reply. Upserts by message id, so saving the same message twice is harmless.
export async function saveAgentMessages(workspaceId: string, messages: unknown) {
  if (!(await canAccessWorkspace(workspaceId))) throw new Error("Workspace not found");

  const parsed = messagesSchema.safeParse(messages);
  if (!parsed.success) throw new Error("Invalid messages");

  // Explicit, increasing timestamps keep the user's message ahead of the reply (a shared
  // database default would give them the same time).
  const base = Date.now();
  for (const [i, message] of parsed.data.entries()) {
    const parts = cleanParts(message.parts) as Prisma.InputJsonValue;
    await prisma.agentMessage.upsert({
      where: { workspaceId_messageId: { workspaceId, messageId: message.id } },
      create: { workspaceId, messageId: message.id, role: message.role, parts, createdAt: new Date(base + i) },
      update: { parts },
    });
  }
}

// Wipes the workspace's saved conversation for everyone in it. The doc and canvas are untouched.
export async function clearAgentMessages(workspaceId: string) {
  if (!(await canAccessWorkspace(workspaceId))) throw new Error("Workspace not found");
  await prisma.agentMessage.deleteMany({ where: { workspaceId } });
}
