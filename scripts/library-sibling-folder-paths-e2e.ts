import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { listLibraryFolders } from "../src/backend/agent/library-folder-tools";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { LibraryFoldersStore } from "../src/backend/library-folders-store";

const root = await mkdtemp(join(tmpdir(), "openbot-library-siblings-"));
try {
  const path = join(root, "folders.json");
  const store = new LibraryFoldersStore(path);
  const context = { agentIds: new Set(["writer"]), fileAgent: () => undefined };
  await runCauseEffect(store.initialize());
  await runCauseEffect(store.mutate({ type: "create", id: "a", agentId: "writer", name: "Reports" }, context));
  const original = await runCauseEffect(
    store.mutate({ type: "create", id: "b", agentId: "writer", name: "Invoices" }, context),
  );
  const refused = (promise: Promise<unknown>) =>
    promise.then(
      () => false,
      () => true,
    );
  const renameRejected = await refused(
    runCauseEffect(store.mutate({ type: "rename", folderId: "b", name: "reports" }, context)),
  );
  const flags = { renameRejected, stateKept: JSON.stringify(store.getSnapshot()) === JSON.stringify(original) };

  // A snapshot created before the fix remains readable and can be repaired by renaming by ID.
  const legacy = { ...original, folders: original.folders.map((folder) => ({ ...folder, name: "Reports" })) };
  await writeFile(path, JSON.stringify({ version: 1, ...legacy }));
  await runCauseEffect(store.initialize());
  const snapshot = store.getSnapshot();
  assert.equal(snapshot.folders.length, 2);
  const list = (folder?: string) => listLibraryFolders(store.getSnapshot(), [], new Map(), new Map(), "writer", folder);
  const ambiguousPlacementRejected = await refused(
    runCauseEffect(store.placeInPath("writer", ["Reports"], [], context)),
  );
  const ambiguousFindRejected = (() => {
    try {
      list("Reports");
      return false;
    } catch {
      return true;
    }
  })();
  await runCauseEffect(store.mutate({ type: "rename", folderId: "b", name: "Invoices" }, context));
  const repaired = list("Invoices").folders[0]?.path;
  const report = { ...flags, ambiguousPlacementRejected, ambiguousFindRejected, repaired };
  const output = resolve(".openbot-build", "library-sibling-folder-paths");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
  assert.deepEqual(report, {
    renameRejected: true,
    stateKept: true,
    ambiguousPlacementRejected: true,
    ambiguousFindRejected: true,
    repaired: "Invoices",
  });
} finally {
  await rm(root, { force: true, recursive: true });
}
