"""Live packet-capture orchestration service."""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

from ..errors import APIError
from .ports import InterfaceCaptureController
from .topology_service import TopologyService, is_node_name

logger = logging.getLogger(__name__)
_INTERFACE_RE = re.compile(r"^[A-Za-z0-9_.:-]+$")


class CaptureService:
    """Validate live capture requests and delegate to the capture adapter."""

    def __init__(
        self,
        topology: TopologyService,
        controller: InterfaceCaptureController,
    ) -> None:
        self.topology = topology
        self.controller = controller

    async def capture_interface(self, node_name: str, interface: str) -> dict[str, Any]:
        """Launch a non-blocking Wireshark live capture on *node_name*:*interface*."""
        if not is_node_name(node_name):
            raise APIError(404, f"Node not found: {node_name}")
        clean_iface = interface.strip()
        if not clean_iface or not _INTERFACE_RE.fullmatch(clean_iface):
            raise APIError(400, f"Invalid interface name: {interface!r}")
        topology = self.topology.require_topology()
        if not self.topology.gonetem_is_on():
            raise APIError(
                409,
                "GoNetEm containers must be running to capture an interface.",
            )
        try:
            return await asyncio.to_thread(
                self.controller.start_wireshark_capture,
                topology,
                node_name,
                clean_iface,
            )
        except APIError:
            raise
        except LookupError as exc:
            raise APIError(404, str(exc)) from exc
        except ValueError as exc:
            raise APIError(400, str(exc)) from exc
        except FileNotFoundError as exc:
            raise APIError(503, str(exc)) from exc
        except Exception as exc:
            logger.exception(
                "Failed to start live capture on %s interface %s.",
                node_name,
                clean_iface,
            )
            raise APIError(500, "Failed to start Wireshark capture.") from exc
