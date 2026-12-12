# MF Tracker

Full-stack mutual fund portfolio tracker with a React frontend and an Express/MongoDB backend.

The app lets authenticated users manage mutual fund holdings by scheme code, fetch NAV history, calculate portfolio value and profit/loss, and generate a short AI portfolio summary.

## Structure

- `frontend/` - React app built with Create React App and MUI
- `backend/` - Express API with Mongoose models and Google OAuth

## Prerequisites

- Node.js 18 or newer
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
```

## API Overview

- `/auth` - Google OAuth, logout, current user
- `/user/holdings` - authenticated holdings CRUD
- `/schemes` - DB-backed scheme metadata
- `/api/mf` - mutual fund NAV lookup
- `/api/portfolioInsight` - structured AI portfolio insight cards through the Groq API

## Deployment Notes

Frontend and backend can still deploy independently from this monorepo:

- Netlify frontend base directory: `frontend`
- Render backend root directory: `backend`

Set each service's environment variables in the hosting provider. Do not commit `.env` files.

Production security defaults:

- Render backend: set `NODE_ENV=production` and `FRONTEND_URL=https://mf-snapshot.netlify.app`.
- Netlify frontend: `frontend/netlify.toml` pins Node 22, disables source maps through Vite config, and defines browser security headers.
- Keep provider credentials (`GROQ_API_KEY`, `RAPIDAPI_KEY`, Google secret, Mongo URI) backend-only.
