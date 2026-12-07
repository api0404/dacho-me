// Advance only the simulated Notion client's time, not the application clock.
export async function mockNotionClock(t) {
  const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
  const { notionTiming } = await import(build + "/src/domains/integrations/notion/client.js");
  let now = Date.now();
  const waits = [];
  t.mock.method(notionTiming, "now", () => now);
  t.mock.method(notionTiming, "sleep", async ms => {
    waits.push(ms);
    now += ms;
  });
  t.mock.method(notionTiming, "random", () => 0);
  return { now: () => now, waits };
}
