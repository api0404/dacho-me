# dacho.me repository guide

Start with the [documentation index](docs/README.md) and [current status](docs/current-status.md). Read [the developer guide](docs/development.md) for setup, targeted tests, and host-routing details. [README.md](README.md) describes the product and integrations.

## Find the code

- **Workspace UI** lives in `client/src/features/`. Start with `client/src/shared/page.ts` for routes, `shared/navigation.ts` for navigation, and `shared/mobile/` for the PWA shell. Body uses `/weight` and Activity uses `/training`. Preserve existing URLs and deep links.
- **Backend** starts with `server/src/app.ts`. Host constraints are in `server/src/hosts/`, and feature routes and services are in `server/src/domains/`. Browser module visibility is separate from server-side authorization.
- **Tracker data** lives in account-scoped PostgreSQL schemas. Use the existing transaction helper and versioned SQL migrations. For a mutation that affects other views, follow `client/src/shared/records.ts`, `api.ts`, and `useRecordRefresh.ts`.
- **MCP** uses `server/src/hosts/integrations.ts` and `server/src/domains/integrations/`. Check the OAuth scope, module grant, argument schema, and underlying service together when changing a tool.
- **Hosting and releases** live in `infra/` and `.github/workflows/release.yml`. Public HTML is generated on the backend, so Vue changes alone may leave the initial public response unchanged.

## Planned work

For post-cutover feature work, start with the [implementation roadmap](docs/roadmap/README.md) and the selected numbered package. Verify prerequisites, read the linked design documents, and record implementation/test evidence in the package checkpoint. The roadmap is planning context, not proof of shipped behavior.

## Documentation maintenance

- Keep current domain behavior, roadmap proposals, research and historical checkpoints distinct; follow [documentation rules](docs/README.md#documentation-rules).
- Update affected reference docs and the roadmap checkpoint alongside material changes. Record source, CI, deployment and real-device acceptance separately. Do not use a historical checkpoint as current release status.
- Keep the in-app [Changelog](client/src/features/changelog/entries.ts) current at `client/src/features/changelog/entries.ts`. For every material user-visible feature, behavior change, integration change or bug fix, add or revise a concise English entry in the appropriate date and feature group as part of the same change. Consolidate related work instead of listing individual commits, and avoid entries for purely internal refactors or test-only changes unless they materially affect users. Periodically review recent `main` history for omissions. Describe implemented behavior accurately; do not imply successful CI, production deployment or live provider verification without evidence.
- Preserve established documentation links unless performing a repository-wide link migration. Do not put personal exports or secrets into Git.

## Work in this codebase

- Use the existing components, services, and test fixtures. For workspace UI, start with the shared toolbar, date controls, mobile shell, and styles in `client/src/styles/`. Keep English labels and use the shared locale formatters.
- Preserve host, account, and module boundaries. Use disposable PostgreSQL databases, mock integrations, and sample data for development and tests. Keep production credentials and private data out of source, logs, screenshots, and fixtures.
- Maintain the distinction between absent data and recorded zero values. Preserve stored precision when changing presentation. Reuse existing validation and retry behavior for authenticated and MCP mutations.
- Make database changes compatible with the previous release, since production rollback restores application files.
- Treat past implementation reports as historical context. Verify current behavior in source and tests.

## Verify and release

- Use Node.js 22.14 or newer. Install dependencies with `npm --prefix client ci` and `npm --prefix server ci`.
- Run `npm run check` for both type checks and `npm run build` for a production build. Use `npm test` for backend and client model tests. For UI changes, build the client and run the relevant Playwright scripts. The [test map](docs/development.md#choose-tests-by-change) lists commands.
- Inspect screenshots for layout changes at narrow mobile and desktop widths. For PWA changes, distinguish Chromium and WebKit verification from physical iPhone testing.
- Deploy when requested through the [release workflow](infra/release/README.md). A push to `main` prepares a candidate. Confirm the deploy job and the result on the correct live host before reporting it live.
