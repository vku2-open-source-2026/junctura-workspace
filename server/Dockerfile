# SPDX-FileCopyrightText: 2026 Junctura Contributors
# SPDX-License-Identifier: Apache-2.0

FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c
WORKDIR /workspace
COPY server/package.json server/package-lock.json server/
RUN npm --prefix server ci --omit=dev --ignore-scripts
COPY server/ server/
# The pack reader loads the published schemas, and the backend serves the
# projection of the pack in JUNCTURA_PACK_DIR. The server has no default of its
# own; the image defaults to a bundled sample pack, and a deployment's env file
# overrides it (e.g. /workspace/examples/packs/education).
COPY schemas/ schemas/
COPY examples/packs/ examples/packs/
ENV JUNCTURA_PACK_DIR=/workspace/examples/packs/health
USER node
CMD ["node", "server/main.mjs"]
