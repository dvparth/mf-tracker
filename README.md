# MF Tracker

Full-stack mutual fund portfolio tracker with a React frontend and an Express/MongoDB backend.

The app lets authenticated users manage mutual fund holdings by scheme code, fetch NAV history, calculate portfolio value and profit/loss, and generate a short AI portfolio summary.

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

Optional backend environment:

- `GOOGLE_CALLBACK`
- `RAPIDAPI_KEY`
- `RAPIDAPI_HOST`
- `GROQ_API_KEY` - enables AI portfolio insights through the Groq API
- `GROQ_API_KEY_ALTERNATE` - optional fallback key when the primary Groq key fails
- `GROQ_MODEL` - optional Groq model ID, defaults to `openai/gpt-oss-20b`
- `MARKET_NEWS_REFRESH_MS` - market-news cache lifetime in milliseconds; defaults to 2700000 (45 minutes)
- `MARKET_NEWS_REQUEST_TIMEOUT_MS` - individual market-news provider timeout; defaults to 5000

## Frontend Setup

```powershell
cd frontend
copy .env.example .env
npm install
npm start
```

Required frontend environment:

- `VITE_BACKEND_URL`

Optional frontend environment:

- `VITE_DATA_ADAPTER`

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
- `/api/portfolioInsight` - structured AI portfolio insight cards and validated Market News through the Groq API

Market News is ranked for informational diversity. The result balances regulatory, market, macro-commentary, analysis, and asset-class topics while preserving publisher diversity and deduplication. AI insight cards remain a separate, stricter evidence path: weak macro evidence is rejected and zero-card outcomes are valid.

API article fields are serialized as plain text. `sourceUrl` and `sources[].sourceUrl` are canonical HTTPS URLs with no HTML or presentation markup.

## Deployment Notes

Frontend and backend can still deploy independently from this monorepo:

- Netlify frontend base directory: `frontend`
- Render backend root directory: `backend`

Set each service's environment variables in the hosting provider. Do not commit `.env` files.

Production security defaults:

- Render backend: set `NODE_ENV=production` and `FRONTEND_URL=https://mf-snapshot.netlify.app`.
- Netlify frontend: `frontend/netlify.toml` pins Node 22, disables source maps through Vite config, and defines browser security headers.
- Keep provider credentials (`GROQ_API_KEY`, `GROQ_API_KEY_ALTERNATE`, `RAPIDAPI_KEY`, Google secret, Mongo URI) backend-only.
