# ZOIKit — 项目进度与演进路线

> 本文档记录 **ZOIKit**（inZOI 模组与预设管理器）各阶段已完成里程碑与后续演进规划；项目架构、界面视觉规格与开发红线见 [AGENTS.md](./AGENTS.md)。

---

## 1. 已完成进度（Phase 1 – Phase 4 M4.5）

### Phase 1（已完成）— MVP 闭环：本地扫描 + 缺失报告 + 安全库防删底座
- `backend/scanner.py`：完成 Save `ModInfo.json`、Canvas `meta.json`（含 `_DeferredMod` / `MySites`）、`library.json`、`modstate.json`、`MyTextures`、`My3DPrinter`、托管/非托管目录及 `.pak` 的全景扫描与双向依赖图构建。
- `backend/curseforge.py`：完成 CurseForge 官方 API 批量查元数据（`POST /v1/mods`，50 个一批）、无 Key 本地降级与 SQLite 缓存。
- `backend/vault.py`：完成 `.zip`/`.pak` 上传入库、从 `Mods\88849` 备份收容、Junction/Copy 非托管部署、一键修复、`modstate.json` 原子写入与最多 30 份滚动备份。

### Phase 2（已完成）— 自动补齐流水线 + 多配置 Profile + 兼容性告警
- `backend/downloader.py`：允许直链项多线程下载并自动入库部署。
- `backend/watcher.py`：监听系统 `Downloads` 目录并结合提示队列（`watcher_hints`）自动识别、解压入库。
- `backend/profiles.py`：多套 `modstate.json` Profile 创建（`current` / `main_save` / `vanilla`）、捕获、应用、删除，以及零引用孤儿 Mod 批量安全清理。
- 版本兼容性状态检测（`compat_status` / `validated_game_version` / `validation_error`）与前端徽章展示。

### Phase 3（已完成）— 新版浅色 UI 重构 + 全量 Mod 启停工作台 + CurseForge 原生商店
- **后端增强（`game.py`、`vault.py`、`scanner.py`、`curseforge.py`、`downloader.py`、`profiles.py`、`app.py`）**：
  - 修复 `.pak` 真实启停（安全库 `.pak` 停用移出 `~mods` 保留原件、启用重新部署；未备份独立 `.pak` 通过 `.pak.disabled` 切换并纳入扫描）；
  - 新增 `PUT /api/mods/state/batch` 单锁单备份原子批量写盘、`POST /api/backups/modstate/restore` 快照回滚、`POST /api/vault/ingest-local` 本地目录备份入库、`POST /api/maintenance/cleanup-temp` 临时残骸清理、`GET /api/profiles/{profile_id}/diff` 配置集差异预览与配置集切换 `.pak` 同步；
  - 新增 `backend/game.py` 轻量 Win32 进程检测（`inZOI-Win64-Shipping.exe`，接入 `/api/health` 与 `/api/scan`）、`POST /api/game/launch`（支持启动前自动修复与 Steam URI / 自定义 exe）及受限目录打开接口 `POST /api/system/open-path`；
  - 新增 CurseForge 原生商店代理接口（`/api/curseforge/categories`、`/search`、`/mods/{mod_id}`、`/mods/{mod_id}/install`、`/test-connection`）与 6 分钟 TTL 线程安全内存缓存，支持全新商店 Mod 与指定历史版本一键下载入库；
  - 扩展 `scanner.py` 支持 `SaveGames/` 多存档组扫描（含 0 模组纯净存档组），补充 `backend/tests/test_phase3.py`（全部 21 项后端测试通过，零真实外网请求）。
