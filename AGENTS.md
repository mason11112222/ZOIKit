# ZOIKit — 项目架构、界面规格与 Agent 开发指南

> **程序名称**：**ZOIKit**（inZOI 模组与预设管理器；本地目录 `D:\Projects\ZOIKit`）  
> 本文档汇总本项目的实测逆向规格、定稿的前端信息架构与极简中性浅色视觉规范（以 `.stitch\designs\overview_new.html` 为基准），以及 Electron 桌面化演进路线，作为本项目唯一的权威上下文与开发契约。

---

## 1. 项目目标、核心痛点与术语约定

解决 inZOI 内置 Mod 管理器（CFCore）与 Canvas 平台之间的五大核心痛点：

1. **防清空保护（最高优先级）**：游戏内模组管理器每次启动都会执行清理校验（实测日志 `"deleteStaleModDirs": 100`），频繁误删游戏官方模组目录（`Documents\inZOI\Mods\88849\`）内的已装 Mod。本工具建立独立 **安全库（代码与目录层仍沿用 `Vault` / `vault/`）**，备份全部 Mod 原件并以独立目录防清空方式部署，彻底免疫清空，并支持一键修复。
2. **缺失前置资产 100% 透明化**：自动解析所有本地 Canvas 预设 `meta.json`（含 `_DeferredMod`）与存档 `ModInfo.json`，精确提取全部 CurseForge `ugc_id` 及本地贴图/3D 打印依赖，告别盲猜。
3. **高效补齐流水线**：接入 CurseForge 官方 REST API 批量翻译 `ugc_id` 为名称、作者、封面图、最新版本、子依赖与页面链接；允许直链项自动多线程下载入库，禁直链项支持下载拦截/目录监听自动解压归位。
4. **一站式 Mod 启停与顺序控制**：在管理器内直接管理全部已装 Mod（含已备份安全库、未备份独立目录、游戏官方模组目录及传统 `.pak`）的启停、加载顺序、依赖校验与多套配置集（Profile），并在游戏运行时提供安全保护。
5. **一体化在线发现与安装（Electron 桌面端）**：通过原生 API 页面直接在线浏览/搜索/安装 CurseForge 模组，并在 Electron 内置 Canvas 社区标签页中复用持久化登录态浏览官方 Canvas、实时识别作品前置 Mod 缺失并一键补齐。

### 1.1 前后端术语对照契约
为兼顾中文界面亲和力与现有后端代码/API 稳定性，面向用户的 UI 文案严禁直接暴露 `88849`、Vault、托管/非托管等内部术语，严格遵循以下映射：

| 界面展示文案（用户可见） | 代码 / 目录 / API 标识符（保持兼容） | 说明 |
| :--- | :--- | :--- |
| **ZOIKit** | `zoikit` / `ZOIKit` | 程序品牌名与窗口标题 |
| **安全库** | `vault/`、`VaultManager`、`vault_items`、`/api/vault/*` | 防清空本地永久原件备份仓库 |
| **已备份 / 备份至安全库** | `managed` / `vault_deployed` / `ingest` / `rescue` | 替代旧版「托管 / 收容」表述 |
| **未备份（独立目录）** | `unmanaged_only` (`Mods\<ProjectName>\`) | 用户手动放入且尚未备份到安全库的独立 Mod 目录 |
| **游戏官方模组目录** | `Mods\88849\` / `managed_88849` / `rescue_88849` | 替代旧版「88849 / 高危托管目录」，仅在设置/路径诊断中展示实际路径 |
| **防清空部署** | `unmanaged` Junction/Copy 部署 | 替代旧版「非托管部署」 |
| **修复 / 一键修复** | `restore_all()`、`/api/vault/restore` | 校验安全库与游戏目录差异并补回被删部署 |
| **本地模组** | `mods` / `vault_items` + 磁盘各来源聚合视图 | 日常高频的启停、排序与安装工作台 |
| **备份与修复** | Vault 校验、游戏官方模组目录抢救备份、`modstate.json` 快照回滚、孤儿清理 | 低频安全维护中心，不与「本地模组」重复做启停开关 |

---

## 2. 本机真实路径与文件格式契约（已实测验证）

### 2.1 关键本地路径
- **游戏用户数据目录**：`C:\Users\ZMS\Documents\inZOI`
  - 主玩存档：`SaveGames\20261203-094305\`
  - 主玩存档 Mod 清单：`ModSave\20261203-094305\20261203-094305\ModInfo.json`（含 `_AutoSave_1..3`）
  - Canvas 人物预设：`Canvas\MyAppearances\gal-*\meta.json`
  - Canvas 缺 Mod 暂缓预设：`Canvas\_DeferredMod\MyAppearances\gal-*\meta.json`
  - Canvas 地产预设：`Canvas\MySites\gal-*\meta.json`
  - 自定义贴图资产：`Creations\MyTextures\<GUID>`
  - AI 3D 打印资产：`AIGenerated\My3DPrinter\<GUID>`（对应 `meta.json` 中 `Gen3D-<GUID>`）
  - Mod 根目录：`Mods\`
    - `Mods\manager_setting.json`：`{"modOrder": {}, "modDirectory": "C:/Users/ZMS/Documents/inZOI/Mods"}`
    - `Mods\.modding\modstate.json`：游戏实际加载开关（`bEnable` / `bEnableOnLobby`）与顺序（`LoadOrder`）
    - `Mods\88849\`：CFCore 托管目录（`<modId>_<fileId>\`，**易被游戏自动清空**）
    - `Mods\<ProjectName>\`：非托管 Mod 目录（实测 `unmanagedMods.enabled = true`，CFCore 不会清空此处）
- **游戏安装目录（传统 `.pak` 兼容）**：`E:\SteamLibrary\steamapps\common\inZOI\BlueClient\Content\Paks\~mods`
  - **关键契约**：Unreal Engine 加载 `~mods\*.pak` **不读取 `modstate.json`**；因此 `.pak` 的真正停用必须将其移出 `~mods`（或重命名为 `.pak.disabled` / 解除部署仅保留在安全库），启用时再部署回 `~mods`。
- **游戏进程名**：`inZOI-Win64-Shipping.exe`
- **CFCore 本地数据库与日志**：`C:\Users\ZMS\AppData\Local\inZOI\User_data\88849\`
  - `library.json`：CurseForge 本地已装索引（含 `status: Valid/Invalid/Pending`、`details`、`installedFile`、`latestUpdatedFile`）
  - `..\logs\game_88849_*.log`：CFCore 运行日志

> 初始基线统计（2026-12-04 实测）：主存档依赖 **91** 个 CurseForge Mod，Canvas 预设依赖 **114** 个去重 `ugc_id`（32 个重合、82 个新增），合计 **173** 个唯一 CurseForge Mod；本地非 Mod 依赖 221 项（缺 1 贴图、1 3D 打印件）；`Mods\88849` 为空（36 条 `Invalid` + 1 条 `Pending`）。

### 2.2 核心 JSON Schema 契约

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

## 3. 视觉系统、品牌图标选型与前端信息架构（以 `.stitch\designs\overview_new.html` 为准）

### 3.1 品牌视觉与色彩体系（极简中性灰白框架 + 纯白工作画布 + 全胶囊按钮）
整体外观以 `.stitch\designs\overview_new.html` 的侧边栏与右侧上半部分为全局标准，其余页面各自参照 `.stitch\designs\` 下对应 HTML 的内容结构并统一适配本外壳风格：

- **外框底色（侧边栏与顶部命令栏）**：极浅中性灰 `#FAFAFA`（`bg-[#FAFAFA]`），无多余重阴影，保持桌面工具克制感
- **主内容工作区**：纯白画布（`bg-white rounded-tl-2xl border-t border-l border-zinc-200/80`），卡片纯白 `bg-white border border-zinc-200/90 rounded-xl`
- **侧边栏激活与悬停态**：激活项 `rounded-lg bg-zinc-200/65 text-zinc-900 font-medium`（图标 `text-zinc-900`）；常规项 `text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900`（图标 `text-zinc-400`）；弱化分组标签 `text-[11px] font-medium text-zinc-400`（不可点击）
- **按钮与全最大圆角约束**：
  - **全站所有小按钮、胶囊筛选、次级按钮、主操作按钮统一使用最大圆角 `rounded-full`**（参照顶栏 `启动 inZOI` 键）。
  - 唯一最高权重主按钮：`h-[32px] px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white`
  - 次级操作按钮：`h-[32px] px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300`
  - 警告/修复主动作按钮：`rounded-full bg-amber-600 hover:bg-amber-700 text-white`
- **文字层级**：主正文 `#18181B`（`text-zinc-900`），次正文 `text-zinc-600` / `text-zinc-700`，弱提示 `text-zinc-400` / `text-zinc-500`（数字统一 `tabular-nums`），进度条主色 `bg-zinc-900`（底槽 `bg-zinc-100`）
- **语义状态色（极度克制，仅用于健康度/告警/缺失徽章）**：
  - 正常/健康：`emerald-50` 底 + `emerald-700` 文 / `emerald-500` 圆点
  - 待修复/告警：`amber-50/40` 底 + `amber-200/80` 框 + `amber-700` 文 / `amber-600` 按钮
  - 缺失/高危：`rose-50` 底 + `rose-600` 文

### 3.2 品牌图标定稿与资产分工
采用黑白极简几何 `Z` 字标体系（与 `#FAFAFA` / `#FFFFFF` / `#18181B` 界面风格完全统一），统一基于无残痕原图 `Gemini_Generated_Image_1m5p0x1m5p0x1m5p.jpg` 派生无损透明与实底 PNG：

| 资产 / 原图文件 | 视觉特征 | 用途 |
| :--- | :--- | :--- |
| `frontend/public/logo.png`（源：`Gemini_Generated_Image_1m5p0x1m5p0x1m5p.jpg`） | **碳黑底（`#18181B`）+ 纯白几何 Z** | **【主选 · 应用内徽章 & 桌面 `.ico`】** 用于侧边栏左上角 `w-8 h-8 rounded-lg` 品牌徽章，以及 Phase 4 Electron 窗口/任务栏/安装包 `.ico`。 |
| `frontend/public/favicon-light.png` / `favicon-dark.png` | **透明底 `#18181B` / `#FFFFFF` 单色 Z**（`64×64`） | **【自适应 Favicon & 托盘标】** 按系统 `prefers-color-scheme` 自动切换浅/深色浏览器标签页图标；Phase 5 可复用于 Windows 系统托盘图标。 |
| `frontend/public/logo-mark-dark.png` / `logo-mark-light.png` | **透明底 `#18181B` / `#FFFFFF` 单色 Z**（`256×256`） | **【文档与水印标】** 用于 GitHub `README.md` 双主题自适应抬头与页面空状态品牌水印。 |
| `Gemini_Generated_Image_hl36wbhl36wbhl36.jpg`（本地存档） | 白底纯黑 Z（右下圆弧外缘有轻微擦痕） | 已由 `1m5p0x` 亮度通道反色生成更干净的透明单色 PNG 替代，原图仅留存本地不入库。 |
| 早期彩色渐变候选（`2ktsyu` / `8a853u` / `cgqt4v`） | 天蓝 → 薄荷绿渐变/色块版 | 仅作本地历史候选留档（已写入 `.gitignore`）。 |

### 3.3 侧边栏信息架构与页面职责划分（对齐 `overview_new.html`）

```text
┌───────────────────────────┐
│ [Z Logo] ZOIKit      [◧]  │  ← 240px 固定宽，支持折叠为 68px 图标栏（Icon Rail）
├───────────────────────────┤
│  总览                     │  ← 体检横幅 + 4 张悬浮展开指标卡（含配置集原地切换）+ 动态/队列/快捷维护
│                           │
│  在线发现                  │  (弱化分组标签 text-zinc-400，不可点击)
│  ├─ Canvas 社区    [内置] │  ← Phase 4 Electron WebContentsView（Web 模式下展示引导卡片）
│  ├─ CurseForge 商店       │  ← 原生 API 浏览/搜索/分类过滤/横向推荐栏/详情抽屉/一键安装
│  └─ Connect 服装   [预留] │  ← CLO-SET Connect inZOI 专区入口（Phase 4 之后深度集成）
│                           │
│  本地内容                  │
│  ├─ 本地模组        [91]  │  ← 全量启停/批量/拖拽排序/.pak 真实启停/拖入备份安装
│  ├─ Canvas 预设    [117]  │  ← 缩略图画廊/_DeferredMod/贴图与 3D 打印检查
│  └─ 游戏存档         [4]  │  ← 多存档完整度检查 + 一键按存档匹配启用
│                           │
│  维护与方案                │
│  ├─ 缺失补齐        [12]  │  ← 仅缺件>0时亮 rose 徽章；多线程下载 + 目录监听队列
│  ├─ Mod 配置集       [3]  │  ← 新建/捕获/对比/应用多套 modstate.json 方案
│  └─ 备份与修复    [待修复] │  ← 安全库一键修复/游戏官方模组目录抢救备份/快照回滚/孤儿清理
│                           │
│  关于项目                  │
│  └─ GitHub 仓库      [↗]  │  ← 指向 https://github.com/mason11112222/ZOIKit
│                           │
├───────────────────────────┤  ← 固定在侧边栏底部
│  ● 游戏未运行  |  ● 监听中 │  ← 白色卡片状态条（点击可快捷开关 Downloads 监听）
│  ⚙ 设置                   │  ← 独立页面（替代原弹窗，避免遮挡未来 WebContentsView）
└───────────────────────────┘
```

### 3.4 全局交互规范
1. **全局顶栏（`h-[64px] bg-[#FAFAFA]`）**：左侧显示当前页主标题；右侧固定**重新扫描**次级胶囊按钮（`rounded-full`）与唯一最高权重主按钮**「启动 inZOI」**（`rounded-full bg-zinc-900 text-white`，启动前若检测到安全库有待修复项，弹出“修复并启动”预检确认框）；存在进行中下载时显示轻量下载胶囊。
2. **总览四卡悬浮展开**：4 列等宽卡片在悬停时平滑微放大（`scale-[1.06] -translate-y-1`）并通过 `grid-rows-[0fr] -> grid-rows-[1fr]` 原地展开摘要明细；其中「当前配置集」卡片悬浮后支持原地点击快速切换配置集。
3. **职责严格解耦**：「本地模组」是唯一承载日常启停开关与 `LoadOrder` 拖拽排序的页面；「备份与修复」专注安全库防清空修复、游戏官方模组目录抢救备份、`modstate.json` 历史快照回滚与孤儿清理，绝不在两页重复做启停开关。
4. **CurseForge 原生商店首版约定**：
   - 左侧/顶部 **Browse by** 过滤器固定对齐官网分类：`All`、`Mod`、`Script Mod`、`Create A Zoi`、`Build Mode`；
   - Mod 卡片保持简洁，**左上角不展示本地状态角标**，先完成干净的搜索、分类、排序、详情查看与一键安装闭环。
5. **独立「设置」页**：取代旧版 `SettingsModal` 弹窗，既便于分区容纳路径/API Key/下载监听/启动前预检配置，也彻底避免在 Electron 内置网页场景下被原生 `WebContentsView` 遮挡。

---

## 4. 总体目录与技术架构

```text
ZOIKit/  (D:\Projects\ZOIKit)
├── backend\        # Python FastAPI 本地服务 (http://127.0.0.1:18849)
│   ├── app.py          # FastAPI 路由与静态产物托管
│   ├── config.py       # 路径与用户配置读写
│   ├── db.py           # SQLite 持久化（CF 缓存、安全库索引、Profile）
│   ├── game.py         # Windows 游戏进程检测、Steam/可执行文件启动与受限目录打开
│   ├── models.py       # Pydantic 数据契约
│   ├── scanner.py      # 三源扫描引擎（Save + Canvas + Disk/CFCore + .pak.disabled）
│   ├── curseforge.py   # CurseForge v1 API 客户端 + 商店代理与 TTL 缓存（Game ID = 88849）
│   ├── vault.py        # 防清空安全库收容/部署/修复/.pak 物理启停/批量写盘/快照回滚
│   ├── downloader.py   # 允许直链项多线程下载管理器（支持商店新 Mod 与指定版本覆盖）
│   ├── watcher.py      # Downloads 目录监听与自动匹配入库
│   ├── profiles.py     # modstate.json 多配置集、差异预览、.pak 联动与孤儿清理
│   └── tests\          # pytest 自动化测试（test_phase1.py, test_phase2.py, test_phase3.py）
├── frontend\       # React 19 + Vite 6 + Tailwind CSS 4 + TypeScript 管理面板 (zoikit-frontend)
│   ├── public\         # 黑白极简品牌图标（logo.png、logo-mark-*.png、favicon-*.png）
│   └── src\
│       ├── api.ts / types.ts / App.tsx
│       ├── components\ # Sidebar, TopBar, StatusBadge, ConfirmDialog
│       └── pages\      # OverviewPage, LocalModsPage, BackupRepairPage, CanvasPresetsPage, SavesPage, MissingCenterPage, ProfilesPage, CurseForgeStorePage, CanvasCommunityPage, SettingsPage
├── electron\       # Phase 4 Electron 独立桌面壳（M4.1 主进程/后端托管 + M4.2+ 内置 Canvas/CurseForge 视图）
│   ├── main.mjs            # 窗口、原生标题栏、单实例锁、IPC 桥与优雅退出
│   ├── preload.cjs         # contextBridge 最小化 window.desktopApi 暴露
│   ├── backend-manager.mjs # FastAPI 端口复用/拉起、/api/health 探测与 taskkill 进程树清理
│   ├── assets\icon.ico     # 多分辨率圆角 Windows 图标
│   └── package.json        # Electron 桌面壳依赖与启动脚本
├── extension\      # [可选保留] 原方案 A+ 的 Chrome/Edge MV3 扩展（被 Electron 内置标签页替代）
├── vault\          # 本地永久安全库（可配置路径，不入 Git）
├── data\           # SQLite 数据库、settings.json 与 modstate 滚动备份（不入 Git）
├── start.bat       # 本地开发/Web 模式一键启动脚本
└── start-desktop.bat # Phase 4 Electron 桌面端一键启动脚本
```

### 4.1 常用开发与验证命令
- **后端测试**：`.venv\Scripts\python.exe -m pytest backend\tests`
- **后端本地启动**：`.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 18849`
- **前端构建与类型检查**（在 `frontend/` 下）：`pnpm run build`（执行 `tsc -b && vite build`，产物输出至 `frontend/dist` 由 FastAPI 自动托管）
- **前端开发服务器**（在 `frontend/` 下）：`pnpm run dev`（`http://127.0.0.1:5173`）

---

## 5. 已完成进度（Phase 1 – Phase 3）

### Phase 1（已完成）— MVP 闭环：本地扫描 + 缺失报告 + 安全库防删底座
- `backend/scanner.py`：完成 Save `ModInfo.json`、Canvas `meta.json`（含 `_DeferredMod` / `MySites`）、`library.json`、`modstate.json`、`MyTextures`、`My3DPrinter`、托管/非托管目录及 `.pak` 的全景扫描与双向依赖图构建。
- `backend/curseforge.py`：完成 CurseForge 官方 API 批量查元数据（`POST /v1/mods`，50 个一批）、无 Key 本地降级与 SQLite 缓存。
- `backend/vault.py`：完成 `.zip`/`.pak` 上传入库、从 `Mods\88849` 抢救收容、Junction/Copy 非托管部署、一键修复、`modstate.json` 原子写入与最多 30 份滚动备份。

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
  - 新增 `backend/tests/test_phase3.py`（全部 20 项后端测试通过，零真实外网请求）。
- **前端重构（`frontend/`）**：
  - 全面落地 `#FAFAFA` 极简灰白侧边栏与顶栏 + 纯白 `rounded-tl-2xl` 工作区 + 碳黑主按钮 + 全站 `rounded-full` 胶囊按钮；
  - 落地可折叠侧边栏、独立「设置」页、底部游戏运行/监听状态条与「启动 inZOI」安全预检弹窗；
  - 完成全部 10 个页面（总览悬浮四卡、本地模组多选/拖拽排序/依赖联动、备份与修复四卡维护中心、Canvas 预设画廊与详情抽屉、游戏存档完整度与一键匹配、缺失补齐双通道队列、Mod 配置集与差异预览、CurseForge 商店原生浏览与安装、Canvas 社区引导页、分区独立设置页），全站统一中文用户文案并通过 `tsc -b && vite build`。

---

## 6. 后续演进路线与详细实现规格（Phase 4 – Phase 5）

### Phase 4 — Electron 独立桌面软件 + 内置 Canvas 社区标签页

> 本阶段将 ZOIKit 升级为独立桌面应用，直接替代/超越原 Phase 3 浏览器扩展方案。

#### 4.1 Electron 主进程与后端生命周期管理（`electron/`）
- **应用图标**：基于 `frontend/public/logo.png`（碳黑 `#18181B` 底 + 纯白几何 Z，源 `Gemini_Generated_Image_1m5p0x1m5p0x1m5p.jpg`）生成圆角多分辨率 `.ico` 作为 Windows 窗口/任务栏/安装包图标。
- **后端拉起**：开发与自用阶段直接拉起本机 `.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port <port>`；独立发布版拉起打包后的侧车可执行文件。
- **就绪探测与优雅退出**：轮询 `GET /api/health` 就绪后再展示主界面；窗口退出或应用崩溃时调用 `taskkill /pid <pid> /T /F` 强制清理整个后端进程树，严禁残留僵尸进程。
- **窗口与导航集成**：主渲染进程加载现有 React 前端，通过 `preload` 暴露最小化 IPC API（`window.desktopApi`），保持 Web 版向后兼容（未检测到 `desktopApi` 时自动降级）。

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
   - 在 Phase 4 具备持久登录态的内置「Canvas 社区」视图后，于本地「Canvas 预设」详情抽屉按需提供 **「尝试在内置 Canvas 打开原帖」** 按钮（仅在用户主动点击时跳转 `https://canvas.playinzoi.com/en-US/canvas/<gal-id>`），兼顾可溯源性与零风控风险。

#### 4.4 实施里程碑拆解（M4.1 – M4.5）
依次交付 5 个可独立验收的里程碑，后续里程碑均以前序里程碑通过验收为前提：

1. **M4.1 桌面壳骨架与 Python 后端生命周期托管**
   - 新建 `electron/` 主进程（`main.mjs`、`preload.cjs`、`backend-manager.mjs`、`assets/icon.ico`、`package.json`）；
   - 采用原生 Windows 标题栏（`frame: true`、`autoHideMenuBar: true`），零自绘拖拽区，彻底规避拖拽区与高 DPI 缩放兼容风险；
   - 多分辨率圆角 `icon.ico` 用于窗口/任务栏；
   - 后端托管策略：优先探测并复用已在 `18849` 端口运行且 `/api/health` 健康的后端；否则拉起 `.venv` uvicorn 并轮询 `/api/health` 探测就绪；
   - 退出/异常时仅对自拉起进程树执行 `taskkill /T /F` 清理；
   - `preload.cjs` 通过 `contextBridge` 暴露最小化 `window.desktopApi`（前端类型声明位于 `frontend/src/desktop.ts`），未检测到 `desktopApi` 时 Web 模式完全向后兼容；
   - 根目录新增 `start-desktop.bat` 桌面端一键启动脚本。
   - **验收**：双击 `start-desktop.bat` 打开窗口并加载前端；关闭窗口后 `18849` 无残留 Python 进程；浏览器 Web 模式功能不受影响。

2. **M4.2 内置 Canvas 社区 `WebContentsView` + 持久登录与 OAuth 兼容**
   - 使用 `session.fromPartition('persist:inzoi-web')` 会话，登录态跨重启持久；
   - 切离「Canvas 社区」页时隐藏视图而不销毁以保活；
   - 清洗 UA 去除 `Electron` 标识；
   - OAuth 登录弹窗在同一 `persist:inzoi-web` 会话中打开；
   - 前端通过 `ResizeObserver` 同步调用 `setBounds`；全局任意 React 浮层（弹窗/抽屉/下拉）开启时自动隐藏原生视图，关闭后恢复。
   - **验收**：重启应用后 Canvas 仍保持登录；缩放窗口时视图与容器严格对齐；打开确认弹窗时视图不遮挡前端。

3. **M4.3 `will-download` 下载拦截直通安全库**
   - 监听 `will-download`，拦截内置网页中的 `.zip` / `.pak` 下载，直通安全库入库并触发前端自动刷新；
   - 打通禁直链模组的下载流（下载完成后由本地 FastAPI 解压入库归位）。
   - **验收**：内置页面下载的 Mod 自动出现在「本地模组」与安全库中，无需手动拖入。

4. **M4.4 Canvas 作品前置 Mod 实时嗅探 + 右侧「前置依赖伴随栏」**
   - 后端新增 `POST /api/canvas/check-dependencies`，接收嗅探到的 `ugc_id` 列表并返回已有/缺失清单；
   - 在 M4.2 登录就绪后，先实测 1–2 个真实作品页的接口结构，再固化嗅探解析器与字段映射；
   - 右侧 320px 可折叠「前置依赖伴随栏」提供「一键补齐缺失前置」与「一键启用前置」。
   - **验收**：打开已知缺前置的 Canvas 作品页，伴随栏准确列出缺失项并一键补齐启用。

5. **M4.5 本地「Canvas 预设」按需直达原帖 & 桌面端收尾验证**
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
  - 按需补充系统托盘常驻等桌面特性。

---

## 7. Agent 开发与安全红线

1. **绝不破坏用户游戏资产**：
   - 任何写入 `Mods\.modding\modstate.json` 的操作，**必须**先执行滚动备份并采用临时文件 + `os.replace` 原子替换（复用 `VaultManager._write_modstate_atomic`）。
   - 禁止直接删除 `Documents\inZOI\Mods\88849\` 中尚未抢救进安全库的内容；清理孤儿 Mod 必须经过反向引用复核（`save_refs` 与 `preset_refs` 均为空）。
2. **严守 `.pak` 与非托管目录的差异**：
   - `Documents\inZOI\Mods\<ProjectName>\` 通过 `modstate.json` 控制启停与 `LoadOrder`；
   - `BlueClient\Content\Paks\~mods\*.pak` 必须通过实际文件/部署存在性控制启停，不得只改 `modstate.json` 假装已停用。
3. **保持前后端模式兼容与低耦合**：
   - 新增业务能力（如批量启停、CurseForge 搜索、游戏进程检测）均先落为标准 FastAPI HTTP 接口；
   - Electron 层仅做进程托管、原生窗口/视图控制、下载拦截与 Canvas 嗅探桥接，不把业务逻辑塞进 Electron 主进程。
4. **每次变更后的必做验证**：
   - 修改 `backend/` 后，必须运行 `.venv\Scripts\python.exe -m pytest backend\tests` 并补充对应新功能的单元测试（网络请求用 mock transport，不得在测试中发真实外网请求或改动真实 `Documents\inZOI` 目录）。
   - 修改 `frontend/` 后，必须运行 `pnpm run build` 确保 TypeScript 类型检查与 Vite 生产构建均通过。
