"""Unit and API tests for live Wireshark interface capture and link-down control."""

from __future__ import annotations

import io
import threading
from types import SimpleNamespace

import pytest
from satgonetem.proto import netem_pb2

from satgonetem_gui.adapters.capture_adapter import WiresharkCaptureAdapter
from satgonetem_gui.adapters.network_adapter import NetworkAdapter
from satgonetem_gui.errors import APIError
from satgonetem_gui.services.capture_service import CaptureService
from satgonetem_gui.services.routing_service import RoutingService
from satgonetem_gui.services.topology_service import TopologyService
from satgonetem_gui.state import ProjectSession
from tests.service_fakes import FakeReader, _loaded_session


class _FakeProcess:
    """Minimal subprocess.Popen substitute with an in-memory stdin buffer."""

    def __init__(self, *, pid: int = 4242, fail_write: bool = False) -> None:
        self.pid = pid
        self.stdin = _BrokenPipeWriter() if fail_write else io.BytesIO()
        self._returncode: int | None = None

    def poll(self) -> int | None:
        return self._returncode


class _BrokenPipeWriter:
    def write(self, _data: bytes) -> int:
        raise BrokenPipeError("wireshark closed")

    def flush(self) -> None:
        pass

    def close(self) -> None:
        pass


class _FakeStream:
    """Iterable gRPC stream substitute that records cancellation."""

    def __init__(self, messages: list[netem_pb2.CaptureSrvMsg]) -> None:
        self._messages = list(messages)
        self.cancelled = False

    def __iter__(self):
        for msg in self._messages:
            if self.cancelled:
                break
            yield msg

    def cancel(self) -> None:
        self.cancelled = True


def _capture_topology(
    *,
    messages: list[netem_pb2.CaptureSrvMsg] | None = None,
    with_grpc: bool = True,
):
    stream = _FakeStream(
        messages
        if messages is not None
        else [
            netem_pb2.CaptureSrvMsg(
                code=netem_pb2.CaptureSrvMsg.STDOUT,
                data=b"\xd4\xc3\xb2\xa1pcap-bytes",
            ),
            netem_pb2.CaptureSrvMsg(code=netem_pb2.CaptureSrvMsg.OK),
        ]
    )
    requests: list[netem_pb2.NodeInterfaceRequest] = []

    class FakeGrpcClient:
        def NodeCapture(self, request):
            requests.append(request)
            return stream

    eth0 = SimpleNamespace(name="Sat0-Sat1", get_iname=lambda: "eth0")
    lo = SimpleNamespace(name="lo", get_iname=lambda: "lo")
    node = SimpleNamespace(
        name="Sat0",
        interfaces=[eth0, lo],
        grpc_client=FakeGrpcClient() if with_grpc else None,
        project_id="prj-123" if with_grpc else "",
    )
    topology = SimpleNamespace(
        get_node_by_name=lambda name: node if name == "Sat0" else None,
    )
    return topology, requests, stream


def test_wireshark_capture_adapter_streams_pcap_non_blocking() -> None:
    """Adapter launches wireshark with stdin pipe, streams pcap bytes, and returns immediately."""
    topology, requests, _stream = _capture_topology()
    spawned: list[list[str]] = []
    proc = _FakeProcess(pid=9001)
    done = threading.Event()

    def fake_popen(cmd, **_kwargs):
        spawned.append(cmd)
        return proc

    adapter = WiresharkCaptureAdapter(
        which=lambda _bin: "/usr/bin/wireshark",
        popen=fake_popen,
        on_stream_done=done.set,
    )

    result = adapter.start_wireshark_capture(topology, "Sat0", "eth0")

    assert result == {
        "ok": True,
        "node": "Sat0",
        "interface": "eth0",
        "if_index": 0,
        "pid": 9001,
        "message": "Launched Wireshark capture on Sat0 (eth0).",
    }
    assert spawned == [["/usr/bin/wireshark", "-k", "-i", "-", "-o", "gui.window_title:Sat0 eth0"]]
    assert done.wait(timeout=2.0)
    assert len(requests) == 1
    assert requests[0].prjId == "prj-123"
    assert requests[0].node == "Sat0"
    assert requests[0].ifIndex == 0


