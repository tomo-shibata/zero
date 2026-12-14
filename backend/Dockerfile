# API とマイグレーションのイメージ（この PC をサーバーにするプランの 4.5）。
# ビルドの文脈はリポジトリの直下: docker build -f backend/Dockerfile .（task images:build）。
# ベースのイメージは版とダイジェストで固定する。上げるときは、タグの最新のダイジェストを確かめて両方を書き換える。

FROM golang:1.27.5-alpine@sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1 AS build

# backend/go.mod の go の行（1.27）を満たすので、ビルドの途中で別の Go を取りに行かせない。
# 標準ライブラリの脆弱性の直しを取り込むため、このイメージの版は go.mod の toolchain 以上にしておく（go1.27.5 で GO-2026-7038 などを直した）。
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

# root で動かさない。distroless の nonroot 利用者の UID・GID は 65532。
# 名前ではなく数字で書くのは、Kubernetes の runAsNonRoot が、名前の利用者が root でないことを確かめられないため。
USER 65532:65532

ENTRYPOINT ["/api"]
