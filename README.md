<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./frontend/public/logo-mark-light.png" />
    <source media="(prefers-color-scheme: light)" srcset="./frontend/public/logo-mark-dark.png" />
    <img alt="ZOIKit" src="./frontend/public/logo-mark-dark.png" width="72" />
  </picture>
</p>

<h1 align="center">ZOIKit</h1>

<p align="center">
  inZOI 模组与预设管理器：防清空安全库、三源依赖扫描、全量模组启停工作台、CurseForge 在线浏览、内置 Canvas 社区与 Electron 桌面端。
</p>

## 核心能力
- **防清空安全库与修复中心**：将 Mod 原件保存在独立本地安全库，以防清空部署模式落盘至 `Documents\inZOI\Mods\`，彻底免疫游戏官方模组目录反复清空；支持一键修复、官方目录备份、模组配置 30 份滚动快照回滚、临时内容清理与零引用模组清理（可选是否同步删除安全库备份）。
- **全量本地模组工作台**：统一管理已备份安全库、未备份独立目录、游戏官方模组目录与传统 `.pak`（真正移出/恢复 `~mods` 物理文件），支持多选批量启停、拖拽调整加载顺序、依赖联动校验以及游戏运行中写盘二次确认与启动前安全预检。
- **三源依赖全景扫描**：自动解析存档 `ModInfo.json`、Canvas 预设（含 `_DeferredMod` 与 `MySites`）的 `meta.json` 与本地缩略图，以及贴图/3D 打印依赖，精准定位所有缺失或已失效的模组资产。
- **CurseForge 在线浏览与缺失补齐**：内置 CurseForge 官方 API 代理与 TTL 缓存，支持按官网分类浏览、搜索与一键跳转系统浏览器订阅；缺失补齐支持按预设/存档与按缺失模组双视图批量补齐，并联动 `Downloads` 目录监听自动归位第三方 `.zip` / `.pak`。
- **内置 Canvas 社区与作品助手（桌面端）**：Electron 桌面壳内置 Canvas 社区视图，自动嗅探作品依赖并对照本地安装/缺失/失效状态，支持一键跳转本地预设详情。
- **多套 Mod 配置集（Profile）**：一键创建（当前状态 / 仅主存档 / 纯净排查）、差异预览、覆盖捕获与原子切换（同步 `.pak` 部署）。

## 快速启动
- **桌面端启动（推荐）**：双击 `start-desktop.bat`，自动拉起本地后端与 Electron 桌面端。
- **Web 模式启动**：双击 `start.bat`，启动本地服务 `http://127.0.0.1:18849` 并自动打开管理界面。
- **后端测试**：`.venv\Scripts\python.exe -m pytest backend\tests`
- **前端构建**（`frontend/` 目录下）：`pnpm run build`

## 目录结构
- `backend/` — FastAPI 本地后端服务（`http://127.0.0.1:18849`）
- `frontend/` — React 19 + Vite 6 + Tailwind CSS 4 + TypeScript 管理面板（`zoikit-frontend`）
- `electron/` — Electron 桌面端壳、内置 Canvas 社区视图与下载拦截器
- `vault/` — 本地防清空安全库（不纳入 Git）
- `data/` — SQLite 数据库、配置与模组配置滚动快照（不纳入 Git）

详细架构、界面规格、API 契约与开发进度见 [AGENTS.md](./AGENTS.md) 与 [ROADMAP.md](./ROADMAP.md)。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。

## 免责声明

本项目为非官方开源社区工具，与 KRAFTON、inZOI Studio、inZOI 官方及 CurseForge 无任何隶属、赞助或授权关系。所有提及的游戏名称、商标与品牌均归其各自版权所有者所有。使用本工具修改本地模组文件前请留意备份，相关操作风险由使用者自行承担。
