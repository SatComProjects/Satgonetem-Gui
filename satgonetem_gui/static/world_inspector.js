/**
 * DOM node and link inspector for the World View.
 *
 * Renders the selected satellite/ground-station panel (including live routing,
 * MPLS, forwarding tables, and non-blocking Wireshark interface capture),
 * plus a link panel whose action brings both endpoint interfaces down
 * (Delete) or restores them (Restore).
 */

import { api } from "./api.js?v=4";
import { byId, setStatus } from "./dom.js";
import { escapeHtml } from "./escape.js";
import {
  renderCaptureButtonHtml,
  renderForwardingTableHtml,
  renderMplsTableHtml,
  renderRoutingTableHtml,
  shouldShowMplsTable,
} from "./routing_tables_view.js?v=1";
import {
  formatCoordinate,
  linkToggleAction,
  nearestPeers,
  summarizeLinks,
} from "./world_model.js?v=4";

/**
 * Render a node's interfaces table with per-interface Capture buttons.
 * @param {string} nodeName
 * @param {Array<object>} interfaces
 */
function renderInspectorInterfacesHtml(nodeName, interfaces) {
  if (!Array.isArray(interfaces) || !interfaces.length) {
    return '<p class="muted">No interfaces.</p>';
  }
  let html =
    '<div class="rt-table-wrap"><table class="wi-table">' +
    "<thead><tr><th>Dev</th><th>IPv4</th><th>Peer</th><th>Capture</th></tr></thead><tbody>";
  for (const iface of interfaces) {
    html +=
      "<tr>" +
      `<td>${escapeHtml(iface.iname || iface.name || "-")}</td>` +
      `<td>${escapeHtml(iface.ipv4 || "-")}</td>` +
      `<td>${escapeHtml(iface.peer_name || "-")}</td>` +
      `<td>${renderCaptureButtonHtml(nodeName, iface)}</td>` +
      "</tr>";
  }
  html += "</tbody></table></div>";
  return html;
}

/**
 * Build the inspector controller.
 *
 * @param {Object} deps
 * @param {Cesium.Viewer} deps.viewer - Viewer queried for scene picks.
 * @param {Function} deps.getNodeInfo - (name) => node info or undefined.
 * @param {Function} deps.nodeInfoValues - Returns all node info records.
 * @param {Function} deps.getLinks - Returns the most recently rendered links.
 * @param {Function} deps.getSatelliteEntities - Returns name => satellite entity.
 * @param {Function} deps.getGroundStationEntities - Returns name => GS entity.
 * @param {Function} deps.resolveCoverageEntity - (entity) => satellite name|null.
 * @param {Function} deps.selectCoverageSatellite - (name|null) => void.
 * @param {Function} deps.rerenderLinks - Rebuild the Cesium link primitives.
 * @param {Function} [deps.onLinkChanged] - Called after a link is brought down
 *   or restored.
 * @returns {Object} Selection, rendering, and control-binding operations.
 */
