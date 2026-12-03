import { describe, expect, it } from "vitest";

import {
  isCapturableInterface,
  isMplsRoutingMethod,
  parseForwardingLine,
  parseIpRouteLine,
  parseMplsRouteLine,
} from "../satgonetem_gui/static/routing_table_model.js";

describe("routing_table_model", () => {
  it("parses IPv4 ip route show lines including MPLS encap", () => {
    expect(parseIpRouteLine("default via 10.0.0.1 dev eth0")).toEqual({
      destination: "default",
      gateway: "10.0.0.1",
      dev: "eth0",
      details: "",
    });
    expect(
      parseIpRouteLine(
        "10.2.0.0/16 encap mpls 16002/16005 via 10.0.0.2 dev eth0",
      ),
    ).toEqual({
      destination: "10.2.0.0/16",
      gateway: "10.0.0.2",
      dev: "eth0",
      details: "encap mpls 16002/16005",
    });
    expect(
      parseIpRouteLine("10.0.0.0/30 dev eth0 proto kernel scope link"),
    ).toEqual({
      destination: "10.0.0.0/30",
      gateway: "-",
      dev: "eth0",
      details: "proto kernel scope link",
    });
  });

  it("parses ip -f mpls route show lines", () => {
    expect(parseMplsRouteLine("16001 via inet 10.0.0.2 dev eth0")).toEqual({
      label: "16001",
      action: "pop",
      nextHop: "10.0.0.2",
      dev: "eth0",
    });
    expect(
      parseMplsRouteLine("16002 as to 16002 via inet 10.0.0.6 dev eth1"),
    ).toEqual({
      label: "16002",
      action: "swap 16002",
      nextHop: "10.0.0.6",
      dev: "eth1",
    });
    expect(parseMplsRouteLine("16003 dev lo")).toEqual({
      label: "16003",
      action: "local",
      nextHop: "-",
      dev: "lo",
    });
  });

  it("parses satellite forwarding table lines from model and FRR", () => {
    expect(
      parseForwardingLine("10.2.0.0/16 via 10.0.0.2 dev eth0 (Gnd1)"),
    ).toEqual({
      prefix: "10.2.0.0/16",
      nextHop: "10.0.0.2",
      dev: "eth0",
      info: "Gnd1",
    });
    expect(
      parseForwardingLine("O>* 10.2.0.0/16 [110/10] via 10.0.0.2, eth0"),
    ).toEqual({
      prefix: "10.2.0.0/16",
      nextHop: "10.0.0.2",
      dev: "eth0",
      info: "O>* [110/10]",
    });
  });

  it("identifies MPLS routing methods and capturable eth interfaces", () => {
    expect(isMplsRoutingMethod("sr-mpls")).toBe(true);
    expect(isMplsRoutingMethod("dynamic-isis")).toBe(true);
    expect(isMplsRoutingMethod("static")).toBe(false);
    expect(isMplsRoutingMethod(null)).toBe(false);

    expect(isCapturableInterface({ iname: "eth0" })).toBe(true);
    expect(isCapturableInterface({ iname: "eth12" })).toBe(true);
    expect(isCapturableInterface({ iname: "lo" })).toBe(false);
    expect(isCapturableInterface(null)).toBe(false);
  });
});
