# AI Insights Implementation Review

## What is implemented

- Independent, bounded RSS ingestion for RBI, The Economic Times, Moneycontrol, and Mint.
- Published-time filtering, deterministic topic/sentiment tags, near-duplicate grouping, corroborating-source links, topic/theme diversity, and publisher diversity without quotas.
- Separate news-fetch, market-index, portfolio-NAV, and insight-generation timestamps.
- Independent news and index caches, bounded request timeouts, last-known-good fallback on complete provider outages, and source-status metadata.
- Server-computed Market News display ranking and deterministic internal ranking factors. Display ranking is separate from AI insight evidence: only cited, approved macro developments can produce conditional insight cards, while weak news can remain visible for informational diversity.
- Trusted evidence IDs and URLs are resolved by the backend. The LLM cannot set relevance scores, market timestamps, sentiment, or trusted article links. API `sourceUrl` and `sources[].sourceUrl` values are canonical plain HTTPS URLs, and article titles/labels are HTML-free.
- Market mood and pulse headline are based on latest available daily Nifty 50/Sensex observations; they are not live data or matched-period benchmarks.
- UI shows observation and fetch timestamps separately, source/portfolio-impact confidence separately, diagnostics counts, limitations, and publisher links.
- Benchmark comparisons are blocked and return “Benchmark comparison is currently unavailable” because matched-period returns are not available.
- Risk and concentration cards are server-gated: single-day movement cannot become volatility/drawdown, and only the documented 45% high single-fund allocation threshold can produce a caution.
- Analyst targets and implied upside are identified as estimates, never realized or expected portfolio returns.
- News provider reachability, fetch success, and article return/normalization/validation/relevance counts are independent fields; zero-article fetches are explicitly recorded.
- Duplicate insight cards are removed; the model is asked for only supported observations, with a neutral calculated-value fallback.

## Data availability and constraints

| Data | Current status | Product behavior |
|---|---|---|
| Portfolio NAV/value and scheme identifiers | Submitted by the signed-in portfolio view | Current value versus recorded principal and largest-fund allocation are calculated; holding period is unknown and no annualized return is available |
| Fund category | Inferred from scheme names | Labelled approximate; never presented as a verified fund classification |
| Nifty 50 and Sensex daily observations | Yahoo Finance chart endpoint | Latest available daily observations, not live; not comparable benchmark returns |
| Publisher/regulator news | Public RSS headlines and brief descriptions | Attributed headlines and links are shown; only trusted, high-confidence macro headlines can enter the LLM context, while RSS summaries stay out |
| Underlying fund portfolios and disclosure dates | Not present in the repository's data model or configured data sources | Company/sector holdings, overlap, direct issuer exposure, and disclosure freshness are not claimed |
| Matched-period portfolio and benchmark return history | Not implemented | API always reports “Benchmark comparison is currently unavailable”; no outperformance inference |

Source confidence describes the publisher, not the independent truth of article claims. Portfolio-impact confidence is separate and remains low for macro news because verified issuer-level holdings are unavailable. Market-news cards cannot receive related scheme IDs.

Concentration means the largest mutual-fund allocation divided by total current portfolio value. The documented thresholds are moderate at 30% and high at 45%; only a high single-fund allocation creates a caution. It does not measure underlying stock, sector, or overlap concentration. Historical volatility and drawdown are unavailable because there is no sufficient return series.

## Sources and rights

The integrated feeds and their use constraints are recorded in [NEWS_SOURCE_REGISTER.md](./NEWS_SOURCE_REGISTER.md). Public RSS access does not imply redistribution rights; verify each publisher's terms before public/commercial deployment. Mint documents a personal, non-commercial RSS use restriction; set `MARKET_NEWS_DISABLE_MINT=true` or obtain permission before a commercial deployment. RSS summaries are excluded from the LLM prompt.

## Freshness and failure behavior

- News cache refresh: 45 minutes by default.
- Market-index cache refresh: 15 minutes by default.
- Freshness defaults: news becomes stale after 6 hours; market data is checked against expected Indian trading sessions and the 15:30 IST close; NAV is checked against a 2-business-day valuation lag. Weekend and configured holidays are excluded from session calculations.
- A complete provider refresh failure serves last-known-good data only with a stale marker and last-attempt timestamp. Partial failures are exposed as provider statuses.
- These values can be overridden with the settings in `backend/.env.example`.

## Remaining work before stronger fund-specific claims

1. Add a licensed and verifiable fund portfolio disclosure source, including the source's holdings effective date.
2. Normalize scheme/issuer identifiers and calculate security/sector exposure from those dated disclosures.
3. Add overlap calculations and category-appropriate benchmark histories before making comparative return statements.
4. Add source-specific permission and outage monitoring for any additional publisher feeds.

Until those inputs exist, the UI and API intentionally avoid direct company-to-fund attribution, stock-level exposure, overlap, and unverified sector allocation.
