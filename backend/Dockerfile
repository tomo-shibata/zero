# API とマイグレーションのイメージ（この PC をサーバーにするプランの 4.5）。
# ビルドの文脈はリポジトリの直下: docker build -f backend/Dockerfile .（task images:build）。
# ベースのイメージは版とダイジェストで固定する。上げるときは、タグの最新のダイジェストを確かめて両方を書き換える。

FROM golang:1.27.4-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build

# backend/go.mod の toolchain（go1.27.4）と同じなので、足りないときに Go を取りに行かせない。
ENV GOTOOLCHAIN=local \
    CGO_ENABLED=0

WORKDIR /src/backend

# 依存だけを先に取る（ソースを変えても、この層は使い回される）。
COPY backend/go.mod backend/go.sum ./
RUN go mod download

# .dockerignore が、ビルドに要るものだけを文脈に入れる。
COPY backend/ ./
RUN go build -trimpath -o /out/api ./cmd/api \
 && go build -trimpath -o /out/migrate ./cmd/migrate

# 実行のイメージ。シェルもパッケージ管理もなく、中身は api・migrate と distroless の決まったファイルだけ。
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5

COPY --from=build /out/api /api
COPY --from=build /out/migrate /migrate

# root で動かさない（nonroot は UID 65532）。
USER nonroot

ENTRYPOINT ["/api"]
