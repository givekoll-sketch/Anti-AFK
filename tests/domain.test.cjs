const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseIntervalMs, migrateLegacyProfile, normalizeInterval, validateProfile } = require("../dist-electron/domain.js");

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
