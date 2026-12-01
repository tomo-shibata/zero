import { describe, expect, test } from 'vitest'
import { assertLoopbackOnly, type LoopbackGuardInput } from '../../vite-guard/loopbackGuard'

// 仕様: イシュー #11（Vite のガードで server.hmr.host と server.origin も確かめる）。要件は変えない。
//   Vite（6.4.3・6.4.6 とも getAdditionalAllowedHosts）は、server.host・server.hmr.host・preview.host・server.origin のホスト名を Host の許可リストに足す。
//   そのため、dev サーバー・preview サーバーを起動する前に、次のどれかに当たったら起動させずにエラーにする（assertLoopbackOnly が throw する）。
//   - server.host・preview.host がループバック（localhost・127.0.0.1・::1。未設定を含む）以外
//   - server.hmr がオブジェクトで、host がループバック以外（未設定なら通す）
//   - server.origin が設定されていて、そのホスト名がループバック（localhost・127.0.0.1・[::1]）以外
//   - API_PROXY_TARGET がループバックの http(s) の URL でない
//   - server.allowedHosts・preview.allowedHosts が空でない（true を含む）
//   - 環境変数 __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS が設定されている（空文字列を含む）
// 境界: frontend/vite-guard/loopbackGuard.ts の
//   assertLoopbackOnly(input: LoopbackGuardInput): void   // 問題がなければ何も返さず、問題があれば Error を throw する
//   input = { server: {host, hmr, origin, allowedHosts}, preview: {host, allowedHosts}, apiProxyTarget, additionalAllowedHostsEnv }

/** 既定のまま（Vite を何も設定しないとき）の、問題のない入力。 */
function validInput(overrides: Partial<LoopbackGuardInput> = {}): LoopbackGuardInput {
  return {
    server: { host: undefined, hmr: undefined, origin: undefined, allowedHosts: [] },
    preview: { host: undefined, allowedHosts: [] },
    apiProxyTarget: 'http://127.0.0.1:8080',
    additionalAllowedHostsEnv: undefined,
    ...overrides,
  }
}

describe('assertLoopbackOnly: 既定のままなら通す', () => {
  test('何も設定していない', () => {
    expect(() => assertLoopbackOnly(validInput())).not.toThrow()
  })
})

describe('assertLoopbackOnly: server.host・preview.host', () => {
  test.each([undefined, 'localhost', '127.0.0.1', '::1'])('server.host が %s なら通す', (host) => {
    const input = validInput()
    input.server.host = host
    expect(() => assertLoopbackOnly(input)).not.toThrow()
  })

  test.each([true, false, '0.0.0.0', '192.168.1.10', 'example.com'])('server.host が %s ならエラー', (host) => {
    const input = validInput()
    input.server.host = host
    expect(() => assertLoopbackOnly(input)).toThrow(/server\.host/)
  })

  test.each([undefined, 'localhost', '127.0.0.1', '::1'])('preview.host が %s なら通す', (host) => {
    const input = validInput()
    input.preview.host = host
    expect(() => assertLoopbackOnly(input)).not.toThrow()
  })

  test.each([true, '0.0.0.0', 'example.com'])('preview.host が %s ならエラー', (host) => {
    const input = validInput()
    input.preview.host = host
    expect(() => assertLoopbackOnly(input)).toThrow(/preview\.host/)
  })
})

describe('assertLoopbackOnly: server.hmr.host（イシュー #11）', () => {
  test.each([
    ['未設定（undefined）', undefined],
    ['true', true],
    ['false', false],
    ['host のないオブジェクト', {}],
    ['host が undefined のオブジェクト', { host: undefined }],
    ['host が空文字列（Vite は無視する）', { host: '' }],
    ['host が localhost', { host: 'localhost' }],
    ['host が 127.0.0.1', { host: '127.0.0.1' }],
    ['host が ::1', { host: '::1' }],
    ['host が [::1]（WebSocket の URL での IPv6 の書き方）', { host: '[::1]' }],
  ])('%s なら通す', (_name, hmr) => {
    const input = validInput()
    input.server.hmr = hmr
    expect(() => assertLoopbackOnly(input)).not.toThrow()
  })

  test.each(['example.com', '0.0.0.0', '192.168.1.10', 'localhost.example.com'])('host が %s ならエラー', (host) => {
    const input = validInput()
    input.server.hmr = { host }
    expect(() => assertLoopbackOnly(input)).toThrow(/server\.hmr\.host/)
  })
})

