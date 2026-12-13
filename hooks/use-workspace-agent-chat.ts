"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from "ai";
import { toast } from "sonner";
import type { Editor } from "tldraw";
import type { Block, BlockNoteEditor } from "@blocknote/core";
import { agentToolDefs, docToolDefs, fail, type ToolResult } from "@/lib/agent-tools";
import { PROMPT_LIMIT_ERROR, UPGRADE_REASONS } from "@/lib/plan-limits";
import { executeCanvasTool, summarizeCanvas, type ShapeIdMap } from "@/lib/agent-canvas";
import { executeDocTool, summarizeDoc } from "@/lib/agent-doc";
import { saveAgentMessages } from "@/actions/agent-chat";
import { saveCurrentVersion } from "@/lib/versions";
import { refreshPromptUsage } from "@/components/PlanButton";
import { useUpgradeDialog } from "@/components/UpgradeDialog";

type Editors = { canvasEditor: Editor | null; docEditor: BlockNoteEditor | null };

// Every call must produce an output (even a failure), or the chat waits on it forever.
function runTool({ canvasEditor, docEditor }: Editors, idMap: ShapeIdMap, toolName: string, input: unknown): ToolResult {
  try {
    if (toolName in docToolDefs) {
      return docEditor
        ? executeDocTool(docEditor, toolName, input)
        : fail("The doc isn't open in this view. Tell the user to switch to the Both or Document view.");
    }
    return canvasEditor
      ? executeCanvasTool(canvasEditor, idMap, toolName, input)
      : fail("The canvas isn't open in this view. Tell the user to switch to the Both or Canvas view.");
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Tool failed");
  }
}

// What one agent turn can be rolled back to: a history mark on the canvas and a copy of the doc,
// taken when the user sent the prompt. A surface is only restored if the agent touched it, so
// undoing never disturbs a side the agent left alone.
type TurnUndo = {
  canvasMark: string | null;
  docBefore: Block[] | null;
  touchedCanvas: boolean;
  touchedDoc: boolean;
};

export function useWorkspaceAgentChat(workspaceId: string, editors: Editors, initialMessages: UIMessage[] = []) {
  const idMap = useRef<ShapeIdMap>(new Map());
  const turnUndo = useRef<TurnUndo | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const openUpgrade = useUpgradeDialog();
  const editorsRef = useRef(editors);
  useEffect(() => {
    editorsRef.current = editors;
  });

  // Built once, so it reads the latest editors on each request: every request (including the
  // automatic follow-ups after tool calls) carries the current state of both surfaces.
  const [transport] = useState(
    // The ref is only read when a request is sent, never during render.
    // eslint-disable-next-line react-hooks/refs
    () =>
      new DefaultChatTransport({
        api: "/api/agent",
        body: () => {
          const { canvasEditor, docEditor } = editorsRef.current;
          return {
            workspaceId,
            canvasContext: canvasEditor ? summarizeCanvas(canvasEditor) : null,
            docContext: docEditor ? summarizeDoc(docEditor) : null,
          };
        },
      })
  );

  const chat = useChat({
    transport,
    // The saved conversation, so a reload (or a teammate opening the workspace) picks up where it left off.
    messages: initialMessages,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    onFinish: ({ messages }) => {
      refreshPromptUsage();
      // Once the whole turn is over (no more tool rounds coming), keep a copy of the result in version
      // history. This is what gives a brand new workspace, empty before its first prompt, an entry.
      const turn = turnUndo.current;
      if ((turn?.touchedCanvas || turn?.touchedDoc) && !lastAssistantMessageIsCompleteWithToolCalls({ messages })) {
        const question = messages.findLast((m) => m.role === "user");
        const text = question?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
        saveCurrentVersion(workspaceId, editorsRef.current, `After you asked the agent: "${text}"`).catch(() =>
          toast.error("Couldn't save a version of the result")
        );
      }
      // A turn can span several requests (one per round of tool calls), but they all extend the same
      // reply, so the last two messages (the user's and the agent's) are the whole turn.
      saveAgentMessages(workspaceId, messages.slice(-2)).catch(() => toast.error("Couldn't save the chat history"));
    },
    onError: (error) => {
      if (!error.message.includes(PROMPT_LIMIT_ERROR)) return;
      refreshPromptUsage();
      openUpgrade(UPGRADE_REASONS.prompts);
    },
    onToolCall: ({ toolCall }) => {
      const turn = turnUndo.current;
      if (turn) {
        if (toolCall.toolName in docToolDefs) turn.touchedDoc = true;
        else turn.touchedCanvas = true;
        setCanUndo(true);
      }
      const output = runTool(editorsRef.current, idMap.current, toolCall.toolName, toolCall.input);
      // Not awaited: the SDK checks for the automatic resubmit right after this callback returns.
      chat.addToolOutput({
        tool: toolCall.toolName as keyof typeof agentToolDefs,
        toolCallId: toolCall.toolCallId,
        output,
      });
    },
  });

  // A user prompt starts a new turn (and replaces the previous undo point); the automatic
  // follow-ups after tool calls are part of the same turn and don't go through here.
  const { sendMessage } = chat;
  const sendPrompt: typeof sendMessage = useCallback(
    (...args) => {
      const { canvasEditor, docEditor } = editorsRef.current;
      turnUndo.current = {
        canvasMark: canvasEditor ? canvasEditor.markHistoryStoppingPoint("agent-turn") : null,
        docBefore: docEditor ? structuredClone(docEditor.document) : null,
        touchedCanvas: false,
        touchedDoc: false,
      };
      setCanUndo(false);
      // Also kept in version history (copied now, saved in the background), which outlasts undo.
      const message = args[0];
      const text = message && "text" in message ? message.text : "";
      saveCurrentVersion(workspaceId, editorsRef.current, `Before you asked the agent: "${text}"`).catch(() =>
        toast.error("Couldn't save a version before this prompt")
      );
      return sendMessage(...args);
    },
    [sendMessage, workspaceId]
  );

  // Reverts everything the agent did in its last turn. On the canvas this undoes back to the mark,
  // so teammates' live edits (which aren't in this user's history) are left alone. The doc is
  // restored from the copy, so a teammate's edits made during the turn are lost with it.
  const undoLastTurn = useCallback(() => {
    const turn = turnUndo.current;
    const { canvasEditor, docEditor } = editorsRef.current;
    if (!turn) return;
    if (turn.touchedCanvas && turn.canvasMark && canvasEditor) canvasEditor.bailToMark(turn.canvasMark);
    if (turn.touchedDoc && turn.docBefore && docEditor) docEditor.replaceBlocks(docEditor.document, turn.docBefore);
    turnUndo.current = null;
    setCanUndo(false);
  }, []);

  return { ...chat, sendMessage: sendPrompt, canUndo, undoLastTurn };
}

export type WorkspaceAgentChat = ReturnType<typeof useWorkspaceAgentChat>;
