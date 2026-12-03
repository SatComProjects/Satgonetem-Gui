/** Pure helpers for dashboard container and routing controls. */

export const MAX_DOCKER_NODES = 1000;
export const MAX_DYNAMIC_ROUTING_SATELLITES = 200;
export const DYNAMIC_ROUTING_METHODS = new Set(["dynamic-ospf", "dynamic-isis"]);

export function dockerStartBlockedReason(status) {
  if (!status || !status.constellation_loaded || status.gonetem_is_on) {
    return null;
  }
  const totalNodes =
    (Number(status.satellites) || 0) + (Number(status.ground_stations) || 0);
  if (totalNodes > MAX_DOCKER_NODES) {
    return (
      "Docker containers cannot be started: project has " +
      totalNodes +
      " nodes (maximum " +
      MAX_DOCKER_NODES +
      ")."
    );
  }
  return null;
}

export function dynamicRoutingBlockedReason(status) {
  if (!status || !status.constellation_loaded) {
    return null;
  }
  const satellites = Number(status.satellites) || 0;
  if (satellites > MAX_DYNAMIC_ROUTING_SATELLITES) {
    return (
      "OSPF and IS-IS are unavailable for projects with " +
      satellites +
      " satellites (maximum " +
      MAX_DYNAMIC_ROUTING_SATELLITES +
      ")."
    );
  }
  return null;
}

export function isRoutingMethodAllowed(method, status) {
  if (!DYNAMIC_ROUTING_METHODS.has(method)) {
    return true;
  }
  return dynamicRoutingBlockedReason(status) === null;
}
