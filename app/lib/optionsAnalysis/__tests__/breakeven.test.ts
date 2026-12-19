import { describe, expect, it } from "vitest";
import { analyzeDeterministic } from "../engine";
import { reviewAnalysis } from "../validate";
import { AnalysisInput } from "../schema";
import { cleanBullishInput } from "./fixtures";

function run(input: AnalysisInput) {
  AnalysisInput.parse(input);
  const out = analyzeDeterministic(input);
  return { out, review: reviewAnalysis(input, out) };
}

describe("profit target beyond breakeven", () => {
  it("aims a debit spread past a resistance level that sits short of its breakeven", () => {
    const input = cleanBullishInput();
    // 101 is the nearest resistance, but a 100-strike call spread breaks even near 102.
    input.levels.resistance = [{ price: 101, label: "Minor high" }, ...input.levels.resistance!];
    const { out, review } = run(input);
    expect(out.trade_decision).toBe("TRADE");
    expect(out.proposed_structure?.strategy).toBe("BULL_CALL_SPREAD");
    expect(out.proposed_structure?.profit_plan.target_level).toBe(108);
    expect(out.thesis).toContain("108");
    expect(out.checklist.find(c => c.item === "TARGET")).toMatchObject({ result: "PASS" });
    expect(review.status).toBe("APPROVED_CANDIDATE");
    if (review.status !== "APPROVED_CANDIDATE") return;
    expect(review.pricing.breakevens[0]).toBeLessThan(108);
  });

  it("never offers a debit structure when every target sits short of its breakeven", () => {
    const input = cleanBullishInput();
    input.levels.resistance = [{ price: 101, label: "Minor high" }];
    const { out, review } = run(input);
    const debit = ["BULL_CALL_SPREAD", "LONG_CALL"];
    if (out.trade_decision === "TRADE") {
      expect(debit).not.toContain(out.proposed_structure!.strategy);
    } else {
      expect(out.no_trade_reason?.code).toBe("G7_EXIT");
    }
    if (review.status === "APPROVED_CANDIDATE") {
      expect(debit).not.toContain(review.output.proposed_structure!.strategy);
    }
  });

  it("names the breakeven when a debit spread is the only structure left", () => {
    const input = cleanBullishInput();
    input.levels.resistance = [{ price: 101, label: "Minor high" }];
    input.expiries![0].expected_move = null; // credit spreads need the expected move
    const { out, review } = run(input);
    expect(out.trade_decision).toBe("NO_TRADE");
    expect(out.no_trade_reason?.code).toBe("G7_EXIT");
    expect(out.checklist.find(c => c.item === "TARGET")?.reason).toContain("Breakeven");
    expect(review.status).toBe("NO_TRADE");
  });

  it("rejects an output whose debit target sits short of the breakeven", () => {
    const input = cleanBullishInput();
    input.levels.resistance = [{ price: 101, label: "Minor high" }, ...input.levels.resistance!];
    const out = structuredClone(analyzeDeterministic(input));
    out.proposed_structure!.profit_plan.target_level = 101;
    const review = reviewAnalysis(input, out);
    expect(review.status).toBe("REJECTED");
    if (review.status !== "REJECTED") return;
    expect(review.errors.join(" ")).toContain("breakeven");
  });

  it("leaves a target that already clears the breakeven unchanged", () => {
    const { out } = run(cleanBullishInput());
    expect(out.proposed_structure?.profit_plan.target_level).toBe(108);
  });
});
