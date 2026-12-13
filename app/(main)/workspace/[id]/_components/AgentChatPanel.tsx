"use client";

import { useState } from "react";
import Image from "next/image";
import { Send, Square, Trash2, Undo2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { isToolUIPart, isDynamicToolUIPart } from "ai";
import type { WorkspaceAgentChat } from "@/hooks/use-workspace-agent-chat";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { clearAgentMessages } from "@/actions/agent-chat";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { MicButton } from "@/components/MicButton";
import { useUpgradeDialog } from "@/components/UpgradeDialog";
import { PROMPT_LIMIT_ERROR, RATE_LIMIT_ERROR, UPGRADE_REASONS } from "@/lib/plan-limits";
import { submitOnEnter } from "@/lib/utils";

export function AgentChatPanel({
  chat,
  workspaceId,
  isReady,
}: {
  chat: WorkspaceAgentChat;
  workspaceId: string;
  isReady: boolean;
}) {
  const [input, setInput] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const { messages, sendMessage, stop, status, error, setMessages, canUndo, undoLastTurn } = chat;
  const openUpgrade = useUpgradeDialog();

  const isBusy = status === "submitted" || status === "streaming";

  const handleClear = async () => {
    try {
      await clearAgentMessages(workspaceId);
      setMessages([]);
    } catch {
      toast.error("Couldn't clear the chat");
    }
    setConfirmClear(false);
  };

  const handleUndo = () => {
    undoLastTurn();
    toast.success("Undid the agent's last changes");
  };

  const handleSend = () => {
    const trimmed = input.trim();
    // Enter must not send mid-response either: a second request running alongside the first
    // makes the SDK re-add the in-progress assistant message, duplicating its id.
    if (!trimmed || !isReady || isBusy) return;
    sendMessage({ text: trimmed });
    setInput("");
  };

  return (
    // A resizable group of its own, laid over the workspace below the header, so opening the chat
    // doesn't resize the doc and canvas. The empty left panel lets clicks through to the editors;
    // only the handle and the chat itself take them. Sizes are in px.
    <div className="pointer-events-none fixed inset-x-0 top-14 bottom-0 z-30">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel />
        <ResizableHandle className="pointer-events-auto" />
        <ResizablePanel
          defaultSize={360}
          minSize={280}
          maxSize={640}
          className="pointer-events-auto flex flex-col border-l border-foreground/10 bg-card shadow-2xl"
        >
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-foreground/6 px-4 text-sm font-medium">
            <Image src="/brand/mascot-dark.png" alt="" width={18} height={18} className="invert dark:invert-0 size-4.5" />
            Outpost Agent
            {messages.length > 0 && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto text-muted-foreground"
                aria-label="Clear chat"
                title="Clear chat"
                disabled={isBusy}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Ask the agent to draw a diagram, write or edit the doc, or both. Say
                &ldquo;in the doc&rdquo; or &ldquo;on the canvas&rdquo; to keep it to one side.
              </p>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={`max-w-[85%] space-y-1.5 rounded-lg px-3 py-2 text-sm ${
                    message.role === "user"
                      ? "ml-auto bg-primary text-primary-foreground"
                      : "bg-foreground/5 text-foreground"
                  }`}
                >
                  {message.parts.map((part, i) => {
                    if (part.type === "reasoning") {
                      const isStreaming = part.state === "streaming";
                      return (
                        <div key={i}>
                          <div className="mb-1 flex items-center gap-1.5">
                            <Wand2
                              className={`h-3 w-3 shrink-0 text-blue-400/60 ${isStreaming ? "animate-pulse" : ""}`}
                            />
                            <span className="text-[10px] font-medium uppercase tracking-wider text-blue-400/50">
                              {part.text ? "Agent reasoning" : "Thinking..."}
                            </span>
                          </div>
                          {part.text && (
                            <p className="text-[12px] leading-relaxed text-foreground/35">
                              {part.text}
                              {isStreaming && (
                                <span className="ml-0.5 inline-block h-3 w-0.5 animate-pulse align-middle bg-blue-400/60" />
                              )}
                            </p>
                          )}
                        </div>
                      );
                    }
                    if (part.type === "text")
                      return <span key={i}>{part.text}</span>;
                    if (isToolUIPart(part) || isDynamicToolUIPart(part)) {
                      const toolName = isDynamicToolUIPart(part)
                        ? part.toolName
                        : part.type.replace(/^tool-/, "");
                      const output =
                        part.state === "output-available"
                          ? (part.output as { success?: boolean; error?: string } | undefined)
                          : undefined;
                      const failed = output?.success === false;
                      return (
                        <div
                          key={i}
                          className={`rounded-md bg-foreground/10 px-2 py-1 text-xs ${
                            failed ? "text-red-500" : "text-muted-foreground"
                          }`}
                        >
                          {failed ? "✗" : part.state === "output-available" ? "✓" : "…"} {toolName}
                          {failed && output?.error ? `: ${output.error}` : ""}
                        </div>
                      );
                    }
                    return null;
                  })}
                </div>
              ))
            )}
            {isBusy && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="inline-flex gap-0.5">
                  <span className="size-1 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
                  <span className="size-1 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
                  <span className="size-1 animate-bounce rounded-full bg-muted-foreground" />
                </span>
                Thinking...
              </p>
            )}
            {error && (
              <p className="rounded-md border border-foreground/10 bg-foreground/3 px-3 py-2 text-xs text-muted-foreground">
                {error.message.includes(PROMPT_LIMIT_ERROR) ? (
                  <>
                    You&apos;re out of agent prompts this month.{" "}
                    <button
                      type="button"
                      onClick={() => openUpgrade(UPGRADE_REASONS.prompts)}
                      className="font-medium text-primary hover:underline"
                    >
                      Upgrade
                    </button>
                  </>
                ) : error.message.includes(RATE_LIMIT_ERROR) ? (
                  "You're sending prompts too fast. Wait a few seconds and try again."
                ) : error.message.includes("too_long") || error.message.includes("too_large") ? (
                  "That message is too long. Shorten it and try again."
                ) : (
                  "Something went wrong. Try sending that again."
                )}
              </p>
            )}
          </div>

          {canUndo && !isBusy && (
            <div className="flex shrink-0 justify-center px-3 pb-3">
              <Button variant="outline" size="sm" className="gap-1.5" onClick={handleUndo}>
                <Undo2 className="size-3.5" />
                Undo last agent turn
              </Button>
            </div>
          )}

          <div className="flex shrink-0 items-end gap-2 border-t border-foreground/6 p-3">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={submitOnEnter(handleSend)}
              placeholder="Ask the agent..."
              rows={1}
              disabled={!isReady}
              className="max-h-32 flex-1 resize-none rounded-md border border-foreground/10 bg-transparent px-3 py-2 text-sm outline-none focus:border-ring disabled:opacity-50"
            />
            <MicButton value={input} onChange={setInput} disabled={!isReady} />
            {isBusy ? (
              <Button size="icon" variant="secondary" onClick={stop}>
                <Square className="size-3.5" />
              </Button>
            ) : (
              <Button size="icon" onClick={handleSend} disabled={!input.trim() || !isReady}>
                <Send className="size-4" />
              </Button>
            )}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent className="pointer-events-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Clear this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the conversation for everyone in the workspace. The doc and canvas stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleClear}>
              Clear chat
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
