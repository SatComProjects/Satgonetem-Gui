import { expect, test } from "@playwright/test";

import { projectPayload } from "./project.js";

const pages = [
  ["/", "Dashboard"],
  ["/nodes", "Nodes"],
  ["/traffic", "Traffic Generator"],
  ["/new_project", "Create New Project"],
  ["/ground_stations", "Select Ground Stations"],
];

for (const [path, heading] of pages) {
  test(`${path} renders without page errors`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const response = await page.goto(path);
    expect(response.ok()).toBeTruthy();
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
    await expect(page.locator("[onclick], [onchange]")).toHaveCount(0);
  });
}

test("world page shell renders", async ({ page }) => {
  const response = await page.goto("/world");
  expect(response.ok()).toBeTruthy();
  await expect(page.getByRole("heading", { name: "World View" })).toBeVisible();
});


test("navigation hides Topology, Connectivity, Coverage, Link Budget, Experiments, and Nodes tabs", async ({ page }) => {
  await page.goto("/");

  for (const href of [
    "/nodes",
    "/topology",
    "/connectivity",
    "/coverage",
    "/link-budget",
    "/experiments",
  ]) {
    await expect(page.locator(`nav a[href="${href}"]`)).toBeHidden();
  }
  for (const href of ["/", "/world", "/traffic", "/monitor", "/matrix", "/new_project", "/projects"]) {
    await expect(page.locator(`nav a[href="${href}"]`)).toBeVisible();
  }
});


test("queue header is a keyboard-accessible button", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: /Job Queue/ }),
  ).toBeVisible();
});


test("dashboard exposes accessible simulation transport controls", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator("#sim-start")).toBeVisible();
  await expect(page.locator("#sim-step")).toBeVisible();
  await expect(page.locator("#sim-reset")).toBeVisible();
  await expect(page.locator("#sim-seek-step")).toBeVisible();
  await expect(page.locator("#sim-progress")).toHaveAttribute(
    "role",
    "progressbar",
  );
});


test("queue items add and remove by stable ID", async ({ page }) => {
  await page.goto("/traffic");
  await page.waitForLoadState("networkidle");

  const queueUrl = await page.evaluate(() => {
    const script = document.querySelector('script[src*="/static/queue.js"]');
    return script ? script.getAttribute("src") : "/static/queue.js";
  });
  await page.evaluate(async (url) => {
    const queue = await import(url);
    queue.jqAdd({
      kind: "ping",
      payload: { src: "Sat0", dst: "Sat1" },
      label: "queue regression",
      delay: 0,
    });
  }, queueUrl);

  await expect(page.locator(".queue-item")).toHaveCount(1);
  await page.locator('[data-action="remove"]').click();
  await expect(page.locator(".queue-item")).toHaveCount(0);
});


test("ground-station selections from two presets survive apply", async ({ page }) => {
  await page.goto("/ground_stations");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#station_tbody tr").first()).toBeVisible();

  await page.locator("#station_tbody input[type=checkbox]").first().check();
  await page.selectOption("#preset_select", { index: 1 });
  await page.locator("#station_tbody input[type=checkbox]").first().check();
  await page.click("#apply_btn");
  await page.waitForURL("**/new_project");

  await expect(page.locator("#gs_count_label")).toHaveText("2 station(s) selected");
});


test("new project syncs shell and ground whitelists when LEO is removed", async ({ page }) => {
  await page.goto("/ground_stations");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#station_tbody tr").first()).toBeVisible();
  await page.locator("#station_tbody input[type=checkbox]").first().check();
  await page.click("#apply_btn");
  await page.waitForURL("**/new_project");

  // Delete the default LEO shell so only MEO remains.
  await page.locator("#shell_list li").first().locator("button").click();
  await expect(page.locator("#shell_list li")).toHaveCount(1);
  await expect(page.locator("#shell_list")).toContainText("MEO");

  await page.fill("#g_id", "Gateways");
  await page.selectOption("#g_strategy", "best-angle-until-disconnection");
  await page.click("#add_ground_btn");

  const grounds = JSON.parse(await page.locator("#ground_objects_properties_json").inputValue());
  const shells = JSON.parse(await page.locator("#walker_shells_json").inputValue());

  expect(grounds[0].connectivity_properties.shells_whitelist).toEqual(["MEO"]);
  expect(shells[0].ground_object_white_list).toEqual(["Gateways"]);
});


