/** server.host・preview.host・server.hmr.host に許す値（ループバック）。未設定（undefined）は Vite が localhost で待ち受ける。 */
const LOOPBACK_LISTEN_HOSTS: readonly (string | boolean | undefined)[] = [
  undefined,
  'localhost',
  '127.0.0.1',
  '::1',
]

/** server.hmr.host に許す値。LOOPBACK_LISTEN_HOSTS に、WebSocket の URL での IPv6 の書き方 [::1] を足したもの。 */
const HMR_LOOPBACK_HOSTS: readonly (string | boolean | undefined)[] = [...LOOPBACK_LISTEN_HOSTS, '[::1]']

/** API_PROXY_TARGET・server.origin の URL に許すホスト名（URL の hostname の形。IPv6 は角かっこ付き）。 */
const LOOPBACK_URL_HOSTNAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]']

/** API_PROXY_TARGET の URL に許すスキーム。 */
const PROXY_TARGET_PROTOCOLS: readonly string[] = ['http:', 'https:']

/**
 * Vite が allowedHosts にホストを足すための環境変数（Vite の内部の仕組み）。
 * 空でない値が設定されていると、Vite はその値を server.allowedHosts の末尾に足す（Vite 6.4.3 の resolveServerOptions で確認）。
 */
export const ADDITIONAL_ALLOWED_HOSTS_ENV = '__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS'

/** requireLoopbackOnly が確かめる設定（Vite の解決済みの設定と環境変数のうち、確かめる分だけ）。 */
export interface LoopbackGuardInput {
  server: {
    host: string | boolean | undefined
    /** boolean・オブジェクト（host を持つ）・未設定。 */
    hmr: boolean | { host?: string } | undefined
    origin: string | undefined
    allowedHosts: true | string[]
  }
  preview: {
    host: string | boolean | undefined
    allowedHosts: true | string[]
  }
  apiProxyTarget: string
  /** process.env[ADDITIONAL_ALLOWED_HOSTS_ENV]。未設定は undefined（空文字列は「設定されている」）。 */
  additionalAllowedHostsEnv: string | undefined
}

/** value を URL として読み、ホスト名がループバックか。URL として読めなければ false。 */
function isLoopbackUrlHostname(value: string): boolean {
  try {
    return LOOPBACK_URL_HOSTNAMES.includes(new URL(value).hostname)
  } catch {
    return false
  }
}

/** value がループバックの http(s) の URL か。URL として読めなければ false。 */
function isLoopbackHttpUrl(value: string): boolean {
  return isLoopbackUrlHostname(value) && PROXY_TARGET_PROTOCOLS.includes(new URL(value).protocol)
}

/**
 * dev サーバー・preview サーバーを、この PC の中（ループバック）だけで使う設定でなければ、エラーを throw する（vite.config.ts の requireLoopbackOnly が起動時に呼ぶ）。
 * - server.host・preview.host がループバック以外（--host を含む）: Vite を LAN に公開すると、changeOrigin: true の /api の転送を通して、
 *   127.0.0.1 だけで待ち受ける API（プラン 6章の判断11・12）の資産データを、ほかの PC から読めてしまうため。
 * - API_PROXY_TARGET がループバックの http(s) の URL でない: 転送先が外部のサーバーだと、ブラウザの要求（Cookie などを含む）を
 *   外部に送ってしまい、API の 127.0.0.1 限定の前提も崩れるため。形の誤り（スキームのない値など）も、ここで気づけるようにする。
 * - server.allowedHosts・preview.allowedHosts が空でない（true を含む）、または環境変数 __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS が設定されている:
 *   Vite のポートへの DNS リバインディングは、Vite の allowedHosts の既定（localhost・*.localhost・IP アドレスだけを許す）が防ぐ前提で、
 *   changeOrigin: true の /api の転送は Host を 127.0.0.1:<port> に書き換えて API の Host の許可リストを通してしまう（プラン 6章の判断12）。
 *   ホストを足すと、そのホスト名を攻撃者の DNS で 127.0.0.1 に向けたサイトから、/api の転送を通して資産データを読めてしまうため。
 * （PR④ ステップ6 の S-2・EC-10、2ラウンド目の EC-14、プラン 4.5）
 */
