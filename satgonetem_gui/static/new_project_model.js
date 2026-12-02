/** Pure helpers for the new-project form. */

export function normalizeProjectName(value) {
  return String(value ?? "").trim();
}

export function validateShellNumbers(planes, satellitesPerPlane, inclination, revolutions) {
  if (!Number.isInteger(planes) || planes < 1 || planes > 1000) {
    return "Planes must be an integer between 1 and 1000.";
  }
  if (
    !Number.isInteger(satellitesPerPlane) ||
    satellitesPerPlane < 1 ||
    satellitesPerPlane > 1000
  ) {
    return "Satellites per plane must be an integer between 1 and 1000.";
  }
  if (planes * satellitesPerPlane > 10000) {
    return "A shell cannot exceed 10000 satellites.";
  }
  if (!Number.isFinite(inclination) || inclination < 0 || inclination > 180) {
    return "Inclination must be between 0 and 180 degrees.";
  }
  if (!Number.isFinite(revolutions) || revolutions < 0 || revolutions > 100) {
    return "Revolutions per day must be between 0 and 100.";
  }
  return null;
}

export function validateGroundNumbers(elevation, maxConnected) {
  if (!Number.isFinite(elevation) || elevation < 0 || elevation > 90) {
    return "Elevation must be between 0 and 90 degrees.";
  }
  if (!Number.isInteger(maxConnected) || maxConnected < 1 || maxConnected > 10000) {
    return "Maximum connected satellites must be between 1 and 10000.";
  }
  return null;
}

function uniqueIds(items, extract) {
  const seen = new Set();
  const result = [];
  for (const item of items || []) {
    const id = String(extract(item) ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function resolveWhitelist(existing, availableIds) {
  const availableSet = new Set(availableIds);
  const valid = [];
  const seen = new Set();
  if (Array.isArray(existing)) {
    for (const entry of existing) {
      const id = String(entry ?? "").trim();
      if (!id || !availableSet.has(id) || seen.has(id)) continue;
      seen.add(id);
      valid.push(id);
    }
  }
  return valid.length > 0 ? valid : availableIds.slice();
}

export function syncWhitelists(shells, grounds) {
  const shellIds = uniqueIds(shells, (shell) => shell?.constellation_property?.identifier);
  const groundIds = uniqueIds(grounds, (ground) => ground?.identifier);

  const syncedShells = (shells || []).map((shell) => ({
    ...shell,
    ground_object_white_list: resolveWhitelist(shell?.ground_object_white_list, groundIds),
  }));

  const syncedGrounds = (grounds || []).map((ground) => {
    const cp = ground?.connectivity_properties || {};
    const {
      shell_white_lists: legacyWhitelist,
      shells_whitelist: currentWhitelist,
      ...restCp
    } = cp;
    const rawWhitelist =
      Array.isArray(currentWhitelist) && currentWhitelist.length > 0
        ? currentWhitelist
        : legacyWhitelist;
    return {
      ...ground,
      connectivity_properties: {
        ...restCp,
        shells_whitelist: resolveWhitelist(rawWhitelist, shellIds),
      },
    };
  });

  return { shells: syncedShells, grounds: syncedGrounds };
}

export const DEFAULT_GROUND_PRESET_NAME = "100_ground_stations";

export function buildDefaultGroundObject(presets) {
  const list = Array.isArray(presets) ? presets : [];
  const preset =
    list.find((entry) => entry?.name === DEFAULT_GROUND_PRESET_NAME) ||
    list.find((entry) => Array.isArray(entry?.stations) && entry.stations.length > 0);
  if (!preset || !Array.isArray(preset.stations) || preset.stations.length === 0) {
    return null;
  }
  return {
    identifier: "Ground Stations",
    stations: preset.stations.slice(),
    type: "ground_station",
    connectivity_properties: {
      ground_to_space_connections_strategy: "best-angle-until-disconnection",
      elevation_above_horizon: 10,
      maximum_satellite_range_distance: 1500.0,
      shells_whitelist: [],
      maximum_connected_satellites: 1,
    },
  };
}
