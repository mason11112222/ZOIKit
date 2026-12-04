# inZOI Mod Manager (Plan A+) — 架构与需求规格书

> 本文档基于对本机真实 inZOI 数据目录与运行日志的实测逆向分析沉淀而成，供后续在工作区中直接进入实现阶段使用。

---

## 1. 项目目标与核心痛点

解决 inZOI 当前内置 Mod 管理器（CFCore）与 Canvas 平台之间的四大痛点：
1. **防清空保护（最高优先级）**：游戏内 CFCore 每次启动都会执行清理校验（日志实测 `"deleteStaleModDirs": 100`），频繁误删 `Documents\inZOI\Mods\88849\` 内的已装 Mod。本工具建立独立 **Vault（本地永久仓库）**，并部署为游戏原生支持的**非托管 Mod（Unmanaged Mods）**，彻底免疫游戏内清空，支持一键恢复全部资产。
2. **缺失前置资产 100% 透明化**：自动解析所有本地 Canvas 预设 `meta.json`（含 `_DeferredMod`）与存档 `ModInfo.json`，精确提取全部 CurseForge `ugc_id` 及本地贴图/3D 打印依赖，告别游戏内盲猜。
3. **高效补齐流水线**：接入 CurseForge 官方 REST API 批量翻译 `ugc_id` 为名称、作者、封面图、最新版本、子依赖与页面链接；支持允许直链项自动下载，以及禁用直链项（`allowModDistribution: false`）与浏览器联动半自动下载 + 自动监听解压入库。
4. **原生登录并浏览 Canvas 联动（方案 A+）**：通过轻量级 Chrome/Edge Manifest V3 浏览器扩展，100% 复用浏览器原有的 Steam（Canvas）与 Google（CurseForge）登录态，实现逛 Canvas 实时显示“本地已装/缺失 Mod 数”并一键推送至本地管家补齐。

---

## 2. 本机真实路径与文件格式契约（已验证）

### 2.1 关键本地路径
- **游戏用户数据目录**：`C:\Users\ZMS\Documents\inZOI`
  - 主玩存档：`SaveGames\20261203-094305\`
  - 主玩存档 Mod 清单：`ModSave\20261203-094305\20261203-094305\ModInfo.json`（含 `_AutoSave_1..3`）
  - Canvas 人物预设：`Canvas\MyAppearances\gal-*\meta.json`（当前 82 个，33 个含 Mod 依赖）
  - Canvas 缺 Mod 暂缓预设：`Canvas\_DeferredMod\MyAppearances\gal-*\meta.json`（当前 27 个，全部含 Mod 依赖）
  - Canvas 地产预设：`Canvas\MySites\gal-*\meta.json`（当前 8 个）
  - 自定义贴图资产：`Creations\MyTextures\<GUID>`
  - AI 3D 打印资产：`AIGenerated\My3DPrinter\<GUID>`（对应 `meta.json` 中 `Gen3D-<GUID>`）
  - Mod 根目录：`Mods\`
    - `Mods\manager_setting.json`：`{"modOrder": {}, "modDirectory": "C:/Users/ZMS/Documents/inZOI/Mods"}`
    - `Mods\.modding\modstate.json`：游戏实际加载开关与顺序
    - `Mods\88849\`：CFCore 托管目录（`<modId>_<fileId>\`，**易被游戏自动清空**）
    - `Mods\<ProjectName>\`：非托管 Mod 目录（日志实测游戏配置 `unmanagedMods.enabled = true`，CFCore 不会清空此处）
- **游戏安装目录（传统 `.pak` 兼容）**：`E:\SteamLibrary\steamapps\common\inZOI\BlueClient\Content\Paks\~mods`
- **CFCore 本地数据库与日志**：`C:\Users\ZMS\AppData\Local\inZOI\User_data\88849\`
  - `library.json`：CurseForge 本地已装索引（含 `status: Valid/Invalid/Pending`、`details`、`installedFile`、`latestUpdatedFile`）
  - `..\logs\game_88849_*.log`：CFCore 运行日志

> 本机初始基线统计（2026-12-04 实测）：主存档依赖 **91** 个 CurseForge Mod，Canvas 预设依赖 **114** 个去重 `ugc_id`（32 个重合、82 个新增），合计 **173** 个唯一 CurseForge Mod；本地非 Mod 依赖 221 项（缺 1 贴图、1 3D 打印件）；`Mods\88849` 当前为空（36 条 `Invalid` + 1 条 `Pending`）。

### 2.2 核心 JSON Schema 摘录
1. **Canvas `meta.json`**
   ```json
   {
     "title": "outfit preset",
     "Title": "Ultra Modern Penthouse",
     "Author": "...",
     "ThumbnailFiles": [{ "filename": "thumbnail1.jpg", "filesize": 25718 }],
     "Dependencies": ["DE88504D47D3BC0B35D81F98710C541F", "Gen3D-D37DD51D4099B87E0BD8F897BB030C20"],
     "ModInformation": [{ "ugc_id": 1725468, "author": "highfashionmodel" }],
     "CloModInformation": []
   }
   ```
2. **存档 `ModInfo.json`**
   ```json
   {
     "ModInfo": [
       {
         "ProjectName": "Hair_NV_SarayV2_3601B225",
         "Version": "20261126.17532.W.MODKIT.EGS",
         "Platform": "CurseForge",
         "PlatformId": "1780576",
         "FriendlyName": "Niven Hair 126 - Saray V2 (Females)",
         "PackageTime": "2026-11-29T18:20:34.8475553Z"
       }
     ]
   }
   ```
3. **加载状态 `Mods\.modding\modstate.json`**
   ```json
   {
     "SchemaVersion": 1,
     "GameVersion": "20261201.17726.W",
     "Mods": {
       "Hair_NV_SarayV2_3601B225": {
         "bEnable": true,
         "bEnableOnLobby": false,
         "LoadOrder": 30,
         "ValidatedGameVersion": "20261201.17726.W",
         "ValidatedModVersion": "20261126.17532.W.MODKIT.EGS",
         "ValidationError": "",
         "InspectedHash": 965817210,
         "LastSeen": "2026.12.04-05.12.15"
       }
     }
   }
   ```

---

## 3. 方案 A+ 总体架构

```text
D:\Projects\inzoi-mod-manager\
├── backend\        # Python FastAPI 本地服务 (http://127.0.0.1:18849)
├── frontend\       # React + Vite + Tailwind 管理面板（由 backend 静态托管或开发代理）
├── extension\      # Chrome / Edge Manifest V3 轻量浏览器扩展
├── vault\          # 默认本地永久 Mod 仓库（可配置路径，不受游戏清空影响）
├── data\           # SQLite 缓存数据库（CurseForge 元数据缓存、Profile、映射索引）
└── start.bat       # 一键启动本地服务并自动打开浏览器控制台
```

### 3.1 Backend 核心模块 (`backend/`)
- **`scanner.py`（三源扫描引擎）**
  - 扫描 `ModSave/*/ModInfo.json`、`Canvas/{MyAppearances,_DeferredMod/MyAppearances,MySites}/*/meta.json`、`Mods/`（含 `88849/` 与非托管目录）、`library.json`、`modstate.json`、`MyTextures`、`My3DPrinter`。
  - 构建完整的双向依赖图：`Preset/Save <-> CurseForge Mod ID (ugc_id) <-> ProjectName <-> Vault/Disk 状态`。
- **`curseforge.py`（CurseForge 元数据解析器）**
  - Game ID = `88849`。
  - 支持用户配置免费申请的 CurseForge for Studios API Key，调用 `POST https://api.curseforge.com/v1/mods` 批量拉取名称、作者、缩略图、网页链接、最新版本、子依赖（`dependencies`）、`allowModDistribution`。
  - 无 API Key 时降级：优先读取本地 `ModInfo.json` + `library.json` 已知名称，并生成直达链接 `https://www.curseforge.com/projects/{ugc_id}`。
  - 所有远程查询结果写入本地 SQLite 缓存，避免重复请求。
