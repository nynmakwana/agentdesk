# Contributing to AgentDesk

Thank you for contributing!

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and add your `GROQ_API_KEY`.
3. Start the dev server:
   ```bash
   npm run dev
   ```

## Before Opening a Pull Request

Run the verification suite locally:

```bash
npm run typecheck
npm test
npm run build
```

If you changed files under `infrastructure/`:

```bash
cd infrastructure
npm install
npm run typecheck
npm run build
```

## Guidelines

- Keep API keys strictly server-side (never prefix secrets with `VITE_`).
- Update unit tests when modifying tools, Lambda validation, or UI behavior.
- Keep PRs focused and concise.
