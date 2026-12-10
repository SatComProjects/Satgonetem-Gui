"""Routing and container lifecycle orchestration."""

import asyncio
import logging
from typing import Any, Awaitable, Callable

from ..errors import APIError
from .ports import NetworkController, NetworkOperationError, PathReader
from .topology_service import TopologyService, is_node_name

logger = logging.getLogger(__name__)

NETWORK_OPERATION_TIMEOUT_SECONDS = 300.0
GONETEM_STARTUP_CLEANUP_TIMEOUT_SECONDS = 30.0
MAX_GONETEM_NODES = 2000
MAX_DYNAMIC_ROUTING_SATELLITES = 200
DYNAMIC_ROUTING_METHODS = frozenset({"dynamic-ospf", "dynamic-isis"})


class RoutingService:
    """Apply routing and control GoNetem containers."""

    def __init__(
        self,
        topology: TopologyService,
        controller: NetworkController,
        operation_timeout_seconds: float = NETWORK_OPERATION_TIMEOUT_SECONDS,
        reader: PathReader | None = None,
    ) -> None:
        self.topology = topology
        self.controller = controller
        self.operation_timeout_seconds = operation_timeout_seconds
        self.reader = reader
        self._operation_lock: asyncio.Lock | None = None
        self._operation_loop: asyncio.AbstractEventLoop | None = None
        self._worker: asyncio.Task | None = None

    def status(self) -> dict:
        """Return routing and addressing state, including explicit address state."""
        status = self.controller.routing_status(self.topology.require_topology())
        status["addressing_applied"] = self.topology.addressing_applied
        return status

    def path(self, src: str, dst: str) -> dict:
        """Return a diagnostic path over the current routing graph.

        Read-only: this bypasses the network-operation gate and reports a path
        computed from the routing graph, not the live forwarding table.
        """
        if not is_node_name(src):
            raise APIError(404, f"Node not found: {src}")
        if not is_node_name(dst):
            raise APIError(404, f"Node not found: {dst}")
        if src == dst:
            raise APIError(422, "Source and destination must be different.")
        topology, _ = self.topology.context()
        if self.reader is None:
            raise APIError(500, "Routing path support is unavailable.")
        try:
            return self.reader.routing_path(topology, src, dst)
        except (ValueError, KeyError) as exc:
            raise APIError(404, str(exc)) from exc
        except Exception as exc:
            logger.exception("Failed to compute the routing path.")
            raise APIError(500, "Failed to compute the routing path.") from exc

    def _require_current_project(self, generation: int) -> None:
        """Reject a completed operation whose project was replaced mid-flight."""
        if self.topology.generation != generation:
            raise APIError(
                409,
                "Project changed during the routing operation. Retry on the "
                "current project.",
            )

    def _operation_lock_for_loop(self) -> asyncio.Lock:
        """Return a lock owned by the current event loop (tests use several)."""
        loop = asyncio.get_running_loop()
        if self._operation_lock is None or self._operation_loop is not loop:
            self._operation_lock = asyncio.Lock()
            self._operation_loop = loop
        return self._operation_lock

    async def _run_controller(self, func, *args):
        """Run a blocking controller call without abandoning it on cancellation."""
        if self._worker is not None and not self._worker.done():
            raise APIError(
                409,
                "A previous network operation is still running in the background.",
            )
        worker = asyncio.create_task(asyncio.to_thread(func, *args))
        self._worker = worker

        def clear(_task: asyncio.Task) -> None:
            if self._worker is worker:
                self._worker = None
            if not worker.cancelled():
                worker.exception()

        worker.add_done_callback(clear)
        try:
            return await asyncio.wait_for(
                asyncio.shield(worker),
                timeout=self.operation_timeout_seconds,
            )
        except asyncio.TimeoutError as exc:
            logger.error(
                "Network operation timed out; the worker is still running."
            )
            raise APIError(504, "Network operation timed out.") from exc
        except asyncio.CancelledError:
            try:
                await asyncio.wait_for(
                    asyncio.shield(worker),
                    timeout=self.operation_timeout_seconds,
                )
            except Exception:
                logger.error(
                    "Cancelled network operation is still running in the background."
                )
            raise

    async def _execute_network_mutation(
        self,
        operation: Callable[[], Awaitable[None]],
        *,
        log_message: str,
        failure_message: str,
    ) -> None:
        """Run one controller mutation behind the lock, lease, and error mapping."""
        async with self._operation_lock_for_loop():
            with self.topology.network_operation():
                try:
                    await operation()
                except APIError:
                    raise
                except NetworkOperationError as exc:
                    logger.exception(log_message)
                    raise APIError(500, str(exc)) from exc
                except Exception as exc:
                    logger.exception(log_message)
                    raise APIError(500, failure_message) from exc

    async def apply(self, method: str) -> None:
        """Apply addressing, then initialize the requested routing method."""
        await self._execute_network_mutation(
            lambda: self._apply(method),
            log_message="Network operation failed while applying routing.",
            failure_message="Failed to apply addressing and routing.",
        )

    async def _apply(self, method: str) -> None:
        topology, generation = self.topology.context()
        if method in DYNAMIC_ROUTING_METHODS:
            satellites = self.topology.satellite_count()
            if satellites > MAX_DYNAMIC_ROUTING_SATELLITES:
                raise APIError(
                    409,
                    f"Cannot apply {method}: project has {satellites} satellites "
                    f"(maximum supported for OSPF/IS-IS is {MAX_DYNAMIC_ROUTING_SATELLITES}).",
                )
        if not self.topology.gonetem_is_on():
            raise APIError(409, "GoNetEm is not running. Start containers first.")
        await self._run_controller(self.controller.apply_addressing, topology)
        self._require_current_project(generation)
        self.topology.set_addressing_applied(True)
        await self._run_controller(self.controller.init_routing, topology, method)
        self._require_current_project(generation)

    async def delete(self) -> None:
        """Delete installed routing state."""
        await self._execute_network_mutation(
            self._delete,
            log_message="Network operation failed while deleting routing.",
            failure_message="Failed to delete routing.",
        )

    async def _delete(self) -> None:
        topology, generation = self.topology.context()
        await self._run_controller(self.controller.delete_routing, topology)
        self._require_current_project(generation)
        self.topology.set_addressing_applied(False)

    async def start_gonetem(self) -> None:
        """Start the emulated network containers."""
        await self._execute_network_mutation(
            self._start_gonetem,
            log_message="Network operation failed while starting GoNetEm.",
            failure_message="Failed to start GoNetEm.",
        )

    async def _start_gonetem(self) -> None:
        topology, generation = self.topology.context()
        total_nodes = self.topology.node_count()
        if total_nodes > MAX_GONETEM_NODES:
            raise APIError(
                409,
                f"Cannot start Docker containers: project has {total_nodes} nodes "
                f"(maximum supported is {MAX_GONETEM_NODES}).",
            )
        await self._run_controller(self.controller.start_gonetem, topology)
        self._require_current_project(generation)

    async def stop_gonetem(self) -> None:
        """Stop the emulated network containers."""
        await self._execute_network_mutation(
            self._stop_gonetem,
            log_message="Network operation failed while stopping GoNetEm.",
            failure_message="Failed to stop GoNetEm.",
        )

    async def _stop_gonetem(self) -> None:
        topology, generation = self.topology.context()
        await self._run_controller(self.controller.stop_gonetem, topology)
        self._require_current_project(generation)
        self.topology.set_addressing_applied(False)

    def stop_current_gonetem(self) -> None:
        """Close the GoNetEm project and containers for the loaded project, if running.

        Used during project replacement so the old project and its Docker
        containers are closed before the new project is built or loaded.
        Exceptions propagate so a failed close aborts replacement.
        """
        topology = self.topology.session.get_topology()
        if topology is None or not self.topology.gonetem_is_on():
            return
        self.controller.stop_gonetem(topology)
        self.topology.set_addressing_applied(False)

    async def startup_cleanup(self) -> None:
        """Close any running GoNetEm projects on a best-effort basis at startup."""
        try:
            await asyncio.wait_for(
                asyncio.to_thread(self.controller.close_all_gonetem_projects),
                timeout=GONETEM_STARTUP_CLEANUP_TIMEOUT_SECONDS,
            )
        except Exception:
            logger.exception(
                "Could not close running GoNetEm projects during startup."
            )

    async def bring_link_down(self, src: str, dst: str) -> dict[str, Any]:
        """Bring both endpoint interfaces of the link between *src* and *dst* down."""
        return await self._bring_link(src, dst, up=False)

    async def bring_link_up(self, src: str, dst: str) -> dict[str, Any]:
        """Bring both endpoint interfaces of the link between *src* and *dst* up."""
        return await self._bring_link(src, dst, up=True)

    async def _bring_link(self, src: str, dst: str, *, up: bool) -> dict[str, Any]:
        """Validate, mutate, and map errors for one link-state change."""
        clean_src = src.strip()
        clean_dst = dst.strip()
        if not clean_src or not clean_dst or clean_src == clean_dst:
            raise APIError(400, "Two distinct node names are required.")
        state = "up" if up else "down"
        controller_method = (
            self.controller.set_link_up if up else self.controller.set_link_down
        )
        result: dict[str, Any] = {}

        async def _op() -> None:
            nonlocal result
            topology, generation = self.topology.context()
            if not self.topology.gonetem_is_on():
                raise APIError(
                    409,
                    f"GoNetEm containers must be running to bring a link {state}.",
                )
            try:
                result = await self._run_controller(
                    controller_method,
                    topology,
                    clean_src,
                    clean_dst,
                )
            except LookupError as exc:
                raise APIError(404, str(exc)) from exc
            except ValueError as exc:
                raise APIError(400, str(exc)) from exc
            self._require_current_project(generation)

        await self._execute_network_mutation(
            _op,
            log_message=f"Network operation failed while bringing link {state}.",
            failure_message=f"Failed to bring link {state}.",
        )
        return result