- **`vault.py`（防清空仓库与部署引擎）**
  - **收容（Ingest）**：导入 `.zip` / 文件夹（支持从 `Mods\88849` 抢救收容、拖拽导入、或监听浏览器下载目录自动收容），保留原始压缩包与元数据索引。
  - **部署（Deploy）**：将 Vault 中的 Mod 解压部署到 `Documents\inZOI\Mods\<ProjectName>\`（非托管路径，或可选 Junction/Copy 模式），并安全更新 `modstate.json`（每次写入前自动滚动备份到 `data/backups/`）。
  - **一键自愈（Restore）**：启动游戏前/后一键校验 Vault 与 `Documents\inZOI\Mods\` 差异，瞬间补回任何被游戏删掉的文件。
- **`watcher.py`（下载目录监听与自动安装）**
  - 监听用户系统 `Downloads` 目录；结合扩展上报的“正在下载/刚访问的 Mod 队列”及压缩包内模块名自动识别归属，下载完成即自动收容进 Vault 并部署。
- **`profiles.py`（多配置集管理）**
  - 保存/切换多套 `modstate.json` 启停与 `LoadOrder` 方案（如“主存档 20261203-094305”、“拍照配置”、“纯净排查”）。

### 3.2 Frontend 管理控制台 (`frontend/`)
1. **总览与健康体检页**：Vault 保护状态、主存档完整度、`library.json` 幽灵条目（`Invalid`/`Pending`）与 `.temp` 残骸提示、一键恢复/备份。
2. **主存档资产页**：聚焦 `20261203-094305`（支持切换其他存档），列出全部 91 个 Mod 的已装/缺失/版本过旧状态。
3. **Canvas 预设画廊页**：直接加载本地 `thumbnail*.jpg` 展示人物/穿搭/地产卡片，标出 `已完整 / 缺 N 个 Mod / _DeferredMod / 缺贴图`，点击卡片展开具体缺哪几个 Mod。
4. **缺失补齐中心**：合并去重后的缺失 Mod 列表（按“主存档优先 / 被预设引用次数”排序），支持：
   - API 允许直链项一键多线程下载安装；
   - 禁用直链项一键打开 CurseForge 页面 / 复制精确 Mod 名供游戏内搜；
   - 显示“监听下载目录中”实时状态，网页点完下载自动入库。
5. **Vault 与反向引用管理**：查看所有已入库 Mod、一键启停、调整顺序、查看“被谁引用”、筛选零引用的孤儿 Mod 安全清理、拖拽安装散装 `.zip`/`.pak`。

### 3.3 Browser Extension (`extension/`, Manifest V3)
- 仅请求最小权限：`http://127.0.0.1:18849/*`、`https://canvas.playinzoi.com/*`、`https://www.curseforge.com/*`。
- **Canvas 页面增强**：
  - 复用用户原生 Steam 登录态；
  - 浏览作品详情时解析页面/接口中的前置 CurseForge Mod 信息，向本地 `127.0.0.1:18849/api/check-mods` 查询实时状态；
  - 注入简洁浮窗，展示 `总前置 / 本地已有 / 缺失`，支持“一键加入管家补齐队列”。
