import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ConversationMessage } from "@openbot/contracts/ipc";
import { AgentStore } from "../src/backend/agent-store";
import { encodeSearchCursor } from "../src/backend/database/conversation-message-search";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const root = await mkdtemp(join(tmpdir(), "openbot-file-search-"));
const database = new OpenBotDatabase(root);
try {
  const store = new AgentStore(root, join(root, "home"), database);
  await runCauseEffect(store.initialize());
  const agent = await runCauseEffect(store.getOrCreate("file-search", "Files", "Files"));
  const threadId = await runCauseEffect(store.ensureThreadId(agent.id));
  const base = { agentId: agent.id, threadId, activeTurnId: null, eventType: "conversation.snapshot-updated" };
  const file = (id: string, hour: number): ConversationMessage => ({
    id,
    author: "user",
    text: "Report",
    status: "completed",
    createdAt: new Date(Date.UTC(2026, 11, 18, hour)).toISOString(),
    attachments: [
      {
        id,
        name: `report-${id}.txt`,
        size: 4,
        kind: "file",
        mimeType: "text/plain",
        previewKind: "text",
        previewUrl: null,
      },
    ],
  });
  const a = file("a", 0);
  const b = file("b", 1);
  const c = file("c", 1);
  database.persistConversationChanges({ ...base, changedMessages: [a, b, c] });
  const search = (cursor?: string) => database.searchConversationFiles("report", cursor, 2);
  const ids = (page: ReturnType<typeof search>) => page.results.map((item) => item.messageId);
  const first = search();
  assert(first.nextCursor);
  const legacy = ids(search(encodeSearchCursor(2)));
  assert.throws(() => search("k:!"), /cursor is invalid/u);
  assert.throws(() => search(`k:${"a".repeat(2_049)}`), /cursor is invalid/u);
  database.persistConversationChanges({ ...base, changedMessages: [file("d", 3)] });
  const afterInsert = ids(search(first.nextCursor));
  database.persistConversationChanges({ ...base, changedMessages: [], deletedMessageIds: ["d", "c", "b"] });
  const afterDelete = ids(search(first.nextCursor));
  const output = resolve(".openbot-build", "file-search-stable-cursor");
  await mkdir(output, { recursive: true });
  await writeFile(
    join(output, "report.json"),
    JSON.stringify({ first: ids(first), legacy, afterInsert, afterDelete }, null, 2),
  );
  assert.deepEqual(ids(first), ["c", "b"]);
  assert.deepEqual(legacy, ["a"]);
  assert.deepEqual({ afterInsert, afterDelete }, { afterInsert: ["a"], afterDelete: ["a"] });
} finally {
  database.close();
  await rm(root, { force: true, recursive: true });
}
