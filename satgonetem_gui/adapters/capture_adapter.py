"""Live packet-capture adapter streaming GoNetEm NodeCapture into Wireshark."""

from __future__ import annotations

import logging
import shutil
import subprocess
import threading
from collections.abc import Callable
from typing import Any

from satgonetem.proto import netem_pb2

from .core import initialize_core

logger = logging.getLogger(__name__)


def _resolve_eth_interface(node: Any, interface: str) -> tuple[str, int]:
    """Resolve *interface* (name or ``ethN``) on *node* and return ``(iname, if_index)``."""
    candidates = list(getattr(node, "interfaces", None) or [])
    loopback = getattr(node, "loopback", None)
    if loopback is not None:
        candidates.append(loopback)
    for candidate in candidates:
        try:
            iname = str(candidate.get_iname())
        except (AttributeError, ValueError):
            iname = ""
        if candidate.name == interface or iname == interface:
            if not iname.startswith("eth") or not iname[3:].isdigit():
                raise ValueError(
                    f"Cannot capture interface {interface!r}: expected an 'eth<digits>' interface."
                )
            return iname, int(iname[3:])
    raise LookupError(f"Node {node.name!r} has no interface {interface!r}.")


def _resolve_grpc_context(topology: Any, node: Any) -> tuple[Any, str]:
    """Return the active GoNetEm gRPC client and project ID for *node*."""
    client = getattr(node, "grpc_client", None)
    project_id = str(getattr(node, "project_id", "") or "")
    if client is not None and project_id:
        return client, project_id
    launcher = getattr(topology, "gonetem_launcher", None) or getattr(topology, "launcher", None)
    if launcher is not None:
        client = client or getattr(launcher, "client", None)
        project_id = project_id or str(getattr(launcher, "project_id", "") or "")
    if client is None or not project_id:
        raise RuntimeError("GoNetEm gRPC client is not connected for live capture.")
    return client, project_id


def _pump_capture_stream(
    stream: Any,
    proc: Any,
    node_name: str,
    iname: str,
    on_done: Callable[[], None] | None = None,
) -> None:
    """Copy GoNetEm NodeCapture STDOUT chunks into Wireshark's stdin until either exits."""
    stdin = getattr(proc, "stdin", None)
    try:
        for msg in stream:
            if proc.poll() is not None:
                cancel = getattr(stream, "cancel", None)
                if callable(cancel):
                    cancel()
                break
            code = getattr(msg, "code", None)
            if code == netem_pb2.CaptureSrvMsg.STDOUT:
                data = getattr(msg, "data", b"")
                if data and stdin is not None:
                    try:
                        stdin.write(data)
                        stdin.flush()
                    except (BrokenPipeError, OSError, ValueError):
                        cancel = getattr(stream, "cancel", None)
                        if callable(cancel):
                            cancel()
                        break
            elif code == netem_pb2.CaptureSrvMsg.ERROR:
                detail = getattr(msg, "data", b"").decode("utf-8", errors="replace").strip()
                logger.warning(
                    "GoNetEm capture stream for %s (%s) reported error: %s",
                    node_name,
                    iname,
                    detail or "ERROR",
                )
                break
            # OK and STDERR are non-terminating control/diagnostic messages.
    except Exception:
        logger.warning("Live capture stream ended for %s (%s).", node_name, iname, exc_info=True)
    finally:
        cancel = getattr(stream, "cancel", None)
        if callable(cancel):
            try:
                cancel()
            except Exception:
                pass
        if stdin is not None:
            try:
                stdin.close()
            except Exception:
                pass
        if on_done is not None:
            on_done()


class WiresharkCaptureAdapter:
    """Spawn Wireshark non-blockingly and feed it live packets from GoNetEm."""

    def __init__(
        self,
        *,
        wireshark_bin: str = "wireshark",
        which: Callable[[str], str | None] = shutil.which,
        popen: Callable[..., Any] = subprocess.Popen,
        on_stream_done: Callable[[], None] | None = None,
    ) -> None:
        initialize_core()
        self._wireshark_bin = wireshark_bin
        self._which = which
        self._popen = popen
        self._on_stream_done = on_stream_done

    def start_wireshark_capture(
        self,
        topology: Any,
        node_name: str,
        interface: str,
    ) -> dict[str, Any]:
        """Launch Wireshark reading live pcap bytes from GoNetEm's NodeCapture stream."""
        node = topology.get_node_by_name(node_name)
        if node is None:
            raise LookupError(f"Node not found: {node_name}")

        iname, if_index = _resolve_eth_interface(node, interface)
        wireshark_path = self._which(self._wireshark_bin)
        if not wireshark_path:
            raise FileNotFoundError("Wireshark is not installed or not on PATH.")

        grpc_client, project_id = _resolve_grpc_context(topology, node)
        request = netem_pb2.NodeInterfaceRequest(
            prjId=project_id,
            node=node_name,
            ifIndex=if_index,
        )
        stream = grpc_client.NodeCapture(request)

        cmd = [
            wireshark_path,
            "-k",
            "-i",
            "-",
            "-o",
            f"gui.window_title:{node_name} {iname}",
        ]
        try:
            proc = self._popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            cancel = getattr(stream, "cancel", None)
            if callable(cancel):
                cancel()
            raise

        thread = threading.Thread(
            target=_pump_capture_stream,
            args=(stream, proc, node_name, iname, self._on_stream_done),
            name=f"wireshark-capture-{node_name}-{iname}",
            daemon=True,
        )
        thread.start()
        return {
            "ok": True,
            "node": node_name,
            "interface": iname,
            "if_index": if_index,
            "pid": int(proc.pid),
            "message": f"Launched Wireshark capture on {node_name} ({iname}).",
        }