describe('assertLoopbackOnly: server.origin（イシュー #11）', () => {
  test.each([
    undefined,
    '',
    'http://localhost:5173',
    'https://localhost',
    'http://127.0.0.1:5173',
    'http://[::1]:5173',
  ])('server.origin が %j なら通す', (origin) => {
    const input = validInput()
    input.server.origin = origin
    expect(() => assertLoopbackOnly(input)).not.toThrow()
  })

  test.each([
    'http://example.com:5173',
    'https://example.com',
    'http://192.168.1.10:5173',
    'http://0.0.0.0:5173',
    'http://localhost.example.com:5173',
    // スキームがなく、URL として読むとホスト名が空になる形。
    'example.com:5173',
    // URL として読めない値。Vite は許可リストに足さないが、設定の誤りに気づけるようエラーにする。
    'not a url',
  ])('server.origin が %j ならエラー', (origin) => {
    const input = validInput()
    input.server.origin = origin
    expect(() => assertLoopbackOnly(input)).toThrow(/server\.origin/)
  })
})

describe('assertLoopbackOnly: API_PROXY_TARGET', () => {
  test.each(['http://127.0.0.1:8080', 'http://localhost:8081', 'https://127.0.0.1:8443', 'http://[::1]:8080'])(
    '%s なら通す',
    (apiProxyTarget) => {
      expect(() => assertLoopbackOnly(validInput({ apiProxyTarget }))).not.toThrow()
    },
  )

  test.each([
    'http://example.com:8080',
    'http://192.168.1.10:8080',
    'ftp://127.0.0.1:8080',
    '127.0.0.1:8080',
    'not a url',
    '',
  ])('%j ならエラー', (apiProxyTarget) => {
    expect(() => assertLoopbackOnly(validInput({ apiProxyTarget }))).toThrow(/API_PROXY_TARGET/)
  })
})

describe('assertLoopbackOnly: allowedHosts と環境変数', () => {
  test('server.allowedHosts に値があればエラー', () => {
    const input = validInput()
    input.server.allowedHosts = ['example.com']
    expect(() => assertLoopbackOnly(input)).toThrow(/server\.allowedHosts/)
  })

  test('server.allowedHosts が true ならエラー', () => {
    const input = validInput()
    input.server.allowedHosts = true
    expect(() => assertLoopbackOnly(input)).toThrow(/server\.allowedHosts/)
  })

  test('preview.allowedHosts に値があればエラー', () => {
    const input = validInput()
    input.preview.allowedHosts = ['example.com']
    expect(() => assertLoopbackOnly(input)).toThrow(/preview\.allowedHosts/)
  })

  test('preview.allowedHosts が true ならエラー', () => {
    const input = validInput()
    input.preview.allowedHosts = true
    expect(() => assertLoopbackOnly(input)).toThrow(/preview\.allowedHosts/)
  })

  test.each(['example.com', ''])('環境変数 __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS が %j なら（空でも）エラー', (value) => {
    expect(() => assertLoopbackOnly(validInput({ additionalAllowedHostsEnv: value }))).toThrow(
      /__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS/,
    )
  })

  test('環境変数と allowedHosts の両方があれば、原因が分かるよう環境変数のエラーを先に出す', () => {
    const input = validInput({ additionalAllowedHostsEnv: 'example.com' })
    input.server.allowedHosts = ['example.com']
    expect(() => assertLoopbackOnly(input)).toThrow(/__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS/)
  })
})
