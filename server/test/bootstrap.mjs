import { randomBytes } from "node:crypto";

// Unit tests must never depend on a deployed account's signing key.
// Node preloads this module in each isolated test worker, before application imports.
// PostgreSQL integration tests instead initialize their own disposable database fixture.
process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