export function createWorldInspector({
  viewer,
  getNodeInfo,
  nodeInfoValues,
  getLinks,
  getSatelliteEntities,
  getGroundStationEntities,
  resolveCoverageEntity,
  selectCoverageSatellite,
  rerenderLinks,
  onLinkChanged,
}) {
  const inspector = {
    node: null,
    link: null,
    isolate: false,
    signature: "",
    detailRequestId: 0,
  };

  function fillInspectorList(element, rows) {
    if (!element) return;
    element.replaceChildren();
    for (const row of rows) {
      const item = document.createElement("li");
      item.textContent = row;
      element.appendChild(item);
    }
  }

  function clearDetailSections() {
    const ifaces = byId("world-inspector-interfaces");
    if (ifaces) ifaces.innerHTML = "";
    const routing = byId("world-inspector-routing-table");
    if (routing) routing.innerHTML = "";
    const mplsSection = byId("world-inspector-mpls-section");
    if (mplsSection) mplsSection.hidden = true;
    const mplsTable = byId("world-inspector-mpls-table");
    if (mplsTable) mplsTable.innerHTML = "";
    const fwdSection = byId("world-inspector-forwarding-section");
    if (fwdSection) fwdSection.hidden = true;
    const fwdTable = byId("world-inspector-forwarding-table");
    if (fwdTable) fwdTable.innerHTML = "";
    setStatus(byId("world-inspector-capture-msg"), "");
  }

  function renderNodeDetail(node) {
    const ifacesEl = byId("world-inspector-interfaces");
    if (ifacesEl) {
      ifacesEl.innerHTML = renderInspectorInterfacesHtml(
        node.name,
        node.interfaces,
      );
    }
    const routingEl = byId("world-inspector-routing-table");
    if (routingEl) {
      routingEl.innerHTML = renderRoutingTableHtml(
        node.routing_table,
        "wi-table",
      );
    }
    const mplsSection = byId("world-inspector-mpls-section");
    const mplsTable = byId("world-inspector-mpls-table");
    if (mplsSection && mplsTable) {
      if (shouldShowMplsTable(node)) {
        mplsSection.hidden = false;
        mplsTable.innerHTML = renderMplsTableHtml(
          node.mpls_routing_table,
          "wi-table",
        );
      } else {
        mplsSection.hidden = true;
        mplsTable.innerHTML = "";
      }
    }
    const fwdSection = byId("world-inspector-forwarding-section");
    const fwdTable = byId("world-inspector-forwarding-table");
    if (fwdSection && fwdTable) {
      if (node.type === "satellite") {
        fwdSection.hidden = false;
        fwdTable.innerHTML = renderForwardingTableHtml(
          node.forwarding_table,
          "wi-table",
        );
      } else {
        fwdSection.hidden = true;
        fwdTable.innerHTML = "";
      }
    }
  }

  async function loadNodeDetail(name) {
    const requestId = ++inspector.detailRequestId;
    const ifacesEl = byId("world-inspector-interfaces");
    const routingEl = byId("world-inspector-routing-table");
    if (ifacesEl) ifacesEl.innerHTML = '<p class="muted">Loading...</p>';
    if (routingEl) routingEl.innerHTML = '<p class="muted">Loading...</p>';
    setStatus(byId("world-inspector-capture-msg"), "");
    try {
      const data = await api.get(`/api/nodes/${encodeURIComponent(name)}`);
      if (requestId !== inspector.detailRequestId || inspector.node !== name) {
        return;
      }
      renderNodeDetail(data.node);
    } catch (error) {
      if (requestId !== inspector.detailRequestId || inspector.node !== name) {
        return;
      }
      const msg = escapeHtml(error?.message || "Failed to load node details.");
      if (ifacesEl) ifacesEl.innerHTML = `<p class="muted">Error: ${msg}</p>`;
      if (routingEl) routingEl.innerHTML = `<p class="muted">Error: ${msg}</p>`;
    }
  }

  function clearLink() {
    inspector.link = null;
    const panel = byId("world-link-inspector");
    if (panel) panel.hidden = true;
    setStatus(byId("world-link-msg"), "");
  }

  /**
   * Paint the link state and its Delete/Restore action.
   *
   * @param {object} link - Selected link record.
   * @param {boolean} [disabled] - Disable the action while a request is in flight.
   * @returns {object} Applied action state (see linkToggleAction).
   */
  function applyLinkToggle(link, disabled = false) {
    const action = linkToggleAction(link);
    const state = byId("world-link-state");
    if (state) {
      state.textContent = action.state_label;
      state.dataset.state = action.is_active ? "active" : "down";
    }
    const button = byId("world-link-delete");
    if (button) {
      button.textContent = action.label;
      button.classList.toggle("danger", action.is_active);
      button.classList.toggle("secondary", !action.is_active);
      button.dataset.linkAction = action.action;
      button.disabled = disabled;
      if (disabled) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
    }
    return action;
  }

  function selectLink(link) {
    if (!link || !link.src || !link.dst) {
      clearLink();
      return;
    }
    clear();
    inspector.link = link;
    const panel = byId("world-link-inspector");
    if (!panel) return;
    const title = byId("world-link-title");
    if (title) title.textContent = `${link.src} ↔ ${link.dst}`;
    const kind = byId("world-link-kind");
    if (kind) kind.textContent = link.type || "Link";
    const dist = byId("world-link-distance");
    if (dist) {
      dist.textContent =
        link.distance_km !== undefined && link.distance_km !== null
          ? `${link.distance_km} km`
          : "—";
    }
    const delay = byId("world-link-delay");
    if (delay) {
      delay.textContent =
        link.delay_ms !== undefined && link.delay_ms !== null
          ? `${link.delay_ms} ms`
          : "—";
    }
    applyLinkToggle(link);
    setStatus(byId("world-link-msg"), "");
    panel.hidden = false;
  }

  /**
   * Select one satellite or ground station and show the DOM inspector.
   * @param {string} name
   */
  function select(name) {
    const info = getNodeInfo(name);
    if (!info) {
      clear();
      return;
    }
    clearLink();
    inspector.node = name;
    inspector.signature = "";
    selectCoverageSatellite(info.type === "satellite" ? name : null);
    render();
    rerenderLinks();
    void loadNodeDetail(name);
  }

  function clear() {
    inspector.node = null;
    inspector.signature = "";
    inspector.isolate = false;
    inspector.detailRequestId += 1;
    const isolate = byId("world-isolate-links");
    if (isolate) isolate.checked = false;
    selectCoverageSatellite(null);
    clearDetailSections();
    const panel = byId("world-inspector");
    if (panel) panel.hidden = true;
    rerenderLinks();
  }

  function render() {
    const name = inspector.node;
    const info = name ? getNodeInfo(name) : null;
    const panel = byId("world-inspector");
    if (!info || !panel) {
      if (panel) panel.hidden = true;
      return;
    }
    const lastLinks = getLinks();
    const summary = summarizeLinks(lastLinks, name);
    const peers = nearestPeers(info, [...nodeInfoValues()], 5);
    const neighborRows = summary.incident.map(
      (link) => `${link.peer} (${link.category})`,
    );
    const peerRows = peers.map((peer) => `${peer.name} - ${peer.distance_km} km`);
    const signature = [
      name,
      info.position?.latitude,
      info.position?.longitude,
      info.position?.altitude,
      lastLinks.length,
      neighborRows.join("|"),
      peerRows.join("|"),
    ].join("~");
    if (signature === inspector.signature) {
      panel.hidden = false;
      return;
    }
    inspector.signature = signature;

    const title = byId("world-inspector-title");
    if (title) title.textContent = name;
    const kind = byId("world-inspector-kind");
    if (kind) {
      kind.textContent =
        info.type === "ground_station"
          ? `Ground station${info.city ? ` - ${info.city}` : ""}`
          : "Satellite";
    }
    const lat = byId("world-inspector-lat");
    if (lat) lat.textContent = formatCoordinate(info.position?.latitude);
    const lon = byId("world-inspector-lon");
    if (lon) lon.textContent = formatCoordinate(info.position?.longitude);
    const alt = byId("world-inspector-alt");
    if (alt) {
      alt.textContent = `${formatCoordinate(info.position?.altitude, 0)} km`;
    }
    const links = byId("world-inspector-links");
    if (links) {
      links.textContent =
        `${summary.total} links - GSL ${summary.byCategory.gsl}, ` +
        `orbital ${summary.byCategory.orbital}, ` +
        `adjacent ${summary.byCategory.adjacent}`;
    }
    fillInspectorList(
      byId("world-inspector-neighbors"),
      neighborRows.length ? neighborRows : ["No incident links."],
    );
    fillInspectorList(
      byId("world-inspector-peers"),
      peerRows.length ? peerRows : ["No positioned peers."],
    );
    panel.hidden = false;
  }

  async function handleCaptureClick(button) {
    const nodeName = button.dataset.nodeName;
    const iface = button.dataset.iface;
    if (!nodeName || !iface) return;
    const msgEl = byId("world-inspector-capture-msg");
    button.disabled = true;
    setStatus(msgEl, `Launching Wireshark on ${nodeName} (${iface})...`);
    try {
      const result = await api.post(
        `/api/nodes/${encodeURIComponent(nodeName)}/interfaces/${encodeURIComponent(iface)}/capture`,
        {},
      );
      setStatus(
        msgEl,
        result.message || `Wireshark launched for ${nodeName} (${iface}).`,
      );
    } catch (error) {
      setStatus(
        msgEl,
        error?.message || "Failed to launch Wireshark capture.",
        true,
      );
    } finally {
      button.disabled = false;
    }
  }

  async function handleToggleLink() {
    const link = inspector.link;
    if (!link) return;
    const msgEl = byId("world-link-msg");
    const previous = applyLinkToggle(link, true);
    setStatus(
      msgEl,
      previous.is_active
        ? `Bringing down ${link.src} ↔ ${link.dst}...`
        : `Restoring ${link.src} ↔ ${link.dst}...`,
    );
    try {
      const result = await api.post(previous.endpoint, {
        src: link.src,
        dst: link.dst,
      });
      link.is_active =
        typeof result?.is_active === "boolean"
          ? result.is_active
          : previous.next_is_active;
      const next = linkToggleAction(link);
      if (inspector.link === link) {
        applyLinkToggle(link);
        setStatus(
          msgEl,
          result?.message ||
            (next.is_active
              ? `Link ${link.src} ↔ ${link.dst} restored.`
              : `Link ${link.src} ↔ ${link.dst} brought down.`),
        );
      }
    } catch (error) {
      link.is_active = previous.is_active;
      if (inspector.link === link) {
        applyLinkToggle(link);
        setStatus(
          msgEl,
          error?.message || "Failed to update link state.",
          true,
        );
      }
      return;
    }
    if (typeof onLinkChanged === "function") {
      await onLinkChanged();
    }
  }

  /**
   * Pick the node or link under the cursor on left click.
   *
   * @returns {Cesium.ScreenSpaceEventHandler} Handler for page teardown.
   */
  function bindPicking() {
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click) => {
      const picked = viewer.scene.pick(click.position);
      let nodeName = null;
      let pickedLink = null;
      if (Cesium.defined(picked) && Cesium.defined(picked.id)) {
        const entity = picked.id;
        if (entity && typeof entity === "object" && entity.kind === "link") {
          pickedLink = entity.link || { src: entity.src, dst: entity.dst };
        } else {
          const satellites = getSatelliteEntities();
          const groundStations = getGroundStationEntities();
          nodeName =
            Object.keys(satellites).find(
              (name) => satellites[name] === entity,
            ) ||
            Object.keys(groundStations).find(
              (name) => groundStations[name] === entity,
            ) ||
            resolveCoverageEntity(entity) ||
            null;
        }
      }
      if (nodeName) {
        select(nodeName);
      } else if (pickedLink) {
        selectLink(pickedLink);
      } else {
        clear();
        clearLink();
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    return handler;
  }

  /** Wire inspector controls, refresh/capture actions, and the link state toggle. */
  function bindControls() {
    const isolate = byId("world-isolate-links");
    if (isolate) {
      isolate.checked = false;
      isolate.addEventListener("change", () => {
        inspector.isolate = isolate.checked;
        rerenderLinks();
      });
    }
    byId("world-inspector-close")?.addEventListener("click", clear);
    byId("world-inspector-refresh")?.addEventListener("click", () => {
      if (inspector.node) void loadNodeDetail(inspector.node);
    });
    byId("world-inspector")?.addEventListener("click", (event) => {
      const button = event.target.closest('[data-action="capture-interface"]');
      if (button) void handleCaptureClick(button);
    });
    byId("world-link-close")?.addEventListener("click", clearLink);
    byId("world-link-delete")?.addEventListener("click", () => {
      void handleToggleLink();
    });
  }

  /** Currently selected node name, or null. */
  function getSelectedNode() {
    return inspector.node;
  }

  /** True when the selected node exists in the current entity sync. */
  function hasNode(name) {
    return Boolean(getNodeInfo(name));
  }

  /**
   * Name of the node whose links are isolated, or null when isolation is off.
   * Link rendering skips every link that does not touch this node.
   */
  function getIsolationNode() {
    return inspector.isolate ? inspector.node : null;
  }

  return {
    select,
    selectLink,
    clear,
    clearLink,
    render,
    bindControls,
    bindPicking,
    getSelectedNode,
    hasNode,
    getIsolationNode,
  };
}
