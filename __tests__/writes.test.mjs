import { describe, it, expect } from "vitest";
import {
  insertEarned, earnedRow, findEarnedBatch, foundEarned, earnedAs, savePrefs,
  decideDirectBatch, insertDecision, withdrawDirectBatch,
  insertGoal, updateGoal, allocateBatch, takeBackBatch,
} from "../src/writes.js";
import { MODE_NONE, MODE_PERSON, MODE_ANYONE } from "../src/logic.js";

const stamp = "2026-03-01T10:00:00Z";
const T = "app_earn_it__";
const earn = (mode, verifierId = "") => ({ id: "x1", memberId: "ana", choice: { mode, verifierId }, note: "Ran 5k", points: 10, stamp });

describe("earning", () => {
  it("sends a claim to the verifier named, leaving the decision columns alone", () => {
    expect(insertEarned(earn(MODE_PERSON, "ben"))).toEqual({
      sql: `INSERT INTO ${T}direct_claims (id, member_id, verifier_id, note, points_requested, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      params: ["x1", "ana", "ben", "Ran 5k", 10, stamp],
    });
    expect(earnedRow(earn(MODE_PERSON, "ben"))).toEqual({
      id: "x1", member_id: "ana", verifier_id: "ben", note: "Ran 5k", points_requested: 10,
      status: "pending", points_granted: null, decided_at: null, created_at: stamp,
    });
  });

  it("posts an open claim where everyone can see it", () => {
    expect(insertEarned(earn(MODE_ANYONE))).toEqual({
      sql: `INSERT INTO ${T}open_claims (id, member_id, note, points_requested, visibility, created_at) VALUES (?, ?, ?, ?, 'everyone', ?)`,
      params: ["x1", "ana", "Ran 5k", 10, stamp],
    });
    expect(earnedRow(earn(MODE_ANYONE))).toEqual({ id: "x1", member_id: "ana", note: "Ran 5k", points_requested: 10, visibility: "everyone", created_at: stamp });
  });

  it("logs points that need nobody's approval", () => {
    expect(insertEarned(earn(MODE_NONE))).toEqual({
      sql: `INSERT INTO ${T}entries (id, member_id, points, note, created_at) VALUES (?, ?, ?, ?, ?)`,
      params: ["x1", "ana", 10, "Ran 5k", stamp],
    });
    expect(earnedRow(earn(MODE_NONE))).toEqual({ id: "x1", member_id: "ana", points: 10, note: "Ran 5k", created_at: stamp });
  });
});

describe("finding an earn whose answer was lost", () => {
  it("asks all three tables for the one id", () => {
    const batch = findEarnedBatch("x1");
    expect(batch.map(s => /FROM (\w+) WHERE id = \?$/.exec(s.sql)[1])).toEqual([`${T}direct_claims`, `${T}open_claims`, `${T}entries`]);
    expect(batch.map(s => s.params)).toEqual([["x1"], ["x1"], ["x1"]]);
    // The row found becomes the page's own, so each read carries what its row holds.
    for (const [i, mode] of [MODE_PERSON, MODE_ANYONE, MODE_NONE].entries()) {
      const read = /^SELECT (.+) FROM/.exec(batch[i].sql)[1].split(", ");
      expect(read.sort()).toEqual(Object.keys(earnedRow(earn(mode, "ben"))).sort());
    }
  });

  it("says which table holds it, or that none does", () => {
    const none = { rows: [] };
    const row = { id: "x1" };
    expect(foundEarned([{ rows: [row] }, none, none])).toEqual({ mode: MODE_PERSON, row });
    expect(foundEarned([none, { rows: [row] }, none])).toEqual({ mode: MODE_ANYONE, row });
    expect(foundEarned([none, none, { rows: [row] }])).toEqual({ mode: MODE_NONE, row });
    expect(foundEarned([none, none, none])).toBe(null);
    expect(foundEarned([])).toBe(null);
  });

  it("reads back what was asked for, claim or entry", () => {
    expect(earnedAs({ mode: MODE_PERSON, row: { verifier_id: "ben", points_requested: "10", note: "Ran 5k" } }))
      .toEqual({ mode: MODE_PERSON, verifierId: "ben", points: 10, note: "Ran 5k" });
    expect(earnedAs({ mode: MODE_NONE, row: { points: 4, note: null } }))
      .toEqual({ mode: MODE_NONE, verifierId: "", points: 4, note: "" });
    expect(earnedAs({ mode: MODE_NONE, row: {} }).points).toBe(0);
  });
});

describe("remembering the verifier choice", () => {
  const row = { member_id: "ana", verifier_mode: "person", verifier_id: "ben", updated_at: stamp };

  it("adds the first and changes it after that, for that member only", () => {
    expect(savePrefs(row, false)).toEqual({
      sql: `INSERT INTO ${T}prefs (member_id, verifier_mode, verifier_id, updated_at) VALUES (?, ?, ?, ?)`,
      params: ["ana", "person", "ben", stamp],
    });
    expect(savePrefs(row, true)).toEqual({
      sql: `UPDATE ${T}prefs SET verifier_mode = ?, verifier_id = ?, updated_at = ? WHERE member_id = ?`,
      params: ["person", "ben", stamp, "ana"],
    });
  });
});

describe("deciding and withdrawing", () => {
  it("decides a claim only while it is pending, and fails if it no longer is", () => {
    expect(decideDirectBatch({ id: "c1", status: "approved", granted: 8, stamp })).toEqual([{
      sql: `UPDATE ${T}direct_claims SET status = ?, points_granted = ?, decided_at = ? WHERE id = ? AND status = 'pending'`,
      params: ["approved", 8, stamp, "c1"], requireChanges: true,
    }]);
  });

  it("withdraws a claim only while it is pending, and fails if it no longer is", () => {
    expect(withdrawDirectBatch("c1")).toEqual([{
      sql: `DELETE FROM ${T}direct_claims WHERE id = ? AND status = 'pending'`, params: ["c1"], requireChanges: true,
    }]);
  });

  it("records an open claim's decision with the claimant it pays", () => {
    expect(insertDecision({ id: "d1", claim_id: "o1", member_id: "ana", decided_by: "cy", status: "denied", points_granted: 0, decided_at: stamp })).toEqual({
      sql: `INSERT INTO ${T}open_decisions (id, claim_id, member_id, decided_by, status, points_granted, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: ["d1", "o1", "ana", "cy", "denied", 0, stamp],
    });
  });
});

describe("goals", () => {
  it("stores a new goal", () => {
    expect(insertGoal({ id: "g1", member_id: "ana", name: "Shoes", note: "Grey", cost_points: 60, visibility: "private", attained_at: null, created_at: stamp })).toEqual({
      sql: `INSERT INTO ${T}goals (id, member_id, name, note, cost_points, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: ["g1", "ana", "Shoes", "Grey", 60, "private", stamp],
    });
  });

  it("changes only the goal named", () => {
    expect(updateGoal("g1", { name: "Shoes", note: "", cost_points: 40, visibility: "everyone", attained_at: stamp })).toEqual({
      sql: `UPDATE ${T}goals SET name = ?, note = ?, cost_points = ?, visibility = ?, attained_at = ? WHERE id = ?`,
      params: ["Shoes", "", 40, "everyone", stamp, "g1"],
    });
  });

  it("marks a goal reached in the same batch as the points that reach it, and not before", () => {
    const row = { id: "a1", goal_id: "g1", member_id: "ana", points: 20, created_at: stamp };
    const put = { sql: `INSERT INTO ${T}allocations (id, goal_id, member_id, points, created_at) VALUES (?, ?, ?, ?, ?)`, params: ["a1", "g1", "ana", 20, stamp] };
    expect(allocateBatch(row, false)).toEqual([put]);
    expect(allocateBatch(row, true)).toEqual([put, { sql: `UPDATE ${T}goals SET attained_at = ? WHERE id = ?`, params: [stamp, "g1"] }]);
  });

  it("takes every point back and reopens the goal together, or neither when the goal is gone", () => {
    expect(takeBackBatch("g1")).toEqual([
      { sql: `DELETE FROM ${T}allocations WHERE goal_id = ?`, params: ["g1"] },
      { sql: `UPDATE ${T}goals SET attained_at = ? WHERE id = ?`, params: [null, "g1"], requireChanges: true },
    ]);
  });
});
