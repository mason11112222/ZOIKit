# ZOIKit — 视觉系统、品牌资产与前端信息架构规格

> 本文档为 `frontend/` 与 `electron/` 界面开发的唯一视觉与交互基准；面向用户的术语映射与通用开发红线请同时遵守根目录 `AGENTS.md`。

---

## 1. 品牌视觉与色彩体系

整体采用**极简中性灰白框架 + 纯白工作画布 + 全胶囊按钮**风格，无多余重阴影，保持桌面工具克制感：

- **外框底色（侧边栏与顶部命令栏）**：极浅中性灰 `#FAFAFA`（`bg-[#FAFAFA]`）
- **主内容工作区**：纯白画布（`bg-white rounded-tl-2xl border-t border-l border-zinc-200/80`），卡片统一纯白 `bg-white border border-zinc-200/90 rounded-xl`
- **侧边栏激活与悬停态**：
  - 激活项：`rounded-lg bg-zinc-200/65 text-zinc-900 font-medium`（图标 `text-zinc-900`）
  - 常规项：`text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900`（图标 `text-zinc-400`）
  - 弱化分组标签：`text-[11px] font-medium text-zinc-400`（不可点击）
- **按钮与全最大圆角约束**：
  - **全站所有小按钮、胶囊筛选、次级按钮、主操作按钮统一使用最大圆角 `rounded-full`**（参照顶栏「启动 inZOI」键）。
  - 唯一最高权重主按钮：`h-[32px] px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white`
  - 次级操作按钮：`h-[32px] px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300`
  - 警告/修复主动作按钮：`rounded-full bg-amber-600 hover:bg-amber-700 text-white`
- **文字与进度条层级**：
  - 主正文 `#18181B`（`text-zinc-900`），次正文 `text-zinc-600` / `text-zinc-700`，弱提示 `text-zinc-400` / `text-zinc-500`
  - 所有数值、计数、版本号与百分比统一使用 `tabular-nums`
  - 进度条主色 `bg-zinc-900`（底槽 `bg-zinc-100`）
- **语义状态色（极度克制，仅用于健康度 / 告警 / 缺失徽章）**：
  - 正常 / 健康：`emerald-50` 底 + `emerald-700` 文 / `emerald-500` 圆点
  - 待修复 / 告警：`amber-50/40` 底 + `amber-200/80` 框 + `amber-700` 文 / `amber-600` 按钮
  - 缺失 / 高危：`rose-50` 底 + `rose-600` 文

---

## 2. 品牌图标定稿与资产分工

采用黑白极简几何 `Z` 字标体系（与 `#FAFAFA` / `#FFFFFF` / `#18181B` 界面风格完全统一）：

| 正式资产路径 | 视觉特征 | 用途 |
| :--- | :--- | :--- |
| `frontend/public/logo.png` | **碳黑底（`#18181B`）+ 纯白几何 Z** | 侧边栏左上角 `w-8 h-8 rounded-lg` 应用内品牌徽章 |
| `electron/assets/icon.ico` | **碳黑底圆角多分辨率 Windows 图标** | Electron 桌面端窗口、任务栏与安装包图标 |
| `frontend/public/favicon-light.png` / `favicon-dark.png` | **透明底 `#18181B` / `#FFFFFF` 单色 Z**（`64×64`） | 按系统 `prefers-color-scheme` 自适应切换浅/深色标签页图标；Phase 5 复用于系统托盘标 |
| `frontend/public/logo-mark-dark.png` / `logo-mark-light.png` | **透明底 `#18181B` / `#FFFFFF` 单色 Z**（`256×256`） | `README.md` 双主题自适应抬头与页面空状态品牌水印 |

---

## 3. 侧边栏信息架构与页面职责划分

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
│  └─ 备份与修复    [待修复] │  ← 安全库一键修复/游戏官方模组目录备份/快照回滚/孤儿清理
│                           │
│  关于项目                  │
│  └─ GitHub 仓库      [↗]  │  ← 指向 https://github.com/mason11112222/ZOIKit
│                           │
├───────────────────────────┤  ← 固定在侧边栏底部
│  ● 游戏未运行  |  ● 监听中 │  ← 白色卡片状态条（点击可快捷开关 Downloads 监听）
│  ⚙ 设置                   │  ← 独立页面（替代原弹窗，避免遮挡未来 WebContentsView）
└───────────────────────────┘
```

---

## 4. 全局交互规范

1. **全局顶栏（`h-[64px] bg-[#FAFAFA]`）**：
   - 左侧显示当前页主标题。
   - 右侧固定**「重新扫描」**次级胶囊按钮（`rounded-full`）与唯一最高权重主按钮**「启动 inZOI」**（`rounded-full bg-zinc-900 text-white`）。
   - 点击「启动 inZOI」前若检测到安全库有待修复项，弹出「修复并启动」预检确认框；存在进行中下载时显示轻量下载胶囊。
2. **总览四卡悬浮展开**：
   - 4 列等宽卡片在悬停时平滑微放大（`scale-[1.06] -translate-y-1`），并通过 `grid-rows-[0fr] -> grid-rows-[1fr]` 原地展开摘要明细。
   - 「当前配置集」卡片悬浮后支持原地点击快速切换配置集。
3. **页面职责严格解耦**：
   - **「本地模组」**是唯一承载日常启停开关与 `LoadOrder` 拖拽排序的页面。
   - **「备份与修复」**专注安全库防清空修复、游戏官方模组目录备份、`modstate.json` 历史快照回滚与孤儿清理，绝不在两页重复做启停开关。
4. **CurseForge 原生商店首版约定**：
   - 左侧 / 顶部 **Browse by** 过滤器固定对齐官网分类：`All`、`Mod`、`Script Mod`、`Create A Zoi`、`Build Mode`。
   - Mod 卡片保持简洁，**左上角不展示本地状态角标**，优先保障搜索、分类、排序、详情查看与一键安装闭环。
5. **独立「设置」页**：
   - 取代旧版 `SettingsModal` 弹窗，分区容纳路径、API Key、下载监听与启动前预检配置，同时彻底避免在 Electron 内置网页场景下被原生 `WebContentsView` 遮挡。
6. **UI 文案规范**：
   - 界面展示文案严禁直接暴露 `88849`、Vault、托管/非托管等内部术语（仅在「设置」与路径诊断中展示实际磁盘路径），具体映射见 `AGENTS.md` 第 2 节。