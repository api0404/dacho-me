# Verification and coverage

[Audit index](README.md) · [Findings](findings.md) · [Historical backlog](historical-backlog.md)

## Source and hosted release

- GitHub `main` resolved to [`822120ddc169e0b625471576fad02d54af2ca1f7`](https://github.com/api0404/dacho-me/commit/822120ddc169e0b625471576fad02d54af2ca1f7) on 2026-12-17. Direct Git remote lookup and a later GitHub ref check agreed. The audited copy was isolated from the local workspace at `909deb8`.
- **Source checks and package.** The push check job ran full validation before packaging and uploaded the artifact. Logs show 107 backend tests, 70 PostgreSQL tests, 63 client model tests, 25 browser jobs with three workers, 18 Python worker tests, and 25 release Python tests. The browser run passed WebKit standalone and regular-browser PWA variants. Push-job deploy was skipped. [Validation run](https://github.com/api0404/dacho-me/actions/runs/50065606859) · [Check job](https://github.com/api0404/dacho-me/actions/runs/50065606859/job/154347407322)
- **Promotion.** The separate dispatch for the same SHA located and verified the package and passed “Migrate PostgreSQL and deploy to dacho.me”. This is hosted job evidence. No independent live host or production ledger inspection was performed. [Promotion run](https://github.com/api0404/dacho-me/actions/runs/50065635125) · [Deploy job](https://github.com/api0404/dacho-me/actions/runs/50065635125/job/154349383221)
- **Schema inventory.** Checked-in migrations run from 0001 through 0041. The latest range includes physical activity/providers, Places activity suggestions, account calendar, workspace device profiles, Widget tokens, Widget Studio and the Widget library. [Migration tree](https://github.com/api0404/dacho-me/tree/822120ddc169e0b625471576fad02d54af2ca1f7/server/migrations)

## Local verification

Used Node.js 22.14.0, npm 10.9.2, Python 3.12 and a disposable local PostgreSQL 16.16 cluster. Provider fixtures used synthetic data. Installs and network-bound tests ran from the isolated checkout.

| Check | Result |
| --- | --- |
| `npm ci` in server and client | Both reproduced from their lockfiles. Registry audit totals recorded in A01. |
| Server check/build and Client build | Passed. The client build runs `vue-tsc --noEmit` before Vite. |
| `npm --prefix server run test:built` | 107 passed. |
| `npm --prefix client test` | 63 passed. |
| `npm --prefix server run check:postgres-auth` | Passed on the disposable cluster. |
| `npm --prefix server run test:postgres` | Full local run had 68 passes and two failures. The release-migration test passed on rerun with the required Unix socket and non-superuser migration role. The half-hour Digital Activity export case still failed at timezone validation. Local Intl resolved `Asia/Kolkata` to `Asia/Calcutta` and the database exposed only `Asia/Kolkata`. Hosted checks passed all 70. [A08](findings.md#a08--calendar-semantics-across-domains) |
| `npm --prefix client run test:browser -- --all-engines` | All 23 Chromium jobs exited successfully. The standalone fixture initially skipped its database-backed assertions and was rerun with PostgreSQL, passing six standalone views at 320px and 1280px. Two WebKit jobs stopped at startup because the host lacked `libwoff2dec.so.1.0.2`. Both ran successfully in hosted CI. |
| Rendered UI sample | Inspected the synthetic 320px and 1280px light-theme Goals card screenshots from `goals-browser.mjs`. [A17](findings.md#a17--narrow-goals-card-rendering) |
| Python Boostcamp and RENPHO worker | 18 passed from `worker/` with the declared dependencies. |
| Python release and Shortcut checks | Release discovery ran 25 tests, 24 passed and one CI-only real-checkpoint test skipped. An explicit local attempt at the real-checkpoint test hit its CI-specific `sudo -u postgres` and socket assumptions. Hosted full validation passed it. The Shortcut fixture passed. |
| Digital Activity Windows bridge | Local bridge tests had 4 passes and one Windows-only skip. The setup test requires `tkinter`, unavailable on the audit host. No Windows build or physical Windows install was performed for this audit. |
| npm advisories | Server/client dependency install reports plus `npm audit --omit=dev --json` for both packages and `npm audit --json` for the client. Package matches and known configuration recorded in A01. |

## Coverage and remaining evidence

The review used release history, tracked source inventory, representative call-path inspection, existing automated suites and the historical debt register. It covers shared infrastructure and the new areas after `909deb8`. Workload impact, device behavior, live data quality and production exposure require separate evidence.

| Area | Inspected paths and follow-up |
| --- | --- |
| Public site, Library, Media, short links | Host routing, public rendering and revision paths, Library export/streaming, account deletion and permissions. Public HTML and share browser fixtures and PostgreSQL privacy/restore tests cover representative routes. Follow up on rendering parity and export scalability in A12–A14. |
| Account, OAuth, MCP, Notion | Browser/API-key roles, scope/module controls, MCP transport and tool registration, Notion shared command adapter and receipts, Widget eligibility. Existing tests exercise tenant isolation, receipts and role checks. Follow up on package advisories, eligibility consistency and account-specific Notion cleanup. |
| PostgreSQL and operations | The transaction helper, account lifecycle, current migration set, startup/readiness, release promotion and recovery. No evidence collected for backup freshness, sustained disk headroom or independent live acceptance. See A02–A04 and the [regression audit](../../postgresql-regression-audit.md). |
| Home, Settings, PWA and accessibility | Route/mobile shell, theme/device layout contracts, private cache boundaries, retained refresh, keyboard and layout fixtures. Representative visual checks used synthetic data. No comprehensive accessibility audit or physical Safari/PWA run. See A13–A17. |
| Training, Body, Goals and Fitness Media | Range query options, browser full-history paths, references, recorded precision and target ownership. Performance budgets need measurement on synthetic multi-year accounts. See A08–A09. |
| Nutrition and discovery | Daily ranges, export, canonical logging, OFF/BLS results and account calendar alignment. Existing PostgreSQL and UI tests cover contracts. No live OFF, BLS reference import or long-history benchmark. See A08, A10 and A12. |
| Places, Digital Activity, Journal, Timeline and Analytics | Range reconstruction, per-source authorization, calendar changes, summary assembly and discovery queries. Open areas include workload/coverage metrics and physical collection. See A07–A10. |
| Occupancy, Physical Activity, Boostcamp, Skiline and RENPHO | Shared provider claims, binding, receipts, subprocess failures, scheduled pulls and hypothesis-based forecast evaluation. The repo tests use synthetic/mock upstream data. No live provider synchronization or physical scale/phone validation. See A11 and A15. |
| Scriptable and Windows tooling | Stable/Development channels, package inputs and token/credential lifecycle. Physical import, rendering, consent and recovery remain open. See A05–A06 and A15. |

The audit scope is repository-wide review of contracts and representative call paths, automated verification with synthetic data, and inspection of hosted release evidence. Production and device acceptance and representative load testing are listed above as separate evidence gaps. Counts refer to test cases or runner jobs as labeled. Advisory totals apply to the pinned lockfiles and registry responses at the audit date.
