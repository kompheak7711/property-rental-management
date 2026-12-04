# syntax=docker/dockerfile:1
# The cloud server's database (DL-275): the same PostgreSQL as compose.yaml at the repository root,
# with the same identity set-up script (scripts/postgres-init.sh) built in.
FROM postgres:17.6
COPY scripts/postgres-init.sh /docker-entrypoint-initdb.d/10-identities.sh
RUN chmod 0755 /docker-entrypoint-initdb.d/10-identities.sh
