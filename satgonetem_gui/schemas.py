"""Pydantic request and response schemas for the JSON API."""

import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ErrorResponse(BaseModel):
    """Common error envelope for every failed API request."""

    ok: Literal[False] = False
    error: str
    details: Any | None = None


def error_responses(*statuses: int) -> dict[int, dict[str, Any]]:
    """Build OpenAPI response declarations for the shared error envelope."""
    return {status: {"model": ErrorResponse} for status in statuses}


class Position(BaseModel):
    """Geodetic position returned by topology endpoints."""

    latitude: float | None = None
    longitude: float | None = None
    altitude: float | None = None


class GroundStationPoint(BaseModel):
    """One row from a ground-station CSV file."""

    index: int = Field(ge=0)
    name: str = Field(min_length=1)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    elevation_m: float = Field(ge=-1000, le=100_000)


class GroundStationPreset(BaseModel):
    """A named ground-station preset file."""

    name: str
    stations: list[GroundStationPoint]


class OperationResponse(BaseModel):
    """Generic success response for mutations."""

    ok: bool = True


class FileDownloadResponse(BaseModel):
    """Downloadable export content shared by every file download endpoint."""

    ok: bool = True
    filename: str
    content: str
    content_type: str = Field(default="text/csv")


class JobStartResponse(BaseModel):
    """Identifier of a started background job."""

    ok: bool = True
    job_id: str


# Compatibility aliases: every download endpoint shares one wire shape.
TopologyExportResponse = FileDownloadResponse
TrafficMatrixExportResponse = FileDownloadResponse
ConnectivityExportResponse = FileDownloadResponse
ExperimentArtifactResponse = FileDownloadResponse

# Compatibility aliases: traffic, matrix, and connectivity starts share a shape.
TrafficStartResponse = JobStartResponse
TrafficMatrixStartResponse = JobStartResponse
ConnectivityStartResponse = JobStartResponse


class ProjectCreateRequest(BaseModel):
    """Form payload for creating a constellation project."""

    model_config = ConfigDict(extra="ignore")

    name: str = Field(min_length=1, max_length=128)
    start_date: str = Field(min_length=1, max_length=64)
    end_date: str = Field(min_length=1, max_length=64)
    update_time: int = Field(default=5, ge=1)
    isl_capacity: int = Field(default=100000, ge=1)
    gs_capacity: int = Field(default=100000, ge=1)
    save_path: str = Field(default="", max_length=4096)
    walker_shells_json: str = Field(min_length=1, max_length=2_000_000)
    ground_objects_properties_json: str = Field(min_length=1, max_length=2_000_000)

    @field_validator("walker_shells_json", "ground_objects_properties_json")
    @classmethod
    def _validate_json_array(cls, value: str) -> str:
        """Reject malformed JSON embedded in the form's hidden fields."""
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError as exc:
            raise ValueError("must be valid JSON") from exc
        if not isinstance(parsed, list):
            raise ValueError("must be a JSON array")
        return value


class ProjectLoadRequest(BaseModel):
    """Raw saved-project JSON uploaded by the browser."""

    content: str = Field(min_length=1, max_length=10_000_000)


class ProjectStatusResponse(BaseModel):
    """Explicit project lifecycle snapshot with honest phase progress."""

    state: str
    operation: str | None = None
    project_name: str | None = None
    pending_name: str | None = None
    loaded: bool
    error: str | None = None
    phase: str | None = None
    progress: int | None = None
    started_at: str | None = None
    finished_at: str | None = None
    elapsed_ms: int | None = None


class ProjectExistsResponse(BaseModel):
    """Result of the create-page existence poll."""

    exists: bool


class ProjectConfigResponse(BaseModel):
    """Editable project configuration returned to the New Project form."""

    model_config = ConfigDict(extra="allow")

    name: str
    simulation_name: str | None = None
    start_date: str
    end_date: str
    update_time: int
    isl_capacity: int
    gs_capacity: int
    save_path: str
    walker_shells: list[dict[str, Any]]
    ground_objects_properties: list[dict[str, Any]]


