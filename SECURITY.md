# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in AgentDesk, please do **not** open a public issue. Report it privately via GitHub Security Advisories on the repository.

## Secret Handling

- `GROQ_API_KEY` must only be configured server-side (AWS Lambda environment / `.env` in local development).
- Never prefix secret keys with `VITE_`, as Vite exposes `VITE_*` variables to the browser bundle.
- Set `ALLOWED_ORIGIN` in production CDK deployments rather than leaving CORS open to `*`.
