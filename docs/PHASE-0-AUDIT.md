# Phase 0 audit — Social Desk repository

- Baseline: branch `social-desk-scheduling-pilot`, commit `dd54836b3a801ca300898fec6bbe53a3acb81628` (14 Dec 2026, "Document tested single-plugin customer setup pilot without changing live app").
- Work branch: `standalone-phase1` (created from the baseline). `main`, the owner plugin and the owner dashboard were not changed.
- Audit run: 14 Dec 2026 in an isolated Linux workspace (Node 22.23, Python 3.13, FFmpeg present; no network package installs). Fictional data only; no service was contacted.

## What the repository is today

A **ChatGPT plugin edition** (`plugins/social-desk`, v1.33.1) plus:

| Part | What it is | Evidence |
|---|---|---|
| `plugins/social-desk/skills/social-media-content-manager/SKILL.md` (76 KB) | The workflow instructions for all seven modules | File |
| `references/*` | Per-module scripts, local demos, adapters and tests | 84 files |
| `service/server.mjs` | MCP licence gate: OAuth bearer check + WorkOS/seat-file licence, returns SKILL.md | 130 lines, `service/tests.mjs` (deps not installed here → **not run**) |
| `tools/build-invoicing-quotes-app.mjs` | Wraps `dashboards/billing.html` as a ChatGPT Sites MCP app | File |
| `docs/customer-owned-dashboard-setup.md` | Customer pilot via ChatGPT ZIP import + Sites | Document states it is **not** verified on an independent account |

There is **no standalone web server, database, login or multi-company storage**. The existing dashboard keeps records in browser-local storage. This confirms the spec's starting point.

## Seven-module evidence matrix

Labels follow the spec: documented · demo/local · automated-test-pass · verified-live-in-staging · verified-on-independent-customer · blocked · planned.

| Module | Baseline code | Tests run in this audit | Highest honest label | Blockers for the standalone edition |
|---|---|---|---|---|
| Quotes & Invoices | `references/billing/billing.py` (ReportLab PDF, Decimal maths, CRA-aware validation); `dashboards/billing.html` (Chat + Dashboard, local storage, Dari/English parser) | `billing-dictation.test.cjs` 1/1 pass. `test_billing.py` **not run** (PyMuPDF missing here) | automated-test-pass (parser); demo/local (PDF) | Needed server storage, login, numbering per company → **built in Phase 1 (below)** |
| Team Work Center | `teamwork/quick-assign`, `teamwork/pilot/server.mjs`, `team-work-demo.html` | quick-assign 4/4, pilot 1/1 pass | automated-test-pass (local, fictional) | No production login, invitations or cross-device sync |
| Website Content Management | `website/` WordPress, Wix, custom bridge, Inbox, PHP plugins | route 4/4, providers 4/4, publish 8/8, inbox 3/3 pass (providers mocked) | automated-test-pass (mocked) | No live site verified; credentials storage per customer needed |
| Email Desk | Workflow text in SKILL.md; QA fixture preview | QA runner: "Preview pass" only | documented / demo | No Gmail OAuth integration exists in code |
| Posts & Scheduling | `automation/scheduler.mjs`, `campaign-desk/`, `direct-publishing/`, `direct-meta/` | scheduler 4/4, campaign 4/4, direct-publishing 4/4, direct-meta 7/7 pass | automated-test-pass (local) | Buffer connection is the ChatGPT connector, not code in this repo |
| Marketplace | Workflow text; QA fixture preview | QA runner: "Preview pass" only | documented / demo | Draft-only by design; no supported automation API |
| Video Editing | `video-studio/` FFmpeg render, noise reduction, speech edit | test_renderer 6/6, test_reduce_noise 2/2, test_natural_speech 1/1 pass | automated-test-pass (synthetic clips) | Background workers, storage, long-render validation |
| Cross-module "From Post to Order" | `campaign-desk/order-store.mjs`, `order-view.mjs` | covered by campaign tests | demo/local | Optional; after Phase 3 |
| Privacy / central access | `privacy/`, `central-access/` | privacy 2/2, access 1/1 pass | automated-test-pass | — |

Nothing in this repository is **verified-live-in-staging** or **verified-on-independent-customer** yet.

## Phase 1 delivered on `standalone-phase1`

Folder `standalone/` — a self-contained web app with no third-party npm packages (Node built-ins + SQLite), reusing the existing `billing.py` renderer and the existing Chat parser unchanged.

- Fixed dashboard with all twelve navigation entries; six modules honestly marked *Planned · Phase 2/3* (no mock features).
- Real accounts: one-time activation link per customer, password sign-in (scrypt), server sessions, CSRF protection, roles owner/admin/manager/staff/viewer, expiring and revocable member invitations (links are shown, never emailed).
- Company isolation enforced in every server query; another company's ids answer *Not found*.
- Quotes & Invoices: Chat → editable form (same Dari/English parser), drafts, cent-exact totals matched against `billing.py`, company-scoped `QT-YYYY-0001` / `INV-YYYY-0001` numbering with optional manual reference and sequence continuation, PDF issue with company logo, issued PDFs stored unchanged, void (no delete), quote → invoice, payments recorded separately, overdue state, search, activity log, owner data export, licence suspend without data loss.
- 12/12 automated tests pass (`npm test`), plus a headless-browser walkthrough on desktop and phone width.

See `standalone/README.md` for running, deploying and the independent-account checklist.
