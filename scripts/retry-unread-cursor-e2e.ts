import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ConversationMessage } from "@openbot/contracts/ipc";
import { AgentStore } from "../src/backend/agent-store";
import { ConversationReadStore } from "../src/backend/conversation-read-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const root = await mkdtemp(join(tmpdir(), "openbot-retry-unread-"));
const database = new OpenBotDatabase(root);
try {
  const store = new AgentStore(root, join(root, "home"), database);
  await runCauseEffect(store.initialize());
  const agent = await runCauseEffect(store.getOrCreate("retry-agent", "Retry", "Retry"));
  const threadId = await runCauseEffect(store.ensureThreadId(agent.id));
  const base = { agentId: agent.id, threadId, activeTurnId: null };
  const messages: ConversationMessage[] = ["older", "retry-a", "retry-b", "unread"].map((id, index) => ({
    id,
    author: "assistant",
    ...(id.startsWith("retry-") ? { turnId: "retry-turn" } : {}),
    text: id,
    createdAt: new Date(Date.UTC(2026, 11, 18, index)).toISOString(),
    status: "completed",
  }));
  database.persistConversation({ ...base, revision: 0, messages }, "conversation.snapshot-updated");
  const reads = new ConversationReadStore(database);
  const before = reads.markReadForThread("member", threadId, "retry-b");
  database.persistConversationChanges({
    ...base,
    changedMessages: [],
    deletedMessageIds: ["retry-a", "retry-b"],
    eventType: "conversation.retried-answer-replaced",
  });
  const after = reads.readStateForThread("member", threadId);
  const output = resolve(".openbot-build", "retry-unread-cursor");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "report.json"), JSON.stringify({ before, after }, null, 2));
  assert.equal(before.firstUnreadMessageId, "unread");
  assert.deepEqual(after, { unreadCount: 1, firstUnreadMessageId: "unread", throughMessageId: "older" });
  process.stdout.write("Retry keeps newer messages unread.\n");
} finally {
  database.close();
  await rm(root, { force: true, recursive: true });
}
