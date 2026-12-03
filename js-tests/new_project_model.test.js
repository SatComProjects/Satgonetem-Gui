import { describe, expect, it } from "vitest";

import {
  buildDefaultGroundObject,
  normalizeProjectName,
  syncWhitelists,
  validateGroundNumbers,
  validateShellNumbers,
} from "../satgonetem_gui/static/new_project_model.js";

describe("new project form model", () => {
  it("trims names so the backend and polling compare the same value", () => {
    expect(normalizeProjectName("  Demo  ")).toBe("Demo");
    expect(normalizeProjectName("Demo")).toBe("Demo");
  });

  it("rejects invalid orbit-shell numbers", () => {
    expect(validateShellNumbers(10, 10, 70, 14.4)).toBeNull();
    expect(validateShellNumbers(0, 10, 70, 14.4)).toMatch("Planes");
    expect(validateShellNumbers(10, 1.5, 70, 14.4)).toMatch("Satellites");
    expect(validateShellNumbers(10, 10, 181, 14.4)).toMatch("Inclination");
    expect(validateShellNumbers(10, 10, 70, 101)).toMatch("Revolutions");
    expect(validateShellNumbers(1000, 1000, 70, 14.4)).toMatch("10000");
  });

  it("rejects invalid ground-object numbers", () => {
    expect(validateGroundNumbers(10, 3)).toBeNull();
    expect(validateGroundNumbers(-1, 3)).toMatch("Elevation");
    expect(validateGroundNumbers(10, 0)).toMatch("Maximum");
  });

  it("normalizes missing and whitespace-only values to empty", () => {
    expect(normalizeProjectName(null)).toBe("");
    expect(normalizeProjectName(undefined)).toBe("");
    expect(normalizeProjectName("   ")).toBe("");
  });

  it("syncs new ground objects and shells to the current project identifiers", () => {
    const shells = [
      {
        type: "delta",
        constellation_property: { identifier: "LEO-1" },
        orbital_connectivity_property: {},
        ground_object_white_list: [],
      },
      {
        type: "star",
        constellation_property: { identifier: "MEO" },
        orbital_connectivity_property: {},
        ground_object_white_list: [],
      },
    ];
    const grounds = [
      {
        identifier: "Gateways",
        type: "ground_station",
        stations: [{ index: 0, name: "Berlin", latitude: 52.52, longitude: 13.405, elevation_m: 34 }],
        connectivity_properties: {
          ground_to_space_connections_strategy: "best-angle-until-disconnection",
          shells_whitelist: [],
        },
      },
    ];

    const synced = syncWhitelists(shells, grounds);

    expect(synced.grounds[0].connectivity_properties.shells_whitelist).toEqual(["LEO-1", "MEO"]);
    expect(synced.grounds[0].connectivity_properties).not.toHaveProperty("shell_white_lists");
    expect(synced.shells[0].ground_object_white_list).toEqual(["Gateways"]);
    expect(synced.shells[1].ground_object_white_list).toEqual(["Gateways"]);
    // Inputs are not mutated so later shell/ground edits re-sync cleanly.
    expect(grounds[0].connectivity_properties.shells_whitelist).toEqual([]);
    expect(shells[0].ground_object_white_list).toEqual([]);
  });

  it("preserves valid custom whitelists and falls back when referenced IDs are deleted", () => {
    const shells = [
      {
        type: "delta",
        constellation_property: { identifier: "MEO" },
        orbital_connectivity_property: {},
        ground_object_white_list: ["DeletedGS"],
      },
      {
        type: "star",
        constellation_property: { identifier: "GEO" },
        orbital_connectivity_property: {},
        ground_object_white_list: ["Gateways"],
      },
    ];
    const grounds = [
      {
        identifier: "Gateways",
        type: "ground_station",
        stations: [],
        connectivity_properties: {
          ground_to_space_connections_strategy: "best-angle-until-disconnection",
          shell_white_lists: ["LEO"],
        },
      },
      {
        identifier: "Terminals",
        type: "ground_station",
        stations: [],
        connectivity_properties: {
          ground_to_space_connections_strategy: "best-angle-until-disconnection",
          shells_whitelist: ["MEO", "RemovedShell"],
        },
      },
    ];

    const synced = syncWhitelists(shells, grounds);

    // Legacy stale ["LEO"] falls back to all current shells.
    expect(synced.grounds[0].connectivity_properties.shells_whitelist).toEqual(["MEO", "GEO"]);
    expect(synced.grounds[0].connectivity_properties).not.toHaveProperty("shell_white_lists");
    // Valid custom subset keeps "MEO" and prunes "RemovedShell".
    expect(synced.grounds[1].connectivity_properties.shells_whitelist).toEqual(["MEO"]);
    // Stale shell whitelist falls back to all current ground objects; valid subset is preserved.
    expect(synced.shells[0].ground_object_white_list).toEqual(["Gateways", "Terminals"]);
    expect(synced.shells[1].ground_object_white_list).toEqual(["Gateways"]);
  });

  it("builds the default ground object from the 100_ground_stations preset", () => {
    const stations = Array.from({ length: 99 }, (_, index) => ({
      index,
      name: `Station ${index}`,
      latitude: 10,
      longitude: 20,
      elevation_m: 0,
    }));
    const presets = [
      { name: "representative", stations: stations.slice(0, 2) },
      { name: "100_ground_stations", stations },
    ];

    const ground = buildDefaultGroundObject(presets);

    expect(ground).not.toBeNull();
    expect(ground.identifier).toBe("Ground Stations");
    expect(ground.type).toBe("ground_station");
    expect(ground.stations).toHaveLength(99);
    expect(ground.connectivity_properties).toMatchObject({
      ground_to_space_connections_strategy: "best-angle-until-disconnection",
      elevation_above_horizon: 10,
      maximum_connected_satellites: 1,
      shells_whitelist: [],
    });
    expect(buildDefaultGroundObject([])).toBeNull();
  });
});
