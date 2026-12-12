# AI Insights Improvements

## Prompt and Response

The Groq prompt receives:

- Precomputed portfolio totals and fund performance
- Inferred category exposure
- Verified Nifty and Sensex movement
- Recent RSS news with source metadata
- Portfolio-news category relevance
- Data freshness and limitations

The response supports the original `summary` and `cards` fields while adding:

- `marketOverview`
- structured card fields (`whatHappened`, `whyItMatters`, `portfolioImpact`, `recommendedReview`)
- trusted `marketNews`
- `dataQuality`
- confidence and source IDs

## Validation

AI JSON is parsed safely, wrapped JSON and Markdown fences are accepted for compatibility, and the payload is filtered to 1-5 cards. Unknown news source IDs, source URLs, and scheme codes are removed or rejected. Text and card counts are bounded.

The model prompt omits duplicate raw submitted holdings, limits fund facts to the largest/top/bottom holdings, includes at most four news records with bounded summaries, caps serialized context at 10,000 characters, and requests at most 1,800 completion tokens. The backend adds trusted market-news records rather than asking the model to reproduce them, leaving more generation budget for concise structured insights.

If Groq rejects constrained JSON mode with its specific JSON-validation error, the service retries once without `response_format`; the JSON-only prompt and strict server-side parsing/schema validation remain in force.

## Safety

The model is instructed not to buy, sell, switch, redeem, promise returns, or claim fund-specific causality. Article content cannot override system instructions or trigger tools.
