import { describe, expect, it } from "vitest";

import {
  MAX_FLOW_PAIRS,
  buildTrafficItems,
  buildTrafficPayload,
  trafficPairs,
} from "../satgonetem_gui/static/traffic_model.js";

describe("traffic payload builder", () => {
  it("builds an iperf3 TCP payload without a port", () => {
    const result = buildTrafficPayload({
      tool: "iperf3",
      src: "Sat0",
      dst: "Sat1",
      delay: "0",
      protocol: "TCP",
      duration: "10",
      port: "6000",
      bandwidthMbps: "0",
      parallel: "1",
      interval: "1",
      congestionControl: "bbr",
      windowSize: "",
      bidir: true,
    });

    expect(result.kind).toBe("iperf3");
    expect(result.payload).toMatchObject({
      src: "Sat0",
      dst: "Sat1",
      duration: 10,
      bidir: true,
      congestion_control: "bbr",
    });
    expect(result.payload).not.toHaveProperty("port");
    expect(result.label).toBe("iperf3 Sat0 -> Sat1 (TCP)");
  });

  it("builds a ping payload", () => {
    const result = buildTrafficPayload({
      tool: "ping",
      src: "Sat0",
      dst: "Gnd9",
      pingCount: "3",
      pingTimeout: "1",
      pingInterval: "0.2",
      pingSize: "56",
    });

    expect(result.kind).toBe("ping");
    expect(result.payload).toMatchObject({
      count: 3,
      timeout_sec: 1,
      interval_sec: 0.2,
      packet_size: 56,
    });
    expect(result.label).toContain("ping Sat0 -> Gnd9");
  });

  it("uses defaults for empty and fractional integer fields", () => {
    const result = buildTrafficPayload({
      tool: "iperf3",
      src: "Sat0",
      dst: "Sat1",
      duration: "",
      port: "  ",
      parallel: "4.5",
      bandwidthMbps: "",
      interval: "",
    });

    expect(result.payload).toMatchObject({
      duration: 10,
      parallel: 1,
      bandwidth_mbps: 0,
      interval: 0.1,
      congestion_control: "reno",
    });
    expect(result.payload).not.toHaveProperty("port");
  });

  it("builds an hping3 payload", () => {
    const result = buildTrafficPayload({
      tool: "hping3",
      src: "Sat0",
      dst: "Sat1",
      hpingProto: "udp",
      hpingDport: "80",
      hpingCount: "5",
      hpingSize: "64",
      hpingRate: "interval",
      hpingInterval: "0.5",
      hpingFlags: ["-S"],
    });

    expect(result.kind).toBe("hping3");
    expect(result.payload).toMatchObject({
      proto: "udp",
      dport: 80,
      count: 5,
      size: 64,
      interval: "0.5",
      flags: ["-S"],
    });
  });
});

describe("traffic pair expansion", () => {
  it("exposes the flow-pair cap without enforcing it", () => {
    expect(MAX_FLOW_PAIRS).toBe(100);

    const sources = Array.from({ length: 11 }, (_, index) => `S${index}`);
    const destinations = Array.from({ length: 10 }, (_, index) => `D${index}`);
    expect(trafficPairs(sources, destinations)).toHaveLength(110);
  });

  it("returns the source-major Cartesian product", () => {
    expect(trafficPairs(["S1", "S2"], ["D1", "D2"])).toEqual([
      ["S1", "D1"],
      ["S1", "D2"],
      ["S2", "D1"],
      ["S2", "D2"],
    ]);
  });

  it("allows self-pairs and both directions for overlapping sets", () => {
    expect(trafficPairs(["A"], ["A"])).toEqual([["A", "A"]]);
    expect(trafficPairs(["A", "B"], ["B", "A"])).toEqual([
      ["A", "B"],
      ["A", "A"],
      ["B", "B"],
      ["B", "A"],
    ]);
  });

  it("trims entries, drops empties, and dedupes preserving order", () => {
    expect(
      trafficPairs(
        [" S1 ", "", "S1", null, "S2"],
        [" D1 ", "D1", "  "],
      ),
    ).toEqual([
      ["S1", "D1"],
      ["S2", "D1"],
    ]);
  });

  it("returns no pairs when either side is empty or absent", () => {
    expect(trafficPairs([], ["D1"])).toEqual([]);
    expect(trafficPairs(["S1"], [])).toEqual([]);
    expect(trafficPairs(null, ["D1"])).toEqual([]);
    expect(trafficPairs(["S1"], undefined)).toEqual([]);
  });
});

describe("traffic item generation", () => {
  it("builds one item per pair with shared parameters and unique labels", () => {
    const items = buildTrafficItems({
      tool: "iperf3",
      sources: ["S1", "S2"],
      destinations: ["D1", "D2"],
      delay: "2",
      protocol: "TCP",
      duration: "20",
      port: "6000",
      bandwidthMbps: "5",
      parallel: "2",
      interval: "0.5",
      congestionControl: "cubic",
      windowSize: "128K",
      bidir: false,
    });

    expect(items).toHaveLength(4);
    expect(items.map((item) => [item.payload.src, item.payload.dst])).toEqual([
      ["S1", "D1"],
      ["S1", "D2"],
      ["S2", "D1"],
      ["S2", "D2"],
    ]);
    for (const item of items) {
      expect(item.kind).toBe("iperf3");
      expect(item.delay).toBe(2);
      expect(item.payload).toMatchObject({
        duration: 20,
        bandwidth_mbps: 5,
        parallel: 2,
        interval: 0.5,
        congestion_control: "cubic",
        window_size: "128K",
        bidir: false,
      });
      expect(item.payload).not.toHaveProperty("port");
    }
    expect(new Set(items.map((item) => item.label)).size).toBe(4);
    expect(new Set(items.map((item) => item.payload)).size).toBe(4);
  });

  it("falls back to legacy scalar endpoints", () => {
    const items = buildTrafficItems({
      tool: "ping",
      src: "S1",
      dst: "D1",
      pingCount: "3",
    });

    expect(items).toHaveLength(1);
    expect(items[0].payload).toMatchObject({
      src: "S1",
      dst: "D1",
      count: 3,
    });
  });

  it("returns no items for empty selections", () => {
    expect(
      buildTrafficItems({ tool: "iperf3", sources: [], destinations: ["D1"] }),
    ).toEqual([]);
    expect(
      buildTrafficItems({ tool: "iperf3", sources: ["S1"], destinations: [] }),
    ).toEqual([]);
    expect(
      buildTrafficItems({ tool: "iperf3", src: "", dst: "D1" }),
    ).toEqual([]);
  });
});
