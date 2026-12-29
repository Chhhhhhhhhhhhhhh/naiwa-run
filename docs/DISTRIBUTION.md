# 📦 安装包、官网与自动更新

## 📦 安装包、官网与自动更新（v1.7.0）

- **🏠 官方网站**：[https://waitaoxiao985.github.io/naiwa-run-official/](https://waitaoxiao985.github.io/naiwa-run-official/) —— 放学黑板报 × 夜光跑道风格，实时拉取最新版本号、安装包大小、SHA-256 与更新日志，支持手机扫码打开。
- **💻 Windows 安装包**：[NaiwaRun-Setup.exe（最新版）](https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/latest/download/NaiwaRun-Setup.exe) · Windows 10/11 64 位 · 安装后离线可玩。
- **🤖 Android 安装包**：[NaiwaRun.apk（最新版）](https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/latest/download/NaiwaRun.apk) · Android 8.0+（minSdk 26，targetSdk 37）· 安装后离线可玩。
- **🌐 在线网页版**：[https://chhhhhhhhhhhhhhh.github.io/naiwa-run/](https://chhhhhhhhhhhhhhh.github.io/naiwa-run/) —— 免安装，手机竖屏/横屏与电脑都能玩。

### 自动更新怎么工作

| 平台 | 检查与更新方式 |
| :--- | :--- |
| **Windows** | Electron 客户端启动 6 秒后自动检查 GitHub Releases 的 `latest.yml`，之后每 15 分钟 / 窗口回到前台超 5 分钟再查；发现新版默认后台静默下载（可在更新弹窗关闭自动下载），下载校验完成后顶部胶囊与弹窗出现「立即重启并更新」，退出时也会自动安装（`autoInstallOnAppQuit`）。退出安装前会等待存档刷盘完成 |
| **Android** | 启动 8 秒后及每 20 分钟（可见时）并发拉取双静态更新通道；发现 `versionCode` 更高的新版后点「立即下载并安装」→ 应用内下载（进度/取消，**支持 Range 断点续传**，移动计费网络显示流量提醒）→ 校验 **SHA-256 + 包名 + versionCode + 签名证书指纹** → 自动拉起系统安装器覆盖升级。首次需在系统设置允许“安装未知应用”，授权返回后自动继续；系统安装器仍需你点一下确认（安卓不允许静默安装 APK） |
| **网页在线版** | **v1.8.0 起永不未经点击自动跳页**：并发双通道发现远端版本严格高于本地时只亮更新胶囊（对局中显示「本局后点此更新」，菜单显示「点此更新」）；玩家手动点击后先刷盘存档再带 `_v=` 参数跳转一次（同一版本绝不循环跳页）；远端版本不高于本地时不显示胶囊、也不执行跳转；更新源不可达时静默回退缓存，不影响离线开跑 |

> **更新数据源**：优先并发读取源码仓库 `release-meta` 分支的静态 `update.json` 与官网镜像 `data/update.json`（均带 CORS、不消耗匿名 GitHub API 额度，缓存按客户端抓取时间 `fetchedAt` 防倒退）；旧缓存 <24h 可防 CDN 回退，断网 <7 天可回退显示。发版由 GitHub Actions 以 tag 触发构建，**先在草稿 Release 上传齐全并校验 `latest.yml` / `update.json` 后一次原子公开并设为 latest**，所以 `releases/latest/download/...` 永久链接和旧版客户端自动更新不会遇到构建期 404。

### 安装小贴士（必读）

- **Windows**：安装包未购买商业代码签名证书。若首次运行出现蓝色 SmartScreen 提示，点「更多信息」→「仍要运行」即可（不要关闭杀毒软件）。安装器支持自选安装目录、创建桌面/开始菜单快捷方式，系统设置里可正常卸载「奶娃快跑」。
- **Android**：首次安装请允许“安装未知应用”；**以后升级请不要先卸载旧版**，直接覆盖安装才能保留本地奶瓶商店、成就与纪录。如果卸载了旧版，本地数据会随应用清除。
- **存档搬家 / 跨端迁移**：设置 → 💾 存档备份与跨端迁移，可「复制存档码」或「下载存档文件」，在另一台设备（网页 / 电脑 / 手机）粘贴恢复；导入前会自动备份当前存档，可一键「撤销上次导入」。涵盖奶瓶商店、装扮、60 项成就、最佳纪录、影子与每日任务进度。启动时如检测到本地存档损坏，会自动从最近健康备份恢复。
- **iPhone / iPad**：当前没有 IPA，直接用 Safari 打开在线网页版即可游玩（可添加到主屏幕）；未来如需 iOS 安装包需 Mac + Xcode + 苹果开发者账号另行构建。
