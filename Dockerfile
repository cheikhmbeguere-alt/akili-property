# AKILI Property : une image unique, l'API Express sert aussi l'application compilée.
# Construite sur la box Hetzner par `docker compose build akili-property` (/opt/akili).

FROM node:20-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# VITE_API_URL vide : l'application appelle /api sur le même domaine.
RUN npm run build

FROM node:20-alpine AS backend
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build && npm prune --omit=dev

FROM node:20-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DIR=/app/public \
    TRUST_PROXY=1
WORKDIR /app
COPY --from=backend /app/backend/node_modules ./node_modules
COPY --from=backend /app/backend/dist ./dist
# Logo officiel AKILI de l'export Excel (dist/controllers → ../../assets)
COPY --from=backend /app/backend/assets ./assets
COPY --from=backend /app/backend/package.json ./package.json
COPY --from=frontend /app/frontend/dist ./public
# Version lue par la console Increase (/api/console/v1/sante) : le fichier
# REVISION posé à la racine du contexte au déploiement. Le Dockerfile est copié
# avec lui pour que la copie ne casse pas quand REVISION manque.
COPY Dockerfile REVISION* ./meta/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health >/dev/null || exit 1
CMD ["node", "dist/index.js"]
