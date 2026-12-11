<div align="center">

# dacho.me

**A personal operating system for everyday life.**

Track training, nutrition, body metrics, goals and the places you spend time.<br>
Bring your personal data together, understand patterns and make better decisions.

[Website](https://dacho.me) · [Open app](https://app.dacho.me) · [Documentation](#documentation)

Vue 3 · TypeScript · Fastify · PostgreSQL · PWA · MCP

</div>

---

## One workspace for personal data

dacho.me brings together tools that would otherwise live in separate fitness apps, spreadsheets, location histories, file managers and notes. Built as a personal project, it combines day-to-day tracking with longer-term analysis in a mobile-first web application.

### What you can do

| Module | Capabilities |
| :--- | :--- |
| **Home** | A customizable dashboard for daily tracking, trends and goal progress. |
| **Activity** | Workout programs, session history, exercise progression, estimated one-rep maxes, movement and fitness media. |
| **Nutrition** | Food and meal logging, calorie and macronutrient tracking, daily totals and nutritional analysis. |
| **Body** | Weight history, trends and progress toward body-weight targets. |
| **Goals** | Personal milestones and strength or body-weight targets, linked to recorded progress. |
| **Places** | Private location history, maps, saved zones, visit timelines and mobility analysis. |
| **Digital Activity** | Opt-in ActivityWatch bridge, private device timelines, AFK-aware application/domain summaries and category rules. |
| **Gym occupancy** | Live studio utilization, historical patterns, predictive training-time recommendations and model evaluation. |
| **Library** | File uploads, collections, controlled sharing, short links and upload API keys. |
| **Public pages** | Personal profiles and published pages, separate from the authenticated workspace. |

## From tracking to insight

**Training without duplicate logging.** Import workouts from Boostcamp, follow exercise progression over time and attach photos or videos to training records.

**Know when to train.** Collect gym occupancy every five minutes and use historical patterns and live readings to forecast the next few hours. Compare forecasts with actual observations and MySports predictions, including saved, versioned forecasts and exportable raw data.

**Understand where time goes.** Organize location history into meaningful places and visits, explore mobility patterns and distinguish observed data from reconstructed intervals.

**Work with personal data through AI.** The authenticated MCP endpoint enables compatible assistants such as ChatGPT and Claude to work with supported personal records. Access is controlled by OAuth scopes and account permissions.

## Architecture

```mermaid
flowchart LR
    Client["Vue PWA"] --> API["Fastify API"]
    AI["MCP clients"] --> API
    API --> DB[("PostgreSQL")]
    API --> Worker["Boostcamp importer"]
    API --> Gym["MySports / GYMPOD"]
    API --> Files["File storage"]
```

| Layer | Stack |
| :--- | :--- |
| Frontend | Vue 3, TypeScript, Vite |
| Backend | Fastify, TypeScript, Better Auth |
| Persistence | PostgreSQL and file storage |
| Integrations | Boostcamp, Apple Health, MySports and OAuth-secured MCP |
| Infrastructure | GitHub Actions, Nginx, systemd, VPS |

The public website and private workspace use separate hosts. Private modules enforce account-level authorization, and share links have their own access rules. The application is designed around self-managed infrastructure and explicit access boundaries.

## Development

Requires **Node.js 22.14+**. From the repository root:

```bash
npm --prefix server ci
npm --prefix client ci
npm run check
npm run build
npm test
```

For local servers, environment configuration and targeted browser tests, see the [developer guide](docs/development.md).

```text
client/   Vue application and PWA
server/   API, feature domains, authentication and integrations
worker/   Boostcamp importer
infra/    Hosting, deployment and operational tooling
docs/     Architecture and development documentation
```

## Documentation

| Guide | Description |
| :--- | :--- |
| [Architecture & integrations](docs/architecture-and-integrations.md) | Detailed module behavior, forecast evaluation, data storage and configuration. |
| [Development](docs/development.md) | Local setup, testing and development workflows. |
| [MCP connector](docs/mcp-connector.md) | Supported tools, OAuth scopes and data limits. |
| [Notion Command Inbox](docs/notion-command-reference.md) | Command-only Notion transport for the shared typed MCP tools; PostgreSQL remains authoritative. |
| [Notion webhooks](docs/notion-webhooks.md) | Production configuration and latency measurements. |
| [Boostcamp integration](infra/boostcamp-runbook.md) | Import setup and synchronization behavior. |
| [Deployment](infra/release/README.md) | VPS release workflow, health checks and recovery. |
| [PostgreSQL migration record](docs/migration/progress.md) | Completed storage cutover and verification evidence. |
| [PostgreSQL regression audit](docs/postgresql-regression-audit.md) | Retained test contracts, coverage gaps and prioritized follow-up. |

### Future designs (not implemented)

The [implementation roadmap](docs/roadmap/README.md) defines the next work packages, dependencies and acceptance gates.

- [Digital activity](docs/digital-activity-implementation.md): desktop activity and privacy-aware ingestion.
- [Journal](docs/journal-design.md) and [iOS widgets](docs/ios-widgets-design.md).

## Project status

dacho.me is an actively evolving personal project. The hosted workspace requires an account and access to its enabled modules. This repository documents the application as it exists today; future concepts and migration plans are maintained separately from implemented features.

---

<div align="center">

**Personal data. One place.**

[ dacho.me ](https://dacho.me)

</div>
