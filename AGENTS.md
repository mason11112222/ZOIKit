# ZOIKit — Agent 开发指南与核心契约

> **项目**：**ZOIKit**（Local-first inZOI 模组与 Canvas 预设管理器）
> 本文档面向所有协作 Agent（主控与 Worker），仅保留高频通用契约与安全红线；各专题详情请按需查阅下方文档索引，迭代进度见 [ROADMAP.md](./ROADMAP.md)。

---

## 1. 文档按需索引（Read On Demand）

- **界面视觉、品牌资产与信息架构**（修改 `frontend/` 或 `electron/` UI 前必读）：`docs/ui-spec.md`
- **inZOI 游戏路径与 JSON Schema 契约**（修改 `scanner.py` / `vault.py` / `profiles.py` 前必读）：`docs/game-format.md`
- **CurseForge CDN 鉴权与下载规范**（修改 `downloader.py` / `curseforge.py` 或 Electron 下载拦截前必读）：`docs/curseforge-download.md`
- **阶段进度与 Phase 4–5 规划**：`ROADMAP.md`

---

## 2. 前后端术语对照契约

面向用户的 UI 文案严禁直接暴露 `88849`、Vault、托管/非托管等内部术语；后端代码与 API 标识符保持向后兼容：

| 界面展示文案（用户可见） | 代码 / 目录 / API 标识符 | 说明 |
| :--- | :--- | :--- |
| **ZOIKit** | `zoikit` / `ZOIKit` | 程序品牌名与窗口标题 |
| **安全库** | `vault/`、`VaultManager`、`vault_items`、`/api/vault/*` | 防清空本地永久原件备份仓库 |
| **已备份 / 备份至安全库** | `managed` / `vault_deployed` / `ingest` / `rescue` | 替代旧版「托管 / 收容」 |
| **未备份（独立目录）** | `unmanaged_only` (`Mods\<ProjectName>\`) | 手动放入且尚未备份的独立目录 |
| **游戏官方模组目录** | `Mods\88849\` / `managed_88849` / `rescue_88849` | 仅在设置/路径诊断中展示实际路径 |
| **防清空部署** | `unmanaged` Junction/Copy 部署 | 替代旧版「非托管部署」 |
| **修复 / 一键修复** | `restore_all()`、`/api/vault/restore` | 校验差异并补回被删部署 |
| **本地模组** | `mods` / 磁盘多源聚合视图 | 唯一承载日常启停与排序的工作台 |
| **备份与修复** | Vault 校验、官方目录备份、快照回滚、孤儿清理 | 低频维护中心，不做日常启停开关 |

---

## 3. 目录与架构速览

- `backend/` — Python FastAPI 本地服务（默认 `http://127.0.0.1:18849`），核心模块：`app.py`、`config.py`、`db.py`、`game.py`、`models.py`、`scanner.py`、`curseforge.py`（Game ID `88849`）、`vault.py`、`downloader.py`、`watcher.py`、`profiles.py`、`tests/`
- `frontend/` — `zoikit-frontend`（React 19 + Vite 6 + Tailwind CSS 4 + TypeScript，包管理器 `pnpm`，构建产物输出至 `frontend/dist` 由 FastAPI 托管）
- `electron/` — `zoikit-desktop`（Electron 35 独立桌面壳：`main.mjs`、`preload.cjs`、`backend-manager.mjs`、`canvas-view.mjs`）
- `vault/` & `data/` — 本地安全库与 SQLite/配置/快照数据（不入 Git）

---

## 4. 常用验证命令（所有路径均相对当前工作区根目录）

- **后端测试**：`.venv\Scripts\python.exe -m pytest backend\tests`
- **前端类型检查与生产构建**：`pnpm --dir frontend run build`（执行 `tsc -b && vite build`）
- **Electron 主进程语法检查**：`node --check electron/main.mjs && node --check electron/backend-manager.mjs && node --check electron/canvas-view.mjs`
- **本地开发启动（仅主工作区按需手动运行）**：
  - 后端：`.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 18849`
  - 前端：`pnpm --dir frontend run dev`（`http://127.0.0.1:5173`）
  - 桌面壳：`pnpm --dir electron run start`

---

## 5. Agent 开发与安全红线（MUST FOLLOW）

1. **严禁触碰真实游戏与用户数据目录**：
   - 任何测试与调试严禁读写本机真实的 `<Documents>\inZOI\`、`BlueClient\Content\Paks\~mods\`、`vault/`、`data/` 或系统 `Downloads` 目录；测试一律使用 `pytest` 临时目录（`tmp_path`）与 mock transport（不发真实外网请求，不硬编码 API Key）。
   - 禁止在代码中硬编码本地绝对路径，路径必须统一通过 `backend/config.py` 读取。
2. **绝不破坏游戏资产与写盘原子性**：
   - 写入 `Mods\.modding\modstate.json` 前必须先执行滚动备份并采用临时文件 + `os.replace` 原子替换（复用 `VaultManager._write_modstate_atomic`）。
   - 禁止直接删除 `Mods\88849\` 中尚未备份进安全库的内容；孤儿清理必须复核 `save_refs` 与 `preset_refs` 均为空。
3. **严守 `.pak` 与非托管目录的差异**：
   - `Mods\<ProjectName>\` 通过 `modstate.json` 控制启停与 `LoadOrder`；
   - `BlueClient\Content\Paks\~mods\*.pak` 不受 `modstate.json` 控制，必须通过物理移出/恢复（或 `.pak.disabled` / 解除部署）实现真实启停。
4. **保持前后端解耦与职责分离**：
   - 新增业务能力先落为标准 FastAPI HTTP 接口；Electron 仅做进程托管、原生窗口/视图控制、下载拦截与桥接，不堆叠业务逻辑。
   - 「本地模组」与「备份与修复」职责解耦，绝不在两页重复实现启停开关。
5. **多 Worktree 隔离与端口避让**：
   - 所有文件操作限定在当前 worktree 根目录内，禁止越界修改主工作区或其他 worktree 文件。
   - 严禁在未确认时强杀或抢占 `18849`（后端）与 `5173`（前端）端口（注意 `electron/backend-manager.mjs` 会复用 `18849` 并在退出时清理进程树）；自动化验证优先走 `pytest`、构建与静态检查，确需起服务请使用临时端口。
   - Windows 环境下严禁在 Shell 命令中使用 Heredoc（`<<` / `<<<`），多行文本请先写入文件再传参。
6. **变更后必做验证**：
   - 改 `backend/` 必须运行 `pytest` 并为新逻辑补齐单测；
   - 改 `frontend/` 必须通过 `pnpm --dir frontend run build`；
   - 改 `electron/` 必须通过 `node --check` 语法检查。
```[cite: 2, 3, 4]