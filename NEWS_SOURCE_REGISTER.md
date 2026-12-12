# News Source Register

## Integrated Sources

| Source | Feed | Reliability | Cost | Usage terms and status |
|---|---|---|---|---|
| Reserve Bank of India | `https://rbi.org.in/pressreleases_rss.xml` | Official RBI press releases | Free; no credentials | Integrated; regulator statements, not market commentary |
| Economic Times | `https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms` | Publisher RSS; verify links and claims | Public feed; no credentials | Integrated; show attributed headlines and links only; usage/redistribution terms still require deployment review |
| Moneycontrol | `https://www.moneycontrol.com/rss/marketreports.xml` | Publisher RSS; verify links and claims | Public feed; no credentials | Integrated; may have no items inside the freshness window; show attributed headlines and links only |
| Mint | `https://www.livemint.com/rss/markets` | Publisher RSS; verify links and claims | Free; no credentials | Integrated for personal, non-commercial use only; [the publisher's RSS directory](https://www.livemint.com/rss) limits use to personal, non-commercial newsreaders. Obtain permission or disable this feed before commercial use. Its descriptions are not sent to the LLM. |

Reuters RSS was not integrated because the verified endpoint currently rejects anonymous access. AMFI, SEBI, NSE, BSE, and Business Standard feeds are not integrated until an official endpoint and permissions are verified. The Financial Express candidate endpoint returned HTTP 410 and was not integrated. Mint can be disabled with `MARKET_NEWS_DISABLE_MINT=true`.

## RBI and Moneycontrol validation investigation

The reported zero-validation counts were caused by the shared seven-day publication-age filter, not failed publisher attribution:

- The RBI RSS items observed on 2026-12-13 were dated through 2026-11-23. RBI's RSS `pubDate` omits a timezone; it is now parsed as India Standard Time rather than relying on the backend host timezone. These items pass the common article/source checks but are excluded as `published-too-old`.
- The four Moneycontrol market-report items observed on 2026-12-13 were dated 2024-04-23. They pass URL/date/source checks but are excluded as `published-too-old`.
- Publisher links are canonicalized to plain HTTPS URLs. RBI feed HTTP links are normalized to HTTPS for the RBI provider only; other providers continue to require HTTPS. Canonicalization removes fragments and known tracking parameters while preserving article-identifying query parameters. Validation rejects credentials, unexpected ports, untrusted hosts, and presentation markup.
- The provider diagnostics now distinguish normalization, validation rejection reasons, valid-but-stale exclusions, fresh eligible articles, and valid-but-irrelevant articles. A content-age exclusion is not reported as an invalid article.
- Fresh official RBI policy/regulatory items are eligible under the same article-quality and seven-day freshness requirements as other feeds. Only the RBI provider's legitimate HTTP-to-HTTPS normalization is source-specific; URL host, date, and source validation remain otherwise unchanged.

## Freshness

- Articles up to 24 hours receive the highest freshness weight.
- Articles up to seven days are eligible. Market News display ranking uses classified-topic relevance, source credibility, freshness, event significance, and title quality. Final selection also applies topic/theme and publisher diversity penalties so a repeated topic or source does not crowd out equally relevant alternatives. There is no per-publisher quota.
- Older items are excluded.
- RSS publication time and fetch time are separate fields.
- News is delay-prone and must not be described as real-time.
- Public RSS access is not an open redistribution license. The UI displays attributed headlines with links; RSS summaries are not sent to the LLM or shown in the UI. Only sanitized, validated high-confidence macro headlines may enter model context. Review publisher terms before public or commercial distribution.
- Exact and near-duplicate headlines are grouped before ranking. Topic diversity prevents repeated themes from dominating the result, and publisher diversity prevents repeated sources from crowding out alternatives; neither is a hard quota.
- Deterministic internal relevance/quality ranking and a concise `selectionReason` explain why each displayed article was selected. Numeric ranking scores are not exposed to users.
- Ranking values are priority heuristics, not probabilities. Significant RBI/SEBI/liquidity/inflation/rates/debt/mutual-fund topics receive the highest relevance score, high-relevance topics receive the next tier, and broad equity coverage receives a lower tier. Investor/analyst opinions, commodity commentary, stock/return rankings, listicles, top-stocks content, and technical analysis receive weak ranking. Topic and publisher diversity penalties then balance the final set. Freshness, source type/confidence, event significance, and title quality contribute to the quality score. These values are not exposed to users.
- Market News display ranking is separate from AI insight eligibility. A news article can be displayed for informational diversity without qualifying as evidence for a macro insight card.
- Scheme categories inferred from fund names are not verified exposure; with the current data, market news is general context, not a direct portfolio link.
- Source confidence describes attribution to a validated feed/domain. It does not independently fact-check an article. Portfolio-impact confidence remains low without verified fund holdings.
- Articles are classified as analyst targets, company guidance, forecasts, reported results, historical performance, or market movement. Analyst targets and implied upside are estimates, not realized or expected portfolio returns.
- Provider health separates reachability, fetch success, articles returned, normalized, validated, fresh-eligible, relevant, valid-but-irrelevant, validation rejection reasons, and freshness exclusion reasons. A successful response with no usable current articles is not reported as successful article ingestion.
- A complete provider failure retains last-known-good news with a stale flag and fetch/attempt timestamps.

## Environment

No credentials are required for integrated feeds.

Optional:

- `MARKET_NEWS_REFRESH_MS` - cache lifetime in milliseconds; default 2700000
- `MARKET_NEWS_REQUEST_TIMEOUT_MS` - provider timeout; default 5000
- `MARKET_NEWS_DUPLICATE_SIMILARITY_THRESHOLD` - near-duplicate title threshold; default 0.86
- `MARKET_NEWS_STALE_AFTER_HOURS` - news cache staleness threshold; default 6
- `MARKET_NEWS_DISABLE_MINT` - disable the personal/non-commercial Mint RSS feed; default false
- `MARKET_CONTEXT_REFRESH_MS` - index cache lifetime; default 900000
- `MARKET_CONTEXT_REQUEST_TIMEOUT_MS` - index request timeout; default 2500
- `MARKET_HOLIDAYS` - comma-separated Indian market holidays in `YYYY-MM-DD` form; no automatic holiday calendar is configured
- `PORTFOLIO_DATA_STALE_AFTER_BUSINESS_DAYS` - NAV business-day lag tolerated before stale; default 2
