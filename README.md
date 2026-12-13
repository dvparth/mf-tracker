# MF Tracker

Full-stack mutual fund portfolio tracker with a React frontend and an Express/MongoDB backend.

The app lets authenticated users manage mutual fund holdings by scheme code, fetch NAV history, calculate portfolio value and profit/loss, and generate structured AI portfolio observations with validated Market News context.

## Structure

- `frontend/` - Vite/React app with MUI
- `backend/` - Express API with Mongoose models and Google OAuth

## Prerequisites

- Node.js 20.19 or newer for the Vite frontend
- npm
- MongoDB connection string
- Google OAuth client credentials

## Backend Setup

```powershell
cd backend
copy .env.example .env
npm install
npm run dev
```

Required backend environment:

- `MONGO_URI`
- `JWT_SECRET`
- `JWT_ISSUER`
- `JWT_AUDIENCE`
- `JWT_CSRF_AUDIENCE`
- `FRONTEND_URL`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `AI_PLATFORM_BASE_URL`
- `AI_PLATFORM_API_KEY`

Optional backend environment:

- `PORT` - HTTP port; defaults to 5000
- `NODE_ENV` - set to `production` for production security behavior
- `GOOGLE_CALLBACK`
- `RAPIDAPI_KEY`
- `RAPIDAPI_HOST`
- `AI_PLATFORM_NETWORK_TIMEOUT_MS` - AI Platform network timeout in milliseconds; defaults to 30000
- `MARKET_NEWS_REFRESH_MS` - market-news cache lifetime in milliseconds; defaults to 2700000 (45 minutes)
- `MARKET_NEWS_REQUEST_TIMEOUT_MS` - individual market-news provider timeout; defaults to 5000
- `MARKET_NEWS_DUPLICATE_SIMILARITY_THRESHOLD` - near-duplicate headline similarity threshold; defaults to 0.86
- `MARKET_NEWS_STALE_AFTER_HOURS` - news-cache staleness threshold in hours; defaults to 6
- `MARKET_NEWS_DISABLE_MINT` - set to `true` to disable the personal/non-commercial Mint feed; defaults to false
- `MARKET_CONTEXT_REFRESH_MS` - market-index cache lifetime in milliseconds; defaults to 900000 (15 minutes)
- `MARKET_CONTEXT_REQUEST_TIMEOUT_MS` - market-index request timeout; defaults to 2500
- `MARKET_HOLIDAYS` - comma-separated Indian market holidays in `YYYY-MM-DD` format
- `PORTFOLIO_DATA_STALE_AFTER_BUSINESS_DAYS` - tolerated NAV valuation lag in business days; defaults to 2

## Frontend Setup

```powershell
cd frontend
copy .env.example .env
npm install
npm start
```

Required frontend environment:

- `VITE_BACKEND_URL`

## Scripts

From `frontend/`:

```powershell
npm start
npm run build
npm run test:ci
```

From `backend/`:

```powershell
npm start
npm run dev
npm test
```

## API Overview

- `/auth` - Google OAuth, logout, current user
- `/user/holdings` - authenticated holdings CRUD
- `/schemes` - DB-backed scheme metadata
- `/api/mf` - mutual fund NAV lookup
- `/api/portfolioInsight` - structured AI portfolio insight cards and validated Market News through the standalone AI Platform

The backend owns provider selection for `/api/mf`. It compares normalized latest dates from mfapi and optional RapidAPI data, preserves mfapi history, and uses the newer valid latest entry. Frontend consumers do not choose a provider.

Market News is ranked for informational diversity. The result balances regulatory, market, macro-commentary, analysis, and asset-class topics while preserving publisher diversity and deduplication. AI insight cards remain a separate, stricter evidence path: weak macro evidence is rejected and zero-card outcomes are valid.

API article fields are serialized as plain text. `sourceUrl` and `sources[].sourceUrl` are canonical HTTPS URLs with no HTML or presentation markup.

## Deployment Notes

Frontend and backend can deploy independently from this monorepo. The standalone AI Execution Platform is deployed separately:

- Netlify frontend base directory: `frontend`
- Render backend root directory: `backend`
- Standalone AI Platform: managed in its own repository and deployment

Set each service's environment variables in the hosting provider. Do not commit `.env` files.

Production security defaults:

- Render backend: set `NODE_ENV=production` and `FRONTEND_URL=https://mf-snapshot.netlify.app`.
- Netlify frontend: `frontend/netlify.toml` pins Node 22, disables source maps through Vite config, and defines browser security headers.
- Keep provider credentials (`RAPIDAPI_KEY`, Google secret, Mongo URI) backend-only. Groq credentials remain on the standalone AI Platform.
- Keep `AI_PLATFORM_API_KEY` backend-only. The backend sends it only to the standalone AI Platform over HTTPS.

MF Tracker owns portfolio prompts and business rules. The standalone AI Platform receives complete messages and executes them without modifying content. MF Tracker no longer has a local AI execution mode.

## Security Automation

GitHub Actions provides:

- CodeQL analysis and npm dependency audits for backend and frontend.
- Backend security regression tests.
- Dependency review for pull requests.
- Codacy SARIF scanning on main-branch pushes, pull requests, and a weekly schedule.
- Checkmarx One scanning for pull requests targeting main.

The security workflows are defined in `.github/workflows/`.
