import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { WorkflowGitHubStore } from "../src/backend/workflows/workflow-github-store";
import { WorkflowRunStore } from "../src/backend/workflows/workflow-run-store";
import { WorkflowStore } from "../src/backend/workflows/workflow-store";
import { createWorkflows, type WorkflowsHandle } from "../src/backend/workflows/workflows";

const folder = await mkdtemp(join(tmpdir(), "openbot-workflow-queue-search-"));
const out = resolve(import.meta.dirname, "../.openbot-build/workflow-queue-search-e2e.json");
const db = new OpenBotDatabase(folder);
const report: { passed: boolean; items: string[] } = { passed: false, items: [] };
let app: WorkflowsHandle | undefined;

try {
  await Effect.runPromise(db.initialize());
  const store = new WorkflowStore({ database: db, nextDueAt: () => null });
  const runs = new WorkflowRunStore({ database: db });
  app = await runCauseEffect(
    createWorkflows({
      store,
      runs,
      github: new WorkflowGitHubStore({ database: db }),
      githubApp: () => null,
      delivery: () => null,
      turnAnswer: () => null,
      sendHandoff: () => Effect.die(new Error("The test should not send a handoff.")),
      stopDelivery: () => Effect.void,
      generateText: () => Effect.die(new Error("The test should not generate text.")),
      notify: () => {},
      connectionOn: () => false,
      post: () => Effect.die(new Error("The test should not post.")),
      changed: () => {},
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );
  const workflow = await runCauseEffect(app.create({ title: "Queue search" }));
  const workflowId = workflow.summary.id;
  runs.queue.enqueue({
    workflowId,
    nodeId: "trigger",
    source: "webhook",
    dedupKey: "water-service",
    item: "ĐIỆN NƯỚC",
    payload: "{}",
  });
  const page = await runCauseEffect(app.queue({ workflowId, limit: 20, query: "điện" }));
  report.items = page.items.map((entry) => entry.item);
  assert.deepEqual(report.items, ["ĐIỆN NƯỚC"]);
  assert.equal(page.total, 1);
  const wildcard = await runCauseEffect(app.queue({ workflowId, limit: 20, query: "%" }));
  assert.equal(wildcard.total, 0);
  report.passed = true;
} finally {
  if (app) await Effect.runPromise(app.close());
  db.close();
  await rm(folder, { recursive: true, force: true });
  await mkdir(resolve(out, ".."), { recursive: true });
  await writeFile(out, JSON.stringify(report, null, 2));
}