- **前端重构与 9 页精修（`frontend/`）**：
  - 全面落地 `#FAFAFA` 极简灰白侧边栏与顶栏 + 纯白 `rounded-tl-2xl` 工作区 + 碳黑主按钮 + 全站 `rounded-full` 胶囊按钮 + 黑白极简 Z 字品牌图标；
  - 落地可折叠侧边栏、独立「设置」页、底部游戏运行/监听状态条与「启动 inZOI」安全预检弹窗；
  - 完成全部核心页面精修：总览三态体检横幅与悬浮四卡、本地模组多选/拖拽排序/依赖联动、备份与修复 2×2 矩阵与失效索引明细、Canvas 预设 4–5 列画廊/筛选说明悬浮卡/520px 浮层抽屉、多存档组切换、缺失补齐搜索与双通道队列、Mod 配置集与差异预览、CurseForge 商店横向推荐架/分类说明悬浮卡/540px 详情抽屉、预留 Connect 服装入口、独立设置页（含部署模式与 API Key 获取说明）。

### Phase 4 · M4.1（已完成）— Electron 桌面壳骨架与 Python 后端生命周期托管
- 新建 `electron/`（`main.mjs`、`preload.cjs`、`backend-manager.mjs`、`assets/icon.ico`、`package.json`、`pnpm-workspace.yaml`）与根目录 `start-desktop.bat`；
- 保留原生 Windows 标题栏（`frame: true`、`autoHideMenuBar: true`），实现单实例锁、极简浅色启动页与错误诊断页、外链交系统浏览器打开；
- 实现 `BackendManager`：优先复用健康 `18849` 后端（绝不误杀），否则自动寻空闲端口拉起 `.venv` uvicorn、轮询 `/api/health` 就绪，并在退出/异常时仅对自启进程树执行 `taskkill /T /F` 清理；
- 新增 `frontend/src/desktop.ts` 暴露类型安全的 `window.desktopApi` 与 `isDesktop()`，保持 Web 模式 100% 向后兼容。

### Phase 4 · M4.2（已完成）— 内置 Canvas 社区 WebContentsView + 持久登录与 OAuth 兼容
- 新建 `electron/canvas-view.mjs`：封装内置 Canvas 社区 `WebContentsView`（`zoikit:canvas:*` IPC 通道），切离页面时仅隐藏不销毁以保留滚动位置与登录态；
- 统一挂载 `session.fromPartition('persist:inzoi-web')` 持久化会话，Krafton ID / Steam 登录态跨应用重启保持；
- 清洗 `User-Agent`（移除 `Electron/x.x.x` 与应用标识），规避 Canvas 登录风控；
- 通过 `setWindowOpenHandler` 让 OAuth / 登录弹窗在**同一 `persist:inzoi-web` 会话**中打开，登录完成后自动关闭并刷新原页面；
- 前端 `App.tsx` 以 `ResizeObserver` 同步容器边界调用 `setBounds`，保证缩放窗口时视图与容器严格对齐；
- 引入全局浮层遮挡保护：`App.tsx` 汇总 `launchModalOpen || pendingGuard !== null` 为 `hasGlobalOverlay`，切离 Canvas 社区页或任意全局确认弹窗开启时立即调用 `canvas.hide()`，原生视图绝不遮挡前端 UI。

### Phase 4 · M4.3（已完成）— will-download 下载拦截直通安全库
- 新建 `electron/download-interceptor.mjs` 与 `electron/download-interceptor.test.mjs`（8 项 `node:test` 单测通过，零真实下载与真实后端请求）；
- 监听 `persist:inzoi-web` 会话的 `will-download`，仅拦截 `.zip` / `.pak` 下载并落入系统临时目录（`%TEMP%\zoikit-downloads`），完成后调用 `POST /api/vault/ingest-upload` 自动备份至安全库并防清空部署，无论成功失败均清理临时文件；
- 通过 `zoikit:download:event` IPC 与 `window.desktopApi.downloads.onEvent` 推送下载进度与结果，前端 `App.tsx` 弹出 Toast（Canvas 页自动置顶，避免被原生 `WebContentsView` 遮挡）并在完成后自动刷新扫描数据。

