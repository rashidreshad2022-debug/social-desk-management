# Social Desk Management

> **Main edition: Claude plugin** — see [claude-plugin/README.md](claude-plugin/README.md). Customers install it inside their own Claude; no server needed. Install in Claude Code: `/plugin install social-desk-management --marketplace rashidreshad2022-debug/social-desk-management`. The web app below is an optional second edition.

Standalone, customer-owned edition of Social Desk, built and maintained with Claude. It is separate from the original `social-desk` repository (ChatGPT edition), which is not changed from here.

## Social Desk Dashboard — Phase 1

A customer-owned web workspace. Each customer opens a one-time activation link, creates their own account and company, and works in the browser on desktop or phone. They never use the seller's ChatGPT, Gmail, Buffer or GitHub.

**All seven modules work in this edition**, each with typing **and** voice input:

| Module | Working now | Still needs your accounts |
|---|---|---|
| Quotes & Invoices | Chat + Dashboard, PDF with logo, numbering, payments | — |
| Team Work Center | Quick Assign, employee tasks, approve/return, files, team report (today, week, month, year or chosen dates) | — |
| Website Content Management | AI article drafts, WordPress connect, section allow-list, approval, send; or no website connected: approve, publish yourself, record it | test on a real WordPress site |
| Email Desk | drafts, review, approval, one-click draft in your own Gmail (never sent by Social Desk), or open in your mail app | your Google OAuth client + refresh token (gmail.compose) |
| Posts & Scheduling | drafts, 7-day plan, calendar, DST-safe times, approval | Buffer connection |
| Marketplace | listing drafts, defects kept, buyer reply templates, sold | — (no automation by design) |
| Video Editing | upload, real pause detection, cut list by typing/voice, render MP4 | — (filler words not detected yet) |

**Home** has one command box for all seven sections (type or speak, English or Dari): it opens the right section with the request filled in. The web app can also be installed as an app (manifest + icon).

Optional AI drafting (emails, posts, 7-day plans, listings, website articles, and sorting a Home request into a section when the built-in rules cannot tell) uses the Claude API when `SD_ANTHROPIC_API_KEY` is set; without it, people write the text themselves.

### Typing and voice

Every command box has a **🎤 Speak** button. It has a language choice: English, or Dari/Farsi. The words appear in the box, the person checks and corrects them, and only then continues. Voice never sends or saves anything by itself. It uses the browser's own speech recognition (Chrome, Edge, Safari on Mac and iPhone). Where a browser has none, the box says to use the keyboard's microphone key instead. Social Desk does not record or store audio.

### Connecting Gmail (Email Desk)

Social Desk only creates **drafts** in the customer's Gmail; the person opens Gmail and presses Send. The customer uses their own Google Cloud project:

