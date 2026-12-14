const test = require("node:test");
const assert = require("node:assert/strict");
const {
  chooseIntervalMs,
  exportProfile,
  importProfile,
  migrateLegacyProfile,
  normalizeInterval,
  normalizeMinecraftTargets,
  recordActionFailure,
  recordCompletedCycle,
  recordSuccessfulActions,
  validateProfile
} = require("../dist-electron/domain.js");

test("fixed and random intervals honor inclusive bounds", () => {
  assert.equal(chooseIntervalMs({ mode: "fixed", intervalMs: 5000 }), 5000);
  const interval = { mode: "random", minMs: 5000, maxMs: 5002 };
  assert.equal(chooseIntervalMs(interval, () => 0), 5000);
  assert.equal(chooseIntervalMs(interval, () => 0.999999), 5002);
});

test("random interval validation rejects inverted and out-of-range boundaries", () => {
  assert.throws(() => normalizeInterval({ mode: "random", minMs: 10000, maxMs: 5000 }));
  assert.throws(() => normalizeInterval({ mode: "random", minMs: 4999, maxMs: 5000 }));
  assert.throws(() => normalizeInterval({ mode: "random", minMs: 5000, maxMs: 2147480001 }));
  assert.throws(() => normalizeInterval({ mode: "fixed", intervalMs: "5000" }));
});

test("legacy settings migrate to a default fixed profile", () => {
  const profile = migrateLegacyProfile({
    actions: ["walk", "jump", "invalid"],
    interval: "15",
    unit: "seconds",
    selected: "123"
  });
  assert.deepEqual(profile.actions, ["walk", "jump"]);
  assert.deepEqual(profile.interval, { mode: "fixed", intervalMs: 15000 });
  assert.equal(profile.id, "default");
});

test("profile validation trims the name and removes duplicate actions", () => {
  const profile = validateProfile({
    id: "test-profile",
    name: "  Test  ",
    actions: ["jump", "jump"],
    interval: { mode: "fixed", intervalMs: 5000 }
  });
  assert.equal(profile.name, "Test");
  assert.deepEqual(profile.actions, ["jump"]);
});

test("profile export and import preserve the profile in the supported schema", () => {
  const profile = {
    id: "test-profile",
    name: "Test",
    actions: ["jump"],
    interval: { mode: "fixed", intervalMs: 5000 }
  };
  const exported = exportProfile(profile);
  assert.equal(exported.schemaVersion, 1);
  assert.deepEqual(importProfile(exported), profile);
});

test("profile import rejects unsupported schema, unknown fields, and invalid actions", () => {
  const profile = {
    id: "test-profile",
    name: "Test",
    actions: ["jump"],
    interval: { mode: "fixed", intervalMs: 5000 }
  };
  assert.throws(() => importProfile({ schemaVersion: 2, profile }));
  assert.throws(() => importProfile({ schemaVersion: 1, profile, overwrite: true }));
  assert.throws(() => importProfile({
    schemaVersion: 1,
    profile: { ...profile, script: "ignored" }
  }));
  assert.throws(() => importProfile({
    schemaVersion: 1,
    profile: { ...profile, actions: [] }
  }));
  assert.throws(() => importProfile({
    schemaVersion: 1,
    profile: { ...profile, interval: { mode: "fixed", intervalMs: 4999 } }
  }));
});

test("session statistics count successful input per client and keep failures out of action totals", () => {
  const session = {
    id: "session",
    profileName: "Default",
    startedAt: 1,
    endedAt: null,
    cycles: 0,
    actionCounts: { camera: 0, jump: 0, walk: 0 },
    errors: 0,
    clientStats: [1, 2].map(clientNumber => ({
      targetId: String(clientNumber),
      clientNumber,
      actionCounts: { camera: 0, jump: 0, walk: 0 },
      errors: 0
    }))
  };
  const afterSuccess = recordSuccessfulActions(session, "1", ["jump", "walk"], 42);
  assert.equal(afterSuccess.cycles, 0);
  assert.deepEqual(afterSuccess.actionCounts, { camera: 0, jump: 1, walk: 1 });
  assert.deepEqual(afterSuccess.clientStats[0].actionCounts, { camera: 0, jump: 1, walk: 1 });
  assert.equal(afterSuccess.clientStats[0].lastActionAt, 42);
  assert.deepEqual(afterSuccess.clientStats[1].actionCounts, { camera: 0, jump: 0, walk: 0 });

  const secondClientSuccess = recordSuccessfulActions(afterSuccess, "2", ["jump"], 84);
  const afterCycle = recordCompletedCycle(secondClientSuccess);
  assert.equal(afterCycle.cycles, 1);
  assert.deepEqual(afterCycle.actionCounts, { camera: 0, jump: 2, walk: 1 });
  assert.deepEqual(afterCycle.clientStats[1].actionCounts, { camera: 0, jump: 1, walk: 0 });
  assert.equal(afterCycle.clientStats[1].lastActionAt, 84);

  const afterFailure = recordActionFailure(afterCycle, "2");
  assert.equal(afterFailure.errors, 1);
  assert.equal(afterFailure.clientStats[1].errors, 1);
  assert.deepEqual(afterFailure.actionCounts, afterCycle.actionCounts);
  assert.deepEqual(afterFailure.clientStats[1].actionCounts, afterCycle.clientStats[1].actionCounts);
});

test("Minecraft target validation accepts up to three distinct windows", () => {
  const targets = [101, 202, 303].map(pid => ({
    id: String(pid),
    title: `Minecraft ${pid}`,
    processName: "java",
    pid,
    hwnd: String(pid * 100)
  }));
  assert.deepEqual(normalizeMinecraftTargets(targets), targets);
});

test("Minecraft target validation rejects empty, duplicate, malformed, and oversized selections", () => {
  const target = { id: "101", title: "Minecraft", processName: "java", pid: 101, hwnd: "10100" };
  assert.throws(() => normalizeMinecraftTargets([]));
  assert.throws(() => normalizeMinecraftTargets([target, target]));
  assert.throws(() => normalizeMinecraftTargets([{ ...target, pid: -1 }]));
  assert.throws(() => normalizeMinecraftTargets([{ ...target, hwnd: "0" }]));
  assert.throws(() => normalizeMinecraftTargets([
    target,
    { ...target, id: "202", pid: 202 },
    { ...target, id: "303", pid: 303 },
    { ...target, id: "404", pid: 404 }
  ]));
});
