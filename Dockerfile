# syntax=docker/dockerfile:1

ARG GO_IMAGE=golang:1.27.4-bookworm
ARG PYTHON_IMAGE=python:3.12-slim-bookworm
ARG GONETEM_REPOSITORY=https://github.com/satcomprojects/gonetem.git
ARG GONETEM_REF=v1.0.0

# ---------------------------------------------------------------------------
# Build static gonetem-server and gonetem-console binaries
# ---------------------------------------------------------------------------
FROM ${GO_IMAGE} AS gonetem-builder

ARG GONETEM_REPOSITORY
ARG GONETEM_REF

WORKDIR /src
RUN git clone --depth 1 --branch "${GONETEM_REF}" "${GONETEM_REPOSITORY}" .
RUN go mod download

RUN VERSION="$(tr -d '[:space:]' < VERSION)" && \
    CGO_ENABLED=0 go build \
      -ldflags "-s -w -X github.com/satcomprojects/gonetem/internal/options.VERSION=${VERSION}" \
      -o /out/gonetem-server ./cmd/gonetem-server && \
    CGO_ENABLED=0 go build \
      -ldflags "-s -w -X github.com/satcomprojects/gonetem/internal/options.VERSION=${VERSION}" \
      -o /out/gonetem-console ./cmd/gonetem-console

# ---------------------------------------------------------------------------
# Install the SatGoNetEm GUI from the locked environment
# ---------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS gui-builder

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PATH="/opt/venv/bin:${PATH}"

RUN apt-get update && \
    apt-get install -y --no-install-recommends git && \
    rm -rf /var/lib/apt/lists/* && \
    pip install --no-cache-dir "uv==0.11.8"

WORKDIR /src
COPY pyproject.toml uv.lock README.md LICENSE ./
COPY satgonetem_gui ./satgonetem_gui
RUN uv sync --locked --no-dev --no-editable

# ---------------------------------------------------------------------------
# All-in-one DinD runtime (dockerd + gonetem-server + SatGoNetEm GUI)
# ---------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SATGONETEM_GUI_HOST=0.0.0.0 \
    SATGONETEM_GUI_PORT=8000 \
    SATGONETEM_GUI_SAVE_ROOT=/data/projects \
    SATGONETEM_GUI_DATA_DIR=/data \
    SATGONETEM_GUI_PULL_IMAGES=core \
    SATGONETEM_GUI_IMAGE_VERSION=0.6.0 \
    SATGONETEM_GUI_DOCKERD_TIMEOUT=60 \
    SATGONETEM_GUI_DOCKERD_STORAGE_DRIVER=overlay2 \
    PATH="/opt/venv/bin:${PATH}"

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      gnupg \
      iproute2 \
      iptables \
      kmod \
      procps \
      tcpdump \
      tini \
      util-linux && \
    install -m 0755 -d /etc/apt/keyrings && \
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc && \
    chmod a+r /etc/apt/keyrings/docker.asc && \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" \
      > /etc/apt/sources.list.d/docker.list && \
    apt-get update && \
    apt-get install -y --no-install-recommends \
      containerd.io \
      docker-ce \
      docker-ce-cli && \
    rm -rf /var/lib/apt/lists/*

COPY --from=gui-builder /opt/venv /opt/venv
COPY --from=gonetem-builder /out/gonetem-server /usr/local/bin/gonetem-server
COPY --from=gonetem-builder /out/gonetem-console /usr/local/bin/gonetem-console
COPY docker/all-in-one/config.yaml /etc/gonetem/config.yaml
COPY docker/all-in-one/99-custom-network.conf /etc/sysctl.d/99-custom-network.conf
COPY docker/all-in-one/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

VOLUME ["/var/lib/docker", "/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=300s --retries=3 \
  CMD docker info >/dev/null 2>&1 && curl -fsS http://127.0.0.1:8000/ >/dev/null 2>&1 && timeout 2 bash -c 'exec 3<>/dev/tcp/127.0.0.1/10110' || exit 1

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
