/** Traffic Generator UI controller. */
import { api } from "./api.js?v=4";
import { byId, setStatus } from "./dom.js";
// Keep this queue.js version in sync with the script tag in templates/base.html.
import { jqAddMany, jqStartNow } from "./queue.js?v=29";
import { MAX_FLOW_PAIRS, buildTrafficItems } from "./traffic_model.js?v=2";
import {
  PRESETS_KEY,
  findPreset,
  normalizePresetName,
  normalizePresets,
  presetFromFields,
  removePreset,
  upsertPreset,
} from "./traffic_presets.js?v=2";
import {
  addressabilityCheckboxState,
  addressabilitySummary,
  routingRefreshMessage,
} from "./addressability_model.js?v=1";

function setMsg(text, isError = false) {
  setStatus(byId("tg-msg"), text, isError);
}

function selectedValues(select) {
  return select ? [...select.selectedOptions].map((option) => option.value) : [];
}

function optionValueSet(select) {
  return new Set(select ? [...select.options].map((option) => option.value) : []);
}

function setSelectedValues(select, values) {
  if (!select) return;
  const wanted = new Set(values);
  for (const option of select.options) {
    option.selected = wanted.has(option.value);
  }
}

function countLabel(count, singular) {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Start generated flows one at a time so iperf3 servers and clients do not all
// come up in the same instant.
const FLOW_START_STAGGER_MS = 100;

/** Keep the live pair count in step with both multi-selects. */
function updatePairCount() {
  const element = byId("tg-pair-count");
  if (!element) return;
  const sources = selectedValues(byId("tg-src")).length;
  const destinations = selectedValues(byId("tg-dst")).length;
  const flows = sources * destinations;
  const overLimit = flows > MAX_FLOW_PAIRS;
  const summary =
    `${countLabel(sources, "source")} × ` +
    `${countLabel(destinations, "destination")} = ` +
    `${countLabel(flows, "flow")}`;
  element.textContent = summary;
  element.classList.toggle("is-over", overLimit);
  element.title = overLimit
    ? `At most ${MAX_FLOW_PAIRS} flows can be queued at once.`
    : "";
}

function toggleTool() {
  const tool = byId("tg-tool").value;
  byId("tg-iperf3-opts").style.display = tool === "iperf3" ? "block" : "none";
  byId("tg-ping-opts").style.display = tool === "ping" ? "block" : "none";
  byId("tg-hping3-opts").style.display = tool === "hping3" ? "block" : "none";
}

function toggleProtocol() {
  const protocol = byId("tg-proto").value;
  byId("tg-tcp-opts").style.display = protocol === "TCP" ? "flex" : "none";
  byId("tg-udp-opts").style.display = protocol === "UDP" ? "flex" : "none";
}

function toggleHpingRate() {
  const rate = byId("tg-hping-rate").value;
  byId("tg-hping-interval-wrap").style.display =
    rate === "interval" ? "flex" : "none";
}

function addOptions(select, nodes) {
  select.replaceChildren();
  for (const node of nodes) {
    const option = document.createElement("option");
    option.value = node.name;
    option.textContent = node.label || node.name;
    select.appendChild(option);
  }
}

async function loadNodes() {
  try {
    const data = await api.get("/api/traffic/nodes");
    const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
    const source = byId("tg-src");
    const destination = byId("tg-dst");
    const previousSources = selectedValues(source);
    const previousDestinations = selectedValues(destination);
    addOptions(source, nodes);
    addOptions(destination, nodes);

    const available = new Set(nodes.map((node) => node.name));
    const keptSources = previousSources.filter((name) => available.has(name));
    const keptDestinations = previousDestinations.filter((name) =>
      available.has(name),
    );
    const fallbackSource = nodes.length ? [nodes[0].name] : [];
    const fallbackDestination = nodes.length
      ? [nodes[1]?.name || nodes[0].name]
      : [];

    setSelectedValues(
      source,
      keptSources.length ? keptSources : fallbackSource,
    );
    setSelectedValues(
      destination,
      keptDestinations.length ? keptDestinations : fallbackDestination,
    );
    updatePairCount();
  } catch (error) {
    setMsg(error.message || "Could not load traffic nodes.", true);
  }
}

let addressabilityBusy = false;

async function loadAddressability() {
  const checkbox = byId("tg-satellites");
  const count = byId("tg-addressability-count");
  if (!checkbox || !count) return;

  try {
    const data = await api.get("/api/satellites/addressable");
    const state = addressabilityCheckboxState(data.count, data.total);
    checkbox.checked = state.checked;
    checkbox.indeterminate = state.indeterminate;
    checkbox.disabled = addressabilityBusy || state.disabled;
    count.textContent = addressabilitySummary(data.count, data.total);

    const note = byId("tg-addressability-note");
    if (note && !note.textContent && data.routing_refresh_required) {
      note.textContent =
        "Routing is active; re-apply it after changing satellite endpoints.";
    }
  } catch {
    checkbox.checked = false;
    checkbox.indeterminate = false;
    checkbox.disabled = true;
    count.textContent = "Load a project to manage satellite endpoints.";
    const note = byId("tg-addressability-note");
    if (note) note.textContent = "";
  }
}

async function toggleAddressability() {
  const checkbox = byId("tg-satellites");
  if (!checkbox || addressabilityBusy) return;

  addressabilityBusy = true;
  checkbox.disabled = true;
  const note = byId("tg-addressability-note");
  if (note) note.textContent = "";
  const enabling = checkbox.checked;
  setMsg(enabling ? "Enabling satellite endpoints..." : "Disabling satellite endpoints...");

  try {
    const data = await api.post("/api/satellites/addressable", {
      enabled: enabling,
    });
    if (note) note.textContent = routingRefreshMessage(data.routing_refresh_required);
    setMsg("");
    await loadNodes();
  } catch (error) {
    setMsg(error.message || "Could not update satellite endpoints.", true);
  } finally {
    addressabilityBusy = false;
    await loadAddressability();
  }
}

function formFields() {
  return {
    tool: byId("tg-tool").value,
    sources: selectedValues(byId("tg-src")),
    destinations: selectedValues(byId("tg-dst")),
    delay: byId("tg-delay").value,
    protocol: byId("tg-proto").value,
    duration: byId("tg-duration").value,
    bandwidthMbps: byId("tg-bandwidth").value,
    parallel: byId("tg-parallel").value,
    interval: byId("tg-interval").value,
    congestionControl: byId("tg-cc").value,
    windowSize: byId("tg-window").value,
    bidir: byId("tg-bidir").checked,
    bidirUdp: byId("tg-bidir-udp").checked,
    pingCount: byId("tg-ping-count").value,
    pingTimeout: byId("tg-ping-timeout").value,
    pingInterval: byId("tg-ping-interval").value,
    pingSize: byId("tg-ping-size").value,
    hpingProto: byId("tg-hping-proto").value,
    hpingDport: byId("tg-hping-dport").value,
    hpingCount: byId("tg-hping-count").value,
    hpingSize: byId("tg-hping-size").value,
    hpingRate: byId("tg-hping-rate").value,
    hpingInterval: byId("tg-hping-interval").value,
    hpingFlags: [],
  };
}

let presets = normalizePresets(null);

function setPresetMsg(text, isError = false) {
  setStatus(byId("tg-preset-msg"), text, isError);
}

function persistPresets() {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
    return true;
  } catch {
    setPresetMsg("Presets could not be saved in this browser.", true);
    return false;
  }
}

