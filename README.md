# OpenBoard Studio

Free, self-hostable collaborative whiteboard, technical diagramming, project management, AI workflow, MCP, and deep study platform.

## Quick Start (Local Development)

```bash
npm install
npm run dev
```

- Web App: `http://localhost:5173`
- API / WebSocket / MCP Server: `http://localhost:4000`
- Zero-config local database via Node 24 `node:sqlite` (`./data/openboard.db`).

## Production Build & Run

```bash
npm run build
npm start
```

Or deploy with Docker + PostgreSQL via `docker/docker-compose.yml`:

```bash
docker compose -f docker/docker-compose.yml up --build -d
```

## Verification

```bash
npm run typecheck
npm test
```