def test_wireshark_capture_adapter_continues_after_initial_ok_message() -> None:
    """GoNetEm sends OK when capture starts, before STDOUT pcap chunks; do not close stdin on OK."""
    pcap_header = b"\xd4\xc3\xb2\xa1\x02\x00\x04\x00"
    topology, _requests, _stream = _capture_topology(
        messages=[
            netem_pb2.CaptureSrvMsg(code=netem_pb2.CaptureSrvMsg.OK),
            netem_pb2.CaptureSrvMsg(
                code=netem_pb2.CaptureSrvMsg.STDERR,
                data=b"tcpdump: listening on eth0\n",
            ),
            netem_pb2.CaptureSrvMsg(
                code=netem_pb2.CaptureSrvMsg.STDOUT,
                data=pcap_header,
            ),
        ]
    )
    written = bytearray()

    class RecordingWriter:
        def write(self, data: bytes) -> int:
            written.extend(data)
            return len(data)

        def flush(self) -> None:
            pass

        def close(self) -> None:
            pass

    proc = _FakeProcess(pid=9002)
    proc.stdin = RecordingWriter()
    done = threading.Event()
    adapter = WiresharkCaptureAdapter(
        which=lambda _bin: "/usr/bin/wireshark",
        popen=lambda _cmd, **_kw: proc,
        on_stream_done=done.set,
    )

    adapter.start_wireshark_capture(topology, "Sat0", "eth0")

    assert done.wait(timeout=2.0)
    assert bytes(written) == pcap_header


def test_wireshark_capture_adapter_cancels_stream_on_broken_pipe() -> None:
    """Closing Wireshark stops the gRPC capture stream cleanly."""
    topology, _requests, stream = _capture_topology(
        messages=[
            netem_pb2.CaptureSrvMsg(
                code=netem_pb2.CaptureSrvMsg.STDOUT,
                data=b"chunk1",
            ),
            netem_pb2.CaptureSrvMsg(
                code=netem_pb2.CaptureSrvMsg.STDOUT,
                data=b"chunk2",
            ),
        ]
    )
    proc = _FakeProcess(fail_write=True)
    done = threading.Event()
    adapter = WiresharkCaptureAdapter(
        which=lambda _bin: "/usr/bin/wireshark",
        popen=lambda _cmd, **_kw: proc,
        on_stream_done=done.set,
    )

    adapter.start_wireshark_capture(topology, "Sat0", "eth0")

    assert done.wait(timeout=2.0)
    assert stream.cancelled is True


def test_wireshark_capture_adapter_rejects_loopback_and_missing_binary() -> None:
    """Loopback interfaces and missing wireshark binaries raise clear errors."""
    topology, _requests, _stream = _capture_topology()
    adapter = WiresharkCaptureAdapter(which=lambda _bin: "/usr/bin/wireshark")

    with pytest.raises(ValueError, match="eth"):
        adapter.start_wireshark_capture(topology, "Sat0", "lo")

    missing_bin = WiresharkCaptureAdapter(which=lambda _bin: None)
    with pytest.raises(FileNotFoundError, match="Wireshark"):
        missing_bin.start_wireshark_capture(topology, "Sat0", "eth0")


