FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY *.ts tsconfig.json test.mjs ./
RUN npm run build
USER node
CMD ["node","dist/api.js"]
