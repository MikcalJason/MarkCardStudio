#!/usr/bin/env node
// 统一的启动入口：先清理上一次残留的进程，再启动 dev server / Tauri 应用，
// 避免重复执行命令后留下多个 vite、多个 markcardstudio 实例。
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import process from "node:process";

// 无论从项目根还是 src-tauri 目录调用，都能定位到 pnpm 工程根。
const projectRoot = fileURLToPath(new URL("..", import.meta.url));

const args = process.argv.slice(2);
const startApp = args.includes("--app");
// `--clean-app` 由 tauri dev 的 beforeDevCommand 使用：马上要启动新应用，
// 所以连上一次残留的桌面进程一起结束。
const cleanApp = startApp || args.includes("--clean-app");
const cleanOnly = args.includes("--clean-only");
const isWindows = process.platform === "win32";
const port = Number(process.env.MARKCARD_DEV_PORT || 1420);

// 只匹配开发/发布的真实应用二进制，避免误杀 cargo、rust-analyzer 或本脚本。
const appPatterns = [
  // 命令行可能是相对路径（`target/debug/markcardstudio`）或绝对路径。
  /(?:^|[\\/])target[\\/](?:debug|release)[\\/]markcardstudio(\.exe)?$/,
  /(?:^|[\\/])markcardstudio\.app[\\/]Contents[\\/]MacOS[\\/]markcardstudio$/,
  /(?:^|[\\/])MarkCard Studio\.app[\\/]Contents[\\/]MacOS[\\/]markcardstudio$/,
];

function tryExec(file, argv, options = {}) {
  try {
    return execFileSync(file, argv, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      ...options,
    }).trim();
  } catch {
    return "";
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killPid(pid, label) {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;

  if (isWindows) {
    tryExec("taskkill", ["/PID", String(pid), "/T", "/F"]);
    return true;
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return false;
  }

  // 给进程一点退出时间，仍然存活就强杀。
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && isAlive(pid)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  if (isAlive(pid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* 已退出 */
    }
  }

  console.log(`[dev] 已结束${label}：PID ${pid}`);
  return true;
}

function listAppPids() {
  if (isWindows) {
    const output = tryExec("tasklist", [
      "/FI",
      "IMAGENAME eq markcardstudio.exe",
      "/FO",
      "CSV",
      "/NH",
    ]);
    return [...output.matchAll(/"markcardstudio\.exe","(\d+)"/gi)]
      .map((match) => Number(match[1]))
      .filter(Boolean);
  }

  const output = tryExec("pgrep", ["-fl", "markcardstudio"]);
  if (!output) return [];

  return output
    .split("\n")
    .map((line) => {
      const [pidText, ...commandParts] = line.trim().split(/\s+/);
      const command = commandParts.join(" ");
      return appPatterns.some((pattern) => pattern.test(command))
        ? Number(pidText)
        : 0;
    })
    .filter(Boolean);
}

function listPortPids() {
  if (isWindows) {
    const output = tryExec("netstat", ["-ano", "-p", "tcp"]);
    if (!output) return [];
    return [
      ...new Set(
        output
          .split(/\r?\n/)
          .filter((line) => new RegExp(`[:.]${port}\\s`).test(line) && /LISTENING/i.test(line))
          .map((line) => Number(line.trim().split(/\s+/).pop()))
          .filter(Boolean),
      ),
    ];
  }

  const output = tryExec("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"]);
  if (!output) return [];
  return [...new Set(output.split(/\s+/).filter(Boolean).map(Number))];
}

function cleanStaleProcesses() {
  if (cleanApp) {
    for (const pid of listAppPids()) {
      killPid(pid, "应用进程");
    }
  }

  for (const pid of listPortPids()) {
    killPid(pid, `占用端口 ${port} 的进程`);
  }
}

function launch(command, commandArgs) {
  const child = spawn(command, commandArgs, {
    stdio: "inherit",
    cwd: projectRoot,
    shell: isWindows,
    env: process.env,
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      if (!child.killed) child.kill(signal);
    });
  }

  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });

  child.on("error", (error) => {
    console.error("[dev] 启动失败：", error.message);
    process.exit(1);
  });
}

cleanStaleProcesses();

if (cleanOnly) {
  console.log("[dev] 清理完成。");
  process.exit(0);
}

if (startApp) {
  console.log("[dev] 启动 Tauri 应用…");
  launch("pnpm", ["exec", "tauri", "dev"]);
} else {
  console.log("[dev] 启动 Vite dev server…");
  launch("pnpm", ["exec", "vite"]);
}
