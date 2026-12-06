# CurseForge CDN 鉴权与 inZOI 模组下载规范

> 本文档沉淀 CurseForge（Game ID `88849` / inZOI）的 CDN 鉴权规则、直链兜底策略与 CF4S 限制边界，修改 `backend/downloader.py`、`backend/curseforge.py` 或 Electron 下载拦截前请先查阅。

---

## 1. 2026 CurseForge CDN 鉴权规则

自 2026 年 7 月起，CurseForge 对 CDN 文件下载强制启用了 **API Key 鉴权**：

- 请求 `*.forgecdn.net`（`edge.forgecdn.net`、`mediafilez.forgecdn.net`）时，未携带有效 API Key 会返回 `401 Unauthorized`。
- **安全规范**：
  - 程序下载优先使用 HTTP 请求头 `x-api-key: <API_KEY>`，避免将 Key 暴露在 URL 查询参数（`?api-key=`）或日志中。
  - **严格限定域名**：仅当目标 URL 的主机属于 CurseForge CDN（`*.forgecdn.net`）时才附带 `x-api-key`，严禁将 API Key 发送给任意第三方域名。

---

## 2. CDN 直链规则与备用域名兜底

当 `allowModDistribution` **不为 `false`**，但官方 API 暂未返回 `downloadUrl`（或主 CDN 临时不可用）时，可利用已获取的 `fileId` 与 `fileName` 构造兜底直链：

### 2.1 File ID 拆分规则
将 `fileId` 拆分为前半段（高位）与后半段（最后 3 位，**必须去掉前导 `0`**），在代码中等价于整除与取模：

```python
high = file_id // 1000   # 例如 6123045 -> 6123
low = file_id % 1000     # 例如 6123045 -> 45；6123005 -> 5
```

### 2.2 URL 格式与备用域名
- **文件名转义**：对 `fileName` 做 URL 路径编码（空格转为 `%20`，保留安全字符）。
- **主域名**：`https://edge.forgecdn.net/files/{high}/{low}/{encoded_file_name}`
- **备用域名**：`https://mediafilez.forgecdn.net/files/{high}/{low}/{encoded_file_name}`
- 若主域名 `edge.forgecdn.net` 返回网络异常、5xx 或 404，可自动切换至 `mediafilez.forgecdn.net` 重试；若返回 `401` 或 `403`，属于鉴权/权限拒绝，不应盲目重试。

---

## 3. inZOI（CF4S）的限制边界与三条互补下载通道

inZOI 深度集成 **CurseForge for Studios（CF4S）**，网页端部分模组仅提供「Subscribe / 订阅」按钮。由于权限校验已下沉至 CDN 节点，对于游戏厂商在 CF4S 后台锁定外部分发或作者关闭 `allowModDistribution` 的模组，即使拼接路径并附带第三方 `x-api-key`，CDN 仍会返回 `403 Forbidden`。

- **合规红线**：尊重 `allowModDistribution == false`，不通过抓包窃取游戏客户端临时 Token 或绕过防盗链强行拉取，避免触发风控或封禁 API Key。
- **平台差异提示**：Mac 版 inZOI 若未开放游戏内 Mod 浏览器菜单，暂时无法通过游戏内订阅同步来提取文件。

因此，ZOIKit 的模组获取收敛为三条互补通道：

| 通道 | 适用场景 | 实现方式 |
| :--- | :--- | :--- |
| **通道 A：后端直链下载** | 允许第三方分发的 CurseForge Mod | `backend/downloader.py` 请求直链，自动对 `*.forgecdn.net` 附带 `x-api-key`，支持 `edge` → `mediafilez` 兜底并自动入库安全库 |
| **通道 B：内置网页下载拦截（已落地）** | 网页端可点击下载但 API 禁直链的 Mod、Canvas 网页或其他站点 `.zip`/`.pak` | `electron/download-interceptor.mjs` 已监听 `persist:inzoi-web` 会话的 `will-download`，仅将 `.zip`/`.pak` 落入临时目录，完成后直通 `POST /api/vault/ingest-upload` 备份至安全库（Phase 4 · M4.3 已完成） |
| **通道 C：游戏内订阅 → 备份至安全库** | 网页端仅 Subscribe 且 CDN 返回 `403` 的 CF4S 锁定 Mod | 在游戏内订阅安装至 `Mods\88849\` 后，通过 ZOIKit「备份至安全库」接管并防清空部署 |

---

## 4. 常见 HTTP 错误码与用户提示映射

| 状态码 | 含义 | ZOIKit 提示与建议动作 |
| :--- | :--- | :--- |
| **`401 Unauthorized`** | 缺少 API Key 或 Key 无效/未生效 | 提示检查设置中的 CurseForge API Key |
| **`403 Forbidden`** | 游戏（CF4S）或作者禁用了第三方直链分发 | 提示改用游戏内订阅后备份至安全库，或在网页端手动下载 |
| **`404 Not Found`** | 文件已下架、File ID/文件名不匹配 | 提示重新同步 CurseForge 元数据或改用网页手动下载 |
