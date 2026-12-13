import { google } from "@ai-sdk/google";
import { z } from "zod";
import { streamText, convertToModelMessages, type UIMessage } from "ai";
import { agentToolDefs } from "@/lib/agent-tools";
import { PROMPT_LIMIT_ERROR, RATE_LIMIT_ERROR } from "@/lib/plan-limits";
import { acquireSlot, rateLimit } from "@/lib/rate-limit";
import { checkUser } from "@/actions/check-user";
import { canAccessWorkspace } from "@/lib/workspace-access";
import { getPromptUsage, getWorkspaceOwnerId, recordPrompt } from "@/lib/billing";

const SYSTEM_PROMPT = `You are Outpost's workspace agent. A workspace has two surfaces: a canvas (an infinite whiteboard for diagrams) and a doc (a rich-text document). You change them only by calling tools, never by describing changes in text. Never use em dashes in your replies.

Choosing where to work:
- If the user names a surface ("in the doc", "just the diagram", "only the canvas"), change only that surface.
- Otherwise decide from the request: flows, ERDs and anything visual go on the canvas; specs, notes and explanations go in the doc.
- Planning or designing a system, architecture, app, database or process (e.g. "plan the architecture for a chat app") always needs BOTH: draw the diagram on the canvas AND write it up in the doc, keeping them consistent. Do not stop after only one of them.
- To turn one surface into the other ("write up this diagram as a spec", "draw what the doc describes"), read its current state below.
- If a surface you need is marked as not open, tell the user to switch to the Both view instead of calling its tools.
- After making changes, reply with one short sentence on what you did.

Doc rules:
- Write content as Markdown in the doc tools: headings, lists, checklists, tables, code blocks, bold, links.
- Prefer targeted edits: insertDocContent to add, updateDocBlock to rewrite one block, deleteDocBlocks to remove. Use replaceDoc only for a full rewrite or when the doc is empty.
- Reference only block ids listed in the current doc state.

Canvas rules:
- One tool call per shape. Every new shape needs a unique caller-assigned "id" (e.g. "rect-1") so later calls in the same turn can reference it (e.g. an arrow's fromShapeId/toShapeId).
- For entity-relationship diagrams, use the ERD tools (createEntityTable, addColumn, updateColumn, removeColumn, connectRelationship), not rectangles.
- Reference only shape ids listed in the current canvas state or created earlier in this turn. Never invent an id. Existing tables use their exact listed id (e.g. "shape:abc123"), not their name.
- When adding a table that relates to existing ones, always follow createEntityTable with a connectRelationship call per relationship (primary-key table first, foreign-key table second, with the real column names). If a relationship fails, fix the ids and retry.

Canvas layout rules: diagrams must never look cluttered or have overlapping shapes. The canvas is infinite, so spread out as far as needed instead of packing shapes near (0,0).
- Size each box to its label (a short label like "Start" might be 140x80; a label needing 2-3 lines might be 260x140), and compute spacing from actual sizes.
- Vertical gap between stacked boxes: at least 100px of empty space (next y >= previous y + previous height + 100).
- Horizontal gap between side-by-side boxes (e.g. Yes/No branches): at least 120px of empty space (next x >= previous x + previous width + 120).
- Plan positions box by box, adding up real sizes as you go, before creating shapes.
- A title (createText) goes centered above the whole diagram, at least 100px above the topmost box.
- Give each ERD table its own column with at least 150px of horizontal clearance, since tables grow with their column count.`;

const NOT_OPEN = "(not open in this view, so its tools will fail)";

// Request limits. One user prompt can trigger several requests (one per round of tool calls),
// so the per-minute cap is generous for real use but stops scripts.
const MAX_REQUESTS_PER_MINUTE = 40;
const MAX_PROMPTS_PER_MINUTE = 10;
const MAX_CONCURRENT_STREAMS = 2;
const STREAM_SLOT_TIMEOUT_MS = 2 * 60_000;

const MAX_BODY_CHARS = 1_500_000;
const MAX_CONTEXT_CHARS = 200_000;
const MAX_PROMPT_CHARS = 8_000;
// Every request re-sends the history to Gemini, so only the most recent messages are used.
const MAX_HISTORY_MESSAGES = 80;