function loadPresets() {
  try {
    presets = normalizePresets(
      JSON.parse(localStorage.getItem(PRESETS_KEY) || "null"),
    );
  } catch {
    presets = normalizePresets(null);
  }
  refreshPresetPicker();
}

function selectedPreset() {
  const select = byId("tg-preset-select");
  return select?.value ? findPreset(presets, select.value) : null;
}

function refreshPresetPicker(selectedName = "") {
  const select = byId("tg-preset-select");
  const apply = byId("tg-preset-apply");
  const remove = byId("tg-preset-delete");
  if (!select) return;
  const current = selectedName || select.value;
  select.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select a preset...";
  select.appendChild(placeholder);
  for (const preset of presets.presets) {
    const option = document.createElement("option");
    option.value = preset.name;
    option.textContent = preset.name;
    select.appendChild(option);
  }
  if (current && presets.presets.some((preset) => preset.name === current)) {
    select.value = current;
  }
  const enabled = Boolean(select.value);
  if (apply) apply.disabled = !enabled;
  if (remove) remove.disabled = !enabled;
  const name = byId("tg-preset-name");
  if (enabled && name) name.value = select.value;
}

function savePreset() {
  const selected = selectedPreset();
  const rawName = byId("tg-preset-name")?.value || "";
  const name = normalizePresetName(rawName) || selected?.name || "";
  const preset = presetFromFields(name, formFields());
  if (!preset) {
    setPresetMsg(
      name
        ? "Select at least one source and destination before saving."
        : "Name the preset before saving.",
      true,
    );
    return;
  }
  presets = upsertPreset(presets, preset);
  if (!persistPresets()) return;
  refreshPresetPicker(preset.name);
  setPresetMsg(`Saved preset ${preset.name}.`);
}

