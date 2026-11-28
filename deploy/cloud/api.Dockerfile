# syntax=docker/dockerfile:1
# The cloud server's API image (deploy/cloud/compose.yaml, DL-275): the backend from
# backend/uv.lock, the migrations, the password blocklist, the protected-key helper and the small
# start scripts. The same build as the V1 installer's image (install/api.Dockerfile).
FROM python:3.11-slim AS builder

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never

RUN python -m pip install "uv==0.11.32"
WORKDIR /build
COPY backend/pyproject.toml backend/uv.lock ./
COPY backend/src ./src
# Exactly the locked versions; the project itself is installed as a normal package.
RUN uv sync --frozen --no-dev --no-editable

FROM python:3.11-slim AS runtime

ARG APP_BUILD_VERSION=cloud
ENV APP_BUILD_VERSION=${APP_BUILD_VERSION} \
    PATH=/opt/venv/bin:${PATH} \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

# Pango and HarfBuzz draw the Invoice PDF (invoice_pdf.py, WeasyPrint), as in backend/Dockerfile.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends libpango-1.0-0 libpangoft2-1.0-0 \
        libharfbuzz-subset0 \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --create-home --home-dir /home/app app

COPY --from=builder /opt/venv /opt/venv
WORKDIR /home/app
COPY backend/alembic.ini ./
COPY backend/migrations ./migrations
COPY config/password-blocklist.txt /opt/prm/password-blocklist.txt
COPY scripts/local/with-protected-key.py /opt/prm/with-protected-key.py
COPY deploy/cloud/container/common.sh deploy/cloud/container/migrate.sh \
     deploy/cloud/container/start-api.sh deploy/cloud/container/bootstrap-owner.sh /opt/prm/
RUN chmod 0755 /opt/prm \
    && chmod 0644 /opt/prm/* \
    && mkdir -p /run/prm-secrets /run/prm-key \
    && chmod 0755 /run/prm-secrets \
    && chmod 0700 /run/prm-key

USER 10001:10001
EXPOSE 8000