class ProjectLoadedResponse(BaseModel):
    """Successful project load response."""

    ok: bool = True
    name: str


class ProjectSaveResponse(BaseModel):
    """Downloadable project JSON response."""

    ok: bool = True
    content: str
    filename: str


class ProjectSummary(BaseModel):
    """One project file in the workspace catalog."""

    id: str
    name: str
    filename: str
    modified_at: str
    size_bytes: int
    satellites: int | None = None
    ground_stations: int | None = None
    shells: int | None = None
    valid: bool


class ProjectListResponse(BaseModel):
    """Workspace catalog listing with non-fatal file warnings."""

    ok: bool = True
    projects: list[ProjectSummary]
    warnings: list[str] = Field(default_factory=list)


class ProjectSaveToRequest(BaseModel):
    """Save the loaded project into the workspace under a new name."""

    name: str = Field(min_length=1, max_length=128)
    overwrite: bool = False


class ProjectDuplicateRequest(BaseModel):
    """Duplicate a workspace project under a new name."""

    name: str = Field(min_length=1, max_length=128)


class ProjectSavedResponse(BaseModel):
    """Result of a workspace save or duplicate."""

    ok: bool = True
    id: str
    name: str
    filename: str
    overwritten: bool = False


class SatelliteResponse(BaseModel):
    """Satellite identity and position."""

    id: int
    name: str
    position: Position
    shell: str | None = None


class SatelliteAddressabilityResponse(BaseModel):
    """Satellites currently exposed as traffic endpoints."""

    ok: bool = True
    addressable: list[str]
    count: int
    total: int
    routing_refresh_required: bool = False


class AddressabilityUpdateRequest(BaseModel):
    """Requested addressability state for all or one satellite."""

    enabled: bool


class AddressabilityUpdateResponse(BaseModel):
    """Result of an addressability mutation."""

    ok: bool = True
    name: str | None = None
    addressable: bool | None = None
    enabled: bool
    updated: int
    routing_refresh_required: bool = False


class GroundStationResponse(BaseModel):
    """Ground-station identity and position."""

    id: int
    name: str
    city: str | None = None
    position: Position


class LinkResponse(BaseModel):
    """One topology link and its current metric snapshot."""

    src: str
    dst: str
    type: str
    direction: str
    distance_km: float
    delay_ms: float
    capacity_kbps: int
    is_active: bool
    loss_percent: float = 0.0
    jitter_ms: int = 0


class LinkUsageEntry(BaseModel):
    """One sampled link's bandwidth usage and nominal capacity."""

    src: str
    dst: str
    type: str | None = None
    value_bps: int
    capacity_kbps: int | None = None
    utilization: float | None = None


class LinkUsageResponse(BaseModel):
    """Live link usage sample, or a safe unavailable state."""

    ok: bool = True
    available: bool
    sampled_at: str | None = None
    links: list[LinkUsageEntry]
    note: str | None = None


class StatusResponse(BaseModel):
    """Dashboard status snapshot."""

    constellation_loaded: bool
    satellites: int
    ground_stations: int
    links: int
    gonetem_is_on: bool
    simulation_updating: bool
    current_step: int | None = None
    current_time: str | None = None
    total_steps: int | None = None
    simulation_rate: float | None = None
    last_simulation_error: str | None = None


class SimulationSpeedRequest(BaseModel):
    """Playback direction for the simulation loop."""

    direction: Literal["faster", "slower"]


class SimulationSeekRequest(BaseModel):
    """Absolute step target for the simulation clock."""

    step: int = Field(ge=0)


class RoutingStatusResponse(BaseModel):
    """Routing and container status."""

    ok: bool = True
    gonetem_is_on: bool
    addressing_applied: bool
    routing_initiated: bool
    routing_method: str | None = None