test("new project seeds default 100-station ground object", async ({ page }) => {
  await page.goto("/new_project");
  await expect(page.locator("#ground_list li")).toHaveCount(1);
  await expect(page.locator("#ground_list")).toContainText("Ground Stations");
  await expect(page.locator("#ground_list")).toContainText("1 max");

  const grounds = JSON.parse(await page.locator("#ground_objects_properties_json").inputValue());
  expect(grounds[0].stations.length).toBeGreaterThanOrEqual(99);
  expect(grounds[0].connectivity_properties).toMatchObject({
    ground_to_space_connections_strategy: "best-angle-until-disconnection",
    elevation_above_horizon: 10,
    maximum_connected_satellites: 1,
  });
});


test("dashboard disables Docker start when total nodes exceed 1000", async ({ page }) => {
  await page.route("**/api/status", async (route) => {
    await route.fulfill({
      json: {
        constellation_loaded: true,
        satellites: 950,
        ground_stations: 51,
        links: 2000,
        gonetem_is_on: false,
        simulation_updating: false,
        current_step: 0,
        current_time: null,
        total_steps: 10,
        simulation_rate: 1.0,
        last_simulation_error: null,
      },
    });
  });

  await page.goto("/");
  await expect(page.locator("#btn-gonetem")).toBeDisabled();
  await expect(page.locator("#gonetem-limit-msg")).toContainText("1001");
  await expect(page.locator("#gonetem-limit-msg")).toContainText("1000");
});


test("dashboard disables OSPF and IS-IS when satellites exceed 200", async ({ page }) => {
  await page.route("**/api/status", async (route) => {
    await route.fulfill({
      json: {
        constellation_loaded: true,
        satellites: 201,
        ground_stations: 10,
        links: 600,
        gonetem_is_on: true,
        simulation_updating: false,
        current_step: 0,
        current_time: null,
        total_steps: 10,
        simulation_rate: 1.0,
        last_simulation_error: null,
      },
    });
  });

  await page.goto("/");
  await expect(page.locator('#routing-method option[value="dynamic-ospf"]')).toBeDisabled();
  await expect(page.locator('#routing-method option[value="dynamic-isis"]')).toBeDisabled();
  await expect(page.locator('#routing-method option[value="static"]')).toBeEnabled();
  await expect(page.locator('#routing-method option[value="sr-mpls"]')).toBeEnabled();
  await expect(page.locator("#routing-limit-msg")).toContainText("201");
  await expect(page.locator("#routing-limit-msg")).toContainText("200");
});


test("edit page populates an existing project", async ({ page, request }) => {
  const name = `E2EEdit${Date.now()}`;
  const create = await request.post("/api/project/create", {
    data: projectPayload(name),
  });
  expect(create.ok()).toBeTruthy();
  await expect
    .poll(async () => {
      const response = await request.get("/api/project/status");
      return (await response.json()).state;
    })
    .toBe("loaded");

  await page.goto(`/new_project?edit=${encodeURIComponent(name)}`);
  await expect(page.locator('[name="name"]')).toHaveValue(name);
  await expect(page.locator("#ground_list")).toContainText("1 station(s)");

  await page.goto("/nodes");
  await expect(page.locator(".node-row").first()).toBeVisible();
  await page.locator(".node-row").first().click();
  await expect(page.locator(".node-detail").first()).toContainText("Position");

  await page.goto("/");
  await expect(page.locator("#val-satellites")).toHaveText("100");

  await page.goto("/traffic");
  await expect(page.locator("#tg-src option")).toHaveCount(1);
  await expect(page.locator("#tg-src option").first()).toHaveText("Gnd100 (Berlin)");
  await page.selectOption("#tg-src", "Gnd100");
  await page.selectOption("#tg-dst", "Gnd100");
  await page.click("#tg-add-queue");
  await expect(page.locator(".queue-item")).toHaveCount(1);
});


test("world view shows a fallback when WebGL is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (String(type).startsWith("webgl")) return null;
      return original.call(this, type, ...args);
    };
  });

  await page.goto("/world");
  await expect(page.locator("#world-fallback")).toBeVisible();
  await expect(page.locator("#world")).toBeHidden();
});
