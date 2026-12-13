# Build stage: compile TypeScript to dist/.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Runtime stage: production dependencies only, no compiler or dev tooling.
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY LICENSE README.md ./

# The scanned repository is expected to be mounted at /workspace.
WORKDIR /workspace
ENTRYPOINT ["node", "/app/dist/src/cli.js"]
CMD ["."]
