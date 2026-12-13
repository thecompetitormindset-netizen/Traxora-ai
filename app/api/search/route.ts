/** Only the fields read from a Yahoo search hit. */
type YahooQuote = {
  symbol?: string; quoteType?: string; longname?: string; shortname?: string;
  exchDisp?: string; exchange?: string; typeDisp?: string; sector?: string;
};

// Finding a company by name or ticker.
//
// An empty list and a failed lookup are different facts, and this route used
// to answer both with []. A caller handed [] shows "no such company" — which
// is a statement about the world — when what actually happened is that we
// could not ask. So a failure now says so, and callers can tell the two
// apart.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q")?.trim() || "";

  if (!query) return Response.json([]);

  try {
    const url =
      `https://query1.finance.yahoo.com/v1/finance/search` +
      `?q=${encodeURIComponent(query)}&lang=en-US&region=US&quotesCount=10&newsCount=0`;

    const res = await fetch(url, {
      cache: "no-store",
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) {
      return Response.json(
        { error: "lookup_failed", detail: `The company list answered HTTP ${res.status}.` },
        { status: 503 },
      );
    }

    const data = await res.json();
    const quotes: YahooQuote[] = data?.quotes ?? [];

    const formatted = quotes
      .filter((q) => q.symbol && q.quoteType)
      .map((q) => ({
        code:     q.symbol as string,
        name:     (q.longname ?? q.shortname ?? q.symbol) as string,
        exchange: (q.exchDisp ?? q.exchange ?? "") as string,
        country:  "US",
        currency: "USD",
        type:     (q.typeDisp ?? q.quoteType ?? "") as string,
        symbol:   q.symbol as string,
        sector:   (q.sector ?? "") as string,
      }));

    return Response.json(formatted);
  } catch (e) {
    const why = (e as Error).name === "TimeoutError"
      ? "The company list did not answer in time."
      : `The company list could not be reached: ${(e as Error).message}`;
    return Response.json({ error: "lookup_failed", detail: why }, { status: 503 });
  }
}