### Phase 4 · M4.4（已完成）— Canvas 作品前置 Mod 实时嗅探 + 右侧「前置依赖伴随栏」
- 后端新增 `POST /api/canvas/check-dependencies`（`backend/models.py`、`backend/app.py`）与 `backend/tests/test_phase4.py`，支持按数字 `ugc_id` 与 CurseForge `slug`（如 `/inzoi/createzoi/<slug>`）对照本地扫描快照与 CurseForge 缓存返回每个前置 Mod 的实时状态（已启用 / 未启用 / 安全库待部署 / 缺失）；
- 新建 `electron/canvas-sniffer.mjs`、`electron/canvas-preload.cjs` 与 `electron/canvas-sniffer.test.mjs`，支持全部多语言 `/<locale>/creation/gal-*` 真实作品页与 `*.krafton.com` API 响应，结合 `MutationObserver` 只读监听 `fetch` / `XMLHttpRequest` / `__NEXT_DATA__` 与 CurseForge 链接并经 `zoikit:canvas:dependencies` IPC 推送给前端；
- 前端 `CanvasCommunityPage.tsx` 右侧落地 320px 可折叠「前置依赖伴随栏」（顶栏与面板标题栏双折叠入口），通过 `ResizeObserver` 联动 `WebContentsView` 边界避免遮挡，提供「一键补齐缺失前置」与「一键启用前置」。

### Phase 4 · M4.5（已完成）— 本地「Canvas 预设」按需直达原帖 & 桌面端收尾验证
- 在 `CanvasPresetsPage.tsx` 详情抽屉为 `gal-*` 预设新增「在内置 Canvas 打开原帖」（桌面模式自动切至「Canvas 社区」页并在 `WebContentsView` 中打开 `/creation/<preset_id>`，自动沿用用户当前 Canvas 语言前缀，默认 `zh-CN`；Web 模式回退外部浏览器打开）；
- 全量验收通过：后端 `pytest` 25 passed、Electron 7 文件语法检查 + 15 项 `node:test` 全通过、前端 `tsc -b && vite build` 零错误。

---

## 2. 后续演进路线与详细实现规格（Phase 5）

### Phase 4 — Electron 独立桌面软件 + 内置 Canvas 社区标签页

> 本阶段将 ZOIKit 升级为独立桌面应用，直接替代/超越原浏览器扩展方案。

#### 4.1 Electron 主进程与后端生命周期管理（`electron/` · M4.1 已落地）
- **应用图标**：基于 `frontend/public/logo.png` 生成 7 档分辨率（16–256px）圆角 `.ico` 作为 Windows 窗口/任务栏/安装包图标。
- **后端拉起**：开发与自用阶段优先复用 `18849` 健康后端，否则拉起本机 `.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port <port>`；独立发布版拉起打包后的侧车可执行文件。
- **就绪探测与优雅退出**：轮询 `GET /api/health` 就绪后再展示主界面；窗口退出或应用崩溃时仅对自启 PID 调用 `taskkill /pid <pid> /T /F` 强制清理整个后端进程树，严禁残留僵尸进程。
- **窗口与导航集成**：主渲染进程加载现有 React 前端，通过 `preload.cjs` 暴露最小化 IPC API（`window.desktopApi`），保持 Web 版向后兼容（未检测到 `desktopApi` 时自动降级）。

#### 4.2 内置 Canvas 社区与 CurseForge 视图（`WebContentsView`）
- **视图选型与后台保活**：使用 Electron 30+ 推荐的 **`WebContentsView`**，切离「Canvas 社区」页时仅隐藏而不销毁，切回时秒恢复滚动位置与浏览页。
- **持久化登录会话**：统一挂载 `session.fromPartition('persist:inzoi-web')`，持久保存 Krafton ID / Steam（Canvas）与 Google / Overwolf（CurseForge）登录 Cookie，重启不掉线。
- **登录风控与 OAuth 弹窗兼容**：
  - 清洗 `User-Agent`，移除 `Electron/x.x.x` 与应用标识，伪装为对应内核版本的标准桌面 Chrome UA；
  - 配置 `webContents.setWindowOpenHandler`，允许登录/认证弹窗在**同一 `persist:inzoi-web` Session** 的子窗口中打开，登录完成后自动关闭并刷新原页面。