1. Google Cloud console → new project → enable the **Gmail API**.
2. OAuth consent screen → add the scope `https://www.googleapis.com/auth/gmail.compose` → add their own address as a test user.
3. Credentials → OAuth client ID (Web application) → note the client ID and secret.
4. Get a refresh token for that client with the `gmail.compose` scope (for example with Google's OAuth 2.0 Playground, "Use your own OAuth credentials").
5. In Social Desk: Connections → Connect your own Gmail → paste the address, client ID, secret and refresh token. They are stored encrypted with `SD_SECRET_KEY`.

## Requirements

- Node.js 22.5 or newer. No npm packages are needed.
- Python 3.11+ with `reportlab` and `Pillow`.
- FFmpeg and FFprobe for Video Editing. Add `pymupdf` if you want the optional signature fields on PDFs.
- Nothing else: the PDF renderer is included in `vendor/billing/` (copied from the original Social Desk). `SD_BILLING_DIR` can point elsewhere.

## Run locally (fictional data)

```bash
cd social-desk-management
npm test                                  # end-to-end tests (29; needs ffmpeg)
SD_DB_FILE=./demo.db npm start            # http://127.0.0.1:8080
SD_DB_FILE=./demo.db node cli.mjs activation --email you@example.com --workspace "Demo"
```

Open the printed link and choose a password. Then:

1. Fill in **Settings → Company profile**.
2. Use **Quotes & Invoices → Chat** or **New quote or invoice**.

## Environment variables (names only — never commit values)

| Name | Purpose | Default |
|---|---|---|
| `PORT` / `HOST` | Listen address | `8080` / `127.0.0.1` |
| `SD_DB_FILE` | SQLite database path, on persistent storage | `social-desk.db` |
| `SD_BASE_URL` | Public HTTPS address, used in invitation links | request host |
| `SD_SECURE_COOKIES` | Set `1` behind HTTPS | off |
| `SD_PYTHON` | Python executable | `python3` |
| `SD_BILLING_DIR` | Path to `billing.py` | `vendor/billing` |
| `SD_DATA_DIR` | Folder for uploaded videos and exports (persistent disk) | `./data` |
| `SD_RENDER_SLOTS` | Videos rendered at the same time | `1` |
| `SD_ANTHROPIC_API_KEY` | Optional: switches on AI drafting (Claude API) | off |
| `SD_AI_MODEL` | Model for AI drafting | `claude-sonnet-5-5` |
| `SD_SECRET_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts website passwords. Keep it safe; losing it means reconnecting sites | none (connecting sites is refused) |

## Selling to a customer (seller steps)

1. Deploy one instance. A small VPS, Render or Fly.io works. Put it behind HTTPS, set `SD_SECURE_COOKIES=1` and `SD_BASE_URL`, and mount `SD_DB_FILE` on a persistent disk.
2. Run `node cli.mjs activation --email <customer> --workspace "<their business>"`. Send them the link yourself.
3. The customer activates the link, adds their company details and logo, and invites their staff from **Settings**.
4. To pause access, run `node cli.mjs licence --email <customer> --status suspended [--expires YYYY-MM-DD]`. The data is kept, and the owner can still export it. Use `--status active` to restore access.
5. Want a separate copy per customer instead? Deploy a fresh instance with its own database. Never copy another customer's database.

## Operations

- **Health check:** `GET /healthz`.
- **Backup:** run `sqlite3 "$SD_DB_FILE" ".backup backup-$(date +%F).db"` daily. Keep copies off the server. Test a restore by pointing `SD_DB_FILE` at a copy.
- **Rollback:** stop the app, restore the last backup, and deploy the previous git tag. The schema is created with `IF NOT EXISTS`, and `schema_version` records the version.
- **Logs:** only unexpected errors are printed. Passwords, tokens and PDFs are never logged.

## Independent-account checklist (before the first sale)

- [ ] On a staging deploy, activate with an email you do not use for the seller account.
- [ ] Create a quote on a Mac browser. Sign out. Open the same quote on an iPhone browser.
- [ ] Issue an invoice and open the PDF on both devices. Check that the logo, totals and number are correct.
- [ ] Add a second company and confirm that its numbering starts at 0001.
- [ ] Invite a viewer. Check that they can read but not edit, and cannot open the other company's links.
- [ ] Revoke an unused invitation and confirm the link stops working.
- [ ] Suspend the licence and confirm the app is blocked while export still works. Then reactivate.
- [ ] Back up the database, restore the copy and confirm the records are all there.

## Security notes

- Data is kept per company on the server. Each server query is checked against the user's company membership. A record from another company returns 404.
- Passwords are hashed with scrypt. Sessions last 12 hours and use HttpOnly + SameSite=Strict cookies. Every change needs a CSRF token. After 5 failed sign-ins, the account is locked for 5 minutes.
- Nothing is sent or published by this phase. Invitation links are displayed for you to share yourself.
- This phase does not claim legal e-signing, payment collection, tax advice or Canadian data residency.

## Home page (both editions)

Both editions share one Home page and layout: `shared/home.js` and `shared/home.css`, copied into `public/` and the Claude edition's `app/` by `npm run build` (a test checks the copies are current).

- **Overview** for this week, this month, any year or all years: tasks completed, videos produced, posts published, overdue tasks, each compared with the previous period.
- **Your workspace:** the seven tools with live counts (unpaid invoices, open tasks, items in progress, posts ready to post, listings live).
- **Settings & connections:** company profile and logo, connection states, everything waiting for approval (each opens the item; nothing is approved from Home), quick links.
- **Reports:** completed work per week, month or year (all sections or one), recent activity, a report by section for the chosen period (new, completed, waiting, open, overdue, payments recorded), task status, and **Download report** (CSV).
- **Client feedback:** recorded by managers (typed or spoken), with the average rating.
- **Search** in the header across every section's records; the bell counts items waiting for approval; on phones a bottom tab bar (Home, Tools, Approvals, Reports, Settings).

Home page data: the web edition serves `GET /api/companies/<id>/home` (staff get only their own tasks) and `POST /api/companies/<id>/feedback`; the Claude edition builds the same data from its live database, so every number updates as records change.

## Quotes and invoices (both editions)

- **One simple form** (`shared/invoice.js`): customer name (the only required customer field), email or phone, address (optional), date, due date, items (description, quantity, price), one tax choice for the whole document, and notes/payment terms. Missing required fields turn red and a banner lists them; nothing is saved until they are filled.
- **Tax:** "No tax (not registered)" or GST/HST at the rate of the company's province (Invoice settings). Charging GST/HST needs the GST/HST number before issuing. PST, RST and QST are not added by this form.
- **Send to customer:** after issuing, copy a message for WhatsApp or email (opened on your own device; nothing is sent by Social Desk) or download the PDF.
  - **Web edition:** a customer link (`/d/<token>`). The customer opens it without an account, sees the document and PDF, and accepts or declines a quote, or confirms an invoice. Opening and answers appear on the document, in Activity and in the Home reports. A new link replaces the old one; voiding stops it. Set `SD_BASE_URL` so links use your public address, and `SD_SECRET_KEY` so a link can be shown again later.
  - **Claude edition:** the page lives in the owner's Claude account, which customers cannot open, so there is no customer link. Send the PDF or the message, then record the customer's answer on the document.

## Quick Assign by voice, and task links (both editions)

- **Quick Assign** (`shared/assign.js`): one sentence, typed or spoken, in English or Dari/Persian, fills the form live: person (matched by name in either script), task, project, deadline day and time ("by December 18 at 4 pm", "تا ۱۸ دسامبر ساعت ۴ بعد از ظهر", "tomorrow", "پنجشنبه", "in 3 days"). Anything it cannot tell stays red. The whole sentence is kept as the notes. Fields you change by hand are not overwritten.
- **Task link — web edition:** on the task page, "Create task link", then "Copy task link" and paste it in any app. The person opens `/t/<token>` on any phone or computer without signing in, sees the task and deadline, and answers Done / Partly done / Could not do it / Just a comment, with text and an optional voice message (recorded in the page or attached). Done sends the task for approval; partly done and could-not-do-it need a reason and appear on Home under "Waiting for approval" and in the bell.
- **Task link — Claude edition:** the link opens the task inside the app (`#team-item--<id>`), so it works for colleagues you shared the app with (Contributor) and gave a role in Settings → People. Paste the app's own link once in Settings → "Link to this app". They answer the same way (voice by dictation or an attached voice note).
