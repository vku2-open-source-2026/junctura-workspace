# SPDX-FileCopyrightText: 2026 Junctura Contributors
# SPDX-License-Identifier: Apache-2.0

# The portal builds from this repository alone: the shared UI library in
# packages/ui and the app in app/. The pack it presents is fetched at runtime
# from the backend's public /api/pack route, so one image can serve any pack
# the backend is configured with (JUNCTURA_PACK_DIR).
FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS build
WORKDIR /workspace
COPY packages/ui/package.json packages/ui/package-lock.json packages/ui/
RUN npm --prefix packages/ui ci --ignore-scripts
COPY app/package.json app/package-lock.json app/
RUN npm --prefix app ci --ignore-scripts

COPY packages/ui/ packages/ui/
COPY app/ app/
COPY LICENSE NOTICE ./
RUN npm --prefix app run build

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /workspace/app/dist /srv/portal
