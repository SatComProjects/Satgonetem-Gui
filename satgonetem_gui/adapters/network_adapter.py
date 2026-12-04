"""Network, simulation, addressability, and connectivity controllers.

Implements the mutation protocols in ``services/ports.py``; the blocking core
calls happen behind these adapters and are offloaded by the services.
"""

import logging
from datetime import timedelta
from pathlib import Path
from typing import Any

import satgonetem.connectivity as satgonetem_connectivity
import yaml
from google.protobuf import empty_pb2
from satgonetem.ports import GoNetEmGrpcClientFactory
from satgonetem.proto import netem_pb2
from satgonetem.traffic import PingConfig

from ..resources import GONETEM_CONFIG_PATH
from ..services.ports import NetworkOperationError
from .core import addressable_endpoints, initialize_core
from .environment_doctor import listen_address

logger = logging.getLogger(__name__)

GONETEM_LIST_TIMEOUT_SECONDS = 2.0
GONETEM_CLOSE_TIMEOUT_SECONDS = 30.0


class NetworkAdapter:
    """Concrete ``NetworkController`` and related mutation controllers."""

    def __init__(
        self,
        *,
        client_factory: Any | None = None,
        config_path: str | Path = GONETEM_CONFIG_PATH,
    ) -> None:
        initialize_core()
        self._client_factory = client_factory
        self._config_path = Path(config_path)

    def simulation_running(self, topology: Any) -> bool:
        """Return whether the core simulation loop is running."""
        return bool(topology.get_running())

    def start_simulation(self, topology: Any) -> None:
        """Start the core simulation loop."""
        topology.start()

    def stop_simulation(self, topology: Any) -> None:
        """Stop the core simulation loop and join its thread."""
        topology.stop()

    def step_simulation(self, topology: Any) -> None:
        """Advance the simulation by one step."""
        topology.next_step()

    def reset_simulation(self, topology: Any) -> None:
        """Reset the simulation clock to the project start."""
        topology.reset_simulation()

    def seek_simulation(self, topology: Any, step: int) -> None:
        """Jump to an absolute step and rebuild routing through the core."""
        total_steps = topology.get_project_duration_in_timesteps()
        if step < 0 or step > total_steps:
            raise ValueError(f"Step {step} is outside 0..{total_steps}.")
        target = topology.start_time + timedelta(seconds=step * topology.update_time)
        topology.move_to_time(target)

    def change_simulation_speed(self, topology: Any, direction: str) -> None:
        """Change playback speed through the core's public controls."""
        if direction == "faster":
            topology.speed_up()
        elif direction == "slower":
            topology.speed_down()
        else:
            raise ValueError(f"Unknown simulation speed direction: {direction!r}")

    def satellite_addressability(self, topology: Any) -> dict[str, Any]:
        """Return the addressable satellite names and the satellite total."""
        satellites = list(topology.satellites.values())
        return {
            "addressable": sorted(
                satellite.name for satellite in satellites if satellite.is_addressable()
            ),
            "total": len(satellites),
        }

    def set_satellites_addressable(
        self,
        topology: Any,
        enabled: bool,
        names: list[str] | None = None,
    ) -> int:
        """Enable or disable addressability for all or selected satellites."""
        satellites = list(topology.satellites.values())
        if names is None:
            targets = satellites
        else:
            by_name = {satellite.name: satellite for satellite in satellites}
            missing = [name for name in names if name not in by_name]
            if missing:
                raise ValueError(f"Unknown satellite: {missing[0]}")
            targets = [by_name[name] for name in names]

        if not targets:
            return 0
        if enabled:
            topology.set_addressable_satellites(targets)
        else:
            for satellite in targets:
                satellite.set_addressable(False)
        return len(targets)

    def routing_status(self, topology: Any) -> dict[str, Any]:
        """Return routing and container state without guessing addressing state."""
        return {
            "ok": True,
            "gonetem_is_on": topology.get_gonetem_status(),
            "routing_initiated": topology.get_routing_initiated(),
            "routing_method": topology.routing,
        }

    def apply_addressing(self, topology: Any) -> None:
        """Apply IP addresses and raise if the dependency reports failure."""
        try:
            result = topology.set_ip_addresses()
        except RuntimeError as exc:
            raise NetworkOperationError(str(exc)) from exc
        if result is not None and result < 0:
            raise NetworkOperationError("IP addressing failed.")

    def init_routing(self, topology: Any, method: str) -> None:
        """Initialize routing and map the dependency's negative return code."""
        result = topology.init_routing(routing_method=method)
        if result is not None and result < 0:
            raise NetworkOperationError("Routing initialization failed.")
        topology.routing = method

    def delete_routing(self, topology: Any) -> None:
        """Delete routing state; a no-op when routing was never initialized."""
        if not topology.get_routing_initiated():
            return
        result = topology.delete_routing()
        if result is not None and result < 0:
            raise NetworkOperationError("Routing deletion failed.")

    def start_gonetem(self, topology: Any) -> None:
        """Start emulated containers and clean up a partial startup on failure."""
        try:
            topology.start_gonetem()
            if not topology.get_gonetem_status():
                raise NetworkOperationError("GoNetEm failed to start.")
        except Exception:
            try:
                topology.stop_gonetem()
            except Exception:
                logger.exception("Failed to clean up a partial GoNetEm startup.")
            raise

    def stop_gonetem(self, topology: Any) -> None:
        """Stop emulated containers without faking the loaded-project status."""
        topology.stop_gonetem()
        if topology.get_gonetem_status():
            raise NetworkOperationError("GoNetEm failed to stop.")

    def set_link_down(self, topology: Any, src: str, dst: str) -> dict[str, Any]:
        """Bring both endpoint interfaces of the link between *src* and *dst* down."""
        return self._set_link_state(topology, src, dst, up=False)

    def set_link_up(self, topology: Any, src: str, dst: str) -> dict[str, Any]:
        """Bring both endpoint interfaces of the link between *src* and *dst* up."""
        return self._set_link_state(topology, src, dst, up=True)

    def _set_link_state(
        self,
        topology: Any,
        src: str,
        dst: str,
        *,
        up: bool,
    ) -> dict[str, Any]:
        """Find the link in either endpoint order and set both interfaces."""
        endpoints = {src, dst}
        links = getattr(topology, "links", None)
        values = links.values() if isinstance(links, dict) else (links or [])
        target_link = None
        for link in values:
            link_src = getattr(getattr(link, "source", None), "name", None)
            link_dst = getattr(getattr(link, "target", None), "name", None)
            if {link_src, link_dst} == endpoints:
                target_link = link
                break
        if target_link is None:
            raise LookupError(f"Link not found between {src} and {dst}.")
        topology.set_link_state(target_link, up)
        state = "up" if up else "down"
        return {
            "ok": True,
            "src": target_link.source.name,
            "dst": target_link.target.name,
            "is_active": bool(
                getattr(target_link, "is_active", up)
                and getattr(target_link, "admin_up", up)
            ),
            "message": (
                f"Link {target_link.source.name} <-> {target_link.target.name} "
                f"brought {state}."
            ),
        }

    def _gonetem_address(self) -> tuple[str, int]:
        """Return the configured GoNetEm listen host and port."""
        try:
            with self._config_path.open("r", encoding="utf-8") as handle:
                config = yaml.safe_load(handle)
        except (OSError, UnicodeError, yaml.YAMLError):
            config = None
        return listen_address(config)

    def close_all_gonetem_projects(self) -> int:
        """Close every project currently open on the GoNetEm server.

        Returns the number of projects closed. When the GoNetEm server is
        unreachable, logs and returns ``0`` so startup is never blocked.
        """
        host, port = self._gonetem_address()
        factory = self._client_factory or GoNetEmGrpcClientFactory()
        connection = None
        try:
            connection = factory.connect(f"{host}:{port}")
            response = connection.client.ProjectGetMany(
                empty_pb2.Empty(),
                timeout=GONETEM_LIST_TIMEOUT_SECONDS,
            )
            projects = list(getattr(response, "projects", None) or [])
            closed = 0
            for project in projects:
                project_id = getattr(project, "id", "")
                if not project_id:
                    continue
                try:
                    for _msg in connection.client.ProjectClose(
                        netem_pb2.ProjectRequest(id=project_id),
                        timeout=GONETEM_CLOSE_TIMEOUT_SECONDS,
                    ):
                        pass
                    closed += 1
                    logger.info(
                        "Closed running GoNetEm project %s (%s) on startup.",
                        getattr(project, "name", ""),
                        project_id,
                    )
                except Exception:
                    logger.exception(
                        "Could not close GoNetEm project %s on startup.",
                        project_id,
                    )
            return closed
        except Exception as exc:
            logger.info(
                "GoNetEm server is not reachable at %s:%s during startup cleanup: %s",
                host,
                port,
                exc,
            )
            return 0
        finally:
            if connection is not None:
                try:
                    connection.close()
                except Exception:
                    logger.debug(
                        "Could not close GoNetEm gRPC connection.",
                        exc_info=True,
                    )

    def run_connectivity_matrix(
        self,
        topology: Any,
        names: list[str],
        *,
        ping_count: int,
        max_workers: int,
        flow_timeout_seconds: float,
    ) -> dict[str, Any]:
        """Ping every ordered pair through the core connectivity API."""
        nodes = []
        for name in names:
            node = topology.get_node_by_name(name)
            if node is None:
                raise ValueError(f"Node is not an addressable traffic endpoint: {name}")
            nodes.append(node)

        try:
            matrix = satgonetem_connectivity.build_connectivity_matrix(
                nodes,
                config=PingConfig(
                    count=ping_count,
                    interval_sec=0.01,
                    preload=1,
                    packet_size=64,
                ),
                max_workers=max_workers,
                flow_timeout_sec=flow_timeout_seconds,
            )
            result = matrix.to_dict()
        except Exception as exc:
            logger.exception("Connectivity matrix failed.")
            raise RuntimeError("Connectivity check failed.") from exc

        return {"nodes": list(names), **result}


    def resolve_connectivity_nodes(
        self,
        topology: Any,
        names: list[str] | None,
    ) -> list[str]:
        """Return the validated ordered node names for a connectivity matrix."""
        candidates = [node.name for _kind, node in addressable_endpoints(topology)]

        if names is None:
            selected = list(candidates)
        else:
            available = set(candidates)
            selected = []
            seen: set[str] = set()
            for name in names:
                if name not in available:
                    raise ValueError(f"Node is not an addressable traffic endpoint: {name}")
                if name in seen:
                    continue
                seen.add(name)
                selected.append(name)

        if len(selected) < 2:
            raise ValueError("At least two addressable nodes are required.")
        return selected
