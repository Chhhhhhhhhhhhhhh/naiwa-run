# 奶娃快跑 · 开发与发版约定（AGENTS）

## 每次改动后的固定发版流程（必须执行，无需再问）

项目所有者约定：**每次修改完成后，必须一并完成「更新 README → commit → push → 打版本 tag → 发布 GitHub Release」**，不要只改本地文件就结束。

具体步骤：

1. **验证**：运行 `node --check` 检查所有改动 JS 文件；条件允许时用本地 HTTP 服务（如 `python -m http.server 8080`）配合 Playwright / 浏览器实测核心流程。
2. **静态资源缓存版本号**：若修改了 `game.js`、`style.css`、`audio.js` 等带 `?v=` 引用的静态文件，同步更新 `index.html` 中对应 `?v=` 与 `boot.js` 中的兜底 `game.js?v=`。
3. **更新 README**：
   - 同步玩法、道具数值、参数与截图说明，保持排版清晰漂亮（徽章、截图表、参数表、折叠的开发文档等）。
   - 更新顶部版本徽章版本号。
4. **版本号规则**：遵循语义化递增（新玩法/大特性升 minor，如 `v1.6.0`；修 Bug/小调整升 patch，如 `v1.6.1`）。先通过 `git tag --sort=-v:refname` 和 `gh release list` 查看当前最新版本再递增。
5. **提交与推送**：
   - `git add` 相关改动文件并 `git commit`（提交信息清晰描述本次改动）。
   - `git push origin main`（Pages 从 `main` 根目录自动部署）。
6. **打 Tag 与发版**：
   - 创建并推送版本 tag：`git tag -a vX.Y.Z -m "..." && git push origin vX.Y.Z`。
   - 使用 `gh release create vX.Y.Z --draft --title "奶娃快跑 vX.Y.Z · 简短亮点标题" --notes-file <notes文件>` 先创建**草稿** Release（带安装包的版本）：推送 tag 会触发 `.github/workflows/release-packages.yml`，云端构建 Windows/Android 安装包并冒烟后，由 `scripts/publish-release-pipeline.mjs` 上传全部资产、校验 `latest.yml`/`update.json`，再**原子地把草稿转为正式 Release 并设为 latest**（避免构建期 `releases/latest/download/...` 与客户端自动更新 404），同时写入 `release-meta` 分支的静态更新元数据；纯网页改动无安装包时可直接 `gh release create` 正式发布。正文写清亮点、玩法变化、Bug 修复与试玩链接；安装包下载区块由 CI 自动追加。
7. **确认线上生效**：
   - 推送后等待 GitHub Pages 构建完成（`gh api repos/Chhhhhhhhhhhhhhh/naiwa-run/pages/builds/latest --jq .status` 或轮询线上页面版本号），确认 `https://chhhhhhhhhhhhhhh.github.io/naiwa-run/` 已加载新版本资源。

## 项目基本信息

- 纯静态前端站点：`index.html` + 原生 JS（`game.js`、`shop.js`、`achievements.js`、`audio.js`、`models.js`、`home-stage.js`、`boot.js`），无构建步骤。
- three.js 使用本地 `vendor/three.min.js`（r128）与 `vendor/GLTFLoader.js`。
- 本地试玩必须通过 HTTP 服务（`file://` 无法加载 GLB 模型）。
- 保留工作区中用户已有的未提交改动，不要擅自丢弃。