- **CurseForge 页面增强**：
  - 复用用户原生 Google 登录态；
  - 在 Mod 页面显示“是否已在本地 Vault / 被哪些 Canvas 预设引用”；
  - 点击下载时同步向本地后端发送当前 `modId` 与文件名上下文，提高下载目录自动匹配准确率。

---

## 4. 分阶段实施路线图

- **Phase 1（MVP 闭环：本地扫描 + 缺失报告 + Vault 防删底座）**
  - 完成 `backend` 扫描器（Canvas + Save + `library.json` + `modstate.json` + 贴图/3D）、CurseForge 批量元数据查询与缓存、Vault 收容/非托管部署/自动备份；
  - 完成 `frontend` 核心页面（总览体检、主存档检查、Canvas 缩略图画廊、缺失补齐清单、Vault 启停与拖拽安装）。
- **Phase 2（自动补齐流水线 + 多配置 Profile）**
  - 完成 `Downloads` 目录监听自动匹配解压入库、允许直链项多线程下载、`modstate.json` Profile 切换、反向引用与孤儿清理、版本兼容性告警。
- **Phase 3（方案 A+ 浏览器扩展闭环）**
  - 完成 `extension`（Canvas 详情页实时缺件浮窗 + 一键推入补齐队列；CurseForge 页面已装徽章 + 下载上下文联动）。
