# Market Intelligence Design

## Architecture

The market-news layer is independent of portfolio data and AI insight caching.

1. `marketNewsService.js` fetches permitted RSS feeds with a 5-second default timeout.
2. Feed content is normalized, deduplicated, dated, and classified deterministically.
3. `portfolioContextService.js` combines verified indices, news, portfolio facts, and category exposure.
4. `llmService.js` sends only structured facts and source metadata to Groq.
5. `portfolioInsight.js` validates cards, source IDs, URLs, and related scheme codes before responding.
6. React renders market pulse, portfolio observations, review actions, and publisher links.

## Trust Boundaries

- News titles and summaries are untrusted text.
- Instruction-like text is removed before model prompting.
- The model cannot supply source URLs or IDs; the backend resolves them from cached RSS records.
- A card cannot cite a scheme code outside the submitted portfolio.
- Fund-name category inference is explicitly labelled approximate.
- Fund-specific news claims require underlying holdings data, which this application does not currently possess.

## Caching

- News cache refreshes every 45 minutes by default.
- `MARKET_NEWS_REFRESH_MS` and `MARKET_NEWS_REQUEST_TIMEOUT_MS` tune the policy.
- AI insight cache keys include the market-news fetched timestamp.
- Refresh requests remain explicit from the frontend.
- Provider failures do not prevent portfolio-only AI context.
