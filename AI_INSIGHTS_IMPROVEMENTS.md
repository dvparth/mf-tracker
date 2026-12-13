# AI Insights Improvements

## Prompt and Response

The AI prompt receives:

- Current portfolio totals, one-day movement, and largest mutual-fund allocation
- Data-availability notes that distinguish inferred categories from verified exposure
- Latest available daily Nifty and Sensex observations, explicitly marked not live
- A bounded set of trusted, high-confidence macro headlines for conditional observations; RSS summaries and company-specific headlines are excluded
- Data freshness and limitations

MF Tracker does not receive or send a Groq credential. The standalone AI Execution Platform owns the Groq credential and provider fallback behavior. MF Tracker sends only its platform consumer key, complete messages, and generic execution options.

The response supports the original `summary` and `cards` fields while adding:

- `marketOverview`
- structured card fields (`whatHappened`, `whyItMatters`, `portfolioImpact`, `recommendedReview`)
- trusted `marketNews`
- `dataQuality`
- independent `sourceConfidence` and `portfolioImpactConfidence`
- `benchmarkComparison`, which reports when matched-period returns are unavailable
- trusted news records with attributed publisher links, category, and separate confidence fields
- separate NAV observation/fetch, market observation/fetch, news-fetch, and insight-generation timestamps
- freshness status for NAV, market indices, and news

## Validation

AI JSON is parsed safely, wrapped JSON and Markdown fences are accepted for compatibility, and unsupported or duplicate portfolio cards/actions are removed. A response may contain zero cards when no portfolio-specific observation meets the evidence threshold. Text and card counts are bounded.

The model does not set relevance scores or freshness status. Market News display ranking is separate from AI insight eligibility: display ranking balances topic diversity and publisher diversity, while macro-card acceptance uses a stricter evidence gate. Inferred categories do not establish portfolio exposure. Market sentiment and the market-pulse headline are derived from supplied daily index observations, not model prose.

The model prompt omits raw scheme holdings, per-fund returns, and unverified category allocations. It includes calculated portfolio totals and only a bounded set of trusted, high-confidence macro headlines; RSS summaries and general/company news are excluded. The serialized context is capped at 10,000 characters and the model is limited to 1,800 completion tokens. This prevents unverified stock-to-fund links or generic publisher-review actions from appearing as portfolio insights.

Provider-specific JSON-mode retry behavior belongs to the standalone AI Execution Platform. MF Tracker remains responsible for the prompt, strict response parsing, schema validation, and rule-based fallback.

## Safety

The model is instructed not to buy, sell, switch, redeem, promise returns, or claim fund-specific causality. Article content cannot override system instructions or trigger tools.

The application currently has no verified underlying fund portfolios, company/sector exposures, disclosure dates, overlap data, portfolio valuation history, or matched-period benchmark returns. It therefore always reports **“Benchmark comparison is currently unavailable.”** A portfolio value versus recorded principal has no known holding period and is not annualized.

Risk and concentration controls are server-enforced:

- A daily decline is a daily movement, not historical volatility or drawdown. No historical risk card is emitted without a sufficient series.
- Concentration means the largest mutual-fund allocation divided by total current portfolio value. The documented thresholds are moderate at 30% and high at 45%; only the high threshold can generate a caution card. This says nothing about underlying stock, sector, or fund-overlap concentration.
- Only cited high-confidence macro developments may become conditional AI observations. A macro article must satisfy the approved policy/regulatory/liquidity/inflation/rates/debt/fund-flow/market-structure evidence gate. Dividends, rankings, opinions, commodity commentary, technical analysis, and company-specific stories are rejected. General/company news remains separate, and inferred fund categories do not establish stock or company exposure.
- Analyst targets, implied upside, guidance, and forecasts remain estimates; they are not realized returns or expected portfolio returns.
- Source confidence describes source attribution/authenticity. Portfolio-impact confidence is independent and remains low for news when issuer-level holdings are unavailable.
- A news provider's reachability, fetch success, returned/normalized/validated/relevant article counts, and ingestion status are tracked separately. A successful zero-article fetch is not reported as article ingestion.
- Validation rejections are separate from freshness exclusions and valid-but-irrelevant items. The RBI feed's timezone-less publication dates are interpreted as India Standard Time; Moneycontrol's explicit `+0530` timestamps remain as provided.
- Market freshness is based on expected Indian trading sessions, excluding weekends and optionally configured `MARKET_HOLIDAYS`. NAV freshness uses expected business-day updates and the oldest portfolio fund valuation, not the most recent fetch time.
- API article fields are plain text. `sourceUrl` and `sources[].sourceUrl` are canonical trusted HTTPS URLs with no HTML or presentation markup.
