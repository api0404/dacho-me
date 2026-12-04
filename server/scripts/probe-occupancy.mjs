import { currentHour, MySports, ProviderError, todayHours } from "../dist/src/domains/occupancy/mysports.js";

const [tenant, externalId] = process.argv.slice(2);
const { GYMPOD_USERNAME: username, GYMPOD_PASSWORD: password } = process.env;
if (!/^[a-z0-9-]{1,60}$/.test(tenant ?? "") || !/^\d{1,20}$/.test(externalId ?? "") || !username || !password) {
  console.error("Supply the tenant and studio ID and configure GYMPOD_USERNAME and GYMPOD_PASSWORD in the process environment.");
  process.exitCode = 2;
} else {
  let step = "sign-in";
  try {
    const provider = new MySports({});
    await provider.login(tenant, username, password);
    step = "occupancy";
    const response = await provider.utilization({ tenant, external_id: externalId }, "v2/today");
    const received = Date.now();
    const hours = todayHours(response);
    const row = currentHour(hours, received);
    console.log(JSON.stringify({ status: 200, observedAt: new Date(received).toISOString(), slots: hours.length,
      current: row && { start: new Date(row.start).toISOString(), end: new Date(row.end).toISOString(),
        percentage: row.percentage } }));
  } catch (error) {
    console.error(`GYMPOD ${step} failed${error instanceof ProviderError ? ` (HTTP ${error.status})` : ""}.`);
    process.exitCode = 1;
  }
}
