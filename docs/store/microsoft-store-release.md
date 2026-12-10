# Microsoft Store 最简发布路线（MSIX）

## 结论

走 **MSIX**：商店免费代为签名、免费托管、自动更新，不需要购买代码签名证书。Tauri 2 不内置 MSIX 打包，本仓库已补好清单模板和打包脚本。

这条路线只需要你做三件事：注册/保留产品名、提供 Partner Center 的三个身份值、提供桌面截图和已上线的隐私政策/支持链接。其余打包、图标、文案、隐私政策、认证说明已生成。

## 已经生成的材料

| 材料 | 位置 |
| --- | --- |
| MSIX 清单模板 | `packaging/msix/AppxManifest.xml.template` |
| MSIX 打包脚本 | `scripts/msix-pack.mjs` |
| MSIX 图标 | `packaging/msix/Assets/` |
| 商店 300×300 徽标 | `packaging/store/logo-300x300.png` |
| 隐私政策页面 | `home-page/privacy.html` |
| 商店一览文案 | `docs/store/store-listing.md` |
| 认证说明（可直接粘贴） | `docs/store/certification-notes.md` |

## 你必须补充的材料

只有下面这些无法由代码生成：

1. **Partner Center 开发者账户**：个人或公司账户；创建产品时选择 **MSIX or PWA app**（创建后不能改成 EXE/MSI 类型）。
2. **保留产品名称**：`文龙文件传输`（或英文名 `Wenlong File Transfer`），保留期最多 3 个月，先占名再开发。
3. **三个身份值**（产品管理 → 产品标识）：
   - `MSIX_IDENTITY_NAME` = Package/Identity/Name
   - `MSIX_PUBLISHER` = Package/Identity/Publisher（`CN=...`）
   - `MSIX_PUBLISHER_DISPLAY_NAME` = Publisher display name
4. **桌面截图**：4–10 张，PNG，至少 1366×768，建议 1920×1080；当前 `.screenshots/` 只有 1080×2400 安卓竖屏图，不能用于桌面商店。应用默认窗口 1080×740，截图前先把窗口放大。
5. **隐私政策公开 URL**：把 `home-page/privacy.html` 部署到官网，填入 `https://你的域名/privacy.html`。
6. **支持/官网 URL**：商店要求可公开访问的网站与支持联系方式；可先用 GitHub Issues，但官网链接最好填自己的站点。
7. **IARC 年龄分级问卷**：在 Partner Center 提交时完成；答案建议见 `docs/store/store-listing.md`。

## 打包步骤

仅在确认要出包时执行：

```powershell
# 1. 生成裸 exe（不生成 MSI/NSIS）
npm run tauri build -- --no-bundle

# 2. 设置 Partner Center 身份值（示例，换成你的真实值）
$env:MSIX_IDENTITY_NAME="12345Publisher.WenlongFileTransfer"
$env:MSIX_PUBLISHER="CN=你的发布者标识"
$env:MSIX_PUBLISHER_DISPLAY_NAME="文龙"

# 3. 生成 MSIX
node scripts/msix-pack.mjs
```

产物：`release/pc/wenlong-file-transfer-0.1.169-x64.msix`；中间 layout 在 `release/pc/msix-layout/`。

脚本会读取 `package.json` 的版本并写成 `0.1.169.0`；第四段必须为 0，每次提交只能更高。`scripts/msix-pack.mjs` 只打包，不执行 `tauri build`，也不会自动提交商店。

## 本地验证

```powershell
# 开发者模式或受信任测试证书下注册松散布局
Add-AppxPackage -Register release/pc/msix-layout/AppxManifest.xml

# 运行 Windows App Certification Kit（WACK）
```

然后在一台干净 Windows 虚拟机上安装、卸载，再跑两机同网传输测试。

## MSIX 与当前免安装版的行为差异

MSIX 包内文件不可自替换，注册表也被虚拟化。代码已按包身份（exe 位于 `WindowsApps`）做最小处理：

- **自更新**：商店版 `check_update` 直接返回“无更新”，`install_update` 拒绝执行；设置页隐藏更新入口。商店版由 Microsoft Store 更新。
- **开机自启**：注册表 `Run` 写入在 MSIX 中会被重定向；设置页在商店版隐藏该开关。免安装版保留。
- **文件右键菜单**：基于 `HKCU\Software\Classes` 注册，MSIX 下不注册；设置页在商店版隐藏入口。免安装版保留。
- **数据目录**：Windows 会把应用数据放到包专属目录，卸载时删除；如需保留聊天记录，应在关于页提示导出。
- **WebView2**：MSIX 安装阶段不能运行 WebView2 安装器。Windows 10 1809+/11 多数已带运行时；缺失时需要在原生层提示下载，避免白窗。
- **局域网/防火墙**：首次监听可能触发防火墙提示；审核通常是单机环境，需按认证说明用两台设备复测。

上述处理只影响商店包；GitHub 免安装版的自更新、开机自启和右键菜单不变。

## 提交顺序

1. 注册账户 → 新建 MSIX/PWA 产品 → 保留名称。
2. 复制三个身份值，构建并生成 `.msix`。
3. 上传包 → 填写商店一览 → 隐私政策/支持链接 → IARC 问卷。
4. 提交认证 → 通过后发布。
