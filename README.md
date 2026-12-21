<div align="center">

# dacho.me

**A personal operating system for everyday life.**

Track training, nutrition, body metrics, goals and the places you spend time.<br>
Bring your personal data together, understand patterns and make better decisions.

[Website](https://dacho.me) · [Open app](https://app.dacho.me) · [Documentation](docs/README.md)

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
| **Body** | Weight history, body measurements, trends and goal context. |
| **Goals** | Personal milestones and strength or body-weight targets, linked to recorded progress. |
| **Places** | Private location history, maps, saved zones, visit timelines and mobility analysis. |
| **Digital Activity** | Opt-in ActivityWatch bridge, private device timelines, AFK-aware application/domain summaries and category rules. |
| **Journal** | Private reflections, reusable subjective metrics and contextual prompts. |
| **Analytics** | Cross-domain metric catalog, queries, correlations and insight discovery. |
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
    API --> Providers["Boostcamp / RENPHO / Skiline"]
    API --> Gym["MySports / GYMPOD"]
    API --> Files["File storage"]
```

| Layer | Stack |
| :--- | :--- |
| Frontend | Vue 3, TypeScript, Vite |
| Backend | Fastify, TypeScript, Better Auth |
| Persistence | PostgreSQL and file storage |
| Integrations | Boostcamp, Apple Health, MySports, OwnTracks, ActivityWatch, native MCP and optional Notion Command Inbox |
| Infrastructure | GitHub Actions, Nginx, systemd, VPS |

The public website and private workspace use separate hosts. Private modules enforce account-level authorization, and share links have their own access rules. The application is designed around self-managed infrastructure and explicit access boundaries.

## Development

Requires **Node.js 22.14+** and a running **Docker engine with Compose v2**. From the repository root:

```bash
npm --prefix server ci
npm --prefix client ci
npm run dev
```

Open [localhost:5173/home](http://localhost:5173/home). The [developer guide](docs/development.md) lists the sample login and verification commands.

```text
client/   Vue application and PWA
server/   API, feature domains, authentication and integrations
infra/    Hosting, deployment and operational tooling
docs/     Architecture and development documentation
```

## Documentation

Start with the [documentation index](docs/README.md).

- [Current status and release evidence](docs/current-status.md)
- [Architecture](docs/architecture-and-integrations.md) and [development guide](docs/development.md)
- [MCP](docs/mcp-connector.md) and [Notion Command Inbox](docs/notion-command-reference.md)
- [Production release and recovery](infra/release/README.md)
- [Implementation roadmap](docs/roadmap/README.md)

## Project status

dacho.me is an actively evolving personal project. The hosted workspace requires an account and access to its enabled modules. This repository documents the application as it exists today; future concepts and migration plans are maintained separately from implemented features.

---

<div align="center">

**Personal data. One place.**

[ dacho.me ](https://dacho.me)

</div>
