"""Page-route characterization tests."""

import pytest


@pytest.mark.parametrize(
    ("path", "marker"),
    [
        ("/", "Dashboard"),
        ("/new_project", "Create New Project"),
        ("/projects", "Projects"),
        ("/connectivity", "Connectivity Matrix"),
        ("/coverage", "Coverage Analytics"),
        ("/link-budget", "Link Budget"),
        ("/experiments", "Experiments"),
        ("/ground_stations", "Select Ground Stations"),
        ("/world", "World View"),
        ("/nodes", "Nodes"),
        ("/topology", "Network Topology"),
        ("/monitor", "Traffic Monitor"),
        ("/matrix", "Traffic Matrix"),
        ("/traffic", "Traffic Generator"),
    ],
)
def test_page_routes_render(client, path: str, marker: str) -> None:
    """Every HTML page returns a rendered template."""
    response = client.get(path)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert marker in response.text


def test_world_plot_controls_keep_an_accessible_name_when_collapsed(client) -> None:
    """The labelled header does not rely on text removed by the collapsed style."""
    response = client.get("/world")

    assert response.status_code == 200
    assert 'role="button" tabindex="0" aria-label="Plot Controls"' in response.text
    assert 'id="cb-link-usage"' in response.text


def test_traffic_page_defaults_to_reno_and_tenth_second_interval(client) -> None:
    """The traffic form defaults iperf3 CCA to reno and interval to 0.1 s."""
    response = client.get("/traffic")

    assert response.status_code == 200
    assert 'id="tg-interval" value="0.1"' in response.text
    assert '<option value="reno" selected>reno</option>' in response.text


def test_hidden_navigation_tabs_carry_hidden_attribute(client) -> None:
    """Topology, Connectivity, Coverage, Link Budget, Experiments, Monitor, and Matrix tabs are hidden; Nodes is visible."""
    response = client.get("/")

    assert response.status_code == 200
    for href in (
        "/topology",
        "/connectivity",
        "/coverage",
        "/link-budget",
        "/experiments",
        "/monitor",
        "/matrix",
    ):
        assert f'<a href="{href}" hidden' in response.text
    for href in ("/", "/world", "/nodes", "/traffic", "/new_project", "/projects"):
        assert f'<a href="{href}" hidden' not in response.text


def test_api_documentation_is_available(client) -> None:
    """FastAPI serves its interactive documentation."""
    response = client.get("/docs")

    assert response.status_code == 200
    assert "swagger" in response.text.lower()


def test_openapi_schema_contains_all_public_routes(client) -> None:
    """The generated schema includes the routes the frontend depends on."""
    response = client.get("/openapi.json")

    assert response.status_code == 200
    paths = response.json()["paths"]
    expected = {
        "/api/status",
        "/api/project/create",
        "/api/project/status",
        "/api/project/exists",
        "/api/project/config",
        "/api/project/load",
        "/api/project/save",
        "/api/project/save-to",
        "/api/project/save-in-place",
        "/api/projects",
        "/api/links/usage",
        "/api/diagnostics/connectivity",
        "/api/diagnostics/connectivity/{job_id}",
        "/api/diagnostics/connectivity/{job_id}/export",
        "/api/analysis/coverage",
        "/api/analysis/link-budget",
        "/api/topology/health",
        "/api/topology/export",
        "/api/topology/snapshots",
        "/api/topology/compare",
        "/api/experiments",
        "/api/experiments/{run_id}",
        "/api/experiments/{run_id}/artifacts/{name}",
        "/api/experiments/{run_id}/metrics",
        "/api/satellites",
        "/api/ground_stations",
        "/api/links",
        "/api/nodes",
        "/api/nodes/{name}",
        "/api/routing/status",
        "/api/routing/apply",
        "/api/routing/delete",
        "/api/gonetem/start",
        "/api/gonetem/stop",
        "/api/traffic/nodes",
        "/api/traffic/iperf3",
        "/api/traffic/ping",
        "/api/traffic/hping3",
        "/api/traffic/status",
        "/api/traffic/cancel",
        "/api/traffic/matrix",
        "/api/traffic/matrix/{job_id}",
        "/api/traffic/matrix/{job_id}/export",
    }
    assert expected.issubset(paths)