export function assertLoopbackOnly(input: LoopbackGuardInput): void {
  const listenHosts = { 'server.host': input.server.host, 'preview.host': input.preview.host }
  for (const [option, host] of Object.entries(listenHosts)) {
    if (!LOOPBACK_LISTEN_HOSTS.includes(host)) {
      throw new Error(
        `${option} がループバック（localhost・127.0.0.1・::1）ではありません: ${JSON.stringify(host)}。` +
          '/api の転送を通して API の資産データを LAN に公開してしまうので、起動しません。',
      )
    }
  }
  // Vite は server.hmr.host と server.origin のホスト名も Host の許可リストに足す（Vite 6.4.3・6.4.6 の getAdditionalAllowedHosts で確認）。
  // 足された外部のホスト名は、server.host と同じく、DNS リバインディングで /api の転送を通して資産データを読まれる原因になる。
  // Vite は偽（未設定・空）の値を無視するので、ここでも通す。
  // hmr.host は Vite のクライアントが WebSocket の URL にそのまま入れるので、IPv6 は角かっこ付きの [::1] で書く。[::1] も許す
  // （角かっこで始まる Host は Vite が IPv6 として先に判定するので、許可リストに足されても広がらない）。
  const hmrHost = typeof input.server.hmr === 'object' ? input.server.hmr.host : undefined
  if (hmrHost && !HMR_LOOPBACK_HOSTS.includes(hmrHost)) {
    throw new Error(
      `server.hmr.host がループバック（localhost・127.0.0.1・::1・[::1]）ではありません: ${JSON.stringify(hmrHost)}。` +
        'Vite の allowedHosts にホストを足すと、DNS リバインディングで /api の転送を通して資産データを読まれるので、起動しません。',
    )
  }
  // URL として読めない値（Vite は無視する）も、設定の誤りに気づけるようエラーにする。
  if (input.server.origin && !isLoopbackUrlHostname(input.server.origin)) {
    throw new Error(
      `server.origin のホスト名がループバック（localhost・127.0.0.1・[::1]）ではありません: ${JSON.stringify(input.server.origin)}。` +
        'Vite の allowedHosts にホストを足すと、DNS リバインディングで /api の転送を通して資産データを読まれるので、起動しません。',
    )
  }
  if (!isLoopbackHttpUrl(input.apiProxyTarget)) {
    throw new Error(
      `API_PROXY_TARGET がループバック（localhost・127.0.0.1・[::1]）の http(s) の URL ではありません: ${JSON.stringify(input.apiProxyTarget)}。` +
        '/api の転送先は、この PC の API サーバー（例 http://127.0.0.1:8080）にしてください。',
    )
  }
  // 環境変数を allowedHosts より先に確かめる。Vite はこの値を server.allowedHosts に足すので、
  // 先に allowedHosts で止めると、原因が環境変数だと分かりにくいため。
  // Vite は空の値を無視するが、ここでは空でも設定されていればエラーにする（設定の誤りに気づけるように）。
  if (input.additionalAllowedHostsEnv !== undefined) {
    throw new Error(
      `環境変数 ${ADDITIONAL_ALLOWED_HOSTS_ENV} が設定されています: ${JSON.stringify(input.additionalAllowedHostsEnv)}。` +
        'Vite の allowedHosts にホストを足すと、DNS リバインディングで /api の転送を通して資産データを読まれるので、起動しません。',
    )
  }
  // 未設定のとき Vite は server.allowedHosts を空の配列にし、preview.allowedHosts は server.allowedHosts を引き継ぐ
  // （Vite 6.4.3 の resolveServerOptions・resolvePreviewOptions で確認）。空の配列だけを既定として許す。
  const allowedHosts = {
    'server.allowedHosts': input.server.allowedHosts,
    'preview.allowedHosts': input.preview.allowedHosts,
  }
  for (const [option, hosts] of Object.entries(allowedHosts)) {
    if (hosts === true || hosts.length > 0) {
      throw new Error(
        `${option} が既定（空）ではありません: ${JSON.stringify(hosts)}。` +
          'Vite の allowedHosts にホストを足すと、DNS リバインディングで /api の転送を通して資産データを読まれるので、起動しません。',
      )
    }
  }
}
