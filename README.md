# inZOI Mod Manager (Plan A+)

本地 Web 控制台 + Chrome/Edge 轻量浏览器扩展构成的 inZOI 独立 Mod 管理器。

## 核心能力
- **防清空 Vault 仓库**：将 Mod 原件保存在独立仓库，以游戏原生支持的非托管模式部署到 `Documents\inZOI\Mods\`，避免被游戏内 CurseForge 管理器（`Mods\88849`）反复清空。
- **三源依赖全景扫描**：自动解析存档 `ModInfo.json`、Canvas 预设（含 `_DeferredMod`）的 `meta.json` 与本地缩略图，以及贴图/3D 打印依赖，精准定位所有缺失资产。
- **CurseForge 缺失补齐**：批量解析纯数字 `ugc_id` 为名称/封面/链接/子依赖，支持下载目录自动监听解压归位。
- **Canvas / CurseForge 浏览器联动**：复用浏览器原生 Steam 与 Google 登录态，浏览 Canvas 时实时显示前置 Mod 缺失状态并一键推送到管家。

## 目录规划
- `backend/` — FastAPI 本地后端服务（`http://127.0.0.1:18849`）
- `frontend/` — React + Vite + Tailwind Web 控制台
- `extension/` — Chrome / Edge Manifest V3 扩展
- `vault/` — 本地防清空 Mod 仓库（不纳入 Git）
- `data/` — 本地缓存与配置备份（不纳入 Git）

详细架构与本地文件格式契约见 [SPEC.md](./SPEC.md)。
