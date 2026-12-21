import { randomUUID } from "node:crypto";
import { demoUser, devDatabase, ensureDemoAccount, syncedDatabase } from "./dev-database.mjs";

export async function seedDevAccount(outDir, synced) {
  const { localOrigin } = await import(`../${outDir}/src/shared/origins.js`);
  if (!localOrigin || process.env.DATABASE_URL !== (synced ? syncedDatabase : devDatabase)) {
    throw new Error("The demo account requires the local development database.");
  }

  const { closePostgres, inTransaction, postgresPool } = await import(`../${outDir}/src/shared/postgres.js`);
  const { hashPassword } = await import(`../${outDir}/src/shared/security.js`);
  const { accountToday } = await import(`../${outDir}/src/shared/account-calendar.js`);
  const { createWeight } = await import(`../${outDir}/src/domains/weight/body.js`);
  const { entryInput } = await import(`../${outDir}/src/domains/journal/model.js`);
  const { saveEntry } = await import(`../${outDir}/src/domains/journal/store.js`);

  try {
    await inTransaction(postgresPool(), async db => {
      const created = await ensureDemoAccount(db, hashPassword);
      if (synced && created) throw new Error("Run npm run dev:sync before starting the synced workspace.");
      if (!created) return;
      const user = demoUser;
      const today = await accountToday(user);
      for (const [daysAgo, kg] of [[6, 74.6], [3, 74.2], [0, 74.4]]) {
        const date = new Date(today + "T00:00:00Z");
        date.setUTCDate(date.getUTCDate() - daysAgo);
        await createWeight(user, { day: date.toISOString().slice(0, 10), kg, booking: randomUUID() });
      }
      await saveEntry(user, entryInput.parse({
        requestId: randomUUID(),
        effectiveDay: today,
        title: "First week",
        body: "A sample journal entry for the local workspace.",
      }));
    });
  } finally {
    await closePostgres();
  }
}
