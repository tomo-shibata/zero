// task server:install が使う小さな部品（この PC をサーバーにするプランの 4.4・4.8。Taskfile の中でシェルの引用に頼らず、値を扱うため）。
//   node deploy/scripts/server-setup.mjs <サブコマンド> [引数…]
//
//   init-env                        deploy/local/server.env がなければ作る（乱数と UUID）
//   secrets                         Secret zero-db・zero-app の JSON を標準出力に出す（kubectl apply -f - に渡す。値はコマンドの文字列に載らない）
//   user-sql                        利用者の行を入れる SQL を標準出力に出す（psql の標準入力に渡す）
//   application <REVISION>          deploy/argocd/application.yaml の REVISION_PLACEHOLDER を置き換えて標準出力に出す
//   argocd-manifest <版> <sha256>   Argo CD の公式の install.yaml を取ってきて、sha256 を確かめてから標準出力に出す
//   wait-ui                         http://localhost:18760/ ・ /holdings ・ /api/holdings が 200 を返すまで待つ

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { initServerEnv, readServerEnv, serverEnvPath } from "./server-env.mjs";

// DB のデータを置く Docker のボリューム（deploy/k3d/cluster.yaml と Taskfile の docker volume create と同じ名前）。
const dataVolume = "zero-server-pgdata";

// ボリュームがあるか（docker volume inspect が成功するか）。
function dataVolumeExists() {
  try {
    execFileSync("docker", ["volume", "inspect", dataVolume], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// 失敗は例外で上げ、いちばん外で終了コードを 1 にする。process.exit を使わないのは、
// 通信（fetch）の後始末の途中で呼ぶと、Windows の Node が内部のエラー（Assertion failed）で落ちるため。
class Failure extends Error {}

function fail(message) {
  throw new Failure(message);
}

function write(text) {
  process.stdout.write(text);
}

const commands = {
  "init-env"() {
    if (existsSync(serverEnvPath)) {
      // あるときも、中身を確かめて、壊れていたら最初に止める（あとの手順で新しい Secret が壊れた値になるのを防ぐ）。
      readServerEnv();
      console.error("server-setup: deploy/local/server.env はあるので、そのまま使います");
      return;
    }
    // server.env がないのにボリュームがあると、新しいパスワードを作っても、ボリュームの中の DB に入れなくなる。
    if (dataVolumeExists()) {
      fail(
        `deploy/local/server.env がありませんが、DB のデータのボリューム ${dataVolume} は残っています。新しいパスワードでは、このデータに入れません。\n` +
          "  - データを残すとき: 元の deploy/local/server.env を戻してください（バックアップは取っていません。なければ、データには入れません）\n" +
          `  - データを捨てて作り直すとき: docker volume rm ${dataVolume} を実行してから、もう一度やり直してください（DB のデータは消えます）`,
      );
    }
    initServerEnv();
    console.error("server-setup: deploy/local/server.env を作りました（git には入れません）");
  },

  secrets() {
    const env = readServerEnv();
    const secret = (name, data) => ({ apiVersion: "v1", kind: "Secret", metadata: { name, namespace: "zero" }, type: "Opaque", stringData: data });
    write(
      JSON.stringify({
        apiVersion: "v1",
        kind: "List",
        items: [secret("zero-db", { POSTGRES_PASSWORD: env.POSTGRES_PASSWORD }), secret("zero-app", { DEV_USER_ID: env.DEV_USER_ID })],
      }),
    );
  },

  "user-sql"() {
    const env = readServerEnv();
    // DEV_USER_ID は readServerEnv が UUID の形だと確かめているので、そのまま入れてよい。
    write(`INSERT INTO users (id) VALUES ('${env.DEV_USER_ID}') ON CONFLICT DO NOTHING;\n`);
  },

  application(revision) {
    // ブランチ名として使える文字だけにする（YAML や Argo CD に別の意味で解釈されないため）。
    if (!revision || !/^[A-Za-z0-9._\/-]+$/.test(revision) || revision.startsWith("-") || revision.includes("..")) {
      fail("REVISION は、英数字・. _ / - だけのブランチ名かタグ名にしてください");
    }
    const template = readFileSync(resolve(repoRoot, "deploy", "argocd", "application.yaml"), "utf8");
    const line = "targetRevision: REVISION_PLACEHOLDER";
    if (template.split(line).length !== 2) {
      fail(`application.yaml に「${line}」の行が1つだけありません`);
    }
    // 置き換えは関数で渡す（$ を含む文字列が特別な意味にならないように）。
    write(template.replace(line, () => `targetRevision: ${revision}`));
  },

  async "argocd-manifest"(version, sha256) {
    if (!/^v\d+\.\d+\.\d+$/.test(version ?? "") || !/^[0-9a-f]{64}$/.test(sha256 ?? "")) {
      fail("使い方: argocd-manifest <版（v3.6.6）> <sha256>");
    }
    const url = `https://raw.githubusercontent.com/argoproj/argo-cd/${version}/manifests/install.yaml`;
    const response = await fetch(url);
    if (!response.ok) {
      fail(`${url} を取れません（${response.status}）`);
    }
    const body = Buffer.from(await response.arrayBuffer());
    const actual = createHash("sha256").update(body).digest("hex");
    if (actual !== sha256) {
      fail(`Argo CD ${version} の install.yaml のチェックサムが違います（期待 ${sha256}、実際 ${actual}）。入れません`);
    }
    process.stdout.write(body);
  },

  async "wait-ui"() {
    const base = "http://localhost:18760";
    const paths = ["/", "/holdings", "/api/holdings"];
    const deadline = Date.now() + 120_000;
    let last = "";
    for (;;) {
      last = "";
      for (const path of paths) {
        try {
          const response = await fetch(base + path);
          if (response.status !== 200) {
            last = `${path} が ${response.status}`;
            break;
          }
          await response.arrayBuffer();
        } catch (err) {
          last = `${path} につながりません（${err.cause?.code ?? err.message}）`;
          break;
        }
      }
      if (last === "") {
        console.error(`server-setup: ${paths.map((p) => base + p).join(" ・ ")} が 200 を返しました`);
        return;
      }
      if (Date.now() > deadline) {
        fail(`画面が開けません（${last}）`);
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  },
};

const [name, ...args] = process.argv.slice(2);
try {
  if (!name || !Object.hasOwn(commands, name)) {
    fail(`サブコマンドを指定してください: ${Object.keys(commands).join(" ")}`);
  }
  await commands[name](...args);
} catch (err) {
  console.error(`server-setup: ${err.message}`);
  process.exitCode = 1;
}
