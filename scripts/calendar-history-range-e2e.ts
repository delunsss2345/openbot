import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { RoutineCalendarOwner } from "@openbot/contracts/ipc";
import { buildRoutineCalendar, type RoutineCalendarSource } from "@openbot/team-client/routine-calendar";
import { Effect } from "effect";
import { AgentRoutineStore } from "../src/backend/agent-routine-store";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const root = await mkdtemp(join(tmpdir(), "openbot-calendar-history-"));
const database = new OpenBotDatabase(root);
try {
  const store = new AgentStore(root, join(root, "home"), database);
  await runCauseEffect(store.initialize());
  const agent = await runCauseEffect(store.getOrCreate("calendar-agent", "Calendar", "Calendar"));
  const routines = new AgentRoutineStore(database);
  const routine = routines.create({
    agentId: agent.id,
    name: "Hourly",
    instruction: "Check",
    active: true,
    timezone: "UTC",
    schedule: { kind: "hourly", minute: 0 },
  });
  const owner: RoutineCalendarOwner = { kind: "agent", agentId: agent.id };
  const date = (day: number, hour = 0) => new Date(Date.UTC(2026, 11, day, hour));
  routines.importRuns(
    agent.id,
    routine.id,
    Array.from({ length: 168 }, (_, hour) => ({
      kind: "scheduled",
      status: "succeeded",
      scheduledFor: date(6, hour).toISOString(),
      routineName: routine.name,
      instruction: routine.instruction,
      error: null,
      createdAt: date(6, hour).toISOString(),
      updatedAt: date(6, hour).toISOString(),
    })),
  );
  const source: RoutineCalendarSource<never> = {
    owners: () => Effect.succeed([owner]),
    routines: () => Effect.succeed([routine]),
    runs: (_, routineId, limit, range) =>
      Effect.sync(() => routines.listRuns(agent.id, routineId, limit, false, range)),
  };
  const runs = async (day: number) =>
    (await runCauseEffect(buildRoutineCalendar({ from: date(day), to: date(day + 1) }, date(13), source))).runs.map(
      (run) => run.at,
    );
  const older = await runs(6);
  const latest = await runs(12);
  const output = resolve(".openbot-build", "calendar-history-range");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "report.json"), JSON.stringify({ older, latest }, null, 2));
  for (const [day, actual] of [
    [6, older],
    [12, latest],
  ] as const) {
    assert.deepEqual(
      actual.toSorted(),
      Array.from({ length: 24 }, (_, hour) => date(day, hour).toISOString()),
    );
  }
} finally {
  database.close();
  await rm(root, { force: true, recursive: true });
}
