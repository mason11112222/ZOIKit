# ZOIKit — inZOI 游戏路径与文件格式契约

> 本文档记录实测验证的 inZOI 本地目录结构、加载机制与核心 JSON Schema，供修改 `scanner.py`、`vault.py`、`profiles.py`、`game.py`、`watcher.py` 时查阅。  
> **注意**：所有运行时路径必须统一从 `backend/config.py` 读取，严禁在代码中硬编码任何个人本机绝对路径。

---

## 1. 关键本地目录与运行机制

### 1.1 游戏用户数据目录（`<Documents>\inZOI`）
- **游戏存档目录**：`SaveGames\<SaveId>\`
- **存档 Mod 清单**：`ModSave\<SaveId>\<SaveId>\ModInfo.json`（含 `_AutoSave_1..3` 自动存档变体）
- **Canvas 人物预设**：`Canvas\MyAppearances\gal-*\meta.json`
- **Canvas 缺 Mod 暂缓预设**：`Canvas\_DeferredMod\MyAppearances\gal-*\meta.json`
- **Canvas 地产预设**：`Canvas\MySites\gal-*\meta.json`
- **自定义贴图资产**：`Creations\MyTextures\<GUID>`
- **AI 3D 打印资产**：`AIGenerated\My3DPrinter\<GUID>`（对应 `meta.json` 中带 `Gen3D-` 前缀的 `Gen3D-<GUID>`）
- **Mod 根目录**：`Mods\`
  - `Mods\manager_setting.json`：格式示例 `{"modOrder": {}, "modDirectory": "<Documents>/inZOI/Mods"}`
  - `Mods\.modding\modstate.json`：游戏实际加载开关（`bEnable` / `bEnableOnLobby`）与加载顺序（`LoadOrder`）
  - `Mods\88849\`：CFCore 官方托管目录（子目录格式 `<modId>_<fileId>\`），**易被游戏/CFCore 自动清空**
  - `Mods\<ProjectName>\`：非托管独立 Mod 目录（当 `unmanagedMods.enabled = true` 时，CFCore 不会清空此处，ZOIKit 的防清空部署落盘于此）

### 1.2 游戏安装目录（传统 `.pak` 兼容）
- **路径**：`<SteamLibrary>\steamapps\common\inZOI\BlueClient\Content\Paks\~mods`
- **关键契约**：Unreal Engine 加载 `~mods\*.pak` **不读取 `modstate.json`**。因此 `.pak` 的真实停用必须通过物理移出 `~mods`、重命名为 `.pak.disabled` 或解除部署（仅保留在安全库）实现；启用时再部署回 `~mods`。

### 1.3 进程名与 CFCore 本地数据
- **游戏进程名**：`inZOI-Win64-Shipping.exe`
- **CurseForge Game ID**：`88849`
- **CFCore 本地数据库与日志**：`<LocalAppData>\inZOI\User_data\88849\`
  - `library.json`：CurseForge 本地已装索引（含 `status: Valid | Invalid | Pending`、`details`、`installedFile`、`latestUpdatedFile`）
  - `..\logs\game_88849_*.log`：CFCore 运行日志

---

## 2. 核心 JSON Schema 契约

### 2.1 Canvas `meta.json`
注意字段大小写在不同类型预设中存在差异（如 `title` 与 `Title`），解析时需兼容：

```json
{
  "title": "outfit preset",
  "Title": "Ultra Modern Penthouse",
  "Author": "...",
  "ThumbnailFiles": [{ "filename": "thumbnail1.jpg", "filesize": 25718 }],
  "Dependencies": [
    "DE88504D47D3BC0B35D81F98710C541F",
    "Gen3D-D37DD51D4099B87E0BD8F897BB030C20"
  ],
  "ModInformation": [{ "ugc_id": 1725468, "author": "highfashionmodel" }],
  "CloModInformation": []
}
```

### 2.2 存档 `ModInfo.json`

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

### 2.3 加载状态 `Mods\.modding\modstate.json`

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

## 3. 读写与测试实现约束

1. **原子写盘与滚动备份**：任何写入 `Mods\.modding\modstate.json` 的逻辑必须先保留 30 份滚动快照，并通过临时文件 + `os.replace` 完成原子替换（复用 `VaultManager._write_modstate_atomic`）。
2. **备份优先于清理**：禁止直接删除 `Mods\88849\` 中尚未备份至安全库的文件；孤儿清理必须二次校验 `save_refs` 与 `preset_refs` 均为空。
3. **测试隔离**：所有解析、扫描、部署与回滚测试一律在 `pytest` 的 `tmp_path` 中构造上述目录与 JSON 夹具，严禁读取或修改真实 `<Documents>\inZOI` 目录。