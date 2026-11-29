# urVoice

**Your Business, Just a Voice Away.**

urVoice is a full-stack voice-first business workspace for small retailers. It uses Express, SQLite, session authentication, the browser Web Speech API, and a shared dashboard shell for dashboard, voice assistant, customers, inventory, sales, and settings.

## Start with Docker

```bash
docker compose up --build
```

Open http://localhost:3000. The application creates its SQLite database in the persistent `urvoice-data` volume. No `.env` file or external AI key is required; built-in command processing remains available when `AI_API_KEY` is unset.

## Start locally

```bash
npm install
npm start
```

Set `DATABASE_PATH` or `SESSION_SECRET` only when you need custom values. Never commit real secrets; `.env.example` contains placeholders.

## Built-in voice mode

Use the Voice Assistant page or the voice panel on a workspace page. Chrome/Edge browsers expose speech recognition; when unavailable, the text command input remains available. Commands are sent to the same backend that powers manual customer, inventory, sales, and expense operations.
