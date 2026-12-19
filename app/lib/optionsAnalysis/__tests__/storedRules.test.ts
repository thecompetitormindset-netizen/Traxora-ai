import { describe, expect, it } from "vitest";
import { analyzeDeterministic } from "../engine";
import { reviewAnalysis } from "../validate";
import { passesCurrentRules } from "../display";
import { cleanBullishInput } from "./fixtures";

function approvedRow() {
  const input = cleanBullishInput();
  const output = analyzeDeterministic(input);
  const review = reviewAnalysis(input, output);
  return { input, output, review_status: review.status };
}

describe("saved ideas are held to today's rules", () => {
  it("keeps an idea that still passes", () => {
    const row = approvedRow();
    expect(row.review_status).toBe("APPROVED_CANDIDATE");
    expect(passesCurrentRules(row)).toBe(true);
  });

  it("keeps an idea saved by the whole-market scan with only its own legs and five bars", () => {
    const row = approvedRow();
    const legs = new Set(row.output.proposed_structure!.legs.map(l => l.contract_id));
    row.input = { ...row.input, contracts: row.input.contracts!.filter(c => legs.has(c.contract_id)), bars: (row.input.bars ?? []).slice(-5) };
    expect(passesCurrentRules(row)).toBe(true);
  });

  it("drops an idea saved with a profit target short of its breakeven", () => {
    const row = approvedRow();
    // As saved under the older rule: nearest resistance at 101, below the ~102 breakeven.
    row.input.levels.resistance = [{ price: 101, label: "Minor high" }, ...row.input.levels.resistance!];
    row.output = structuredClone(row.output);
    row.output.proposed_structure!.profit_plan.target_level = 101;
    expect(passesCurrentRules(row)).toBe(false);
  });

  it("drops an idea whose saved output no longer parses", () => {
    const row = approvedRow();
    expect(passesCurrentRules({ ...row, output: { broken: true } as never })).toBe(false);
  });

  it("leaves rows that were never ideas alone", () => {
    const row = approvedRow();
    expect(passesCurrentRules({ ...row, review_status: "NO_TRADE", output: { broken: true } as never })).toBe(true);
  });
});
