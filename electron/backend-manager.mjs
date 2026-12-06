/**
 * ZOIKit desktop backend lifecycle manager.
 *
 * Strategy (M4.1):
 * 1. If the default port already hosts a healthy ZOIKit backend, reuse it and never touch its process.
 * 2. Otherwise spawn `.venv\Scripts\python.exe -m uvicorn backend.app:app` on a free port and poll /api/health.
 * 3. On quit/crash only the child process tree that this manager spawned is killed (taskkill /T /F on Windows).
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const MAX_LOG_LINES = 40;
const POLL_INTERVAL_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class BackendManager {
  constructor({
    projectRoot,
    defaultPort = 18849,
    packaged = false,
    resourcesPath = '',
    dataDir = '',
    frontendDistDir = '',
    logger = console,
  } = {}) {
    this.projectRoot = projectRoot;
    this.defaultPort = defaultPort;
    this.packaged = Boolean(packaged);
    this.resourcesPath = resourcesPath;
    this.dataDir = dataDir;
    this.frontendDistDir = frontendDistDir;
    this.logger = logger;
    this.child = null;
    this.port = null;
    this.managed = false;
    this.stopped = false;
    this.recentLogs = [];
  }

  _appendLog(chunk) {
    const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '');
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (lines.length === 0) return;
    this.recentLogs.push(...lines);
    if (this.recentLogs.length > MAX_LOG_LINES) {
      this.recentLogs = this.recentLogs.slice(-MAX_LOG_LINES);
    }
  }

  _logSummary() {
    return this.recentLogs.length > 0 ? this.recentLogs.slice(-MAX_LOG_LINES).join('\n') : '(无日志输出)';
  }

  async isHealthy(port, timeoutMs = 1200) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return false;
      const data = await res.json();
      return data?.status === 'ok';
    } catch {
      return false;
    }
  }

  _canListen(port) {
    return new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.once('listening', () => {
        server.close(() => resolve(true));
      });
      server.listen({ host: '127.0.0.1', port, exclusive: true });
    });
  }

  async findFreePort(startPort, maxAttempts = 20) {
    for (let i = 0; i < maxAttempts; i += 1) {
      const port = startPort + i;
      // eslint-disable-next-line no-await-in-loop
      if (await this._canListen(port)) return port;
    }
    throw new Error(`无法在 ${startPort} - ${startPort + maxAttempts - 1} 范围内找到可用端口（后端启动失败）。`);
  }

  _resolvePython() {
    const override = (process.env.ZOIKIT_PYTHON || '').trim();
    const pythonExe = override ? path.resolve(override) : path.join(this.projectRoot, '.venv', 'Scripts', 'python.exe');
    if (!fs.existsSync(pythonExe)) {
      throw new Error(
        `未找到 Python 虚拟环境解释器：${pythonExe}\n` +
          '请先在项目根目录创建虚拟环境并安装后端依赖：\n' +
          '  python -m venv .venv\n' +
          '  .venv\\Scripts\\python.exe -m pip install -r backend\\requirements.txt\n' +
          '（也可通过环境变量 ZOIKIT_PYTHON 指定其他 python.exe 路径）'
      );
    }
    return pythonExe;
  }

  _resolveSpawnSpec(port) {
    if (this.packaged) {
      const binName = process.platform === 'win32' ? 'zoikit-backend.exe' : 'zoikit-backend';
      const backendExe = path.join(this.resourcesPath, 'backend', binName);
      if (!fs.existsSync(backendExe)) {
        throw new Error(`未找到内置后端可执行文件：${backendExe}\n请重新下载或重新安装 ZOIKit。`);
      }
      return {
        command: backendExe,
        args: ['--host', '127.0.0.1', '--port', String(port)],
        cwd: path.dirname(backendExe),
      };
    }

    const pythonExe = this._resolvePython();
    return {
      command: pythonExe,
      args: ['-m', 'uvicorn', 'backend.app:app', '--host', '127.0.0.1', '--port', String(port)],
      cwd: this.projectRoot,
    };
  }

  _buildSpawnEnv() {
    const env = { ...process.env };
    if (this.dataDir) {
      env.ZOIKIT_DATA_DIR = this.dataDir;
    }
    if (this.frontendDistDir) {
      env.ZOIKIT_FRONTEND_DIST = this.frontendDistDir;
    }
    return env;
  }

  async start({ reuseExisting = true, readyTimeoutMs = 20000 } = {}) {
    if (reuseExisting && (await this.isHealthy(this.defaultPort))) {
      this.port = this.defaultPort;
      this.managed = false;
      this.child = null;
      this.stopped = false;
      this.logger.log(`[backend] 复用已在 ${this.defaultPort} 端口运行的健康后端。`);
      return { url: `http://127.0.0.1:${this.port}`, port: this.port, managed: false };
    }

    const port = await this.findFreePort(this.defaultPort);
    const { command, args, cwd } = this._resolveSpawnSpec(port);
    const env = this._buildSpawnEnv();

    this.recentLogs = [];
    this.stopped = false;
    this.logger.log(`[backend] 启动后端：${command} ${args.join(' ')} (cwd=${cwd})`);

    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      this.logger.error('[backend] 无法拉起后端进程。', error);
      throw new Error(`无法启动本地服务：${error?.message || error}`);
    }

    let earlyExit = null;
    child.stdout?.on('data', (chunk) => this._appendLog(chunk));
    child.stderr?.on('data', (chunk) => this._appendLog(chunk));
    child.on('error', (error) => {
      this._appendLog(`[spawn error] ${error?.message || error}`);
      earlyExit = earlyExit || `进程启动失败：${error?.message || error}`;
    });
    child.on('exit', (code, signal) => {
      const message = `后端进程提前退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'})`;
      this._appendLog(message);
      if (!this.stopped) {
        this.logger.error(`[backend] ${message}`);
        earlyExit = earlyExit || message;
      }
    });

    this.child = child;
    this.port = port;
    this.managed = true;

    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() < deadline) {
      if (earlyExit !== null) break;
      // eslint-disable-next-line no-await-in-loop
      if (await this.isHealthy(port, 1000)) {
        this.logger.log(`[backend] 后端就绪：http://127.0.0.1:${port}`);
        return { url: `http://127.0.0.1:${port}`, port, managed: true };
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(POLL_INTERVAL_MS);
    }

    // One last check in case health came up right at the deadline.
    if (earlyExit === null && (await this.isHealthy(port, 1000))) {
      this.logger.log(`[backend] 后端就绪：http://127.0.0.1:${port}`);
      return { url: `http://127.0.0.1:${port}`, port, managed: true };
    }

    const reason =
      earlyExit !== null
        ? `本地服务进程已退出：${earlyExit}`
        : `本地服务在 ${Math.round(readyTimeoutMs / 1000)} 秒内未就绪（GET /api/health 未返回 status=ok）`;
    this.stopSync();
    throw new Error(
      `${reason}。\n端口：${port}\n程序：${command}\n最近日志：\n${this._logSummary()}`
    );
  }

  stopSync() {
    // Only ever kill the backend we spawned ourselves; never touch a reused external backend.
    if (!this.managed || !this.child || this.stopped) return;
    this.stopped = true;

    const child = this.child;
    const pid = child.pid;
    this.logger.log(`[backend] 正在结束自启后端进程树 (pid=${pid})`);

    if (typeof pid === 'number' && pid > 0) {
      if (process.platform === 'win32') {
        try {
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            /* already gone */
          }
        }
      } else {
        try {
          child.kill('SIGTERM');
        } catch {
          /* already gone */
        }
      }
    }

    this.child = null;
  }

  async stop() {
    this.stopSync();
  }
}

export default BackendManager;
