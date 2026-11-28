# syntax=docker/dockerfile:1
# The cloud server's API image (deploy/cloud/compose.yaml, DL-275): the backend from
# backend/uv.lock, the migrations, the password blocklist, the protected-key helper and the small
# start scripts. The same build as the V1 installer's image (install/api.Dockerfile).
# The "jobs" target (DL-285) adds the PostgreSQL 17 client tools for the backups and the timed
# jobs' settings. Debian 13 (trixie) is named so that its postgresql-client-17 package is there.
FROM python:3.11-slim-trixie AS builder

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

FROM python:3.11-slim-trixie AS runtime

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
     deploy/cloud/container/start-api.sh deploy/cloud/container/bootstrap-owner.sh \
     deploy/cloud/container/setup-property.sh /opt/prm/
RUN chmod 0755 /opt/prm \
    && chmod 0644 /opt/prm/* \
    && mkdir -p /run/prm-secrets /run/prm-key \
    && chmod 0755 /run/prm-secrets \
    && chmod 0700 /run/prm-key

USER 10001:10001
EXPOSE 8000

# The timed jobs (deploy/cloud/compose.yaml "jobs", DL-285): backups, the copies to cloud storage,
# the restore test, the health checks and alerts, and the billing worker
# (property_rental.server_jobs). pg_dump and pg_restore must be version 17, as the database.
FROM runtime AS jobs
USER 0:0
RUN apt-get update \
    && apt-get install --yes --no-install-recommends postgresql-client-17 \
    && rm -rf /var/lib/apt/lists/* \
    && /usr/lib/postgresql/17/bin/pg_dump --version
COPY deploy/cloud/operations.json /opt/prm/operations.json
RUN chmod 0644 /opt/prm/operations.json
USER 10001:10001
