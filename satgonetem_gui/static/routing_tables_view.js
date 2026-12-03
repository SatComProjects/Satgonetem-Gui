/** Shared HTML table builders for node routing, MPLS, and forwarding tables. */

import { escapeHtml } from "./escape.js";
import {
  isCapturableInterface,
  isMplsRoutingMethod,
  parseForwardingLine,
  parseIpRouteLine,
  parseMplsRouteLine,
} from "./routing_table_model.js?v=1";

/**
 * Render an IPv4 routing table (`ip route show`) as an HTML table or empty note.
 * @param {string[]} lines
 * @param {string} tableClass
 */
export function renderRoutingTableHtml(lines, tableClass = "iface-table") {
  if (!Array.isArray(lines) || !lines.length) {
    return '<p class="muted">No routing table available (containers may not be running).</p>';
  }
  let html =
    `<div class="rt-table-wrap"><table class="${tableClass} rt-table">` +
    "<thead><tr><th>Destination</th><th>Gateway</th><th>Dev</th><th>Details</th></tr></thead><tbody>";
  for (const line of lines) {
    const row = parseIpRouteLine(line);
    html +=
      "<tr>" +
      `<td>${escapeHtml(row.destination)}</td>` +
      `<td>${escapeHtml(row.gateway)}</td>` +
      `<td>${escapeHtml(row.dev)}</td>` +
      `<td>${escapeHtml(row.details || "-")}</td>` +
      "</tr>";
  }
  html += "</tbody></table></div>";
  return html;
}

/**
 * Render an MPLS route table (`ip -f mpls route show`) as an HTML table or empty note.
 * @param {string[]} lines
 * @param {string} tableClass
 */
export function renderMplsTableHtml(lines, tableClass = "iface-table") {
  if (!Array.isArray(lines) || !lines.length) {
    return '<p class="muted">No MPLS routes reported (containers or MPLS routing may not be active).</p>';
  }
  let html =
    `<div class="rt-table-wrap"><table class="${tableClass} rt-table">` +
    "<thead><tr><th>Label</th><th>Action</th><th>Next Hop</th><th>Dev</th></tr></thead><tbody>";
  for (const line of lines) {
    const row = parseMplsRouteLine(line);
    html +=
      "<tr>" +
      `<td>${escapeHtml(row.label)}</td>` +
      `<td>${escapeHtml(row.action)}</td>` +
      `<td>${escapeHtml(row.nextHop)}</td>` +
      `<td>${escapeHtml(row.dev)}</td>` +
      "</tr>";
  }
  html += "</tbody></table></div>";
  return html;
}

/**
 * Render a satellite forwarding table (model / FRR FIB) as an HTML table or empty note.
 * @param {string[]} lines
 * @param {string} tableClass
 */
export function renderForwardingTableHtml(lines, tableClass = "iface-table") {
  if (!Array.isArray(lines) || !lines.length) {
    return '<p class="muted">No forwarding table entries available.</p>';
  }
  let html =
    `<div class="rt-table-wrap"><table class="${tableClass} rt-table">` +
    "<thead><tr><th>Prefix</th><th>Next Hop</th><th>Dev</th><th>Info</th></tr></thead><tbody>";
  for (const line of lines) {
    const row = parseForwardingLine(line);
    html +=
      "<tr>" +
      `<td>${escapeHtml(row.prefix)}</td>` +
      `<td>${escapeHtml(row.nextHop)}</td>` +
      `<td>${escapeHtml(row.dev)}</td>` +
      `<td>${escapeHtml(row.info || "-")}</td>` +
      "</tr>";
  }
  html += "</tbody></table></div>";
  return html;
}

/**
 * Return true when the MPLS table section should be displayed for this node detail.
 * @param {object} nodeDetail
 */
export function shouldShowMplsTable(nodeDetail) {
  return (
    isMplsRoutingMethod(nodeDetail?.routing_method) ||
    (Array.isArray(nodeDetail?.mpls_routing_table) &&
      nodeDetail.mpls_routing_table.length > 0)
  );
}

/**
 * Build the HTML for a capture button on an interface row, or a muted dash if not capturable.
 * @param {string} nodeName
 * @param {object} iface
 */
export function renderCaptureButtonHtml(nodeName, iface) {
  if (!isCapturableInterface(iface)) {
    return '<span class="muted">-</span>';
  }
  const safeNode = escapeHtml(nodeName);
  const safeDev = escapeHtml(iface.iname);
  return (
    `<button type="button" class="button small secondary capture-btn" ` +
    `data-action="capture-interface" data-node-name="${safeNode}" data-iface="${safeDev}" ` +
    `aria-label="Capture ${safeNode} ${safeDev} in Wireshark">Capture</button>`
  );
}
