import { expect, test } from "@playwright/test";

const groundNodes = [
  { name: "Gnd0", type: "ground_station", label: "Gnd0" },
  { name: "Gnd1", type: "ground_station", label: "Gnd1" },
  { name: "Gnd2", type: "ground_station", label: "Gnd2" },
];

const addressability = {
  ok: true,
  addressable: [],
  count: 0,
  total: 100,
  routing_refresh_required: false,
};

async function mockTraffic(page, nodes = groundNodes) {
  await page.route("**/api/traffic/nodes", async (route) => {
    await route.fulfill({ json: { ok: true, nodes } });
  });
  await page.route("**/api/satellites/addressable", async (route) => {
    await route.fulfill({ json: addressability });
  });
}

async function selectEndpoints(page, sources, destinations) {
  await page.locator("#tg-src").selectOption(sources);
  await page.locator("#tg-dst").selectOption(destinations);
}

async function queuedItems(page) {
  return page.evaluate(
    () => JSON.parse(localStorage.getItem("sgnt_traffic_queue") || "[]"),
  );
}

test("multi-select enqueues every ordered source-destination pair", async ({
  page,
}) => {
  await mockTraffic(page);
  await page.goto("/traffic");

  await expect(page.locator("#tg-src")).toHaveValues(["Gnd0"]);
  await expect(page.locator("#tg-dst")).toHaveValues(["Gnd1"]);
  await expect(page.locator("#tg-pair-count")).toHaveText(
    "1 source × 1 destination = 1 flow",
  );

  await page.locator("#tg-tool").selectOption("ping");
  await selectEndpoints(page, ["Gnd0", "Gnd1"], ["Gnd1", "Gnd2"]);
  await expect(page.locator("#tg-pair-count")).toHaveText(
    "2 sources × 2 destinations = 4 flows",
  );

  await page.locator("#tg-add-queue").click();

  await expect(page.locator("#tg-msg")).toHaveText(
    "Added 4 flows to the queue.",
  );
  await expect(page.locator(".queue-item")).toHaveCount(4);
  expect(await page.locator(".queue-label").allTextContents()).toEqual([
    "ping Gnd0 -> Gnd1 (10)",
    "ping Gnd0 -> Gnd2 (10)",
    "ping Gnd1 -> Gnd1 (10)",
    "ping Gnd1 -> Gnd2 (10)",
  ]);

  const items = await queuedItems(page);
  expect(items.map((item) => [item.payload.src, item.payload.dst])).toEqual([
    ["Gnd0", "Gnd1"],
    ["Gnd0", "Gnd2"],
    ["Gnd1", "Gnd1"],
    ["Gnd1", "Gnd2"],
  ]);
  expect(items.every((item) => item.status === "queued")).toBe(true);
  expect(new Set(items.map((item) => item.id)).size).toBe(4);
});

test("Run Now starts every generated flow and reports the count", async ({
  page,
}) => {
  await mockTraffic(page);
  const starts = [];
  let nextJob = 0;

  await page.route("**/api/traffic/ping", async (route) => {
    starts.push(route.request().postDataJSON());
    nextJob += 1;
    await route.fulfill({ json: { ok: true, job_id: `job-${nextJob}` } });
  });
  await page.route("**/api/traffic/status**", async (route) => {
    await route.fulfill({ json: { ok: true, status: "running" } });
  });

  await page.goto("/traffic");
  await page.locator("#tg-tool").selectOption("ping");
  await selectEndpoints(page, ["Gnd0", "Gnd1"], ["Gnd1", "Gnd2"]);
  await page.locator("#tg-run-now").click();

  await expect(page.locator("#tg-msg")).toHaveText("Started 4 flows.");
  await expect.poll(() => starts.length).toBe(4);
  expect(starts.map((payload) => `${payload.src}->${payload.dst}`).sort()).toEqual(
    ["Gnd0->Gnd1", "Gnd0->Gnd2", "Gnd1->Gnd1", "Gnd1->Gnd2"].sort(),
  );
  await expect(page.locator(".queue-item")).toHaveCount(4);
  await expect(page.locator(".queue-status").first()).toHaveText("running");
});

test("Run Now reports partial success and leaves failures in the queue", async ({
  page,
}) => {
  await mockTraffic(page);
  let nextJob = 0;

  await page.route("**/api/traffic/ping", async (route) => {
    nextJob += 1;
    if (nextJob === 2) {
      await route.fulfill({
        status: 500,
        json: { ok: false, error: "start failed" },
      });
      return;
    }
    await route.fulfill({ json: { ok: true, job_id: `job-${nextJob}` } });
  });
  await page.route("**/api/traffic/status**", async (route) => {
    await route.fulfill({ json: { ok: true, status: "running" } });
  });

  await page.goto("/traffic");
  await page.locator("#tg-tool").selectOption("ping");
  await selectEndpoints(page, ["Gnd0", "Gnd1"], ["Gnd1", "Gnd2"]);
  await page.locator("#tg-run-now").click();

  await expect(page.locator("#tg-msg")).toHaveText(
    "Started 3 of 4 flows; see the queue.",
  );
  await expect(page.locator(".queue-item .queue-error")).toHaveCount(1);
  await expect(page.locator(".queue-item")).toHaveCount(4);
});