class PathHop(BaseModel):
    """One hop of a diagnostic path over the current routing graph."""

    source: str
    target: str
    type: str | None
    direction: str | None
    distance_km: float
    delay_ms: float
    cumulative_distance_km: float
    cumulative_delay_ms: float


class RoutingPathResponse(BaseModel):
    """Diagnostic hop-by-hop path; not the live forwarding table."""

    ok: bool = True
    src: str
    dst: str
    found: bool
    hops: list[PathHop]
    node_count: int
    total_distance_km: float
    total_delay_ms: float
    routing_method: str | None = None
    routing_initiated: bool
    preference: str | None = None
    path_source: Literal["routing_graph"] = "routing_graph"
    note: str


class RoutingApplyRequest(BaseModel):
    """Requested routing method."""

    method: Literal[
        "static",
        "dynamic-ospf",
        "dynamic-isis",
        "sr-mpls",
    ] = "static"


class LoopbackInfo(BaseModel):
    """Loopback addressing for a node."""

    ipv4: str = ""


class InterfaceInfo(BaseModel):
    """One node interface."""

    name: str
    iname: str
    ipv4: str | None = None
    type: str | None = None
    is_active: bool = False
    peer_name: str = ""


class NodeDetail(BaseModel):
    """Detailed node information for the explorer."""

    name: str
    type: str
    id: int
    position: Position
    interfaces: list[InterfaceInfo]
    loopback: LoopbackInfo
    routing_table: list[str]
    routing_method: str | None = None
    mpls_routing_table: list[str] = Field(default_factory=list)
    forwarding_table: list[str] = Field(default_factory=list)
    city: str | None = None
    default_qos_is_on: bool | None = None
    program_specific_qos_is_on: bool | None = None
    addressable: bool | None = None


class NodeDetailResponse(BaseModel):
    """Envelope for one node detail response."""

    ok: bool = True
    node: NodeDetail


class InterfaceCaptureResponse(BaseModel):
    """Response returned after launching a non-blocking live Wireshark capture."""

    ok: bool = True
    node: str
    interface: str
    if_index: int
    pid: int
    message: str


class LinkDownRequest(BaseModel):
    """Request to bring down both endpoint interfaces of a link."""

    src: str = Field(min_length=1, max_length=64)
    dst: str = Field(min_length=1, max_length=64)


class LinkDownResponse(BaseModel):
    """Result of bringing down a link's endpoint interfaces."""

    ok: bool = True
    src: str
    dst: str
    is_active: bool = False
    message: str


class LinkUpRequest(LinkDownRequest):
    """Request to restore both endpoint interfaces of a link."""


class LinkUpResponse(LinkDownResponse):
    """Result of restoring a link's endpoint interfaces."""

    is_active: bool = True


class NodeSummary(BaseModel):
    """Node list entry."""

    name: str
    type: str
    id: int
    city: str | None = None
    position: Position
    shell: str | None = None


class TopologyHealthCheck(BaseModel):
    """One structural finding category for the loaded topology."""

    id: str
    severity: Literal["info", "warning"]
    count: int
    message: str
    items: list[str] = Field(default_factory=list)


class TopologyHealthResponse(BaseModel):
    """Node/link counts and every structural health check."""

    ok: bool = True
    nodes: int
    links: int
    healthy: bool
    checks: list[TopologyHealthCheck]


class TopologySnapshotSummary(BaseModel):
    """One recorded topology step."""

    step: int
    time: str | None = None
    recorded_at: str
    node_count: int
    link_count: int


class TopologySnapshotListResponse(BaseModel):
    """Recorded topology snapshots, oldest first."""

    ok: bool = True
    generation: int | None = None
    snapshots: list[TopologySnapshotSummary] = Field(default_factory=list)


class TopologyRecordSnapshotResponse(BaseModel):
    """Result of recording the current topology step."""

    ok: bool = True
    recorded: bool
    reason: str | None = None
    step: int
    snapshot_count: int
    node_count: int | None = None
    link_count: int | None = None


