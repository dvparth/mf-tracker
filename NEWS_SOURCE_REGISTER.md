# News Source Register

## Integrated Sources

| Source | Feed | Reliability | Cost | Status |
|---|---|---|---|---|
| Reserve Bank of India | `https://rbi.org.in/pressreleases_rss.xml` | Official RBI press releases | Free; no credentials | Integrated |
| Economic Times | `https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms` | Publisher RSS; verify links and claims | Free; no credentials | Integrated |
| Moneycontrol | `https://www.moneycontrol.com/rss/marketreports.xml` | Publisher RSS; verify links and claims | Free; no credentials | Integrated |

Reuters RSS was not integrated because the verified endpoint currently rejects anonymous access. AMFI, SEBI, NSE, BSE, Mint, and Business Standard feeds are not integrated until an official endpoint and permissions are verified.

## Freshness

- Articles up to 24 hours receive the highest freshness weight.
- Articles up to seven days are included only when relevant.
- Older items are excluded.
- RSS publication time and fetch time are separate fields.
- News is delay-prone and must not be described as real-time.

## Environment

No credentials are required for integrated feeds.

Optional:

- `MARKET_NEWS_REFRESH_MS` - cache lifetime in milliseconds; default 2700000
- `MARKET_NEWS_REQUEST_TIMEOUT_MS` - provider timeout; default 5000
