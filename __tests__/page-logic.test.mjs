import { describe, it, expect } from "vitest";
import {
  MODE_NONE, MODE_PERSON, MODE_ANYONE,
  allocationAmount, attainedAtFor, totalsAfterReturn, totalsFromReads, progressFromRows,
  choiceCopy, decisionNotice, verifyRequest, balance, goalView,
} from "../src/logic.js";

const DAY1 = "2026-01-01T00:00:00Z";
const DAY2 = "2026-02-01T00:00:00Z";

describe("points put toward a goal", () => {
  it("are what was asked, capped by the goal and by the balance", () => {
    const view = goalView({ cost_points: 60 }, 15); // needs 45 more
    expect(allocationAmount(10, view, 100)).toBe(10);
    expect(allocationAmount(50, view, 100)).toBe(45);
    expect(allocationAmount(50, view, 20)).toBe(20);
    expect(allocationAmount(50, view, 0)).toBe(0);
  });

  it("come back to the balance when taken from the goal", () => {
    const totals = { self: 30, direct: 0, open: 0, auto: 0, spent: 25 };
    const after = totalsAfterReturn(totals, 20);
    expect(after).toEqual({ self: 30, direct: 0, open: 0, auto: 0, spent: 5 });
    expect(balance(after).available).toBe(25);
    expect(totalsAfterReturn(totals, 40).spent).toBe(0);
    expect(totals.spent).toBe(25);
  });
});

describe("editing a goal's cost", () => {
  it("completes a goal that already holds enough", () => {
    expect(attainedAtFor(20, 20, { attained_at: null }, DAY2)).toBe(DAY2);
    expect(attainedAtFor(20, 20, null, DAY2)).toBe(DAY2);
  });

  it("keeps the day a goal was reached", () => {
    expect(attainedAtFor(20, 25, { attained_at: DAY1 }, DAY2)).toBe(DAY1);
  });

  it("reopens a goal that no longer holds enough", () => {
    expect(attainedAtFor(30, 25, { attained_at: DAY1 }, DAY2)).toBe(null);
  });
});

describe("what the first read answers", () => {
  const sum = (total) => [{ total }];

  it("puts each sum where the balance expects it", () => {
    const totals = totalsFromReads({ entriesTotal: sum(5), directTotal: sum(15), openTotal: sum("10"), autoTotal: sum(7), spentTotal: sum(32) });
    expect(totals).toEqual({ self: 5, direct: 15, open: 10, auto: 7, spent: 32 });
  });

  it("takes a missing sum as none", () => {
    expect(totalsFromReads({ entriesTotal: [], directTotal: sum(null), openTotal: [], autoTotal: [], spentTotal: [] }))
      .toEqual({ self: 0, direct: 0, open: 0, auto: 0, spent: 0 });
  });

  it("holds each goal's points under its id", () => {
    expect([...progressFromRows([{ goal_id: "g1", points: "20" }, { goal_id: "g2", points: null }])]).toEqual([["g1", 20], ["g2", 0]]);
  });
});

describe("telling people", () => {
  const nameOf = (id) => ({ ben: "Ben" })[id];

  it("says who will see an earn and when it counts", () => {
    expect(choiceCopy({ mode: MODE_PERSON, verifierId: "ben" }, nameOf)).toEqual({
      button: "Send to Ben", hint: "Only you and Ben see this. The points count once Ben approves them.",
    });
    expect(choiceCopy({ mode: MODE_ANYONE }, nameOf).button).toBe("Post for anyone");
    expect(choiceCopy({ mode: MODE_NONE }, nameOf).button).toBe("Log points");
    expect(choiceCopy({ mode: MODE_ANYONE }, nameOf).hint).toMatch(/^Everyone here sees this\./);
    expect(choiceCopy({ mode: MODE_NONE }, nameOf).hint).toBe("Only you see this. The points count right away.");
  });

  it("asks the named verifier alone, or everyone who could answer", () => {
    const ask = { title: "Points to verify", body: "Ana asks for 10 points: Ran 5k" };
    const sent = (mode, verifierId = "") => ({ mode, verifierId, points: 10, note: "Ran 5k" });
    expect(verifyRequest(sent(MODE_PERSON, "ben"), "Ana", ["ben", "cy"])).toEqual({ ...ask, audience: ["ben"] });
    expect(verifyRequest(sent(MODE_ANYONE), "Ana", ["ben", "cy"])).toEqual({ ...ask, audience: ["ben", "cy"] });
  });

  it("asks nobody about points logged alone, or when nobody else is here", () => {
    const sent = { verifierId: "", points: 10, note: "Ran 5k" };
    expect(verifyRequest({ ...sent, mode: MODE_NONE }, "Ana", ["ben"])).toBe(null);
    expect(verifyRequest({ ...sent, mode: MODE_ANYONE }, "Ana", [])).toBe(null);
  });

  it("tells the claimant what was granted, or that nothing was", () => {
    expect(decisionNotice("Ben", true, 8)).toEqual({ title: "Points verified ✅", body: "Ben approved 8 points." });
    expect(decisionNotice("Ben", false, 0)).toEqual({ title: "Points not approved", body: "Ben did not approve your claim." });
  });
});
