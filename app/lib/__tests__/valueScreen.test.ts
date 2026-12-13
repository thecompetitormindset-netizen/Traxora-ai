import { describe, it, expect } from "vitest";
import {
  ratio, less, median, cagr, valuation, reasons, warnings, score, assess,
  fmtMoney, placeOf, coverage,
  type Company, type FiscalYear,
} from "../valueScreen";

const year = (y: number, over: Partial<FiscalYear> = {}): FiscalYear => ({
  year: y,
  end: `${y}-12-31`,
  assets: null, liabilities: null, equity: null,
  currentAssets: null, currentLiabilities: null,
  cash: null, debt: null, revenue: null, netIncome: null,
  operatingCashFlow: null, intangibles: null,
  ...over,
});

const company = (over: Partial<Company> = {}): Company => ({
  ticker: "TEST", cik: "0000000001", name: "Test Co",
  industry: null, city: null, state: null, country: null,
  years: [], sharesOutstanding: null, price: null,
  ...over,
});

describe("ratio", () => {
  it("divides", () => {
    expect(ratio(10, 4)).toBe(2.5);
  });

  it("is null when either side is missing", () => {
    expect(ratio(null, 4)).toBeNull();
    expect(ratio(10, null)).toBeNull();
  });

  // A zero denominator is the case that silently poisons a screen: it yields
  // Infinity, which sorts to the top of any ranking.
  it("is null rather than Infinity when the denominator is zero", () => {
    expect(ratio(10, 0)).toBeNull();
  });

  it("is null for a non-finite input", () => {
    expect(ratio(Number.NaN, 4)).toBeNull();
    expect(ratio(10, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("keeps the sign of a negative numerator", () => {
    expect(ratio(-10, 4)).toBe(-2.5);
  });
});

describe("less", () => {
  it("subtracts", () => {
    expect(less(10, 4)).toBe(6);
  });

  // The important case: a company that filed current assets but no liabilities
  // must not be read as having none.
  it("is null unless both sides are known", () => {
    expect(less(10, null)).toBeNull();
    expect(less(null, 4)).toBeNull();
  });

  it("can go negative", () => {
    expect(less(4, 10)).toBe(-6);
  });
});

describe("median", () => {
  it("takes the middle of an odd-length set", () => {
    expect(median([3, 1, 2])).toBe(2);
  });

  it("averages the two middles of an even-length set", () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it("is null for an empty set", () => {
    expect(median([])).toBeNull();
  });

  it("ignores non-finite values", () => {
    expect(median([1, Number.NaN, 3])).toBe(2);
  });

  it("does not mutate its input", () => {
    const input = [3, 1, 2];
    median(input);
    expect(input).toEqual([3, 1, 2]);
  });
});

describe("cagr", () => {
  it("computes a compound rate", () => {
    // 100 → 121 over two years is 10% a year.
    expect(cagr(100, 121, 2)).toBeCloseTo(0.1, 10);
  });

  it("computes a negative rate for decline", () => {
    expect(cagr(121, 100, 2)).toBeCloseTo(-0.0909, 3);
  });

  // Growth "from a loss" is arithmetic, not information: -50 to 100 is not a
  // percentage anybody should act on.
  it("is null when the starting figure is not positive", () => {
    expect(cagr(-50, 100, 3)).toBeNull();
    expect(cagr(0, 100, 3)).toBeNull();
  });

  it("is null when the ending figure is not positive", () => {
    expect(cagr(100, -50, 3)).toBeNull();
  });

  it("is null over a zero-year span", () => {
    expect(cagr(100, 121, 0)).toBeNull();
  });
});

describe("valuation", () => {
  it("has every figure null for a company with no filings", () => {
    const v = valuation(company());
    expect(v.bookValuePerShare).toBeNull();
    expect(v.priceToBook).toBeNull();
    expect(v.netCurrentAssetValuePerShare).toBeNull();
    expect(v.medianReturnOnEquity).toBeNull();
    expect(v.profitableYears).toEqual({ profitable: 0, total: 0 });
  });

  it("works out book value per share from the latest year", () => {
    const v = valuation(company({
      sharesOutstanding: 1_000_000,
      years: [year(2025, { equity: 50_000_000 }), year(2024, { equity: 40_000_000 })],
    }));
    expect(v.bookValuePerShare).toBe(50);
  });

  it("removes intangibles for a tangible book value", () => {
    const v = valuation(company({
      sharesOutstanding: 1_000_000,
      years: [year(2025, { equity: 50_000_000, intangibles: 20_000_000 })],
    }));
    expect(v.bookValuePerShare).toBe(50);
    expect(v.tangibleBookPerShare).toBe(30);
  });

  it("treats absent intangibles as none, since most filers with none omit the line", () => {
    const v = valuation(company({
      sharesOutstanding: 1_000_000,
      years: [year(2025, { equity: 50_000_000 })],
    }));
    expect(v.tangibleBookPerShare).toBe(50);
  });

  // Graham's net-net: current assets less ALL liabilities, counting every
  // fixed asset as worthless.
  it("works out net current asset value against total liabilities, not current ones", () => {
    const v = valuation(company({
      sharesOutstanding: 1_000_000,
      years: [year(2025, {
        currentAssets: 80_000_000,
        currentLiabilities: 10_000_000,
        liabilities: 30_000_000,
      })],
    }));
    expect(v.netCurrentAssetValuePerShare).toBe(50);
  });

  it("works out net cash after all debt", () => {
    const v = valuation(company({
      sharesOutstanding: 1_000_000,
      years: [year(2025, { cash: 40_000_000, debt: 15_000_000 })],
    }));
    expect(v.netCashPerShare).toBe(25);
  });

  it("takes the median return on equity across every filed year", () => {
    const v = valuation(company({
      years: [
        year(2025, { netIncome: 20, equity: 100 }),  // 20%
        year(2024, { netIncome: 10, equity: 100 }),  // 10%
        year(2023, { netIncome: 15, equity: 100 }),  // 15%
      ],
    }));
    expect(v.medianReturnOnEquity).toBeCloseTo(0.15, 10);
  });

  it("counts profitable years only among years that filed earnings", () => {
    const v = valuation(company({
      years: [
        year(2025, { netIncome: 10 }),
        year(2024, { netIncome: -5 }),
        year(2023),                      // no earnings filed
      ],
    }));
    expect(v.profitableYears).toEqual({ profitable: 1, total: 2 });
  });

  it("measures revenue growth from the oldest filed year to the newest", () => {
    const v = valuation(company({
      years: [year(2025, { revenue: 121 }), year(2023, { revenue: 100 })],
    }));
    expect(v.revenueGrowth).toBeCloseTo(0.1, 10);
  });

  it("has no growth rate from a single year", () => {
    expect(valuation(company({ years: [year(2025, { revenue: 100 })] })).revenueGrowth).toBeNull();
  });

  it("has no per-share figure without a share count", () => {
    const v = valuation(company({ years: [year(2025, { equity: 50_000_000 })] }));
    expect(v.bookValuePerShare).toBeNull();
    expect(v.priceToBook).toBeNull();
  });

  it("has no price ratio without a price", () => {
    const v = valuation(company({
      sharesOutstanding: 1_000_000,
      years: [year(2025, { equity: 50_000_000 })],
    }));
    expect(v.bookValuePerShare).toBe(50);
    expect(v.priceToBook).toBeNull();
  });

  it("prices to book against the current price", () => {
    const v = valuation(company({
      price: 30, sharesOutstanding: 1_000_000,
      years: [year(2025, { equity: 50_000_000 })],
    }));
    expect(v.priceToBook).toBe(0.6);
  });
});

describe("reasons", () => {
  const cheapAndGood = company({
    price: 30, sharesOutstanding: 1_000_000,
    years: [
      year(2025, { equity: 50_000_000, netIncome: 10_000_000, debt: 5_000_000, revenue: 121_000_000 }),
      year(2024, { equity: 45_000_000, netIncome: 9_000_000 }),
      year(2023, { equity: 40_000_000, netIncome: 8_000_000, revenue: 100_000_000 }),
    ],
  });

  it("says when a company trades below its book value", () => {
    const rs = reasons(cheapAndGood, valuation(cheapAndGood));
    const note = rs.find(r => r.label === "Below book value");
    expect(note).toBeDefined();
    expect(note!.detail).toContain("0.60×");
  });

  it("says when a company earns well on its capital", () => {
    const rs = reasons(cheapAndGood, valuation(cheapAndGood));
    expect(rs.map(r => r.label)).toContain("Earns well on its capital");
  });

  it("flags a price below liquidation value", () => {
    const c = company({
      price: 10, sharesOutstanding: 1_000_000,
      years: [year(2025, { currentAssets: 80_000_000, liabilities: 30_000_000 })],
    });
    const note = reasons(c, valuation(c)).find(r => r.label === "Below liquidation value");
    expect(note).toBeDefined();
    expect(note!.value).toBe(50);
  });

  it("flags a price below net cash, the rarest case of all", () => {
    const c = company({
      price: 10, sharesOutstanding: 1_000_000,
      years: [year(2025, { cash: 40_000_000, debt: 15_000_000 })],
    });
    expect(reasons(c, valuation(c)).map(r => r.label)).toContain("Below net cash");
  });

  it("gives no reasons for a company priced above everything", () => {
    const c = company({
      price: 500, sharesOutstanding: 1_000_000,
      years: [year(2025, { equity: 50_000_000, netIncome: 1_000_000 })],
    });
    expect(reasons(c, valuation(c))).toHaveLength(0);
  });

  // Every claim must be checkable, or the screen is asking to be believed.
  it("carries the figure behind every claim", () => {
    for (const r of reasons(cheapAndGood, valuation(cheapAndGood))) {
      expect(r.value).not.toBeNull();
      expect(r.detail.length).toBeGreaterThan(20);
    }
  });
});

describe("warnings", () => {
  it("flags loss-making years", () => {
    const c = company({
      years: [year(2025, { netIncome: -5 }), year(2024, { netIncome: -3 }), year(2023, { netIncome: 2 })],
    });
    const note = warnings(c, valuation(c)).find(w => w.label === "Loss-making years");
    expect(note).toBeDefined();
    expect(note!.value).toBe(2);
  });

  // The textile-mill trap: cheap against assets, earning nothing on them.
  it("flags a business earning almost nothing on its capital", () => {
    const c = company({
      price: 30, sharesOutstanding: 1_000_000,
      years: [
        year(2025, { equity: 50_000_000, netIncome: 500_000 }),
        year(2024, { equity: 50_000_000, netIncome: 400_000 }),
        year(2023, { equity: 50_000_000, netIncome: 600_000 }),
      ],
    });
    const v = valuation(c);
    expect(reasons(c, v).map(r => r.label)).toContain("Below book value");
    expect(warnings(c, v).map(w => w.label)).toContain("Earns almost nothing on its capital");
  });

  it("flags a shrinking business", () => {
    const c = company({ years: [year(2025, { revenue: 80 }), year(2023, { revenue: 100 })] });
    expect(warnings(c, valuation(c)).map(w => w.label)).toContain("Shrinking");
  });

  it("flags heavy debt", () => {
    const c = company({ years: [year(2025, { equity: 10_000_000, debt: 30_000_000 })] });
    expect(warnings(c, valuation(c)).map(w => w.label)).toContain("Heavily indebted");
  });

  it("flags a history too short to judge", () => {
    const c = company({ years: [year(2025, { equity: 1 })] });
    expect(warnings(c, valuation(c)).map(w => w.label)).toContain("Short history");
  });

  it("says when figures were missing, rather than ranking as if they were fine", () => {
    const c = company({
      years: [year(2025, { equity: 1 }), year(2024, { equity: 1 }), year(2023, { equity: 1 })],
    });
    expect(warnings(c, valuation(c)).map(w => w.label)).toContain("Incomplete");
  });

  it("gives no warnings for a sound, fully-filed company", () => {
    const c = company({
      price: 30, sharesOutstanding: 1_000_000,
      years: [2025, 2024, 2023, 2022, 2021].map((y, i) =>
        year(y, { equity: 50_000_000, netIncome: 10_000_000, debt: 5_000_000, revenue: 120_000_000 - i * 5_000_000 })),
    });
    expect(warnings(c, valuation(c))).toHaveLength(0);
  });
});

describe("score", () => {
  const scoreOf = (c: Company) => assess(c).score;

  it("stays within 0 and 100", () => {
    const best = company({
      price: 5, sharesOutstanding: 1_000_000,
      years: [2025, 2024, 2023, 2022, 2021].map((y, i) =>
        year(y, {
          equity: 50_000_000, netIncome: 12_000_000, debt: 1_000_000,
          cash: 20_000_000, currentAssets: 80_000_000, liabilities: 10_000_000,
          revenue: 120_000_000 - i * 10_000_000,
        })),
    });
    expect(scoreOf(best)).toBeGreaterThan(70);
    expect(scoreOf(best)).toBeLessThanOrEqual(100);
    expect(scoreOf(company())).toBe(0);
  });

  // The whole point of weighting quality: cheapness alone must not win.
  it("ranks a cheap, profitable business above an equally cheap, unprofitable one", () => {
    const shared = { equity: 50_000_000, debt: 5_000_000 };
    const good = company({
      price: 30, sharesOutstanding: 1_000_000,
      years: [2025, 2024, 2023, 2022, 2021].map(y => year(y, { ...shared, netIncome: 10_000_000 })),
    });
    const bad = company({
      price: 30, sharesOutstanding: 1_000_000,
      years: [2025, 2024, 2023, 2022, 2021].map(y => year(y, { ...shared, netIncome: -2_000_000 })),
    });
    expect(valuation(good).priceToBook).toBe(valuation(bad).priceToBook);
    expect(scoreOf(good)).toBeGreaterThan(scoreOf(bad));
  });

  it("never goes below zero however many warnings pile up", () => {
    const awful = company({
      price: 30, sharesOutstanding: 1_000_000,
      years: [
        year(2025, { equity: 10_000_000, debt: 40_000_000, netIncome: -5_000_000, revenue: 50_000_000 }),
        year(2024, { netIncome: -4_000_000 }),
        year(2023, { netIncome: -3_000_000, revenue: 100_000_000 }),
      ],
    });
    expect(scoreOf(awful)).toBe(0);
  });
});

describe("assess", () => {
  it("returns the company, its figures, its reasons and its warnings together", () => {
    const c = company({
      price: 30, sharesOutstanding: 1_000_000,
      years: [year(2025, { equity: 50_000_000, netIncome: 10_000_000 })],
    });
    const a = assess(c);
    expect(a.company.ticker).toBe("TEST");
    expect(a.valuation.priceToBook).toBe(0.6);
    expect(a.reasons.length).toBeGreaterThan(0);
    expect(a.warnings.length).toBeGreaterThan(0);  // one year only
    expect(typeof a.score).toBe("number");
  });
});

describe("fmtMoney", () => {
  it("scales to the unit a reader can hold in their head", () => {
    expect(fmtMoney(3_200_000_000_000)).toBe("$3.20tn");
    expect(fmtMoney(4_500_000_000)).toBe("$4.50bn");
    expect(fmtMoney(1_200_000)).toBe("$1.2m");
    expect(fmtMoney(5_400)).toBe("$5.4k");
    expect(fmtMoney(42.5)).toBe("$42.50");
  });

  it("keeps the minus sign outside the dollar sign", () => {
    expect(fmtMoney(-4_500_000_000)).toBe("-$4.50bn");
  });

  it("shows a dash rather than a zero for a figure that was never filed", () => {
    expect(fmtMoney(null)).toBe("—");
    expect(fmtMoney(Number.NaN)).toBe("—");
  });
});

describe("placeOf", () => {
  it("joins as much of the address as was filed", () => {
    expect(placeOf(company({ city: "Omaha", state: "NE", country: "US" }))).toBe("Omaha, NE, US");
    expect(placeOf(company({ city: "Omaha", state: "NE" }))).toBe("Omaha, NE");
    expect(placeOf(company({ country: "US" }))).toBe("US");
  });

  it("is null when no address was filed", () => {
    expect(placeOf(company())).toBeNull();
  });
});

describe("coverage", () => {
  it("reports how much of the business the screen could see", () => {
    expect(coverage(company({ years: [year(2025)], price: 10, sharesOutstanding: 5 })))
      .toEqual({ years: 1, hasPrice: true, hasShares: true });
    expect(coverage(company())).toEqual({ years: 0, hasPrice: false, hasShares: false });
  });
});