class TopologyLinkDiff(BaseModel):
    """One link in a topology comparison."""

    src: str
    dst: str
    type: str
    delay_ms: float
    capacity_kbps: int
    loss_percent: float
    jitter_ms: int
    is_active: bool


class TopologyLinkChange(BaseModel):
    """One link whose metrics changed between two steps."""

    src: str
    dst: str
    before: TopologyLinkDiff
    after: TopologyLinkDiff
    changes: list[str]


class TopologyCompareResponse(BaseModel):
    """Added, removed, and changed topology elements between two steps."""

    model_config = ConfigDict(populate_by_name=True)

    ok: bool = True
    from_snapshot: TopologySnapshotSummary = Field(alias="from")
    to_snapshot: TopologySnapshotSummary = Field(alias="to")
    added_links: list[TopologyLinkDiff] = Field(default_factory=list)
    removed_links: list[TopologyLinkDiff] = Field(default_factory=list)
    changed_links: list[TopologyLinkChange] = Field(default_factory=list)
    added_nodes: list[str] = Field(default_factory=list)
    removed_nodes: list[str] = Field(default_factory=list)


class TrafficNode(BaseModel):
    """Traffic source or destination."""

    name: str
    type: str
    label: str


class TrafficNodesResponse(BaseModel):
    """Traffic endpoint list."""

    ok: bool = True
    nodes: list[TrafficNode]


class TrafficStatusResponse(BaseModel):
    """Polled traffic job state."""

    ok: bool = True
    status: str
    results: dict[str, Any] | None = None
    error: str | None = None


class TrafficCancelRequest(BaseModel):
    """Job cancellation request."""

    job_id: str = Field(min_length=1)


class TrafficMatrixRequest(BaseModel):
    """Bounded throughput-matrix request."""

    model_config = ConfigDict(extra="ignore")

    nodes: list[str] = Field(default_factory=list, max_length=12)
    duration_s: int = Field(default=1, ge=1, le=10)
    concurrency: int = Field(default=2, ge=1, le=4)
    timeout_s: float = Field(default=30.0, ge=5.0, le=120.0)


class TrafficMatrixPairResult(BaseModel):
    """One ordered pair in a throughput matrix."""

    src: str
    dst: str
    status: str
    throughput_mbps: float | None = None
    error: str | None = None


class TrafficMatrixStatusResponse(BaseModel):
    """Progress, node axes, matrix, and flat results for one matrix job."""

    ok: bool = True
    job_id: str
    status: Literal["running", "done", "error"]
    nodes: list[str]
    matrix: list[list[float | None]]
    results: list[TrafficMatrixPairResult]
    pairs_total: int
    pairs_completed: int
    started_at: str
    finished_at: str | None = None
    errors: list[str] = Field(default_factory=list)


class Iperf3Request(BaseModel):
    """iperf3 flow configuration."""

    model_config = ConfigDict(extra="ignore")

    src: str = Field(min_length=1)
    dst: str = Field(min_length=1)
    protocol: Literal["TCP", "UDP"] = "TCP"
    duration: int = Field(default=10, ge=1, le=3600)
    bandwidth_mbps: float = Field(default=0.0, ge=0)
    parallel: int = Field(default=1, ge=1, le=64)
    interval: float = Field(default=1.0, ge=0.1, le=60)
    port: int = Field(default=5201, ge=1, le=65535)
    congestion_control: str = Field(default="bbr", pattern=r"^[a-z0-9_-]{0,32}$")
    window_size: str | None = Field(default=None, pattern=r"^(?:\d+[KMG]?)?$")
    bidir: bool = False


class PingRequest(BaseModel):
    """ping flow configuration."""

    model_config = ConfigDict(extra="ignore")

    src: str = Field(min_length=1)
    dst: str = Field(min_length=1)
    count: int = Field(default=5, ge=1, le=10000)
    timeout_sec: float = Field(default=0.5, gt=0, le=60)
    interval_sec: float = Field(default=0.2, gt=0.002, le=60)
    packet_size: int = Field(default=56, ge=1, le=65500)


