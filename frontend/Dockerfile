# 画面のイメージ（この PC をサーバーにするプランの 4.5）。npm run build の結果だけを nginx（root で動かない版）で配る。
# ビルドの文脈はリポジトリの直下: docker build -f frontend/Dockerfile .（task images:build）。
# ベースのイメージは、パッチ版までのタグとダイジェストで固定する。上げるときは、新しいパッチ版のタグとそのダイジェストを確かめて両方を書き換える
# （docker buildx imagetools inspect <タグ> でダイジェストが分かる）。

FROM node:24.24.0-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS build

WORKDIR /app

# 依存だけを先に入れる（ソースを変えても、この層は使い回される）。
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

# .dockerignore が、ビルドに要るものだけを文脈に入れる。
# npm run build は tsc -b（src・test・vite-guard）と vite build で、vite.config.ts が vite-guard を読み込む。
COPY frontend/ ./
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03

# 配るのはビルドの結果（dist）だけ。
COPY --from=build /app/dist /usr/share/nginx/html
# このイメージの既定の設定（conf.d/default.conf。8080 で待ち受ける）を、ヘッダーと index.html への切り替えを足した設定に置き換える。
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf

# root でない利用者（nginx）で動き、8080 で待ち受ける。
EXPOSE 8080
