import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  defaultSettings,
  moveSignal,
  parseSettings,
  REVIEW_WAIT_HOURS_MAX,
  REVIEW_WAIT_HOURS_MIN,
  setCoverAll,
  setSignal,
  settingsChanged,
  toggleScope,
  type ScopeChoice,
} from "./settings.ts";

const visible: ScopeChoice[] = [
  { kind: "project", id: "p1", label: "Meter" },
  { kind: "project", id: "p2", label: "Other" },
  { kind: "repo", id: "acme/meter", label: "acme/meter" },
];

describe("parseSettings", () => {
  it("fills defaults and drops a retired shape", () => {
    assert.deepEqual(parseSettings(undefined), defaultSettings());
    assert.deepEqual(parseSettings("PROJ-\\d+"), defaultSettings());
    assert.deepEqual(parseSettings({ keyPattern: "ABC-\\d+", extra: true }), defaultSettings());
  });

  it("keeps an explicit off switch and finishes a partial rank", () => {
    const parsed = parseSettings({
      signals: { "failing-ci": false },
      rank: ["review-waiting", "review-waiting", "nope"],
      reviewWaitHours: 3.2,
      projects: ["p1", " p1 ", ""],
      includeDrafts: true,
    });
    assert.equal(parsed.signals["failing-ci"], false);
    assert.equal(parsed.signals["changes-requested"], true);
    assert.deepEqual(parsed.rank, ["review-waiting", "failing-ci", "changes-requested"]);
    assert.equal(parsed.reviewWaitHours, 3);
    assert.deepEqual(parsed.projects, ["p1"]);
    assert.equal(parsed.repos, null);
    assert.equal(parsed.includeDrafts, true);
    assert.equal(parsed.version, 1);
  });

  it("clamps the wait and writes a migrated value back", () => {
    assert.equal(parseSettings({ reviewWaitHours: 0 }).reviewWaitHours, REVIEW_WAIT_HOURS_MIN);
    assert.equal(parseSettings({ reviewWaitHours: 9999 }).reviewWaitHours, REVIEW_WAIT_HOURS_MAX);
    const legacy = { reviewWaitHours: 12 };
    const parsed = parseSettings(legacy);
    assert.equal(settingsChanged(legacy, parsed), true);
    assert.equal(settingsChanged(parsed, parsed), false);
  });
});

describe("editing", () => {
  it("moves a signal and refuses the ends", () => {
    const settings = defaultSettings();
    const moved = moveSignal(settings, "review-waiting", -1);
    assert.deepEqual(moved.rank, ["failing-ci", "review-waiting", "changes-requested"]);
    assert.equal(moveSignal(settings, "failing-ci", -1), settings);
  });

  it("materializes coverage when all is turned off, and returns to all when every box is on", () => {
    const restricted = setCoverAll(defaultSettings(), false, visible);
    assert.deepEqual(restricted.projects, ["p1", "p2"]);
    assert.deepEqual(restricted.repos, ["acme/meter"]);
    const withoutOther = toggleScope(restricted, visible[1]!, false, visible);
    assert.deepEqual(withoutOther.projects, ["p1"]);
    const restored = toggleScope(withoutOther, visible[1]!, true, visible);
    assert.equal(restored.projects, null);
    assert.equal(restored.repos, null);
  });

  it("turns one signal off without dropping it from the rank", () => {
    const next = setSignal(defaultSettings(), "changes-requested", false);
    assert.equal(next.signals["changes-requested"], false);
    assert.deepEqual(next.rank, defaultSettings().rank);
  });
});
