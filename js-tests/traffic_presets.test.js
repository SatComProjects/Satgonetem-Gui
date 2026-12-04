import { describe, expect, it } from "vitest";

import {
  MAX_PRESETS,
  PRESETS_VERSION,
  findPreset,
  normalizePresetName,
  normalizePresets,
  presetFromFields,
  removePreset,
  upsertPreset,
} from "../satgonetem_gui/static/traffic_presets.js";

const fields = {
  tool: "ping",
  sources: ["Gnd0"],
  destinations: ["Gnd1"],
  delay: "0",
  pingCount: "5",
};

describe("traffic presets", () => {
  it("uses the multi-endpoint envelope version", () => {
    expect(PRESETS_VERSION).toBe(2);
  });

  it("normalizes names and rejects incomplete presets", () => {
    expect(normalizePresetName("  Berlin   to Oslo  ")).toBe("Berlin to Oslo");
    expect(normalizePresetName(null)).toBe("");
    expect(presetFromFields("  Demo  ", fields)).toEqual({
      name: "Demo",
      fields,
    });
    expect(presetFromFields("", fields)).toBeNull();
    expect(presetFromFields("Demo", { ...fields, tool: "bogus" })).toBeNull();
    expect(presetFromFields("Demo", { ...fields, sources: [] })).toBeNull();
    expect(presetFromFields("Demo", { ...fields, destinations: [] })).toBeNull();
    expect(
      presetFromFields("Demo", {
        tool: "ping",
        src: "",
        dst: "Gnd1",
      }),
    ).toBeNull();
  });

  it("trims, drops invalid entries, and dedupes endpoint arrays", () => {
    const preset = presetFromFields("Demo", {
      ...fields,
      sources: [" Gnd0 ", "Gnd0", "", null, 42, "Gnd1"],
      destinations: [" Gnd1", "Gnd1", "  ", "Gnd2"],
    });

    expect(preset).not.toBeNull();
    expect(preset.fields.sources).toEqual(["Gnd0", "Gnd1"]);
    expect(preset.fields.destinations).toEqual(["Gnd1", "Gnd2"]);
    expect(preset.fields.delay).toBe("0");
    expect(preset.fields.pingCount).toBe("5");
  });

  it("migrates legacy scalar endpoints and drops src/dst keys", () => {
    const preset = presetFromFields("Legacy", {
      tool: "ping",
      src: " Gnd0 ",
      dst: "Gnd1",
      delay: "0",
      pingCount: "5",
    });

    expect(preset).toEqual({
      name: "Legacy",
      fields: {
        tool: "ping",
        sources: ["Gnd0"],
        destinations: ["Gnd1"],
        delay: "0",
        pingCount: "5",
      },
    });
    expect(preset.fields).not.toHaveProperty("src");
    expect(preset.fields).not.toHaveProperty("dst");
  });

  it("ignores legacy scalars when endpoint arrays exist", () => {
    const preset = presetFromFields("Mixed", {
      ...fields,
      src: "Ignored",
      dst: "Ignored",
    });

    expect(preset.fields.sources).toEqual(["Gnd0"]);
    expect(preset.fields.destinations).toEqual(["Gnd1"]);
    expect(preset.fields).not.toHaveProperty("src");
    expect(preset.fields).not.toHaveProperty("dst");
  });

  it("upgrades stored version 1 presets and drops malformed entries", () => {
    const presets = normalizePresets({
      version: 1,
      presets: [
        {
          name: "One",
          fields: {
            tool: "ping",
            src: "Gnd0",
            dst: "Gnd1",
            delay: "0",
            pingCount: "5",
          },
        },
        { name: " one ", fields: { ...fields, sources: ["Other"] } },
        { name: "", fields },
        { name: "Two", fields: { ...fields, tool: "bad" } },
        { name: "Empty", fields: { ...fields, sources: [] } },
        {
          name: "Three",
          fields: { ...fields, sources: ["Gnd2"], destinations: ["Gnd3"] },
        },
        null,
      ],
    });

    expect(presets.version).toBe(2);
    expect(presets.presets.map((preset) => preset.name)).toEqual([
      "One",
      "Three",
    ]);
    expect(presets.presets[0].fields).toEqual({
      tool: "ping",
      sources: ["Gnd0"],
      destinations: ["Gnd1"],
      delay: "0",
      pingCount: "5",
    });
    expect(presets.presets[0].fields).not.toHaveProperty("src");
    expect(presets.presets[0].fields).not.toHaveProperty("dst");
  });

  it("upserts case-insensitively and finds by name", () => {
    let collection = upsertPreset(null, { name: "Demo", fields });
    collection = upsertPreset(collection, {
      name: "demo",
      fields: { ...fields, sources: ["Gnd2"] },
    });

    expect(collection.version).toBe(2);
    expect(collection.presets).toHaveLength(1);
    expect(collection.presets[0].name).toBe("demo");
    expect(collection.presets[0].fields.sources).toEqual(["Gnd2"]);
    expect(collection.presets[0].fields).not.toHaveProperty("src");
    expect(findPreset(collection, "DEMO").name).toBe("demo");
    expect(findPreset(collection, "missing")).toBeNull();
    expect(findPreset(collection, "")).toBeNull();
  });

  it("normalizes legacy scalar fields through upsertPreset", () => {
    const collection = upsertPreset(null, {
      name: "Legacy",
      fields: { tool: "ping", src: "Gnd0", dst: "Gnd1" },
    });

    expect(collection.presets[0].fields).toEqual({
      tool: "ping",
      sources: ["Gnd0"],
      destinations: ["Gnd1"],
    });
  });

  it("caps the collection and removes presets", () => {
    let collection = null;
    for (let index = 0; index < MAX_PRESETS + 2; index += 1) {
      collection = upsertPreset(collection, {
        name: `Preset ${index}`,
        fields,
      });
    }

    expect(collection.presets).toHaveLength(MAX_PRESETS);
    expect(collection.presets[0].name).toBe("Preset 2");
    expect(collection.presets.at(-1).name).toBe(`Preset ${MAX_PRESETS + 1}`);

    collection = removePreset(collection, "preset 2");
    expect(collection.presets).toHaveLength(MAX_PRESETS - 1);
    expect(findPreset(collection, "Preset 2")).toBeNull();
  });
});