class Hping3Request(BaseModel):
    """hping3 flow configuration."""

    model_config = ConfigDict(extra="ignore")

    src: str = Field(min_length=1)
    dst: str = Field(min_length=1)
    proto: Literal["tcp", "udp", "icmp"] = "tcp"
    dport: int = Field(default=0, ge=0, le=65535)
    count: int = Field(default=100, ge=1, le=10000)
    size: int = Field(default=0, ge=0, le=65500)
    rate_type: Literal["interval", "fast", "faster"] = "interval"
    interval: str = Field(default="", pattern=r"^(?:u?\d+)?$")
    flags: list[str] = Field(default_factory=list, max_length=6)


class PreflightRequest(BaseModel):
    """Optional project configuration to estimate before building."""

    model_config = ConfigDict(extra="ignore")

    walker_shells_json: str | None = Field(default=None, max_length=2_000_000)
    ground_objects_properties_json: str | None = Field(default=None, max_length=2_000_000)


class PreflightCheck(BaseModel):
    """One environment check reported by the preflight doctor."""

    id: str
    label: str
    status: Literal["ok", "warning", "error", "unknown"]
    message: str
    hint: str | None = None


class ProjectEstimate(BaseModel):
    """Rough container and memory estimate for a submitted project."""

    satellites: int
    ground_stations: int
    containers: int
    estimated_memory_mb: int
    note: str
    warnings: list[str] = Field(default_factory=list)


class PreflightResponse(BaseModel):
    """Environment readiness and an optional project size estimate."""

    ok: bool
    blocking: bool
    checks: list[PreflightCheck]
    estimate: ProjectEstimate | None = None


class ConnectivityStartRequest(BaseModel):
    """Full-mesh connectivity check options."""

    model_config = ConfigDict(extra="ignore")

    nodes: list[str] | None = None
    ping_count: int = Field(default=10, ge=1, le=50)
    max_workers: int = Field(default=32, ge=1, le=128)
    flow_timeout_seconds: float = Field(default=60.0, gt=0, le=300)


class ConnectivityResultItem(BaseModel):
    """One ordered source/destination connectivity result."""

    source: str
    destination: str
    reachable: bool
    packets_transmitted: int
    packets_received: int
    packet_loss_percent: float
    rtt_min_ms: float | None = None
    rtt_avg_ms: float | None = None
    rtt_max_ms: float | None = None
    error: str | None = None


class ConnectivitySummary(BaseModel):
    """Aggregate reachability counts for one matrix."""

    pairs: int
    reachable: int
    unreachable: int


class ConnectivityStatusResponse(BaseModel):
    """Polled connectivity job state and its completed matrix."""

    ok: bool = True
    job_id: str
    status: Literal["running", "done", "error"]
    nodes: list[str]
    pair_count: int
    summary: ConnectivitySummary | None = None
    results: list[ConnectivityResultItem] = Field(default_factory=list)
    error: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    elapsed_ms: int | None = None


class CoverageRequest(BaseModel):
    """Coverage snapshot options for the current topology."""

    model_config = ConfigDict(extra="ignore")

    elevation_deg: float = Field(default=10.0, ge=0.0, le=90.0)
    grid_resolution_deg: float = Field(default=1.0, ge=0.25, le=10.0)
    include_shells: bool = True
    include_ground_stations: bool = True


class CoverageShellResult(BaseModel):
    """One shell's contribution to the coverage snapshot."""

    identifier: str
    satellites: int
    coverage_percent: float


class CoverageGroundStationResult(BaseModel):
    """Best satellite and coverage state for one ground station."""

    name: str
    covered: bool
    best_satellite: str | None = None
    best_elevation_deg: float | None = None


