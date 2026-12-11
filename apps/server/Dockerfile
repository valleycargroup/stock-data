FROM node:20-bullseye-slim AS development
WORKDIR /usr/src/app
ENV NODE_ENV=development
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY knexfile.ts ./
COPY src ./src
EXPOSE 3002
CMD ["npm", "run", "dev"]

# --- Real production build stage ---
# auction and fleet-command's own server Dockerfiles are development-only and
# build TypeScript inside the running container on every deploy, using a dev
# image with devDependencies installed. That's a known, documented gap in
# both of them (see the infra handoff notes for this project) - not something
# to copy into a third app. This stage compiles once here, and the final
# image below only ships the compiled output plus production dependencies.
FROM node:20-bullseye-slim AS builder
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY knexfile.ts ./
COPY src ./src
RUN npm run build

FROM node:20-bullseye-slim AS production
WORKDIR /usr/src/app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /usr/src/app/dist ./dist
# Amazon's database certificates, so the server can check it is really talking to Aurora (src/lib/db.ts, DB_SSL)
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem
# knexfile.ts is a dev-only convenience for the Knex CLI (schema inspection,
# ad hoc queries) - the running server never imports it, src/lib/db.ts owns
# the real runtime connection, so it's deliberately not copied into the
# production image.
EXPOSE 3002
CMD ["node", "dist/src/server.js"]
