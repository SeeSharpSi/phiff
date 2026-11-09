# syntax=docker/dockerfile:1

FROM golang:1.27-alpine AS build

WORKDIR /src

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

COPY . .

RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go test ./... \
    && go vet ./... \
    && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/worship-site .

FROM alpine:3.22

ARG VCS_REF=unknown

LABEL org.opencontainers.image.title="Worship Site" \
    org.opencontainers.image.description="Server-rendered worship songbook" \
    org.opencontainers.image.source="https://git.skrittle.net/rebel_alliance/worship-site" \
    org.opencontainers.image.revision="$VCS_REF"

RUN addgroup -S worship && adduser -S -G worship -u 10001 worship

COPY --from=build --chown=worship:worship /out/worship-site /usr/local/bin/worship-site

USER worship

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/worship-site"]
CMD ["-addr", "0.0.0.0:8080"]
