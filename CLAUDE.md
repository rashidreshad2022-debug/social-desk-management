# Instructions for Claude in this repository

- This is **social-desk-management**: the standalone web edition of Social Desk that Claude builds.
- Never change, push to, or open pull requests on the separate `social-desk` repository. It is the ChatGPT edition and is edited elsewhere. Read-only reference at most, and only when the owner asks.
- Follow the master specification (Social-Desk-Master-Prompt.json from the owner): seven modules, phases 0–4, approval before any send/post/publish, fictional data only in development, honest status labels.
- `vendor/billing/` and `vendor/dashboards/billing.html` are copies from the original Social Desk. Change them only deliberately and keep their tests passing.
- Before every commit: `npm test` must pass. Do not commit databases, `.env` files, tokens or customer data.
- Work on a feature branch and open a pull request into `main`; do not deploy to production without the owner's go-ahead.
