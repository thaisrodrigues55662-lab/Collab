FROM node:24-alpine
WORKDIR /app
COPY . .
RUN mkdir -p /data
ENV DATA_DIR=/data
VOLUME /data
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