class CoverageResponse(BaseModel):
    """Bounded coverage snapshot for the loaded topology."""

    ok: bool = True
    coverage_percent: float
    satellites: int
    sampled_cells: int
    elevation_deg: float
    grid_resolution_deg: float
    step: int
    generation: int
    duration_ms: float
    cached: bool = False
    shells: list[CoverageShellResult] = Field(default_factory=list)
    ground_stations: list[CoverageGroundStationResult] = Field(default_factory=list)
    shells_truncated: bool = False
    ground_stations_truncated: bool = False


class ExperimentStartRequest(BaseModel):
    """Submitted scenario YAML and execution mode for a new experiment run."""

    model_config = ConfigDict(extra="ignore")

    scenario_yaml: str = Field(min_length=1, max_length=1_000_000)
    mode: Literal["dry_run", "offline", "live"] = "offline"


class ExperimentStartResponse(BaseModel):
    """Identifier of the queued experiment run."""

    ok: bool = True
    run_id: str


class ExperimentRunSummary(BaseModel):
    """One experiment run as exposed by the status and catalog endpoints."""

    run_id: str
    name: str
    mode: Literal["dry_run", "offline", "live"]
    status: Literal["running", "done", "error"]
    started_at: str
    finished_at: str | None = None
    summary: dict[str, Any] | None = None
    errors: list[str] = Field(default_factory=list)
    artifacts: list[str] = Field(default_factory=list)


class ExperimentRunListResponse(BaseModel):
    """Experiment catalog, newest run first."""

    ok: bool = True
    runs: list[ExperimentRunSummary]


class ExperimentMetricsResponse(BaseModel):
    """One run's parsed metrics samples, newest tail first kept in order."""

    ok: bool = True
    run_id: str
    total: int
    samples: list[dict[str, Any]]


class LinkBudgetRequest(BaseModel):
    """Standalone one-way RF link-budget inputs."""

    model_config = ConfigDict(extra="ignore")

    direction: Literal["downlink", "uplink"] = "downlink"
    strategy: Literal["shannon", "modcod"] = "shannon"
    frequency_ghz: float = Field(19.0, ge=0.1, le=1000.0)
    bandwidth_mhz: float = Field(500.0, ge=0.001, le=10_000.0)
    distance_km: float = Field(1000.0, ge=1.0, le=100_000.0)
    elevation_deg: float = Field(30.0, ge=0.0, le=90.0)
    gs_latitude: float = Field(0.0, ge=-90.0, le=90.0)
    gs_longitude: float = Field(0.0, ge=-180.0, le=180.0)
    satellite_antenna_diameter_m: float = Field(0.5, ge=0.0, le=20.0)
    satellite_antenna_efficiency: float = Field(0.6, gt=0.0, le=1.0)
    satellite_sspa_output_power_db: float = Field(10.0, ge=-100.0, le=100.0)
    satellite_losses_db: float = Field(0.0, ge=0.0, le=100.0)
    satellite_eirp_db: float | None = Field(None, ge=-100.0, le=100.0)
    ground_antenna_diameter_m: float = Field(1.2, ge=0.0, le=20.0)
    ground_antenna_efficiency: float = Field(0.6, gt=0.0, le=1.0)
    ground_losses_db: float = Field(0.0, ge=0.0, le=100.0)
    ground_eirp_db: float | None = Field(None, ge=-100.0, le=100.0)
    rx_tsys_k: float = Field(100.0, ge=1.0, le=100_000.0)
    unavailability_percent: float = Field(0.1, ge=0.001, le=50.0)


class LinkBudgetResponse(BaseModel):
    """Computed one-way budget, capacity, and echoed request parameters."""

    ok: bool = True
    capacity_kbps: int
    capacity_mbps: float
    eirp_db: float
    g_over_t_db: float
    fspl_db: float
    atmospheric_db: float
    atmospheric_available: bool
    cn0_dbhz: float
    cn_db: float
    direction: Literal["downlink", "uplink"]
    strategy: Literal["shannon", "modcod"]
    frequency_ghz: float
    bandwidth_mhz: float
    distance_km: float
    elevation_deg: float
