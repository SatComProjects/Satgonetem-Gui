/** Pure parsing and classification helpers for node routing, MPLS, and forwarding tables. */

const ETH_IFACE_RE = /^eth\d+$/;

/**
 * Return true when the active routing method programs kernel MPLS routes.
 * @param {string|null|undefined} method
 */
export function isMplsRoutingMethod(method) {
  const normalized = String(method || "").trim().toLowerCase();
  return normalized.includes("mpls") || normalized === "dynamic-isis";
}

/**
 * Return true when an interface can be captured via GoNetEm's NodeCapture RPC.
 * @param {{ iname?: string }|null|undefined} iface
 */
export function isCapturableInterface(iface) {
  return ETH_IFACE_RE.test(String(iface?.iname || "").trim());
}

/**
 * Parse one Linux ``ip route show`` line into table columns.
 * @param {string} line
 */
export function parseIpRouteLine(line) {
  const tokens = String(line || "").trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    return { destination: "-", gateway: "-", dev: "-", details: "" };
  }
  const destination = tokens[0];
  let gateway = "-";
  let dev = "-";
  const details = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "via" && i + 1 < tokens.length) {
      gateway = tokens[i + 1];
      i += 1;
    } else if (token === "dev" && i + 1 < tokens.length) {
      dev = tokens[i + 1];
      i += 1;
    } else {
      details.push(token);
    }
  }
  return { destination, gateway, dev, details: details.join(" ") };
}

/**
 * Parse one Linux ``ip -f mpls route show`` line into table columns.
 * @param {string} line
 */
export function parseMplsRouteLine(line) {
  const tokens = String(line || "").trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    return { label: "-", action: "-", nextHop: "-", dev: "-" };
  }
  const label = tokens[0];
  let action = "pop";
  let nextHop = "-";
  let dev = "-";
  let hasVia = false;

  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "as" && tokens[i + 1] === "to" && i + 2 < tokens.length) {
      action = `swap ${tokens[i + 2]}`;
      i += 2;
    } else if (token === "via" && i + 1 < tokens.length) {
      hasVia = true;
      if (
        (tokens[i + 1] === "inet" || tokens[i + 1] === "inet6") &&
        i + 2 < tokens.length
      ) {
        nextHop = tokens[i + 2];
        i += 2;
      } else {
        nextHop = tokens[i + 1];
        i += 1;
      }
    } else if (token === "dev" && i + 1 < tokens.length) {
      dev = tokens[i + 1];
      i += 1;
    }
  }
  if (!hasVia && action === "pop") {
    action = dev === "lo" ? "local" : "forward";
  }
  return { label, action, nextHop, dev };
}

/**
 * Parse one satellite forwarding table line (in-memory RoutingEntry or FRR ``show ip route``).
 * @param {string} line
 */
export function parseForwardingLine(line) {
  const text = String(line || "").trim();
  if (!text) {
    return { prefix: "-", nextHop: "-", dev: "-", info: "" };
  }

  // Format: "10.2.0.0/16 via 10.0.0.2 dev eth0 (Gnd1)"
  const modelMatch = text.match(
    /^(\S+)\s+via\s+(\S+)\s+dev\s+(\S+)(?:\s+\((.+)\))?$/,
  );
  if (modelMatch) {
    return {
      prefix: modelMatch[1],
      nextHop: modelMatch[2],
      dev: modelMatch[3],
      info: modelMatch[4] || "",
    };
  }

  // Format: "O>* 10.2.0.0/16 [110/10] via 10.0.0.2, eth0"
  const frrMatch = text.match(
    /^([A-Za-z>*]+)\s+(\S+)\s+(\[\d+\/\d+\])\s+via\s+([^,\s]+),?\s*(\S+)?(.*)$/,
  );
  if (frrMatch) {
    const trailing = (frrMatch[6] || "").trim();
    const info = [frrMatch[1], frrMatch[3], trailing].filter(Boolean).join(" ");
    return {
      prefix: frrMatch[2],
      nextHop: frrMatch[4],
      dev: frrMatch[5] || "-",
      info,
    };
  }

  return { prefix: text, nextHop: "-", dev: "-", info: "" };
}
