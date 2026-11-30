# urVoice

**Your Business, Just a Voice Away.**

urVoice is a full-stack business workspace for small retailers. It uses Express, SQLite, session authentication, the browser Web Speech API, and one shared responsive interface for the dashboard, voice assistant, customers, inventory, sales, and settings.

## Features

- Private, session-authenticated business accounts.
- Customer ledger with payment history and repayment tracking.
- Product and stock management, low-stock alerts, and a persisted change log.
- Sale recording that reduces inventory, credit sales that update customer balances, and expense tracking.
- Daily, weekly, monthly, and yearly summaries; CSV export for spreadsheets and browser print-to-PDF.
- Built-in voice queries in English, with Tamil and Hindi speech recognition options; text command fallback.
- Persisted assistant, voice, notification, appearance, stock threshold, and password settings.
- Persisted low-stock and customer-credit notifications.
- JSON business-data backup.

## Start with Docker

```bash
docker compose up --build
```

Open http://localhost:3000. The application creates its SQLite database in the persistent `urvoice-data` volume. No `.env` file or external AI key is required.
If another service already uses port 3000, set `HOST_PORT=3001` in `.env` and open http://localhost:3001 instead.

## Start locally

```bash
npm install
npm start
```

Use Node.js 20 LTS for local development.

Set `DATABASE_PATH` or `SESSION_SECRET` only when you need custom values. Copy `.env.example` for local overrides. Never commit real secrets.

## Built-in voice mode

Use the Voice Assistant page. Speech recognition support depends on the browser and may require microphone permission; typed commands remain available. Built-in commands include queries such as “show today's sales” and “show low stock products”, plus “restock [product] by [quantity]” and “record payment of [amount] for [customer]”. Commands use the same transactional inventory and payment logic as the manual forms and do not require a third-party AI service.
