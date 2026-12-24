// The statements the app writes with, and the reads that find a write whose
// answer was lost. Pure: each returns { sql, params } (or a list of them for
// one batch), so what reaches the database can be tested without the page.

import { MODE_NONE, MODE_PERSON, MODE_ANYONE } from "./logic.js";

// ── Earning ──────────────────────────────────────────────────────────────────

/** One earn, in the table its verifier choice sends it to. */
export function insertEarned({ id, memberId, choice, note, points, stamp }) {
  if (choice.mode === MODE_PERSON) {
    return {
      sql: "INSERT INTO app_earn_it__direct_claims (id, member_id, verifier_id, note, points_requested, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      params: [id, memberId, choice.verifierId, note, points, stamp],
    };
  }
  if (choice.mode === MODE_ANYONE) {
    return {
      sql: "INSERT INTO app_earn_it__open_claims (id, member_id, note, points_requested, visibility, created_at) VALUES (?, ?, ?, ?, 'everyone', ?)",
      params: [id, memberId, note, points, stamp],
    };
  }
  return {
    sql: "INSERT INTO app_earn_it__entries (id, member_id, points, note, created_at) VALUES (?, ?, ?, ?, ?)",
    params: [id, memberId, points, note, stamp],
  };
}

/** The row insertEarned stores, as the page then holds it. */
export function earnedRow({ id, memberId, choice, note, points, stamp }) {
  // status is left to its default: only the verifier may write it.
  if (choice.mode === MODE_PERSON) return { id, member_id: memberId, verifier_id: choice.verifierId, note, points_requested: points, status: "pending", points_granted: null, decided_at: null, created_at: stamp };
  if (choice.mode === MODE_ANYONE) return { id, member_id: memberId, note, points_requested: points, visibility: "everyone", created_at: stamp };
  return { id, member_id: memberId, points, note, created_at: stamp };
}

/** Looks a pinned id up in all three tables an earn can be stored in. */
export function findEarnedBatch(id) {
  return [
    { sql: "SELECT id, member_id, verifier_id, note, points_requested, status, points_granted, decided_at, created_at FROM app_earn_it__direct_claims WHERE id = ?", params: [id] },
    { sql: "SELECT id, member_id, note, points_requested, visibility, created_at FROM app_earn_it__open_claims WHERE id = ?", params: [id] },
    { sql: "SELECT id, member_id, points, note, created_at FROM app_earn_it__entries WHERE id = ?", params: [id] },
  ];
}

/** findEarnedBatch's answer as `{ mode, row }`, or null when no table has it. */
export function foundEarned([direct, open, entry]) {
  if (direct?.rows?.[0]) return { mode: MODE_PERSON, row: direct.rows[0] };
  if (open?.rows?.[0]) return { mode: MODE_ANYONE, row: open.rows[0] };
  if (entry?.rows?.[0]) return { mode: MODE_NONE, row: entry.rows[0] };
  return null;
}

/** What an earn found that way asked for, whichever table holds it. */
export function earnedAs({ mode, row }) {
  return { mode, verifierId: row.verifier_id ?? "", points: Number(row.points_requested ?? row.points) || 0, note: row.note ?? "" };
}

export function savePrefs(row, exists) {
  return exists
    ? { sql: "UPDATE app_earn_it__prefs SET verifier_mode = ?, verifier_id = ?, updated_at = ? WHERE member_id = ?", params: [row.verifier_mode, row.verifier_id, row.updated_at, row.member_id] }
    : { sql: "INSERT INTO app_earn_it__prefs (member_id, verifier_mode, verifier_id, updated_at) VALUES (?, ?, ?, ?)", params: [row.member_id, row.verifier_mode, row.verifier_id, row.updated_at] };
}

// ── Deciding ─────────────────────────────────────────────────────────────────

/** requireChanges: a claim withdrawn a moment ago must not read as decided. */
export function decideDirectBatch({ id, status, granted, stamp }) {
  return [{
    sql: "UPDATE app_earn_it__direct_claims SET status = ?, points_granted = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
    params: [status, granted, stamp, id], requireChanges: true,
  }];
}

/** UNIQUE (claim_id): if someone else decided first, this is refused. */
export function insertDecision(row) {
  return {
    sql: "INSERT INTO app_earn_it__open_decisions (id, claim_id, member_id, decided_by, status, points_granted, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    params: [row.id, row.claim_id, row.member_id, row.decided_by, row.status, row.points_granted, row.decided_at],
  };
}

/** requireChanges: a claim decided a moment ago must not read as withdrawn. */
export function withdrawDirectBatch(id) {
  return [{ sql: "DELETE FROM app_earn_it__direct_claims WHERE id = ? AND status = 'pending'", params: [id], requireChanges: true }];
}

// ── Goals ────────────────────────────────────────────────────────────────────

export function insertGoal(row) {
  return {
    sql: "INSERT INTO app_earn_it__goals (id, member_id, name, note, cost_points, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    params: [row.id, row.member_id, row.name, row.note, row.cost_points, row.visibility, row.created_at],
  };
}

export function updateGoal(id, patch) {
  return {
    sql: "UPDATE app_earn_it__goals SET name = ?, note = ?, cost_points = ?, visibility = ?, attained_at = ? WHERE id = ?",
    params: [patch.name, patch.note, patch.cost_points, patch.visibility, patch.attained_at, id],
  };
}

/** Puts points toward a goal, marking it reached in the same batch when they complete it. */
export function allocateBatch(row, reached) {
  const statements = [{ sql: "INSERT INTO app_earn_it__allocations (id, goal_id, member_id, points, created_at) VALUES (?, ?, ?, ?, ?)", params: [row.id, row.goal_id, row.member_id, row.points, row.created_at] }];
  if (reached) statements.push({ sql: "UPDATE app_earn_it__goals SET attained_at = ? WHERE id = ?", params: [row.created_at, row.goal_id] });
  return statements;
}

/**
 * requireChanges: a goal that is gone (or that this member may no longer
 * change) rolls the batch back as a 409 instead of reading as taken back.
 */
export function takeBackBatch(goalId) {
  return [
    { sql: "DELETE FROM app_earn_it__allocations WHERE goal_id = ?", params: [goalId] },
    { sql: "UPDATE app_earn_it__goals SET attained_at = ? WHERE id = ?", params: [null, goalId], requireChanges: true },
  ];
}