test("iperf3 omits the manual port and explains automatic assignment", async ({
  page,
}) => {
  await mockTraffic(page);
  await page.goto("/traffic");

  await expect(page.locator("#tg-port")).toHaveCount(0);
  await expect(page.locator("#tg-port-note")).toContainText(
    "assigned automatically per flow",
  );

  await selectEndpoints(page, ["Gnd0"], ["Gnd1"]);
  await page.locator("#tg-add-queue").click();
  await expect(page.locator(".queue-item")).toHaveCount(1);

  const [item] = await queuedItems(page);
  expect(item.kind).toBe("iperf3");
  expect(item.payload).not.toHaveProperty("port");
});

test("unlimited UDP with multiple flows is blocked until bandwidth is finite", async ({
  page,
}) => {
  await mockTraffic(page);
  await page.goto("/traffic");

  await page.locator("#tg-proto").selectOption("UDP");
  await selectEndpoints(page, ["Gnd0", "Gnd1"], ["Gnd1", "Gnd2"]);
  await page.locator("#tg-add-queue").click();

  await expect(page.locator("#tg-msg")).toContainText(
    "UDP bandwidth 0 means unlimited",
  );
  await expect(page.locator(".queue-item")).toHaveCount(0);

  await page.locator("#tg-bandwidth").fill("10");
  await page.locator("#tg-add-queue").click();

  await expect(page.locator(".queue-item")).toHaveCount(4);
});

test("empty endpoint selections are blocked with a visible message", async ({
  page,
}) => {
  await mockTraffic(page);
  await page.goto("/traffic");

  await page.locator("#tg-src").selectOption([]);
  await page.locator("#tg-dst").selectOption([]);
  await expect(page.locator("#tg-pair-count")).toHaveText(
    "0 sources × 0 destinations = 0 flows",
  );

  await page.locator("#tg-add-queue").click();

  await expect(page.locator("#tg-msg")).toHaveText(
    "Select at least one source and one destination.",
  );
  await expect(page.locator(".queue-item")).toHaveCount(0);
});

test("more than 100 pairs is blocked with a visible message", async ({
  page,
}) => {
  const manyNodes = Array.from({ length: 11 }, (_, index) => ({
    name: `N${index}`,
    type: "ground_station",
    label: `N${index}`,
  }));
  await mockTraffic(page, manyNodes);
  await page.goto("/traffic");

  const allNames = manyNodes.map((node) => node.name);
  await selectEndpoints(page, allNames, allNames);
  await expect(page.locator("#tg-pair-count")).toContainText("121 flows");

  await page.locator("#tg-add-queue").click();

  await expect(page.locator("#tg-msg")).toHaveText(
    "That would create 121 flows, but the limit is 100. Select fewer endpoints.",
  );
  await expect(page.locator(".queue-item")).toHaveCount(0);
});

test("swap exchanges the complete source and destination sets", async ({
  page,
}) => {
  await mockTraffic(page);
  await page.goto("/traffic");

  await selectEndpoints(page, ["Gnd0", "Gnd1"], ["Gnd2"]);
  await page.locator("#tg-swap").click();

  await expect(page.locator("#tg-src")).toHaveValues(["Gnd2"]);
  await expect(page.locator("#tg-dst")).toHaveValues(["Gnd0", "Gnd1"]);
  await expect(page.locator("#tg-msg")).toHaveText(
    "Swapped sources and destinations.",
  );
  await expect(page.locator("#tg-pair-count")).toHaveText(
    "1 source × 2 destinations = 2 flows",
  );

  await page.locator("#tg-src").selectOption([]);
  await page.locator("#tg-swap").click();
  await expect(page.locator("#tg-msg")).toHaveText(
    "Select at least one source and one destination before swapping.",
  );
});

test("reloading nodes preserves endpoint selections that still exist", async ({
  page,
}) => {
  let withSatellite = false;
  const ground = { name: "Gnd0", type: "ground_station", label: "Gnd0" };
  const secondGround = { name: "Gnd1", type: "ground_station", label: "Gnd1" };
  const satellite = { name: "Sat0", type: "satellite", label: "Sat0" };

  await page.route("**/api/traffic/nodes", async (route) => {
    const nodes = withSatellite
      ? [ground, secondGround, satellite]
      : [ground, secondGround];
    await route.fulfill({ json: { ok: true, nodes } });
  });
  await page.route("**/api/satellites/addressable", async (route) => {
    if (route.request().method() === "POST") {
      withSatellite = Boolean(route.request().postDataJSON()?.enabled);
      await route.fulfill({
        json: {
          ok: true,
          enabled: withSatellite,
          updated: withSatellite ? 1 : 0,
          routing_refresh_required: false,
        },
      });
      return;
    }
    await route.fulfill({
      json: {
        ok: true,
        addressable: withSatellite ? ["Sat0"] : [],
        count: withSatellite ? 1 : 0,
        total: 3,
        routing_refresh_required: false,
      },
    });
  });

  await page.goto("/traffic");
  await selectEndpoints(page, ["Gnd0"], ["Gnd1"]);

  await page.locator("#tg-satellites").check();
  await expect(page.locator("#tg-src option[value='Sat0']")).toHaveCount(1);
  await expect(page.locator("#tg-src")).toHaveValues(["Gnd0"]);
  await expect(page.locator("#tg-dst")).toHaveValues(["Gnd1"]);
  await expect(page.locator("#tg-pair-count")).toHaveText(
    "1 source × 1 destination = 1 flow",
  );

  await page.locator("#tg-src").selectOption(["Sat0"]);
  await page.locator("#tg-satellites").uncheck();
  await expect(page.locator("#tg-src option[value='Sat0']")).toHaveCount(0);
  await expect(page.locator("#tg-src")).toHaveValues(["Gnd0"]);
  await expect(page.locator("#tg-dst")).toHaveValues(["Gnd1"]);
});