- **原生视图层级与布局同步**：
  - 由于 `WebContentsView` 浮于前端 DOM 之上，前端展开顶栏浮层、确认弹窗或折叠侧边栏时，必须通过 IPC 通知主进程隐藏视图或实时更新 `setBounds`。

#### 4.3 核心联动能力（Electron 独有）
1. **`session.on('will-download')` 下载拦截直通安全库**：
   - 在内置 CurseForge / Canvas 页面点击下载 `.zip` / `.pak` 时，主进程直接拦截下载项，捕获来源页面 URL、`modId` 与真实文件名；
   - 下载完成后直接交给本地 FastAPI 入库安全库并触发前端刷新。
2. **Canvas 作品前置 Mod 实时嗅探 + 右侧伴随栏**：
   - 通过 `WebContentsView` 的 `preload` 轻量监听 `fetch` / `XMLHttpRequest` 响应或主进程网络响应嗅探，在用户打开 `canvas.playinzoi.com` 作品详情页时提取该作品依赖的 `ugc_id` 列表；
   - 不侵入修改 Canvas 官网 DOM，而是在主界面右侧展开原生 React **「前置依赖伴随栏」**，实时显示已有/缺失清单并提供**「一键补齐全部缺失前置」**按钮。
3. **本地 Canvas 预设按需直达原帖（替代批量抓取）**：
   - 因本地 `meta.json` 中的 `Author`（大量混搭预设写入 `UserCreated/Local`）和旧昵称快照不可靠，且 `canvas.playinzoi.com` 无公开 REST API，Web 模式下不在预设页展示易误导的作者/目录路径，也不做后台批量抓取；
   - 在 Phase 4 具备持久登录态的内置「Canvas 社区」视图后，于本地「Canvas 预设」详情抽屉按需提供 **「在内置 Canvas 打开原帖」** 按钮（仅在用户主动点击时跳转 `https://canvas.playinzoi.com/<locale>/creation/<gal-id>`），兼顾可溯源性与零风控风险。

#### 4.4 实施里程碑拆解（M4.1 – M4.5）
依次交付 5 个可独立验收的里程碑，后续里程碑均以前序里程碑通过验收为前提：

1. **M4.1 桌面壳骨架与 Python 后端生命周期托管（已完成）**
   - `electron/` 主进程与 `BackendManager`、原生 Windows 标题栏（`frame: true`、`autoHideMenuBar: true`）、多分辨率圆角 `icon.ico`、`window.desktopApi`（`frontend/src/desktop.ts`）与 `start-desktop.bat`。
   - **验收**：已通过复用模式与自启模式双冒烟验证，关闭窗口零残留进程，Web 模式向后兼容。

2. **M4.2 内置 Canvas 社区 `WebContentsView` + 持久登录与 OAuth 兼容（已完成）**
   - 使用 `session.fromPartition('persist:inzoi-web')` 会话，登录态跨重启持久；
   - 切离「Canvas 社区」页时隐藏视图而不销毁以保活；
   - 清洗 UA 去除 `Electron` 标识；
   - OAuth 登录弹窗在同一 `persist:inzoi-web` 会话中打开；
   - 前端通过 `ResizeObserver` 同步调用 `setBounds`；全局任意 React 浮层（弹窗/抽屉/下拉）开启时自动隐藏原生视图，关闭后恢复。
   - **验收**：重启应用后 Canvas 仍保持登录；缩放窗口时视图与容器严格对齐；打开确认弹窗时视图不遮挡前端。

