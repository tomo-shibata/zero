import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { ADDITIONAL_ALLOWED_HOSTS_ENV, assertLoopbackOnly } from './vite-guard/loopbackGuard'

/**
 * dev サーバーが /api を転送する先の既定値（API サーバーの既定の待ち受け。プラン 4.5）。
 * ホストを localhost にしないのは、Windows で先に IPv6 の ::1 に解決され、接続が遅れたり別のサーバーにつながったりするため。
 */
const DEFAULT_API_PROXY_TARGET = 'http://127.0.0.1:8080'

/**
 * /api の転送先。環境変数 API_PROXY_TARGET で変える（E2E は 8081 の API に向ける）。
 * VITE_ を付けないので、ブラウザ側のコードには埋め込まれない。
 */
const apiProxyTarget = process.env.API_PROXY_TARGET || DEFAULT_API_PROXY_TARGET

/**
 * dev サーバー・preview サーバーを、この PC の中（ループバック）だけで使う設定でなければ、起動時にエラーにする。
 * 確かめる内容と理由は vite-guard/loopbackGuard.ts の assertLoopbackOnly（単体テストは test/vite-guard/）。
 */
function requireLoopbackOnly(): Plugin {
  return {
    name: 'zero:require-loopback-only',
    configResolved(config) {
      // ビルドはサーバーを起動せず、転送もしないので確かめない。
      if (config.command === 'build') {
        return
      }
      assertLoopbackOnly({
        server: {
          host: config.server.host,
          hmr: config.server.hmr,
          origin: config.server.origin,
          allowedHosts: config.server.allowedHosts,
        },
        preview: { host: config.preview.host, allowedHosts: config.preview.allowedHosts },
        apiProxyTarget,
        additionalAllowedHostsEnv: process.env[ADDITIONAL_ALLOWED_HOSTS_ENV],
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), requireLoopbackOnly()],
  server: {
    // server.host と server.allowedHosts は既定のまま（localhost で待ち受け、localhost・IP アドレス以外の Host を拒む）。
    // host や allowedHosts を変えて起動しようとすると requireLoopbackOnly がエラーにする。
    // changeOrigin: true で API へ転送する Host が 127.0.0.1:<port> になり、API の Host の許可リストを通る。
    // そのため Vite のポートへの DNS リバインディングは、Vite の allowedHosts が防ぐ（プラン 6章の判断12）。
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: true,
      },
    },
    // CORS を無効にする（CORS のヘッダーを付けない）。Vite の既定の CORS は localhost の任意のポートのオリジンを許し、
    // /api の転送の応答にも access-control-allow-origin を付けるので、同じ PC の別の localhost のページ（ほかの開発サーバーなど）から
    // 資産データを読めてしまうため。画面は同じオリジンから /api を呼ぶので、CORS は要らない（プラン 6章の判断21、PR④ ステップ6 の S-1）。
    // preview.cors は既定で server.cors と同じ値になる。
    cors: false,
  },
  test: {
    // フロントエンドのテストは frontend/test/ に置く（エージェント向けREADME.md のテスト方針）。
    // 既定の環境は node。DOM が要るテストはファイルの先頭の // @vitest-environment jsdom で切り替える。
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