@pytest.mark.anyio
async def test_capture_service_enforces_project_and_running_containers() -> None:
    """CaptureService returns 404 without a project and 409 when containers are stopped."""

    class FakeCapture:
        def start_wireshark_capture(self, _topology, node_name: str, interface: str):
            return {
                "ok": True,
                "node": node_name,
                "interface": interface,
                "if_index": 0,
                "pid": 123,
                "message": "Launched",
            }

    empty_service = CaptureService(
        TopologyService(ProjectSession(), FakeReader()),
        FakeCapture(),
    )
    with pytest.raises(APIError) as no_proj:
        await empty_service.capture_interface("Sat0", "eth0")
    assert no_proj.value.status_code == 404

    stopped_service = CaptureService(
        TopologyService(_loaded_session(), FakeReader(gonetem=False)),
        FakeCapture(),
    )
    with pytest.raises(APIError) as stopped:
        await stopped_service.capture_interface("Sat0", "eth0")
    assert stopped.value.status_code == 409

    running_service = CaptureService(
        TopologyService(_loaded_session(), FakeReader(gonetem=True)),
        FakeCapture(),
    )
    result = await running_service.capture_interface("Sat0", "eth0")
    assert result["ok"] is True
    assert result["pid"] == 123


def test_network_adapter_set_link_down_matches_either_direction() -> None:
    """set_link_down finds the link regardless of src/dst order and calls set_link_state(..., False)."""
    adapter = NetworkAdapter()
    link = SimpleNamespace(
        source=SimpleNamespace(name="Sat0"),
        target=SimpleNamespace(name="Sat1"),
        is_active=True,
        admin_up=True,
    )
    calls: list[tuple[object, bool]] = []

    def set_state(target_link, up: bool) -> None:
        calls.append((target_link, up))
        target_link.admin_up = up

    topology = SimpleNamespace(
        links={0: link},
        set_link_state=set_state,
    )

    result = adapter.set_link_down(topology, "Sat1", "Sat0")

    assert calls == [(link, False)]
    assert result == {
        "ok": True,
        "src": "Sat0",
        "dst": "Sat1",
        "is_active": False,
        "message": "Link Sat0 <-> Sat1 brought down.",
    }

    with pytest.raises(LookupError, match="Link not found"):
        adapter.set_link_down(topology, "Sat0", "Gnd9")


def test_network_adapter_set_link_up_matches_either_direction() -> None:
    """set_link_up finds the link regardless of src/dst order and calls set_link_state(..., True)."""
    adapter = NetworkAdapter()
    link = SimpleNamespace(
        source=SimpleNamespace(name="Sat0"),
        target=SimpleNamespace(name="Sat1"),
        is_active=True,
        admin_up=False,
    )
    calls: list[tuple[object, bool]] = []

    def set_state(target_link, up: bool) -> None:
        calls.append((target_link, up))
        target_link.admin_up = up

    topology = SimpleNamespace(
        links={0: link},
        set_link_state=set_state,
    )

    result = adapter.set_link_up(topology, "Sat1", "Sat0")

    assert calls == [(link, True)]
    assert result == {
        "ok": True,
        "src": "Sat0",
        "dst": "Sat1",
        "is_active": True,
        "message": "Link Sat0 <-> Sat1 brought up.",
    }

    with pytest.raises(LookupError, match="Link not found"):
        adapter.set_link_up(topology, "Sat0", "Gnd9")


def test_network_adapter_set_link_up_keeps_an_inactive_link_down() -> None:
    """Pinning admin_up does not fake an inactive geometry link as active."""
    adapter = NetworkAdapter()
    link = SimpleNamespace(
        source=SimpleNamespace(name="Sat0"),
        target=SimpleNamespace(name="Sat1"),
        is_active=False,
        admin_up=False,
    )

    def set_state(target_link, up: bool) -> None:
        target_link.admin_up = up

    topology = SimpleNamespace(links={0: link}, set_link_state=set_state)

    result = adapter.set_link_up(topology, "Sat0", "Sat1")

    assert result["ok"] is True
    assert result["is_active"] is False
    assert link.admin_up is True


