# HubOrder Server (Phase 1)

Node.js + Express + Mongoose backend for parsing Telegram dispatch messages into structured `DRAFT` orders using Gemini structured JSON output, unit-level row expansion (`qty = 1`), `COUN` calculation, and `amil.xlsx` master lookup resolution.

## Setup

1. Copy `.env.example` to `.env` and set your credentials:
   - `MONGODB_URI` (default: `mongodb://127.0.0.1:27017/huborder`)
   - `GEMINI_API_KEY` (Google Gemini API key; if omitted and `ALLOW_FALLBACK_PARSER=true`, uses a local heuristic parser for offline testing)
   - `GEMINI_MODEL` (default: `gemini-2.5-flash`)
   - `DEFAULT_COORDINATOR` (default: `Hub Coordinator`)

2. Install dependencies:
   ```bash
   npm install
   ```

3. Seed `ItemMaster` and `CityMaster` collections:
   ```bash
   npm run seed
   ```

4. Start the API server:
   ```bash
   npm run dev
   ```

## Quick Parse Test

Verify parsing, unit-level row expansion, master lookups, and `COUN` computation on the sample `3293772 ADANI INFRASTRUCTURE MANAGEMENT SERVICES LIMITED...` message:

```bash
npm run test:parse
```

## Phase 1 Endpoints

- `GET /api/health` — Server, MongoDB, and Gemini configuration status
- `POST /api/orders/parse` — Parse raw Telegram message (`{ "text": "..." }`), expand unit rows (`qty: 1`), compute `COUN`, and save `DRAFT` `DispatchOrder`
- `GET /api/orders` — List orders (optional `?status=DRAFT|READY|SYNCED`)
- `GET /api/orders/:id` — Get single order with expanded rows
- `GET /api/masters/items` / `POST /api/masters/items` — List or upsert `ItemMaster` entries
- `GET /api/masters/cities` / `POST /api/masters/cities` — List or upsert `CityMaster` entries
