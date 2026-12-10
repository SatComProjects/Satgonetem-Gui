import { describe, expect, it } from "vitest";

import {
  MAX_DOCKER_NODES,
  MAX_DYNAMIC_ROUTING_SATELLITES,
  dockerStartBlockedReason,
  dynamicRoutingBlockedReason,
  isRoutingMethodAllowed,
} from "../satgonetem_gui/static/dashboard_model.js";

describe("dashboard Docker start guard", () => {
  it("allows starting containers up to 2000 total nodes", () => {
    expect(MAX_DOCKER_NODES).toBe(2000);
    expect(
      dockerStartBlockedReason({
        constellation_loaded: true,
        gonetem_is_on: false,
        satellites: 1900,
        ground_stations: 100,
      }),
    ).toBeNull();
  });

  it("blocks starting containers when total nodes exceed 2000", () => {
    const reason = dockerStartBlockedReason({
      constellation_loaded: true,
      gonetem_is_on: false,
      satellites: 1950,
      ground_stations: 51,
    });
    expect(reason).toContain("2001");
    expect(reason).toContain("2000");
  });

  it("does not block stopping already-running containers or unloaded state", () => {
    expect(
      dockerStartBlockedReason({
        constellation_loaded: true,
        gonetem_is_on: true,
        satellites: 2500,
        ground_stations: 100,
      }),
    ).toBeNull();
    expect(
      dockerStartBlockedReason({
        constellation_loaded: false,
        gonetem_is_on: false,
        satellites: 0,
        ground_stations: 0,
      }),
    ).toBeNull();
  });

  it("blocks OSPF and IS-IS when satellites exceed 200 while allowing static and SR-MPLS", () => {
    expect(MAX_DYNAMIC_ROUTING_SATELLITES).toBe(200);
    const atLimit = {
      constellation_loaded: true,
      satellites: 200,
      ground_stations: 100,
    };
    expect(dynamicRoutingBlockedReason(atLimit)).toBeNull();
    expect(isRoutingMethodAllowed("dynamic-ospf", atLimit)).toBe(true);
    expect(isRoutingMethodAllowed("dynamic-isis", atLimit)).toBe(true);

    const overLimit = {
      constellation_loaded: true,
      satellites: 201,
      ground_stations: 0,
    };
    const reason = dynamicRoutingBlockedReason(overLimit);
    expect(reason).toContain("201");
    expect(reason).toContain("200");
    expect(isRoutingMethodAllowed("dynamic-ospf", overLimit)).toBe(false);
    expect(isRoutingMethodAllowed("dynamic-isis", overLimit)).toBe(false);
    expect(isRoutingMethodAllowed("static", overLimit)).toBe(true);
    expect(isRoutingMethodAllowed("sr-mpls", overLimit)).toBe(true);
  });
});
