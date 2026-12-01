# Nexora prototype. Zero dependencies: Node runs the TypeScript directly.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/nexora.db
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
# The database lives on a mounted disk at /data, so it survives restarts and new versions.
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--no-warnings", "src/server.ts"]