const requestSchema = z.object({
  workspaceId: z.string().min(1).max(100),
  canvasContext: z.string().max(MAX_CONTEXT_CHARS).nullable(),
  docContext: z.string().max(MAX_CONTEXT_CHARS).nullable(),
  messages: z
    .array(
      z.looseObject({
        id: z.string().max(200),
        role: z.enum(["user", "assistant"]),
        parts: z.array(z.looseObject({ type: z.string().max(100) })).max(500),
      })
    )
    .min(1)
    .max(500),
});

const json = (body: unknown, status: number, headers?: HeadersInit) => Response.json(body, { status, headers });

export async function POST(req: Request) {
  const user = await checkUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  // Before reading the body or calling Gemini: cap the request rate and concurrency per user.
  const perMinute = rateLimit(`agent:${user.id}`, MAX_REQUESTS_PER_MINUTE, 60_000);
  if (!perMinute.ok) {
    return json({ error: RATE_LIMIT_ERROR }, 429, { "Retry-After": String(perMinute.retryAfterSeconds) });
  }
  const release = acquireSlot(`agent:${user.id}`, MAX_CONCURRENT_STREAMS, STREAM_SLOT_TIMEOUT_MS);
  if (!release) return json({ error: RATE_LIMIT_ERROR }, 429, { "Retry-After": "5" });

  // From here, every early return must free the slot; the streaming path frees it when the
  // stream ends (see the callbacks on streamText below).
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_CHARS) {
      release();
      return json({ error: "request_too_large" }, 413);
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      release();
      return json({ error: "invalid_request" }, 400);
    }
    const parsed = requestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      release();
      return json({ error: "invalid_request" }, 400);
    }
    const { workspaceId, canvasContext, docContext } = parsed.data;

    // Keep the latest messages, starting at a user message so no tool call is left without its reply.
    const recent = parsed.data.messages.slice(-MAX_HISTORY_MESSAGES) as unknown as UIMessage[];
    const firstUser = recent.findIndex((m) => m.role === "user");
    const messages = firstUser === -1 ? [] : recent.slice(firstUser);
    const last = messages.at(-1);
    if (!last) {
      release();
      return json({ error: "invalid_request" }, 400);
    }
    if (last.role === "user") {
      const text = last.parts.reduce((n, part) => n + (part.type === "text" ? part.text.length : 0), 0);
      if (text > MAX_PROMPT_CHARS) {
        release();
        return json({ error: "prompt_too_long" }, 413);
      }
      const prompts = rateLimit(`agent-prompt:${user.id}`, MAX_PROMPTS_PER_MINUTE, 60_000);
      if (!prompts.ok) {
        release();
        return json({ error: RATE_LIMIT_ERROR }, 429, { "Retry-After": String(prompts.retryAfterSeconds) });
      }
    }

    if (!(await canAccessWorkspace(workspaceId))) {
      release();
      return new Response("Workspace not found", { status: 404 });
    }

    // Only a message the user typed counts as a prompt; the automatic follow-ups after tool calls
    // end with the agent's own message, so a prompt that draws 20 shapes still counts once.
    let ownerId: string | null = null;
    if (last.role === "user") {
      ownerId = await getWorkspaceOwnerId(workspaceId);
      const { used, limit } = await getPromptUsage(ownerId);
      // Checked before calling Gemini, so an exhausted plan costs nothing.
      if (used >= limit) {
        release();
        return json({ error: PROMPT_LIMIT_ERROR, used, limit }, 402);
      }
    }

    const result = streamText({
      model: google("gemini-3.5-flash-lite"),
      system: `${SYSTEM_PROMPT}

Current canvas state:
${canvasContext ?? NOT_OPEN}

Current doc state:
${docContext ?? NOT_OPEN}`,
      // No `execute` on any tool: they run in the browser against the live canvas and doc editors
      // (see hooks/use-workspace-agent-chat.ts), since that's where the real state lives.
      tools: agentToolDefs,
      messages: await convertToModelMessages(messages),
      // Closing the tab or pressing stop cancels the Gemini call instead of letting it run on.
      abortSignal: req.signal,
      providerOptions: {
        google: { thinkingConfig: { includeThoughts: true } },
      },
      // Charged only once Gemini answers, so a failed request (e.g. high demand) costs nothing.
      onFinish: async () => {
        release();
        if (ownerId) await recordPrompt(ownerId, user.id, workspaceId);
      },
      onAbort: release,
      onError: ({ error }) => {
        release();
        console.error("Agent stream error:", error);
      },
    });

    return result.toUIMessageStreamResponse({ sendReasoning: true });
  } catch (error) {
    release();
    throw error;
  }
}