function setFormValue(id, value) {
  const element = byId(id);
  if (!element || value === undefined || value === null) return;
  element.value = String(value);
}

function setFormChecked(id, value) {
  const element = byId(id);
  if (!element || typeof value !== "boolean") return;
  element.checked = value;
}

function applyPreset() {
  const preset = selectedPreset();
  if (!preset) {
    setPresetMsg("Select a preset to apply.", true);
    return;
  }
  const fields = preset.fields;
  const tool = byId("tg-tool");
  if (tool) tool.value = fields.tool;
  toggleTool();
  const source = byId("tg-src");
  const destination = byId("tg-dst");
  const presetSources = Array.isArray(fields.sources) ? fields.sources : [];
  const presetDestinations = Array.isArray(fields.destinations)
    ? fields.destinations
    : [];
  const availableSources = optionValueSet(source);
  const availableDestinations = optionValueSet(destination);
  const appliedSources = presetSources.filter((name) =>
    availableSources.has(name),
  );
  const appliedDestinations = presetDestinations.filter((name) =>
    availableDestinations.has(name),
  );
  const missingSources = presetSources.filter(
    (name) => !availableSources.has(name),
  );
  const missingDestinations = presetDestinations.filter(
    (name) => !availableDestinations.has(name),
  );
  const missing = [];
  if (missingSources.length) {
    missing.push(
      `${missingSources.length === 1 ? "source" : "sources"} ${missingSources.join(", ")}`,
    );
  }
  if (missingDestinations.length) {
    missing.push(
      `${missingDestinations.length === 1 ? "destination" : "destinations"} ${missingDestinations.join(", ")}`,
    );
  }
  setSelectedValues(source, appliedSources);
  setSelectedValues(destination, appliedDestinations);
  updatePairCount();
  setFormValue("tg-delay", fields.delay);
  setFormValue("tg-proto", fields.protocol);
  toggleProtocol();
  setFormValue("tg-duration", fields.duration);
  setFormValue("tg-bandwidth", fields.bandwidthMbps);
  setFormValue("tg-parallel", fields.parallel);
  setFormValue("tg-interval", fields.interval);
  setFormValue("tg-cc", fields.congestionControl);
  setFormValue("tg-window", fields.windowSize);
  setFormChecked("tg-bidir", fields.bidir);
  setFormChecked("tg-bidir-udp", fields.bidirUdp);
  setFormValue("tg-ping-count", fields.pingCount);
  setFormValue("tg-ping-timeout", fields.pingTimeout);
  setFormValue("tg-ping-interval", fields.pingInterval);
  setFormValue("tg-ping-size", fields.pingSize);
  setFormValue("tg-hping-proto", fields.hpingProto);
  setFormValue("tg-hping-dport", fields.hpingDport);
  setFormValue("tg-hping-count", fields.hpingCount);
  setFormValue("tg-hping-size", fields.hpingSize);
  setFormValue("tg-hping-rate", fields.hpingRate);
  toggleHpingRate();
  setFormValue("tg-hping-interval", fields.hpingInterval);
  setPresetMsg(
    missing.length
      ? `Applied ${preset.name}, but ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} unavailable.`
      : `Applied ${preset.name}.`,
    missing.length > 0,
  );
}

