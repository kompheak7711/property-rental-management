# syntax=docker/dockerfile:1
# The cloud server's screens (DL-275): the frontend built from frontend/package-lock.json, served
# by Caddy over plain HTTP inside Docker only. Visitors reach it through Cloudflare Tunnel, which
# gives the HTTPS certificate (deploy/cloud/Caddyfile).
FROM node:22-alpine AS build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM caddy:2.10
COPY deploy/cloud/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/frontend/dist /srv
EXPOSE 8080
