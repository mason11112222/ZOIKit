# ZOIKit — 项目架构、界面规格与 Agent 开发指南

> **程序名称**：**ZOIKit**（inZOI 模组与预设管理器；本地目录 `D:\Projects\ZOIKit`）  
> 本文档汇总本项目的术语契约、实测逆向规格、前端信息架构与极简中性浅色视觉规范（以 `.stitch\designs\overview_new.html` 为基准）及 Agent 开发红线，作为本项目核心开发契约。  
> 各阶段已完成进度与 Phase 4–5 演进路线见独立文档 [ROADMAP.md](./ROADMAP.md)。

---

## 1. 前后端术语对照契约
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
│   ├── canvas-view.mjs     # M4.2 内置 Canvas 社区 WebContentsView、持久登录与 OAuth 弹窗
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

## 5. Agent 开发与安全红线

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