function deletePreset() {
  const preset = selectedPreset();
  if (!preset) {
    setPresetMsg("Select a preset to delete.", true);
    return;
  }
  presets = removePreset(presets, preset.name);
  if (!persistPresets()) return;
  refreshPresetPicker();
  const name = byId("tg-preset-name");
  if (name) name.value = "";
  setPresetMsg(`Deleted preset ${preset.name}.`);
}

function swapEndpoints() {
  const source = byId("tg-src");
  const destination = byId("tg-dst");
  const sources = selectedValues(source);
  const destinations = selectedValues(destination);
  if (!sources.length || !destinations.length) {
    setMsg("Select at least one source and one destination before swapping.", true);
    return;
  }
  setSelectedValues(source, destinations);
  setSelectedValues(destination, sources);
  updatePairCount();
  setMsg("Swapped sources and destinations.");
}

/** Validate selections and return the form fields, or explain why not. */
function flowFields() {
  const fields = formFields();
  if (!fields.sources.length || !fields.destinations.length) {
    setMsg("Select at least one source and one destination.", true);
    return null;
  }
  const pairCount = fields.sources.length * fields.destinations.length;
  if (pairCount > MAX_FLOW_PAIRS) {
    setMsg(
      `That would create ${pairCount} flows, but the limit is ${MAX_FLOW_PAIRS}. Select fewer endpoints.`,
      true,
    );
    return null;
  }
  const bandwidth = Number(fields.bandwidthMbps || 0);
  if (
    fields.tool === "iperf3" &&
    fields.protocol === "UDP" &&
    pairCount > 1 &&
    (!Number.isFinite(bandwidth) || bandwidth <= 0)
  ) {
    setMsg(
      "UDP bandwidth 0 means unlimited. Set a finite Bandwidth (Mbps) before running multiple UDP flows; unlimited UDP can saturate the links and break the control connection.",
      true,
    );
    return null;
  }
  return fields;
}

function addToQueue() {
  const fields = flowFields();
  if (!fields) return;
  const ids = jqAddMany(buildTrafficItems(fields));
  setMsg(`Added ${countLabel(ids.length, "flow")} to the queue.`);
}

let runNowBusy = false;

async function runNow() {
  if (runNowBusy) return;
  const fields = flowFields();
  if (!fields) return;
  runNowBusy = true;
  const button = byId("tg-run-now");
  if (button) button.disabled = true;
  try {
    const items = buildTrafficItems(fields).map((item) => ({
      ...item,
      delay: 0,
    }));
    const ids = jqAddMany(items);
    const results = [];
    for (let index = 0; index < ids.length; index += 1) {
      if (index > 0) await sleep(FLOW_START_STAGGER_MS);
      setMsg(`Starting ${index + 1} of ${ids.length}...`);
      results.push(await jqStartNow(ids[index]));
    }
    const started = results.filter(Boolean).length;
    setMsg(
      started === ids.length
        ? `Started ${countLabel(started, "flow")}.`
        : `Started ${started} of ${ids.length} flows; see the queue.`,
      started !== ids.length,
    );
  } finally {
    runNowBusy = false;
    if (button) button.disabled = false;
  }
}

byId("tg-tool").addEventListener("change", toggleTool);
byId("tg-preset-select")?.addEventListener("change", () => {
  const preset = selectedPreset();
  const name = byId("tg-preset-name");
  if (preset && name) name.value = preset.name;
  refreshPresetPicker();
});
byId("tg-preset-save")?.addEventListener("click", savePreset);
byId("tg-preset-apply")?.addEventListener("click", applyPreset);
byId("tg-preset-delete")?.addEventListener("click", deletePreset);
byId("tg-swap")?.addEventListener("click", swapEndpoints);
byId("tg-src")?.addEventListener("change", updatePairCount);
byId("tg-dst")?.addEventListener("change", updatePairCount);
byId("tg-proto").addEventListener("change", toggleProtocol);
byId("tg-hping-rate").addEventListener("change", toggleHpingRate);
byId("tg-add-queue").addEventListener("click", addToQueue);
byId("tg-run-now").addEventListener("click", runNow);
const satelliteToggle = byId("tg-satellites");
if (satelliteToggle) {
  satelliteToggle.addEventListener("change", toggleAddressability);
}

toggleTool();
toggleProtocol();
toggleHpingRate();
updatePairCount();
loadPresets();
loadNodes();
loadAddressability();
