<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./frontend/public/logo-mark-light.png" />
    <source media="(prefers-color-scheme: light)" srcset="./frontend/public/logo-mark-dark.png" />
    <img alt="ZOIKit" src="./frontend/public/logo-mark-dark.png" width="72" />
  </picture>
</p>

<h1 align="center">ZOIKit</h1>

<p align="center">
  面向 inZOI 玩家的本地优先模组与 Canvas 预设管理器：防清空安全库、全量模组工作台、三源依赖扫描、缺失补齐与内置 Canvas 社区作品助手。
</p>

## 下载与安装

前往 [Releases 页面](https://github.com/mason11112222/ZOIKit/releases) 下载最新 Windows 64 位版本（二选一）：

- **`ZOIKit-*-win-x64-Setup.exe`（标准安装版）**：支持自选安装路径，自动创建桌面与开始菜单快捷方式；配置与默认安全库保存在 `%APPDATA%\ZOIKit`（卸载或升级**不会**删除安全库与设置）。
- **`ZOIKit-*-win-x64-Portable.zip`（绿色便携版）**：解压后直接运行 `ZOIKit.exe`，无需安装与管理员权限；配置与默认安全库保存在同级 `ZOIKitData\` 目录，拷贝即可迁移。

> **Windows SmartScreen 提示**：本项目为个人开源工具，未购买商业代码签名证书。首次运行 `.exe` 时若出现「Windows 已保护你的电脑」提示，点击 **「更多信息」→「仍要运行」** 即可。

## 界面预览

### 总览与一键健康诊断
![总览](./docs/screenshots/overview.jpg)

### 内置 Canvas 社区与「作品助手」
![内置 Canvas 社区与作品助手](./docs/screenshots/canvas-community.jpg)

### Canvas 预设图库与依赖排查
![Canvas 预设图库](./docs/screenshots/canvas-presets.jpg)

### 缺失补齐与批量网页订阅
![缺失补齐](./docs/screenshots/missing-center.jpg)

## 核心能力
- **防清空安全库与修复中心**：将 Mod 原件保存在独立本地安全库，以防清空部署模式落盘至 `Documents\inZOI\Mods\`，彻底免疫游戏官方模组目录反复清空；支持一键修复、官方目录备份、模组配置 30 份滚动快照回滚、临时内容清理与零引用模组清理（可选是否同步删除安全库备份）。
- **全量本地模组工作台**：统一管理已备份安全库、未备份独立目录、游戏官方模组目录与传统 `.pak`（真正移出/恢复 `~mods` 物理文件），支持多选批量启停、拖拽调整加载顺序、依赖联动校验以及游戏运行中写盘二次确认与启动前安全预检。
- **三源依赖全景扫描**：自动解析存档 `ModInfo.json`、Canvas 预设（含 `_DeferredMod` 与 `MySites`）的 `meta.json` 与本地缩略图，以及贴图/3D 打印依赖，精准定位所有缺失或已失效的模组资产。
- **CurseForge 在线浏览与缺失补齐**：内置 CurseForge 官方 API 代理与 TTL 缓存，支持按官网分类浏览、搜索与一键跳转系统浏览器订阅；缺失补齐支持按预设/存档与按缺失模组双视图批量补齐，并联动 `Downloads` 目录监听自动归位第三方 `.zip` / `.pak`。
- **内置 Canvas 社区与作品助手**：Electron 桌面壳内置 Canvas 社区视图，自动嗅探作品依赖并对照本地安装/缺失/失效状态，支持一键跳转本地预设详情。
- **多套 Mod 配置集（Profile）**：一键创建（当前状态 / 仅主存档 / 纯净排查）、差异预览、覆盖捕获与原子切换（同步 `.pak` 部署）。

## 目录结构
- `backend/` — FastAPI 本地后端服务
- `frontend/` — React 19 + Vite 6 + Tailwind CSS 4 + TypeScript 管理面板
- `electron/` — Electron 桌面端壳、内置 Canvas 社区视图与下载拦截器
- `packaging/` & `scripts/` — PyInstaller 后端规格与一键打包脚本（`scripts/build-release.ps1`）
- `vault/` & `data/` — 本地防清空安全库与运行数据（不纳入 Git）

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。

## 免责声明

本项目为非官方开源社区工具，与 KRAFTON、inZOI Studio、inZOI 官方及 CurseForge 无任何隶属、赞助或授权关系。所有提及的游戏名称、商标与品牌均归其各自版权所有者所有。使用本工具修改本地模组文件前请留意备份，相关操作风险由使用者自行承担。
