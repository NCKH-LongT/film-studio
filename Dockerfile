FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch --frozen-lockfile
COPY . .
ENV DATABASE_URL=postgresql://film:film@postgres:5432/filmstudio?schema=public
RUN pnpm install --offline --frozen-lockfile && pnpm db:generate && pnpm build
CMD ["pnpm", "--filter", "@film/api", "start"]
