FROM node:22-alpine
WORKDIR /app
COPY package.json index.mjs ./
ENV HOST=0.0.0.0 PORT=7860 WAYDITOR_DATA_DIR=/app/data
VOLUME ["/app/data"]
EXPOSE 7860
CMD ["node", "index.mjs"]