@pytest.mark.anyio
async def test_routing_service_bring_link_down_requires_running_containers() -> None:
    """bring_link_down rejects stopped containers with 409 and succeeds when running."""

    class LinkDownNetwork:
        def set_link_down(self, _topology, src: str, dst: str):
            return {
                "ok": True,
                "src": src,
                "dst": dst,
                "is_active": False,
                "message": f"Link {src} <-> {dst} brought down.",
            }

    stopped = RoutingService(
        TopologyService(_loaded_session(), FakeReader(gonetem=False)),
        LinkDownNetwork(),
    )
    with pytest.raises(APIError) as err:
        await stopped.bring_link_down("Sat0", "Sat1")
    assert err.value.status_code == 409

    running = RoutingService(
        TopologyService(_loaded_session(), FakeReader(gonetem=True)),
        LinkDownNetwork(),
    )
    result = await running.bring_link_down("Sat0", "Sat1")
    assert result["ok"] is True
    assert result["is_active"] is False


@pytest.mark.anyio
async def test_routing_service_bring_link_up_requires_running_containers() -> None:
    """bring_link_up rejects stopped containers with 409 and succeeds when running."""

    class LinkUpNetwork:
        def set_link_up(self, _topology, src: str, dst: str):
            return {
                "ok": True,
                "src": src,
                "dst": dst,
                "is_active": True,
                "message": f"Link {src} <-> {dst} brought up.",
            }

    stopped = RoutingService(
        TopologyService(_loaded_session(), FakeReader(gonetem=False)),
        LinkUpNetwork(),
    )
    with pytest.raises(APIError) as err:
        await stopped.bring_link_up("Sat0", "Sat1")
    assert err.value.status_code == 409

    running = RoutingService(
        TopologyService(_loaded_session(), FakeReader(gonetem=True)),
        LinkUpNetwork(),
    )
    result = await running.bring_link_up("Sat0", "Sat1")
    assert result["ok"] is True
    assert result["is_active"] is True


@pytest.mark.anyio
async def test_routing_service_bring_link_up_maps_controller_errors() -> None:
    """bring_link_up maps LookupError to 404 and ValueError to 400."""

    class MissingLinkNetwork:
        def set_link_up(self, _topology, src: str, dst: str):
            raise LookupError(f"Link not found between {src} and {dst}.")

    class InvalidLinkNetwork:
        def set_link_up(self, _topology, _src: str, _dst: str):
            raise ValueError("Link endpoints are invalid.")

    running_topology = TopologyService(_loaded_session(), FakeReader(gonetem=True))
    lookup = RoutingService(running_topology, MissingLinkNetwork())
    with pytest.raises(APIError) as missing:
        await lookup.bring_link_up("Sat0", "Gnd9")
    assert missing.value.status_code == 404

    invalid = RoutingService(
        TopologyService(_loaded_session(), FakeReader(gonetem=True)),
        InvalidLinkNetwork(),
    )
    with pytest.raises(APIError) as bad:
        await invalid.bring_link_up("Sat0", "Sat1")
    assert bad.value.status_code == 400

    with pytest.raises(APIError) as same_name:
        await lookup.bring_link_up("Sat0", " Sat0 ")
    assert same_name.value.status_code == 400


def test_capture_and_link_down_api_routes_without_project(client) -> None:
    """Both endpoints return the common 404 envelope when no project is loaded."""
    cap = client.post("/api/nodes/Sat0/interfaces/eth0/capture")
    assert cap.status_code == 404
    assert cap.json()["ok"] is False

    down = client.post("/api/links/down", json={"src": "Sat0", "dst": "Sat1"})
    assert down.status_code == 404
    assert down.json()["ok"] is False


def test_link_up_api_route_without_project(client) -> None:
    """POST /api/links/up is registered and returns the common 404 envelope without a project."""
    paths = client.get("/openapi.json").json()["paths"]
    assert "/api/links/up" in paths

    response = client.post("/api/links/up", json={"src": "Sat0", "dst": "Sat1"})
    assert response.status_code == 404
    assert response.json()["ok"] is False
