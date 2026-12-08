/** Pure traffic-form payload builder. */

export const MAX_FLOW_PAIRS = 100;

function numberOr(value, fallback) {
  if (value === null || value === undefined) return fallback;
  const text = String(value).trim();
  if (text === "") return fallback;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function intOr(value, fallback) {
  const parsed = numberOr(value, fallback);
  return Number.isInteger(parsed) ? parsed : fallback;
}

function cleanEndpoints(values) {
  if (!Array.isArray(values)) return [];
  const endpoints = [];
  const seen = new Set();
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const endpoint = String(value).trim();
    if (!endpoint || seen.has(endpoint)) continue;
    seen.add(endpoint);
    endpoints.push(endpoint);
  }
  return endpoints;
}

/** Ordered source-major Cartesian product of the selected endpoints. */
export function trafficPairs(sources, destinations) {
  const sourceList = cleanEndpoints(sources);
  const destinationList = cleanEndpoints(destinations);
  if (!sourceList.length || !destinationList.length) return [];
  const pairs = [];
  for (const src of sourceList) {
    for (const dst of destinationList) {
      pairs.push([src, dst]);
    }
  }
  return pairs;
}

export function buildTrafficPayload(fields) {
  const tool = fields.tool || "iperf3";
  const delay = numberOr(fields.delay, 0);
  const src = fields.src || "";
  const dst = fields.dst || "";
  const payload = { src, dst, delay };
  let label = "";

  if (tool === "iperf3") {
    payload.protocol = fields.protocol || "TCP";
    payload.duration = intOr(fields.duration, 10);
    payload.bandwidth_mbps = numberOr(fields.bandwidthMbps, 0);
    payload.parallel = intOr(fields.parallel, 1);
    payload.interval = numberOr(fields.interval, 0.1);
    if (payload.protocol === "TCP") {
      payload.congestion_control = fields.congestionControl || "reno";
      payload.window_size = fields.windowSize || "";
      payload.bidir = Boolean(fields.bidir);
    } else {
      payload.bidir = Boolean(fields.bidirUdp);
    }
    label = `iperf3 ${src} -> ${dst} (${payload.protocol})`;
  } else if (tool === "ping") {
    payload.count = intOr(fields.pingCount, 10);
    payload.timeout_sec = numberOr(fields.pingTimeout, 1);
    payload.interval_sec = numberOr(fields.pingInterval, 0.2);
    payload.packet_size = intOr(fields.pingSize, 56);
    label = `ping ${src} -> ${dst} (${payload.count})`;
  } else if (tool === "hping3") {
    payload.proto = fields.hpingProto || "tcp";
    payload.dport = intOr(fields.hpingDport, 80);
    payload.count = intOr(fields.hpingCount, 100);
    payload.size = intOr(fields.hpingSize, 0);
    payload.rate_type = fields.hpingRate || "interval";
    if (payload.rate_type === "interval") {
      payload.interval = fields.hpingInterval || "";
    }
    payload.flags = Array.isArray(fields.hpingFlags) ? fields.hpingFlags : [];
    label = `hping3 ${payload.proto} ${src} -> ${dst}`;
  }

  return { kind: tool, payload, label, delay };
}

/** One payload per selected endpoint pair, sharing every other field. */
export function buildTrafficItems(fields = {}) {
  const sources = Array.isArray(fields.sources)
    ? fields.sources
    : [fields.src];
  const destinations = Array.isArray(fields.destinations)
    ? fields.destinations
    : [fields.dst];
  return trafficPairs(sources, destinations).map(([src, dst]) =>
    buildTrafficPayload({ ...fields, src, dst }),
  );
}
