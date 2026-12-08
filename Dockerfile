FROM node:22-alpine
WORKDIR /app
COPY recap-server.mjs recap.mjs widget.mjs ./
USER node
ENV RECAP_HOST=0.0.0.0
EXPOSE 8787
CMD ["node", "recap-server.mjs"]
