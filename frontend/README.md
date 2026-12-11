# Observatory frontend

Next.js and React dashboard. From the repository root, `npm ci` installs the workspace dependencies and `npm run dev` starts both services.

To run only the frontend from this folder:

```sh
npm run dev
npm test
npm run typecheck
npm run build
npm start
```

Run the Go backend separately when using these commands. The server-side API client defaults to `http://127.0.0.1:3002`; set `BACKEND_URL` to override it. The quote relay defaults to port 3001. A disconnected backend shows existing empty/offline states.

Routes and UI live in `app/`, feature loaders in `src/features/`, and API access in `src/api/`. TypeScript migration reference tests live in `tests/reference/` and are never launched in production. Read [../ARCHITECTURE.md](../ARCHITECTURE.md) and [AGENTS.md](AGENTS.md).
