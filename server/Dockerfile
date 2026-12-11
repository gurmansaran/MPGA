# The MPGA server on a hosted machine (Fly.io; see "Hosting" in README.md).
# Build from the repository root, which fly.toml does for you:  fly deploy

FROM node:22-slim
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json server/
# tsx (a dev dependency) runs the TypeScript directly, so keep dev dependencies.
RUN npm ci --workspace server --include=dev && npm cache clean --force

COPY server server
COPY content content

ENV PORT=8080 MPGA_DATA=/data
EXPOSE 8080
WORKDIR /app/server
# Run node directly (not npm) so it gets the stop signal and closes the database cleanly.
CMD ["node", "--disable-warning=ExperimentalWarning", "--import", "tsx", "src/index.ts"]