3. **M4.3 will-download 下载拦截直通安全库（已完成）**
   - 监听 `will-download`，拦截内置网页中的 `.zip` / `.pak` 下载，直通安全库入库并触发前端自动刷新；
   - 打通禁直链模组的下载流（下载完成后由本地 FastAPI 解压入库归位）。
   - **验收**：内置页面下载的 Mod 自动出现在「本地模组」与安全库中，无需手动拖入。

4. **M4.4 Canvas 作品前置 Mod 实时嗅探 + 右侧「前置依赖伴随栏」（已完成）**
   - 后端新增 `POST /api/canvas/check-dependencies`，接收嗅探到的 `ugc_id` 列表并返回已有/缺失清单；
   - 在 M4.2 登录就绪后，先实测 1–2 个真实作品页的接口结构，再固化嗅探解析器与字段映射；
   - 右侧 320px 可折叠「前置依赖伴随栏」提供「一键补齐缺失前置」与「一键启用前置」。
   - **验收**：打开已知缺前置的 Canvas 作品页，伴随栏准确列出缺失项并一键补齐启用。

5. **M4.5 本地「Canvas 预设」按需直达原帖 & 桌面端收尾验证（已完成）**
   - 在 `CanvasPresetsPage` 详情抽屉为 `gal-*` 预设提供「尝试在内置 Canvas 打开原帖」按钮；
   - 完善桌面端外链行为（外部链接走系统浏览器）、补充单元测试与 Web/桌面双模式验收。
   - **验收**：点击按钮能在内置 Canvas 打开对应作品页；外链不劫持主窗口；双模式测试全部通过。

#### 4.5 关键风险与应对策略

| 关键风险 | 应对策略 |
| :--- | :--- |
| **`WebContentsView` 遮挡 React 浮层** | 在 `App.tsx` 统一汇总弹窗/抽屉开启状态，有任意浮层打开即通过 IPC 通知主进程隐藏原生视图，关闭后自动恢复显示。 |
| **Canvas 作品页真实接口字段未知** | M4.2 登录就绪后先抓包实测 1 个真实作品页响应结构，再实现 M4.4 嗅探解析器，禁止凭猜测硬编码字段。 |
| **Krafton / Steam 登录风控** | 清洗 UA 去除 `Electron` 标识；OAuth 弹窗强制复用 `persist:inzoi-web` 会话；并保留外部浏览器回退入口。 |
| **后端端口冲突与僵尸进程残留** | 仅对 Electron 自己拉起的 PID 在退出/异常时执行 `taskkill /T /F`；若检测到外部已运行的健康 `18849` 服务则直接复用而不误杀。 |

---

### Phase 5（可选）— 独立发布打包与桌面体验打磨
- 仅在需要分发给其他玩家或彻底免除本地 Python 环境时实施：
  - 使用 PyInstaller（目录模式 `onedir`）或 Windows 嵌入式 Python 打包 `backend/` 为侧车程序；
  - 使用 `electron-builder` 打包 `ZOIKit` NSIS 安装包或绿色免安装版；
  - 打包态默认数据路径（`data/`、`vault/`、配置）迁移至可写用户目录（如 `%APPDATA%\ZOIKit` 或便携模式同级目录），避免安装到 `Program Files` 触发权限错误；
  - **CurseForge 商店与缺失治理体验优化（已落地）**：已移除无效的 CurseForge 直链下载与内嵌 Google 登录入口，统一改为系统浏览器「去网页订阅」+「绑定与订阅指南」；「缺失补齐」已升级为缺失治理与批量订阅中心（按所属预设/存档分组直达原帖或删除预设、按引用次数排序、每批 5 个打开订阅 + 本地已订阅进度标记）；Canvas 伴随栏已升级为「作品助手」（本地已下载对比、失效/已删除前置提醒、JSON-RPC 精准防串台、默认关闭的诊断日志开关）；后续可按需补充 `Mods\88849\` 新增后自动提醒/一键备份至安全库；
  - 按需补充系统托盘常驻、CLO-SET Connect 深度集成等扩展特性。
