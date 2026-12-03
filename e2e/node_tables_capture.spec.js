import { expect, test } from "@playwright/test";

const nodes = [
  {
    id: 0,
    name: "Sat0",
    type: "satellite",
    position: { latitude: 10, longitude: 20, altitude: 550 },
  },
  {
    id: 1,
    name: "Gnd0",
    type: "ground_station",
    city: "Berlin",
    position: { latitude: 52.5, longitude: 13.4, altitude: 0 },
  },
];

const sat0Detail = {
  ok: true,
  node: {
    name: "Sat0",
    type: "satellite",
    id: 0,
    position: { latitude: 10, longitude: 20, altitude: 550 },
    interfaces: [
      {
        name: "Sat0-Gnd0",
        iname: "eth0",
        ipv4: "10.0.0.1/30",
        type: "GroundStationLink",
        is_active: true,
        peer_name: "Gnd0",
      },
    ],
    loopback: { ipv4: "10.10.0.1/32" },
    routing_table: ["10.2.0.0/16 encap mpls 16002 via 10.0.0.2 dev eth0"],
    routing_method: "sr-mpls",
    mpls_routing_table: ["16001 via inet 10.0.0.2 dev eth0"],
    forwarding_table: ["10.2.0.0/16 via 10.0.0.2 dev eth0 (Gnd0)"],
    default_qos_is_on: true,
    program_specific_qos_is_on: false,
    addressable: true,
  },
};

test("nodes tab displays routing, MPLS, forwarding tables and launches Wireshark capture", async ({
  page,
}) => {
  let captureCalled = false;

  await page.route("**/api/nodes?*", async (route) => {
    await route.fulfill({ json: nodes });
  });
  await page.route("**/api/nodes", async (route) => {
    await route.fulfill({ json: nodes });
  });
  await page.route("**/api/links*", async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route("**/api/topology/health", async (route) => {
    await route.fulfill({
      json: { ok: true, summary: {}, checks: [] },
    });
  });
  await page.route("**/api/nodes/Sat0", async (route) => {
    await route.fulfill({ json: sat0Detail });
  });
  await page.route("**/api/nodes/Sat0/interfaces/eth0/capture", async (route) => {
    captureCalled = true;
    await route.fulfill({
      json: {
        ok: true,
        node: "Sat0",
        interface: "eth0",
        if_index: 0,
        pid: 12345,
        message: "Launched Wireshark capture on Sat0 (eth0).",
      },
    });
  });

  await page.goto("/nodes");
  await expect(page.locator("#row-Sat0")).toBeVisible();
  await page.locator("#row-Sat0 .node-toggle").click();

  const detail = page.locator("#detail-Sat0");
  await expect(detail).toContainText("10.2.0.0/16");
  await expect(detail).toContainText("MPLS Route Table (ip -f mpls route)");
  await expect(detail).toContainText("16001");
  await expect(detail).toContainText("Forwarding Table");
  await expect(detail).toContainText("Gnd0");

  const captureBtn = detail.locator('[data-action="capture-interface"]');
  await expect(captureBtn).toBeVisible();
  await captureBtn.click();

  await expect.poll(() => captureCalled).toBe(true);
  await expect(page.locator("#nodes-msg")).toContainText(
    "Launched Wireshark capture on Sat0 (eth0).",
  );
});
