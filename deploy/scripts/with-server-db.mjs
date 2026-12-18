// サーバーの DB に対して、手元のコマンドを1つ動かす（この PC をサーバーにするプランの 4.8）。
//   node deploy/scripts/with-server-db.mjs <コマンド> [引数…]
//
// 1. kubectl port-forward を子プロセスで起こし（サーバーの postgres → 127.0.0.1:15432）、ポートが開くのを待つ。
// 2. server.env のパスワードで DATABASE_URL を組み立て、環境変数として子のコマンドに渡して動かす。
// 3. 終わったとき・失敗したとき・Ctrl+C のときも、port-forward を止める。
// コマンドの引数に @DEV_USER_ID@ と書くと、server.env の DEV_USER_ID に置き換える（USER_ID を省いたときの既定）。
// パスワードは、ログにもコマンドラインにも出さない（環境変数だけで渡す）。接続先は開発用 DB（127.0.0.1:5432）ではなく、サーバーの DB だけ。

import { spawn } from "node:child_process";
import net from "node:net";

import { readServerEnv } from "./server-env.mjs";

const context = "k3d-zero";
const namespace = "zero";
const localPort = 15432;
const waitMs = 30_000;

function fail(message) {
  console.error(`with-server-db: ${message}`);
  process.exit(1);
}

// 127.0.0.1 の port につながるか。
function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  let command = process.argv.slice(2);
  if (command[0] === "--") {
    command = command.slice(1);
  }
  if (command.length === 0) {
    fail("動かすコマンドを指定してください");
  }

  let env;
  try {
    env = readServerEnv();
  } catch (err) {
    fail(err.message);
  }
  command = command.map((arg) => arg.replaceAll("@DEV_USER_ID@", env.DEV_USER_ID));

  // すでに使われているポートには、つながない。ほかのものにつながったまま、サーバーの DB だと思って書き込むのを防ぐ。
  if (await canConnect(localPort)) {
    fail(`127.0.0.1:${localPort} はすでに使われています（task server:db:forward が動いているか、前回の port-forward の kubectl が残っていませんか）。止めてからやり直してください`);
  }

  const forward = spawn(
    "kubectl",
    ["--context", context, "-n", namespace, "port-forward", "--address", "127.0.0.1", "svc/postgres", `${localPort}:5432`],
    // 標準出力（接続のたびの「Handling connection」）は捨て、失敗の理由（標準エラー）だけ見せる。
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  let forwardExited = false;
  forward.once("exit", () => {
    forwardExited = true;
  });
  forward.once("error", (err) => fail(`kubectl を起動できません: ${err.message}`));
  // どの終わり方でも、port-forward を止める。
  process.on("exit", () => {
    if (!forwardExited) {
      forward.kill();
    }
  });

  const deadline = Date.now() + waitMs;
  while (!(await canConnect(localPort))) {
    if (forwardExited) {
      fail("port-forward が終わりました（クラスタ k3d-zero は動いていますか。task server:status で確かめられます）");
    }
    if (Date.now() > deadline) {
      fail(`${waitMs / 1000}秒待っても 127.0.0.1:${localPort} が開きません`);
    }
    await sleep(200);
  }
  // 開いたあとに port-forward がすぐ落ちていないか（別のものが開いたのではないか）を確かめる。
  await sleep(300);
  if (forwardExited) {
    fail("port-forward がすぐに終わりました");
  }

  const databaseURL = `postgres://zero:${env.POSTGRES_PASSWORD}@127.0.0.1:${localPort}/zero?sslmode=disable`;
  const child = spawn(command[0], command.slice(1), {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: databaseURL },
  });
  child.once("error", (err) => fail(`${command[0]} を起動できません: ${err.message}`));

  // Ctrl+C は端末から子にも届く。ここでは子が終わるのを待って、そのあとで port-forward を止める。
  // 止める合図（SIGTERM・SIGHUP）は子にも伝える。
  process.on("SIGINT", () => {});
  for (const signal of ["SIGTERM", "SIGHUP"]) {
    process.on(signal, () => child.kill());
  }

  const code = await new Promise((resolve) => {
    child.once("exit", (exitCode, signal) => resolve(exitCode ?? (signal ? 130 : 1)));
  });
  process.exit(code);
}

main().catch((err) => fail(err.message));
