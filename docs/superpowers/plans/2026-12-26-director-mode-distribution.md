# 奶娃快跑 · 导演狂欢版、多端安装包与官网自动更新 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在保留公平经典模式与网页在线版的前提下，上线默认「导演狂欢」单机玩法与全面优化，交付可自动更新的 Windows NSIS 安装包和 Android 签名 APK，并部署实时拉取更新数据的 GitHub Pages 官网。

**Architecture:** 根目录保持零构建纯静态站点（IIFE 原生脚本 + three.js r128），新增 `director-core/track-safety/save-system` 三个纯 UMD 模块与 `director/platform/update-client` 桥接脚本接入 `game.js`。桌面端用 Electron 内置 127.0.0.1 本地 HTTP 服务离线加载资源并以 `electron-updater` 自动更新；安卓端用 Capacitor 9 本地 Web 资源加自研 `NaiwaNative` Java 插件下载/校验/调起安装；CI 以 tag push 构建，草稿暂存 Release，资产齐全后原子公开并设 latest，再写 `release-meta` 分支；独立仓库 `waitaoxiao985/naiwa-run-official` 跑 GitHub Pages 官网。

**Tech Stack:** 原生 JS（IIFE）、three.js r128（本地 vendor）、Electron 45.8.2、electron-builder 26.18.0、electron-updater 6.8.11（runtime dependency）、Capacitor 9.2.1（core/android/cli 同精确版本）、AGP 9.4.1、JDK 21、Android compile/target SDK 37（minSdk 26）、GitHub Actions、Playwright（浏览器测试与 Chromium 下载）、Node 24 内置 `node:test`。

**Spec:** `docs/superpowers/specs/2026-12-26-director-mode-official-release-design.md`（所有实现者开工前必读第 4、5、6 节相关数值与 **第 13 节冻结接口总表**；签名以第 13 节为唯一依据）。

## Global Constraints

- 版本目标首发 **`v1.7.0`**，`versionCode = 1007000`（`major*1_000_000 + minor*1_000 + patch`）。若正式 Release 已公开后再修源码 bug，按 AGENTS 递增 patch（`v1.7.1`…）绝不强推已公开 tag。若 CI 在未公开草稿阶段因源码 bug 失败且本地修复涉及代码：若该 tag 仍为 draft 可删除 draft Release 和远端未公开 tag 或递增 patch——**统一优先递增 patch**（`v1.7.1`）最干净且严守 AGENTS 语义化递增，绝不 force-push tag。
- 每个任务完成后子代理只做**检查点汇报，严禁执行 `git add` / `git commit` / `git checkout` / `git reset` / `git push`**（多子代理共享同一工作目录与 git index，并发 git 操作会互相污染）。由主代理审查各任务文件范围与测试输出后**串行分批本地 commit**；在全部核心流程验证通过前**绝不 `git push origin main`、绝不打 tag**。
- 各子代理**只允许读写自己 Files 清单中的路径**（跨文件需求通过消息请主代理改）。严禁改动他人文件、`package.json`、`package-lock.json`、`.gitignore`（这些归主代理独占）。
- 所有新增浏览器 JS 用零顶层变量泄漏 IIFE：`(() => { 'use strict'; ...; if (typeof window !== 'undefined') window.X = api; if (typeof module !== 'undefined' && module.exports) module.exports = api; })();`；Node `require` 加载纯模块时不得触碰 `window/document/localStorage`（`save-system` 自动健康检查加 `window` 环境判断）。
- 根 `index.html` 无打包直接由 GitHub Pages legacy `main` 根目录托管；脚本按 spec 3.1 顺序引入，所有本地静态资源 `?v=1.7.0`（后续若 patch 版本同步改成新版本号），`boot.js` 兜底 `game.js?v=` 同步。
- `director.js` 在 IIFE 求值阶段严禁读取 `game.js` 的 `const G`（防 TDZ），只通过 `DirectorSys.attach(host)` 后访问 `host.G`。
- 测试钩子 `window.__NAIWA_TEST__` 只在 `http:` + `127.0.0.1/localhost` + `?test=1` + 非 `window.NaiwaDesktop` + 非 Capacitor native 时出现；`G.debugRun=true` 时不写商店钱包、成就、全局最佳、`bestByMode`、影子（只改当局 HUD `G.coins`）。
- 官网所有本地资源用相对路径 `./...`（Pages 在子路径 `/naiwa-run-official/` 下）；远端文本写入 DOM 一律 `textContent` 或白名单 DOM 节点，禁 `innerHTML` 注入远端内容；无 JS 下载按钮静态 href 指向 `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases`（永不 404）。
- 签名私钥与密码绝不进仓库、README、日志或聊天：JKS 放 `E:\naiwa-release-keys\naiwa-release.jks`，密码文件同目录 ACL 仅当前用户可读；4 个 Secrets 上传源码仓库 `Chhhhhhhhhhhhhhh/naiwa-run`。
- AGENTS 收尾固定流程：`node --check` 所有改动 JS → `?v=` 同步 → README 与版本徽章/数值表/截图更新 → 本地 HTTP + Playwright 实测 → commit → push `main` → 推 tag → `gh release create --draft` 暂存草稿 → 跟踪 CI 原子公开 Release → 官网同步与线上 Pages/官网/下载 SHA-256 端到端确认。

## Review Focus

1. **旧 `?seed=` 挑战链接在菜单停留时长/设备帧率不同后开跑**：障碍/货车/来车/奶瓶路线必须逐对象一致（街景哈希不碰 `G.rngState`）。→ 测试落在 Task 11（`tests/browser/director.spec.mjs`）与 Task 11 纯 hash 单测。
2. **安卓用户在系统设置里打开“允许安装未知应用”后按返回**：无需重新下载已验证 APK、自动拉起系统安装器；篡改字节或异签名 APK 必须被删且绝不调起安装。→ 测试落在 Task 6（纯校验辅助与 Java 状态静态契约测试）与 Task 15 CI 模拟器同签名覆盖安装测试。
3. **CDN 缓存旧 `update.json`、双通道一新一旧、GitHub API 匿名额度为 0 或断网**：自动更新只认更高/已缓存最新合法版本、不刷新死循环、下载 URL 强绑 tag，绝不 404。→ 测试落在 Task 10（`tests/update.test.mjs`）与 Task 12（`tests/browser/update-web.spec.mjs`）。
4. **障碍距离玩家 1m 时弹出祝福三选一，用户按 Esc/P/切后台**：世界冻结不动、无法跳过选择恢复撞死，选完有 1.4s 无敌和 6m 清场。→ 测试落在 Task 9（`tests/director-core` 状态）与 Task 11（Playwright 冻结与恢复测试）。
5. **存档损坏、误导入篡改码/超大文本/非本系统 JSON**：现有奶瓶成就原封不动或从校验通过的备份恢复，覆盖导入后可一键撤销。→ 测试落在 Task 3（`tests/save.test.mjs`）与 Task 12（Playwright 导入撤销测试）。

---

## File Structure（职责与唯一负责人）

- **主代理（lead）独占**：`package.json`、`package-lock.json`、`.gitignore`、`scripts/**`（除子代理3独占的 `mobile-plugin/sync-android-patches.mjs`）、`.github/workflows/release-packages.yml`、`packaging/workflows/site-pages.yml`、`game.js`、`index.html`、`style.css`、`boot.js`、`shop.js`、`director.js`、`platform.js`、`update-client.js`、`version.json`、`version.js`、`tools/generate_voices.py`、`tests/browser/**`、`tests/update.test.mjs`、`tests/core-smoke.mjs`、`tests/release-scripts.test.mjs`、`README.md`、`screenshots/`、`assets/brand-icon.svg`、`assets/voice/*.mp3`（新生成部分）、`AGENTS.md`（如需补一行原子发版说明）。积分后统一 `git add/commit`。
- **子代理 1（core）独占**：`director-core.js`、`track-safety.js`、`save-system.js`、`tests/director-core.test.mjs`、`tests/track-safety.test.mjs`、`tests/save.test.mjs`。
- **子代理 2（desktop）独占**：`desktop/**`（`main.cjs`、`preload.cjs`、`updater-core.cjs`、`http-server.cjs` 可选拆分、`icon.ico`、`icon.png`）、`tests/desktop/**`（`updater.test.mjs`、`http-server.test.mjs`）。
- **子代理 3（android）独占**：`capacitor.config.json`、`mobile-plugin/**`（含 `java/NaiwaNativePlugin.java`、`MainActivity.patch.md` 或补丁 JS、`sync-android-patches.mjs`、`res/xml/file_paths.xml`、`tests` 静态契约测试脚本放 `mobile-plugin/test-contract.mjs`）、`android/**`（生成后工程，剔除 build/.gradle/local.properties）。
- **子代理 4（website）独占**：`website/**`（`index.html`、`style.css`、`app.js`、`404.html`、`assets/`、`data/` 初始 JSON）。
- **子代理 5（models）独占**：`models.js`（仅新增模型分支/方法与导出字段，保持原有模型函数行为不变）。
- **子代理 6（audio-ach）独占**：`audio.js`、`achievements.js`。

---

### Task 0: 工程依赖、版本工具与本地工具链（主代理）

**Files:**
- Create/Modify: `package.json`、`package-lock.json`、`.gitignore`、`version.json`、`version.js`、`scripts/sync-version.mjs`、`scripts/setup-local-android.mjs`、`assets/brand-icon.svg`

- [ ] **Step 1:** 创建 `package.json`：`name: "naiwa-run"`、`private: true`、`version: "1.7.0"`、`main: "desktop/main.cjs"`、`engines.node: ">=24.0.0"`；`dependencies` 只放 `electron-updater@6.8.11`（确保桌面安装包含运行时）；`devDependencies` 固定精确版本 `electron: "45.8.2"`、`electron-builder: "26.18.0"`、`@capacitor/core: "9.2.1"`、`@capacitor/android: "9.2.1"`、`@capacitor/cli: "9.2.1"`、`playwright`（最新稳定版，`npm view playwright version` 查准后写精确版）、`qrcode`（MIT，用于构建期生成静态 SVG 二维码）。配置 `build`（electron-builder）：`appId: "com.naiwa.run"`、`productName: "奶娃快跑"`、`directories.output: "dist-desktop"`、`artifactName: "NaiwaRun-Setup.${ext}"`、`files` 按 spec 6.4 白名单（含所有新根 JS 与 `version.js`、`version.json`、`vendor/**`、`assets/**`，排除 `website/android/tests/docs/screenshots/tools/mobile-dist`）、`win.target: [{ target: "nsis", arch: ["x64"] }]`、`win.icon: "desktop/icon.ico"`、`nsis` 按 spec 6.4（`oneClick:false, perMachine:false, allowToChangeInstallationDirectory:true, createDesktopShortcut:true, shortcutName:"奶娃快跑"`）、`publish: [{ provider: "github", owner: "Chhhhhhhhhhhhhhh", repo: "naiwa-run" }]`。scripts 包含 `test`（`node --test tests/*.test.mjs tests/desktop/*.test.mjs`）、`check:js`、`sync:version`、`build:win`、`cap:sync`、`setup:android-local`。
- [ ] **Step 2:** 更新 `.gitignore` 加入 spec 3 列出的所有构建/密钥/工具临时项（含 `dist-desktop/`、`mobile-dist/`、`dist-artifacts/`、`node_modules/`、`android/local.properties`、`android/.gradle/`、`android/build/`、`android/app/build/`、`*.jks`、`*.keystore`、`keystore.properties`、`.tmp/`）。
- [ ] **Step 3:** 运行 `npm install` 生成 `package-lock.json`（C 盘空间仅 ~20GB，设置 npm cache 到 `E:\npm-cache`：`npm config set cache E:\npm-cache --location=user` 或命令 env `npm_config_cache=E:\npm-cache`；Electron 下载缓存 `electron_config_cache=E:\electron-cache`）。
- [ ] **Step 4:** 实现 `scripts/sync-version.mjs`：支持 `--tag vX.Y.Z` 或从 `package.json.version` 推导，校验 semver `/^\d+\.\d+\.\d+$/`，计算 `versionCode`，原子写 `package.json.version`（保留其他字段与 2 空格缩进）、`version.json`、`version.js`（`window.NAIWA_VERSION`、`window.NAIWA_VERSION_CODE`）；`--check` 模式只校验不一致时报错退出码 1。写 `tests/release-scripts.test.mjs` 中的版本同步测试并跑通。
- [ ] **Step 5:** 编写 `assets/brand-icon.svg`（墨绿圆角方底 + 奶瓶黄色瓶身配速度闪电双翼与小白瓶盖，粗描边，风格醒目），用 Playwright 渲染 SVG 为 512×512 PNG 并用 Pillow（Python 自带/工作区库）生成 `desktop/icon.png` 与多尺寸 `desktop/icon.ico`（16/24/32/48/64/128/256），供主代理给桌面与官网/安卓统一使用（子代理 2/4 若未见到图标先用 SVG 路径，图标文件由主代理写入共享目录，子代理 2 不删它）。
- [ ] **Step 6:** 编写 `scripts/setup-local-android.mjs` 并在后台运行下载便携 JDK 21 到 `E:\naiwa-toolchains\jdk-21`（Adoptium `https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse`，下载 zip 后校验 zip 可解压且包含 `jdk-21*/bin/java.exe` 与 `keytool.exe`，重排为 `E:\naiwa-toolchains\jdk-21\bin\java.exe`）与 Android command-line tools 到 `E:\Android\Sdk\cmdline-tools\latest`（从 `https://developer.android.com/studio` 页面正则提取 `commandlinetools-win-\d+_latest\.zip` 拼 `https://dl.google.com/android/repository/...`，解压把 `cmdline-tools` 目录移成 `cmdline-tools/latest`，用 JDK21 `JAVA_HOME` 跑 `sdkmanager.bat --licenses` 自动 yes 并接受安装 `platform-tools`、`platforms;android-37`、最高可用 `build-tools;37.x`）。后台运行期间主代理继续其他任务，不等它阻塞编码。

### Task 1: `director-core.js` 纯玩法核心（子代理 1）

**Files:** Create `director-core.js`、Test `tests/director-core.test.mjs`

**Interfaces:**
- Produces: spec 第 13.1 节列出的全部常量与纯函数（精确签名与返回字段），挂载 `window.DirectorCore` / `module.exports`。
- Consumes: 无外部依赖（自带 mulberry32 / FNV / 洗牌袋，零 DOM/THREE/localStorage）。

- [ ] **Step 1（先写失败测试）：** 在 `tests/director-core.test.mjs` 用 `node:test` + `assert/strict` + `createRequire` 写覆盖以下内容的测试：
  1. 6 事件调度：`initSchedule(seed)` 连续 50 次 `activateSchedule → completeEvent` 两次运行结果完全一致；不同 seed 序列不同；无相邻同 `lastEventId`；所有窗口 `[start,end)` 与 `getBonusProtectedIntervals` 及 `[2820,3200)` 不相交（重点测 `snapToAllowedWindow(1000)` 结果 `>=1200` 且满足 `overlapsStaticForbidden` 为 false）；`low_gravity`/`neon_rush` 的 `endTrackPos <= 2800`；`shouldTelegraph` 在 `nextStart:null` 时 false；`isBlockedForActivation` 对 `sprint>0`、`chaseActive:true`、`state:'pause'`、`suppressForDraft:true` 全 true；`rescheduleAfterBlock` 把起点推到 `>= distance+60` 的 10m 网格且不会因重复同距离调用连续消耗 rng。
  2. 6 事件 `createEventInstance` + `stepEventInstance`：晶格游标推进不受不同 dt 切片影响（用 30fps dt=1/30 与 144fps dt≈1/144 模拟相同总里程到 360m，收集所有 `trackPos` 非玩家绑定的波次生成动作序列 `spawnParcelWave/spawnHighArc/placeBubblePad` 的 `trackPos` 与车道完全一致——注意按里程游标循环生成后数量与位置必须一致，最后不足晶格的一步跨过后不再产生主体动作）；快递每波 `parcelLanes` 2 个且与 `ironCandidateLanes[0]` 不相交；低重力 1.1s 后 `gravityFactor` 为 0.58、跨 `endTrackPos` 发一次 `bodyCompleted` 且 fade 0.9s 后回基线并发一次 `visualDone`；查岗首题 1.5s、窗 2.4s、题间 1.8s、最多 5 题、洗牌袋连续不超过 2 次同种、答对发 `grantEnergy(12)`/`grantBottles(2)`/`grantCombo(2)`、答错无 `grantBottles`；磁潮第一次 step 即给 `polarity:1, outerBonusLaneX:2.4`，每 2.6s 交替，fade 时 `outerBonusLaneX:null`；霓虹 6 次红包上限且各 5 瓶；泡泡垫 `laneIndex !== openLaneIndex`。
  3. 技能与能量：`energyMaxFor` 100/85/70；`activateSkill` 能量不足/冷却中返回 `ok:false`，成功清零并按 Lv2 返 20、`cooldown:12`、timewarp `activeTimer:5`；`getSkillWorldScale` 0.48 与计时结束归 1。
  4. 祝福与羁绊：`openDraft` 3 卡不重复 ID（羁绊卡与祝福卡 id 不撞）、满级排除、第 4 次史诗保底（构造 `missedEpicDrafts:3` 断言 options 含 epic）；`applyDraftChoice` 升等级与加羁绊且不改原对象；`getActiveFusions` 精确匹配 3 前置；`computeBlessingModifiers` 关键字段断言（二段跳 `1.05/1.35`、增高公式一致性、`comboWindow` 2.6/3.3/4.4（combo_clock Lv2 + roof_king Lv2 = 2.6+1.4+0.4=4.4！注意 spec 4.4 写 combo_clock Lv2 单独 4.0，叠 roof_king Lv2 额外 +0.4 得 4.4 是线性叠加正确结果，测试按公式算 4.4）、`slideDuration` 0.75/0.95/1.10、`wardMax/wardInterval`）。
  5. 每日任务：同 `dateKey` 可复现、最多 1 个 `directorOnly`、跨日重置、`recordDailyMetric` 达成后 `newlyCompleted` 只返回一次（幂等）、directorOnly 任务在 `mode='classic'` 时不涨进度。
- [ ] **Step 2:** 运行 `node --test tests/director-core.test.mjs` 确认全部因模块缺失失败（FAIL）。
- [ ] **Step 3:** 按 spec 第 13.1 节与第 4.2/4.3/4.4/4.6 节数值实现 `director-core.js`（IIFE 零顶层泄漏）。所有随机抽取使用实例 `rng` uint32 的 mulberry32 游标，不调用 `Math.random`。不修改输入对象（用对象展开与数组拷贝）。
- [ ] **Step 4:** 运行 `node --check director-core.js && node --test tests/director-core.test.mjs`，全绿。
- [ ] **Step 5:** 向主代理汇报接口清单与测试结果（不执行 git）。

### Task 2: `track-safety.js` 可达性 BFS（子代理 1）

**Files:** Create `track-safety.js`、Test `tests/track-safety.test.mjs`

**Interfaces:**
- Produces: `window.TrackSafety` / `module.exports`：`hasGroundPath(opts)`、`filterSolidPlan(opts)`、`rectsOverlap(a,b)`（精确按 spec 5.3 与 13.2）。

- [ ] **Step 1（先写失败测试）：** `tests/track-safety.test.mjs` 断言：
  1. `rectsOverlap` 半开区间边界（贴边相接 false、重叠 true）。
  2. 从 `fromPx=0` 出发、前方 30m 一堵横向覆盖三道的实心墙（`wx:-1.3,0,1.3` 同 `trackPos=distance+30` 使 `|s.wx-px|<1.28` 覆盖 `[-2.58,2.58]` 全路宽）→ `hasGroundPath` false；同位置只封 `wx:-1.3,0` 留右道且起点在右道（`fromPx:2.4`）→ true。
  3. `moveSpeed` 迎面动态 `solids` 横扫封死用例返回 false，静态正例 true。
  4. 单调性属性测试 5000 组随机 `solids`（seeded PRNG 生成）：`!hasGroundPath(S)` 蕴含 `!hasGroundPath(S∪{extra})`。
  5. `filterSolidPlan`：落在 `protectedRects` 与 `existingSolidRects` 的候选被拒；与已接受候选同道间距 `<12m` 或相邻重叠 `<7m` 的被拒；返回数组保持输入顺序与引用且结果 `hasGroundPath` 为 true；当前 `openLane` 全窗口保护矩形覆盖时该道 0 铁箱通过。跑 10,000 随机候选集属性测试，1000 次调用总耗时 `< 3000ms`（CI 留裕量）。
- [ ] **Step 2:** 跑 `node --test tests/track-safety.test.mjs` 确认 FAIL。
- [ ] **Step 3:** 实现 `track-safety.js`（时间分层 BFS、`dt=0.05`、`steps=min(300,ceil(horizon/(max(speed,6)*0.05)))`、横向 `px += (targetX-px)*(1-exp(-11*dt))`、桶键 `${laneIdx}:${Math.round(px*8)}`、单层上限 300）。注意测试第 2 条若起点已在开放道必须返回 true，实现时先检查 t=0 是否碰撞再逐层扩展。
- [ ] **Step 4:** `node --check track-safety.js && node --test tests/track-safety.test.mjs` 全绿。
- [ ] **Step 5:** 汇报主代理（不执行 git）。

### Task 3: `save-system.js` 存档备份与导入导出（子代理 1）

**Files:** Create `save-system.js`、Test `tests/save.test.mjs`

**Interfaces:**
- Produces: `window.NaiwaSaveSys` / `module.exports`（含 `createSaveSystem(storage, hooks)` 与 spec 13.3 全部单例方法；Node require 时导出 `createSaveSystem` 及顶层纯方法，不自动碰 localStorage）。

- [ ] **Step 1（先写失败测试）：** 内存 `MapStorage`（实现 `getItem/setItem/removeItem/key/length`）+ `createSaveSystem` 测：
  1. 中文/emoji/嵌套 JSON 字符串往返 `exportCode → decodeAndValidate` 无损；篡改码任意字符或校验位返回 `ok:false` 且 storage 完全未变。
  2. 拒绝 `javascript:`/非 `NW2.` 前缀、>768KB、>200 键、非法键名（`__proto__`/`other-key`/`naiwa-backup-latest`）、`naiwa-shop-v1` 值为非 object JSON（如 `"123"` 或 `"null"`）；确认导出 entries 不包含 `naiwa-import-undo`/`naiwa-backup-*`/`naiwa-quarantine*`（防备份套娃）。
  3. `importText` 成功后写入新 entries 并删除多余旧受管键，保留 `naiwa-backup-latest` 不被误删，`canUndoImport()` true，`undoLastImport()` 完整恢复覆盖前快照。
  4. 模拟 `setItem` 第 N 次抛 `QuotaExceededError`：导入返回 `{ ok:false }` 且原 storage 数据完整回滚。
  5. 备份轮转：`createBackupNow` 两次后 `latest`/`prev` 各有值；核心键损坏时 `bootstrapHealth()` 从合法 `latest` 恢复并 `consumeNotice()` 首次返回非空文案第二次返回 null；坏备份不覆盖原键；二次调用 `bootstrapHealth` 幂等。
- [ ] **Step 2:** 跑 `node --test tests/save.test.mjs` 确认 FAIL。
- [ ] **Step 3:** 实现 `save-system.js`（浏览器单例包一层安全 localStorage adapter 并在文件末尾仅在浏览器环境执行一次 `bootstrapHealth()`；Node `module.exports` 同时含单例纯函数与 `createSaveSystem`，测试统一用 `createSaveSystem` 隔离）。
- [ ] **Step 4:** `node --check save-system.js && node --test tests/save.test.mjs` 全绿。
- [ ] **Step 5:** 汇报主代理（不执行 git）。

### Task 4: 桌面自动更新纯状态机（子代理 2）

**Files:** Create `desktop/updater-core.cjs`、Test `tests/desktop/updater.test.mjs`

**Interfaces:**
- Produces: `createUpdaterController({ autoUpdater, currentVersion, isPackaged, sendToRenderer, loadSettings, saveSettings })` → `{ getSnapshot, checkNow, downloadUpdate, setAutoDownload, quitAndInstall, startScheduler, stopScheduler }`，`UpdateSnapshot` 字段按 spec 13.5。模块导出也兼容纯函数测试。

- [ ] **Step 1（先写失败测试）：** 用 `EventEmitter` 伪造 `autoUpdater`（`on/removeListener/checkForUpdates/downloadUpdate/quitAndInstall` 记录调用次数）测试：
  1. `checking → update-available → download-progress → update-downloaded` 推送状态依次为 `checking/available/downloading/downloaded`，`percent` 取 `info.percent` 或计算 `transferred/total` 保留整数，`latestVersion` 取 `info.version`。
  2. `autoDownload=true` 时收到 available 不重复手动调 `downloadUpdate()`（electron-updater 自动下）；`autoDownload=false` 时切到手动下载，收到 available 后必须调用方显式 `downloadUpdate()` 才调 `autoUpdater.downloadUpdate()`（`startScheduler` 内可通过 autoUpdater 事件设置不重复调用）。
  3. `error` 事件或 Promise reject 进入 `state:'error'`，message 含 `404`/`latest.yml` 时映射为 spec 6.3 的中文友好提示；后续 `checkNow` 能恢复成功（不卡死锁）。
  4. `quitAndInstall` 只有 `state==='downloaded'` 才真正调用 `autoUpdater.quitAndInstall(false, true)` 并防重复调用（第二次返回 `{ started:false }` 或 `{ started:true }` 但底层只调 1 次——固定契约：仅首次返回 `{ started:true }`，后续返回 `{ started:false }`）；状态非 downloaded 时返回 `{ started:false }` 不调用。
  5. `setAutoDownload(false/true)` 修改 `autoUpdater.autoDownload` 并持久化（调用注入的 `saveSettings`）。
- [ ] **Step 2:** 运行 `node --test tests/desktop/updater.test.mjs` 确认 FAIL。
- [ ] **Step 3:** 实现 `desktop/updater-core.cjs`（CommonJS，可完全不 require electron，所有副作用通过注入 autoUpdater 与回调完成；`autoDownload` 初始读取 `loadSettings().autoUpdate ?? true`；`autoInstallOnAppQuit = true`；定时器用注入或全局 setInterval 并 `unref()` 防阻碍退出，`stopScheduler` 清理 timer 与解绑 autoUpdater 事件）。
- [ ] **Step 4:** `node --check desktop/updater-core.cjs && node --test tests/desktop/updater.test.mjs` 全绿。
- [ ] **Step 5:** 汇报主代理（不执行 git）。

### Task 5: Electron 本地安全服务器、窗口、preload 与冒烟自检（子代理 2）

**Files:** Create `desktop/http-server.cjs`（可选但推荐拆出便于测试）、`desktop/main.cjs`、`desktop/preload.cjs`、Test `tests/desktop/http-server.test.mjs`；图标若主代理已放 `desktop/icon.*` 保留不要覆盖删除。

**Interfaces:**
- Consumes: Task 4 的 `createUpdaterController`（主代理会在根 `package.json` 配好 `electron-updater`；`main.cjs` require `electron-updater` 时用 `const { autoUpdater } = require('electron-updater')`，测试本模块的纯 http-server 不需要 electron）。
- Produces:
  - `window.NaiwaDesktop` 严格按 spec 13.5 的 10 个成员；
  - 本地 HTTP 服务 `startStaticServer({ rootDir })` → `Promise<{ origin, port, close() }>`；
  - `NAIWA_SMOKE_OUT` 主进程自检行为按 spec 6.7 Task 计划（对应 spec 6.7 build-windows 描述）。

- [ ] **Step 1（先写失败测试）：** `tests/desktop/http-server.test.mjs` 创建临时目录放假 `index.html`、`test.js`、`data.glb`、隐藏文件与目录外秘密文件测试：
  1. 服务只监听 `127.0.0.1`（`server.address().address === '127.0.0.1'`），`/` 返回 index.html、`/data.glb` Content-Type 为 `model/gltf-binary`。
  2. 正确响应 Range 请求（`Range: bytes=0-3` → 206、`Content-Range: bytes 0-3/<size>` 且 body 恰 4 字节；超界 Range → 416）。
  3. 拒绝目录穿越（`/%2e%2e/package.json`、`/../`）、反斜杠变体、点开头的隐藏文件（返回 403 或 404 且不泄露内容）；拒绝错误 `Host` 头（如 `Host: evil.com` → 403 防 DNS rebinding）；非 GET/HEAD 方法返回 405；不存在文件 404。
- [ ] **Step 2:** 跑 `node --test tests/desktop/http-server.test.mjs` 确认 FAIL。
- [ ] **Step 3:** 实现 `desktop/http-server.cjs`、`preload.cjs`、`main.cjs`：
  - `http-server.cjs`：无外部依赖 Node `http/fs/path`，白名单扩展名（`.html .js .css .json .glb .mp3 .wav .webp .png .jpg .jpeg .svg .ico .woff2`），`decodeURIComponent` try/catch 防畸形 URI，路径 resolve 后校验在 rootDir 内且任何段不以 `.` 开头（除根目录本身），`index.html`/`version.json` 设 `Cache-Control: no-store`，支持单段 bytes Range。
  - `preload.cjs`：按 spec 13.5 `contextBridge.exposeInMainWorld('NaiwaDesktop', ...)`，`onUpdateEvent` 返回解绑函数。
  - `main.cjs`：单实例锁（`requestSingleInstanceLock`，second-instance 聚焦还原已有窗口）、`app.whenReady` 启动本地 HTTP（rootDir = `app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..')`；electron-builder asar 内文件通过 fs 可读且支持 Range/ stat 大小）、`Menu.setApplicationMenu(null)`、`BrowserWindow` 尺寸默认 `1280×800`、min `360×600`、背景 `#173632`、`autoHideMenuBar:true`、`icon` 指向 icon 文件、`webPreferences` 严格 `{ preload, contextIsolation:true, nodeIntegration:false, sandbox:true, webSecurity:true, allowRunningInsecureContent:false }`。
  - 导航拦截：`will-navigate` 非本地 origin 一律 `preventDefault` 并对白名单 URL 转 `shell.openExternal`；`setWindowOpenHandler` 一律 `{ action:'deny' }` 并对白名单 URL `shell.openExternal`；`webContents` 校验所有 IPC `event.sender === mainWindow.webContents` 且 `event.senderFrame` origin 为本地 origin（sandbox 渲染下 senderFrame 可能 URL 判断用 `event.sender.getURL()` origin 校验最稳）。
  - IPC handlers：`naiwa:info`、`naiwa:update:get-state/check/download/quit-and-install/set-auto-download`、`naiwa:save-text-file`（`dialog.showSaveDialog` 默认 `.txt`、`text.length <= 2MB` 写 utf8，取消返回 `{ saved:false }`）、`naiwa:open-external`（白名单域：`https://github.com/Chhhhhhhhhhhhhhh/naiwa-run` 开头或 `https://waitaoxiao985.github.io/naiwa-run-official` 开头，否则 `{ opened:false }`）。
  - 更新调度：窗口 `did-finish-load` 后 6s 首次 `checkNow()`（未打包开发模式 `!app.isPackaged` 默认跳过自动检查避免 electron-updater 开发报错，仅手动或 `NAIWA_FORCE_UPDATE=1` 时查）、每 15 分钟、focus 间隔 >5min 触发；更新状态经 `sendToRenderer` 推送 `naiwa:update:event`。退出前调渲染层 flush（可 `before-quit` 执行 `webContents.executeJavaScript('window.ShopSys?.flushSave?.();window.AchievementSys?.flushSave?.()').catch(()=>{})`）。
  - `NAIWA_SMOKE_OUT` 自检按 spec（设 60s 内部超时 + JSON 写盘 + 截图 `.png` + `app.exit`）。注意 smoke 模式加 `--disable-gpu-sandbox` 不必要，CI windows-latest 有 GPU/软件渲染 Chromium SwiftShader，正常启动即可；若 headless runner 无显示会话，windows-latest GitHub runner 有交互桌面会话可启动 GUI Electron。
- [ ] **Step 4:** `node --check` 三个文件 + `node --test tests/desktop/*.test.mjs` 全绿。
- [ ] **Step 5:** 汇报主代理（不执行 git）。

### Task 6: 安卓原生插件 `NaiwaNative` 与补丁生成器（子代理 3）

**Files:** Create `mobile-plugin/java/NaiwaNativePlugin.java`、`mobile-plugin/sync-android-patches.mjs`、`mobile-plugin/file_paths.xml`、`mobile-plugin/test-contract.mjs`（纯 Node 断言脚本，不依赖 Android SDK）、`capacitor.config.json`

**Interfaces:**
- Produces: `NaiwaNativePlugin` Java 类（`@CapacitorPlugin(name = "NaiwaNative")`，包名 `com.naiwa.run`），7 个方法（`getAppInfo, vibrate, downloadAndInstall, cancelDownload, retryInstall, saveExportText, openInBrowser`）+ `handleOnResume`，事件名唯一 `"updateState"` 与状态枚举按 spec 6.5。
- `sync-android-patches.mjs` 导出 `applyAndroidPatches({ repoRoot, androidDir, versionCode, versionName, testVersionCodeOffset = 0 })`（同步/写后由主代理 `scripts/sync-mobile.mjs` 调用），幂等完成：复制 Java 插件到 `android/app/src/main/java/com/naiwa/run/NaiwaNativePlugin.java`、改 `MainActivity.java`（包名改 `com.naiwa.run`，在 `super.onCreate` 前 `registerPlugin(NaiwaNativePlugin.class)`——先检查 Capacitor 9 模板 MainActivity 实际写法是 `onCreate` 里 super 前注册还是类级 `@CapacitorPlugin` 列表，确保编译通过且不重复注册；把模板包目录 `com/getcapacitor/naiwa` 或生成时 appId 对应的目录统一规整为 `com/naiwa/run`）、`AndroidManifest.xml` 权限与 `FileProvider` 声明、`res/xml/file_paths.xml`、签名 config + versionCode/versionName 读取根 `version.json` + `testVersionCodeOffset`、`minifyEnabled false` + proguard keep、`strings.xml` `app_name` 与 `title_activity_main` 为 `奶娃快跑`、`variables.gradle` compileSdk/targetSdk 37、minSdk 26、启动背景色 `#173632` 与启动图/图标资源替换（读取主代理生成的 `desktop/icon.png` 用 Java/Python 或 Node 脚本缩放生成各 mipmap/drawable 尺寸，Node 无图像库时可调用 `python` Pillow 一行脚本生成 mipmap png 与 splash png，CI Ubuntu 自带 Python3 与 Pillow？CI runner 可能没预装 Pillow——用 `pip install pillow` 在 CI 步骤先装，或纯 Node 写 PNG：用 Playwright 渲染 canvas 导出各尺寸 PNG 最稳但安卓 job 已有 Playwright Chromium！采用 Node 脚本 `scripts/generate-android-icons.mjs` 用 Playwright 加载本地 HTML canvas 画图标批量导出 PNG 写 `mobile-plugin` 补丁函数调用，零 Python 依赖，跨平台 100% 一致）。所以图标生成函数也放 `mobile-plugin/generate-icons.mjs`，接收 `sourcePngPath`（`desktop/icon.png` 二进制直接缩放的 PNG 编码用纯 JS zlib 手写 decoder 太重——改用 Playwright `page.evaluate` 里 `createImageBitmap`/`Image` + canvas.toDataURL 返回 PNG base64 数组，在 Node 写文件，跨平台可靠）。

- [ ] **Step 1（先写失败测试）：** `mobile-plugin/test-contract.mjs` 用 Node `assert` 读取 Java 源文本与补丁脚本在临时 fake `android/` 目录跑两遍的结果断言：
  1. 注解 `@CapacitorPlugin(name = "NaiwaNative")` 存在；7 个 `@PluginMethod` 方法名精确齐全；包含字符串 `"updateState"` 且不包含 `"updateProgress"`；包含 `handleOnResume`、`MessageDigest.isEqual`、`canRequestPackageInstalls`、`GET_SIGNING_CERTIFICATES`（或 `GET_SIGNATURES` 兼容分支）、`FileProvider.getUriForFile`、`REQUEST_INSTALL_PACKAGES`（Manifest 补丁后断言）。
  2. 补丁脚本在 fake 最小模板文件上连续运行两次输出字节完全一致（幂等）；Manifest 中 `REQUEST_INSTALL_PACKAGES` 与 `fileprovider` authority 各只出现一次；`MainActivity` 中 `registerPlugin` 只出现一次；versionCode 等于输入值。
- [ ] **Step 2:** 运行 `node mobile-plugin/test-contract.mjs` 确认失败（文件未建）。
- [ ] **Step 3:** 实现 `capacitor.config.json`（`appId:"com.naiwa.run"`, `appName:"奶娃快跑"`, `webDir:"mobile-dist"`, `backgroundColor:"#173632"`, `server:{ androidScheme:"https" }`）和 Java 插件：
  - 严格按 spec 6.5 7 个方法的 resolve/事件契约写（注意 Java `call.resolve` 必须从 worker 线程也可调用——Capacitor `PluginCall.resolve` 线程安全，保险起见用 `bridge.getActivity().runOnUiThread` 或 Capacitor `Plugin` 自带 `call.resolve` 直接在 worker 调用官方支持；事件 `notifyListeners("updateState", data, true)` 第三参 retain 或不 retain 均可，UI 常驻监听）。
  - 跳转重定向白名单 host 与 HTTPS 强制、`size`/sha256/`PackageInfo` 版本与签名集合 SHA-256 比对（签名集合用 `TreeSet<String>` 比较签名证书 SHA-256 hex 集合相等；API>=28 用 `GET_SIGNING_CERTIFICATES` + `getApkContentsSigners()` / `signingInfo.getApkContentsSigners()`；API 26–27 fallback `GET_SIGNATURES`）。证书 SHA-256 对签名 APK 本身同时兼容 v1/v2/v3 签名：`PackageManager.GET_SIGNING_CERTIFICATES` 解析 APK archive 的证书与运行时包证书来源一致。
  - 线程与生命周期安全：Java 单例 `ExecutorService` 单线程池 + `AtomicBoolean downloading` + `volatile boolean cancelRequested` + `volatile HttpsURLConnection activeConnection`；Activity `onDestroy`（插件 `handleOnDestroy`）不杀应用级任务但断开或保留？用户杀 App 时进程自然结束，任务断开 `.part` 留在私有目录下次重下清理即可；在 `cancelDownload` 和出错路径关闭流/连接并删 `.part`。
- [ ] **Step 4:** 实现 `sync-android-patches.mjs` 与 `generate-icons.mjs` 并跑 `node mobile-plugin/test-contract.mjs` 全绿；`node --check mobile-plugin/*.mjs` 通过。
- [ ] **Step 5:** 汇报主代理 Java 与补丁接口及测试结果（不执行 git）。

### Task 7: 生成 `android/` 工程并本地验证同步补丁（子代理 3，依赖 Task 0 npm install 完成）

**Files:** Create/Modify `android/**`（不含 `mobile-plugin` 外其他根文件）

**Interfaces:**
- Consumes: Task 0 已 `npm install`（若 `node_modules/@capacitor/cli` 还没就位先等主代理消息，先完成 Task 6）；Task 6 `sync-android-patches.mjs`；主代理后续会提供 `scripts/sync-mobile.mjs`（主代理负责写），本子代理负责生成干净的初始 `android/` 并用补丁脚本验证可编译结构。

- [ ] **Step 1:** 确认 `node_modules/@capacitor/cli` 可用后运行 `npx cap add android`（此时 `mobile-dist` 可能不存在，先 `New-Item -ItemType Directory mobile-dist` 并复制根 `index.html` 占位让 cap add 成功，生成后由同步脚本刷新）。
- [ ] **Step 2:** 运行 Task 6 的 `applyAndroidPatches` 应用到真实 `android/`，清理不应入库的 `android/.gradle`、`android/build`、`android/app/build`、`android/local.properties`、`android/.idea`。
- [ ] **Step 3:** 静态验证 `android/app/build.gradle` 的 Groovy 括号配对、引用根 `version.json` 路径正确（`android/app/build.gradle` 中 `file('../../version.json')` 相对模块 projectDir 即 `repo/android/app/../../version.json` = `repo/version.json` 正确！在 `build.gradle` 里 `file()` 相对于该 build.gradle 所在项目目录解析，务必确认；可用 `rootProject.projectDir` 上级更稳：`new File(rootProject.projectDir.parentFile, 'version.json')` 或直接 `file("$rootDir/../version.json")`——**定死写法**：在 `android/settings.gradle` 或 app `build.gradle` 用 `def versionPropsFile = new File(rootDir.parentFile, 'version.json')`（`rootDir` 在 Gradle 中是 settings 根目录 `repo/android`，`rootDir.parentFile` = `repo`，拼 `version.json` 绝对可靠！统一用 `new File(rootDir.parentFile, "version.json")`），让 Task 6 测试也断言这个表达式）。
- [ ] **Step 4:** 若主代理后台 `setup-local-android.mjs` 已装好 `E:\Android\Sdk` 与 JDK21（向主代理询问状态），在本地用 JDK21 + 正式 keystore（若主代理已生成）或临时测试 keystore 跑一次 `assembleDebug` 与 `assembleRelease` 编译验证 Java 插件和 Gradle 无语法/依赖错误；若 SDK 尚未就绪或下载未完，明确汇报未跑编译，由主代理在环境就绪后或 CI 编译验证（不谎报）。把编译验证结果与所用 JDK/SDK 路径汇报主代理。
- [ ] **Step 5:** 汇报 `android/` 新增目录体积与排除项检查（确认无 `local.properties` 写死本机路径提交风险——若 `.gitignore` 已排除即可保留本机编译用 local.properties 文件在工作区而不入库，但优先删除并在构建脚本每次写临时 `sdk.dir`）。

### Task 8: 官网静态站（子代理 4）

**Files:** Create `website/index.html`、`website/style.css`、`website/app.js`、`website/404.html`、`website/data/update.json`、`website/data/releases.json`、`website/data/site-meta.json`、`website/assets/`（放 SVG 图标、装饰 SVG、二维码占位 SVG 文件；截图 webp 文件由主代理在 Task 13 生成并复制到 `website/assets/shots/`）。本任务测试脚本不要写到 `tests/browser/`（主代理独占），写到 `website/tests/site-smoke.mjs`。

**Interfaces:**
- Consumes: 双静态 manifest URL（spec 6.2）、`releases.json` raw 地址（`https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/releases.json?_=...`）与本地 `./data/releases.json` 兜底；二维码文件路径 `./assets/qr-site.svg`（主代理 Task 13 会用 `qrcode` 生成真实 SVG 覆盖同名文件，子代理先放同样合法 SVG 占位）。
- Produces: 符合 spec 第 7 节全部内容与视觉要求的独立官网源；所有本地引用 `./style.css`、`./app.js`、`./assets/...`、`./data/...`；无 JS `<a>` 下载 href 指向 `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases`。

- [ ] **Step 1:** 先写 `website/tests/site-smoke.mjs`（Node 内置 fetch + 启动一个简单 Node 静态 HTTP 服务或直接校验 HTML 结构，无 JS DOM 依赖）：断言 HTML 含全部锚点 id（`download`、`features`、`updates`、`faq`）、canonical 与 og 标签正确指向 `https://waitaoxiao985.github.io/naiwa-run-official/`、所有 `<link>/<script>/<img src>` 本地引用为 `./` 开头且文件在 `website/` 内真实存在（对主代理稍后补的 `shots/*.webp` 先允许列表 `data-deferred` 或先放同名占位 SVG/图片——**最简单**：`website/assets/shots/` 下先放 6 张用 Python Pillow 或 SVG 转出的轻量占位 `.webp`，主代理实测后覆盖同名 `.webp` 文件即可，HTML 引用文件名固定：`director-hero.webp`、`event-parcel.webp`、`event-lowgrav.webp`、`event-quiz.webp`、`draft-cards.webp`、`ghost-race.webp`），静态下载 href 为 `/releases` URL，远端文本渲染函数不用 `innerHTML`（代码文本检查 `app.js` 不含 `.innerHTML =`）。
- [ ] **Step 2:** 运行 `node website/tests/site-smoke.mjs` 确认 FAIL。
- [ ] **Step 3:** 实现 `website/` 全套（视觉按 spec 7「放学黑板报 × 夜光跑道」，配色 `#173632 / #FFF4D8 / #FFCF3F / #FF6B4A / #5EC8F2`、粉笔手绘线条 SVG、里程牌分节 `0m / 420m / 800m / ∞`、Bento 玩法卡、截图场记板切换、更新工作原理三列、`<details>` FAQ）。`app.js` 功能：
  - UA 智能高亮推荐系统下载卡（Windows / Android），不隐藏另一平台下载入口；
  - 并发拉取双通道 `update.json`（带 `_=<分钟桶>`，`AbortController` 6s 超时），校验 schema/tag/URL/sha256（与 spec 6.2 同规则精简内联实现），择优显示版本、文件大小 MB、SHA-256 前 16 位与点击复制完整哈希、更新日期，把按钮 href 升级为 `manifest.windows.url` / `manifest.android.url`（精确带 tag 地址），失败时保留静态状态与 `/releases` 按钮不报错；
  - 并发拉 `releases.json`（raw `release-meta` 与 `./data/releases.json`），合并去重取前 8 条用 `textContent` / DOM 创建 `<article>` 渲染更新日志（含 tag、日期、标题、前 6 行亮点纯文本），90s 定时刷新仅在 `!document.hidden` 时执行；
  - 截图场记板标签切换（点击与键盘左右方向键切换，更新 `img.src`、`alt`、图注与 aria-pressed）、复制哈希按钮（`navigator.clipboard` 带降级）、移动端菜单开关（aria-expanded）、`prefers-reduced-motion` 尊重；全程零外部 JS 依赖、字体失败有回退。
  - `data/update.json` 放一份合法的 v1.7.0 预置样例（含精确占位 sha256 全 64 位 hex 格式合法、URL 指向 `.../releases/download/v1.7.0/NaiwaRun-Setup.exe`，主代理会在真实构建后通过 CI/同步脚本覆盖为真实哈希；页面无网络时用内置已知版本文案显示，不误称哈希已核验——预置本地 `data/update.json` 标 `sample:true` 字段允许存在，主代理 CI 同步会覆盖成正式无 sample 文件）。
- [ ] **Step 4:** 用 Playwright 在本地 HTTP 服务下实测 `http://127.0.0.1:<port>/`（子路径部署场景也测一次：挂到 `/naiwa-run-official/` 路径下确认所有相对路径 200）在 360×740、390×844、768×1024、1280×800 四种宽度 `document.documentElement.scrollWidth <= innerWidth` 无横向溢出、截图交互/锚点/FAQ 展开正常、无 `pageerror`，并把桌面与手机截图存到 `website/tests/` 临时目录（测完删除大截图避免提交冗余，汇报结果）。跑通 `node website/tests/site-smoke.mjs`。
- [ ] **Step 5:** 汇报主代理（不执行 git）。

### Task 9: 新模型扩展（子代理 5）

**Files:** Modify `models.js`（只新增 `parcel`、`ironbox` 模型分支、缓存材质与 `bouncePad()` 方法及导出，不改变已有模型签名/外观）。

**Interfaces:**
- Produces:
  - `Models.obstacle('parcel')`：软纸箱 `THREE.Group`（棕色纸箱体高约 0.68m、顶部/侧面亮橙胶带、正面标签 Sprite `📦 快递` 或小字 `快递`，带接触阴影，模型总高含标签不超过 `0.92m`），材质使用与 `models.js` 其他障碍相同的 toon/bend 材质工厂（读 `models.js` 里的 `T(...)`/`L(...)`/`applyWorldBend` 与 `obstaclePart` 缓存机制，确保跟随 `Models.setWorldBend` 弯曲且支持池复用）。
  - `Models.obstacle('ironbox')`：深色金属箱（顶高约 0.86m）+ 黄黑警示斜纹共享 CanvasTexture（懒加载缓存一份）+ 红色描边标签 Sprite `到付`（总视觉高 ≤1.1m），同样走共享缓存与 bend 材质。
  - `Models.bouncePad()` → `THREE.Group`（青蓝半透明泡泡半球/圆顶 + 发光环底座，整体高度 <0.45m、直径约 1.5m，共享 geometry/material，`userData.sharedAsset` 按 models.js 约定标记防止池清理误 dispose，可加 `userData.pulseRing` 引用供主代理做轻微呼吸缩放）。
  - 在 `models.js` 内部 `obstacleShadowSpec` 加入 `parcel` 与 `ironbox` 阴影尺寸；若 `obstacle()` 对未知类型的 switch/fallback 末尾有默认分支，确保 `parcel` 与 `ironbox` 在 fallback 之前显式返回；return 导出对象里加入 `bouncePad`。
- 注意 `acquire/release` 缓存键在 `game.js` 由主代理接入（`addObs('parcel',...)` 等会自动调 `Models.obstacle('parcel')`，主代理负责预热池注册），子代理 5 只管 `models.js`。

- [ ] **Step 1:** 先写 `tests` 不越界——测试文件归主代理，本子代理写一个临时内存/HTTP Playwright 检查脚本放 `D:\奶蛙快跑\.tmp\models-check.mjs`（`.tmp/` 被 gitignore，测完保留供主代理复跑或删除）：用本地 HTTP 服务起根目录，Playwright 打开 `http://127.0.0.1:<port>/?test=1` 只等 `window.Models` 与 THREE 就绪，执行 `page.evaluate` 实例化 `Models.obstacle('parcel')`、`Models.obstacle('ironbox')`、`Models.bouncePad()`，断言三者都是 `THREE.Group` 且子 mesh 数 >0、boundingBox 高度分别在合理区间（parcel `<0.95`、ironbox `<1.2`、bouncePad `<0.6`），连续实例化 4 次无异常且共享 geometry 数没有线性失控增长。
- [ ] **Step 2:** 先运行该脚本确认 `Models.obstacle('parcel')` 当前不符合预期（FAIL）。
- [ ] **Step 3:** 修改 `models.js` 实现上述模型；`node --check models.js` 通过；重跑 `.tmp/models-check.mjs` PASS。
- [ ] **Step 4:** 汇报主代理（不执行 git）。

### Task 10: 音效语音映射与 60 成就扩展（子代理 6）

**Files:** Modify `audio.js`、`achievements.js`

**Interfaces:**
- Produces（主代理按此调用，名字一个不能变）：
  - `audio.js` 在 `AudioSys` 返回对象新增方法（全部无异常容错、未 init 或静音时安静返回）：`parcelPop()`、`ironClang()`、`boing()`、`shockwave()`、`setTimeWarp(on)`（布尔，开启时对 BGM 挂低通滤波约 900Hz + 降低 BGM playbackRate 到 0.82（若当前 BGM 用 WebAudio oscillator 调度无 playbackRate 则只挂 BiquadFilter 低通，不要破坏原合成调度！读 `audio.js` BGM 实现确认结构后选安全接法：在 BGM master gain 前串一个低通 BiquadFilterNode，关闭时 bypass 回直通）、并播放一声低频下扫音）、`guardian()`、`quizPrompt()`、`quizGood()`、`quizBad()`、`draftOpen()`、`cardPick()`、`evolve()`、`ghostPass()`、`boing` 之外的所有合成音效复用内部已有 `tone`/`chime`/`noise` 合成原语不泄漏 AudioNode。
  - `audio.js` `VOICE_FILES` 新增 11 个精确键与路径（`TEXT_TO_VOICE` 也加对应中文台词映射，调用 `AudioSys.say('ev_parcel', cooldown)` 或 `AudioSys.say('快递爆仓，纸箱随便撞！')` 都能播同一条）：
    - `ev_parcel` → `assets/voice/ev_parcel.mp3` / 台词 `快递爆仓，纸箱随便撞！`
    - `ev_lowgrav` → `assets/voice/ev_lowgrav.mp3` / `晚风低重力，起飞！`
    - `ev_quiz` → `assets/voice/ev_quiz.mp3` / `豆包老师突击查岗！`
    - `ev_magnet` → `assets/voice/ev_magnet.mp3` / `磁场潮汐，去外道吸奶！`
    - `ev_neon` → `assets/voice/ev_neon.mp3` / `放学霓虹冲刺！`
    - `ev_bubble` → `assets/voice/ev_bubble.mp3` / `踩泡泡，弹上天！`
    - `skill_shock` → `assets/voice/skill_shock.mp3` / `显眼包，清场！`
    - `skill_time` → `assets/voice/skill_time.mp3` / `都给我慢下来！`
    - `skill_guard` → `assets/voice/skill_guard.mp3` / `奶霸护体！`
    - `dir_evolve` → `assets/voice/dir_evolve.mp3` / `神仙羁绊，觉醒！`
    - `ghost_pass` → `assets/voice/ghost_pass.mp3` / `超越自己，遥遥领先！`
    注意：`audio.js` 第 104 行附近预加载所有 VOICE_FILES 若用 fetch 预下载，新 MP3 文件由主代理在 Task 13 生成，若生成失败主代理会放静音/合成回退 MP3 保证 URL 永远 200（**主代理承诺保证这 11 个 mp3 文件存在且为有效音频，子代理只需正确配置加载**；同时让加载失败 catch 静默，不抛未处理 rejection）。先读 `audio.js` 95–130 行确认预加载逻辑是否逐个 `<audio>` 元素，若是保持原机制即可。
  - `achievements.js`：
    - 严格按 spec 4.7 节表格新增 **10 项成就**（ID 精确：`dir_first, dir_parcel_40, dir_quiz_streak, dir_draft_5, dir_skill_5, dir_ghost_pass, dir_evolve, dir_overdrive_events, dir_all_six, dir_combo_evolve`），`cat` 与 `tier` 严格按 spec 4.7 修正后的规定（`dir_all_six` 为 `cat:'secret', tier:'legend'`，`dir_combo_evolve` 为 `cat:'secret', tier:'secret', secret:true, hint`，其余 8 项按表），每个带齐 `icon,name,condText,summary,detail,teacherNote,goal,unit,progress` 热梗文案，`progress` 从对应新增数值 stats 字段读取（`dir_all_six` 用 popcount）。
    - `defaultStats()` 新增 spec 指定的 **10 个数值键全 0**（`dirEventsCompleted, bestRunParcels, bestQuizStreak, bestRunDrafts, bestRunSkills, ghostPasses, evolutionsActivated, bestOverdriveEvents, directorEventMask, bestEvolutionCount`），不加数组字段，老 `loadState()` 数值合并自动兼容。
    - `freshRun()` 增加 `dirParcels:0, dirDrafts:0, dirSkills:0, dirOverdriveEvents:0, quizStreak:0`。
    - `record(event, payload)` 新增 `case 'director':`（开头 `if (!run.active) return;`），按 `payload.kind` 处理：
      - `eventComplete`：`s.dirEventsCompleted++`；若 `EVENT_BITS[payload.eventId]` 存在则 `s.directorEventMask |= bit`；若 `Number(payload.startTrackPos) >= 3000` 则 `run.dirOverdriveEvents++` 并 `s.bestOverdriveEvents = Math.max(s.bestOverdriveEvents, run.dirOverdriveEvents)`；检查 `dir_first`、`dir_overdrive_events`、`dir_all_six`（mask===63）；`scheduleSave()`。
      - `parcelSmash`：`run.dirParcels++`，更新 `s.bestRunParcels`，>=40 解锁 `dir_parcel_40`。
      - `quizResult`：`payload.correct` true 时 `run.quizStreak++`、`s.bestQuizStreak = max(...)`，>=5 解锁 `dir_quiz_streak`；false 时 `run.quizStreak = 0`。
      - `draftPick`：`run.dirDrafts++`，更新 `s.bestRunDrafts`，>=5 解锁 `dir_draft_5`。
      - `skillUse`：`run.dirSkills++`，更新 `s.bestRunSkills`，>=5 解锁 `dir_skill_5`。
      - `evolution`：`s.evolutionsActivated++`（`unlock('dir_evolve')`）、`s.bestEvolutionCount = max(..., payload.activeCount||0)`（>=2 解锁 `dir_combo_evolve`）。注意若一次选择同时新增 2 组羁绊主代理会发 2 次 `evolution` 事件且 activeCount 都传新总数，因此 `evolutionsActivated` 这里按“收到一次新激活事件 +1”正好累计 2 次，不会多也不会少。
      - `ghostPass`：`s.ghostPasses++`，`unlock('dir_ghost_pass')`。
      上述所有分支末尾调 `scheduleSave()`。
    - `RANKS` 末尾追加 spec 中两条（`min:53` 导演系系主任、`min:60` 满编梗导大宗师，原有 8 项不动），`CATEGORIES` 不动；注释里的“50 项”更新为“60 项”。
    - 导出对象新增 `flushSave()`（实现 `function flushSave() { if (dirty || saveTimer) saveNow(); }`），并在 `visibilitychange`（hidden 时）或 `pagehide` 调 `flushSave()`（若已有同名监听则复用，不重复注册）。`resetAll` 后 `data` 重新走 `defaultStats()` 自动包含新字段。

- [ ] **Step 1（先写失败测试）：** 本任务测试脚本写临时 `D:\奶蛙快跑\.tmp\audio-ach-check.cjs`（gitignore 内）：用 `createRequire` require `./achievements.js`（源码末尾已有 `module.exports`，纯 Node 可 require），传入 localStorage mock（设 `global.localStorage` 简单内存对象后清除 require cache 加载）或利用它已有 safeStorage try/catch 注入：验证 `ACHIEVEMENTS.length === 60`、10 个新 ID 全在、`cat/tier` 合法且 `progress` 函数对初始 `getState().stats` 返回有限数值、`record('runStart',{})` 后模拟 `record('director',{kind:'eventComplete',eventId:'parcel_storm',startTrackPos:3250})` 更新 `dirEventsCompleted/bestOverdriveEvents/directorEventMask`、连续 `quizResult correct:true` 5 次解锁 `dir_quiz_streak`、旧 stats 只含部分字段的 JSON 字符串存入 mock localStorage 后重载不丢旧值且新字段默认 0、`typeof AchievementSys.flushSave === 'function'`。`audio.js` 用 Playwright 在浏览器打开测试页检查所有新方法均为 function 且 `AudioSys.init()` 后调用不抛异常（可在子代理完成后由主代理在浏览器集成测试统一跑，子代理至少用 Node 静态 `node --check` + 沙箱 mock `window/document` 检查导出方法名齐全）。先运行确认 FAIL。
- [ ] **Step 2:** 实现 `audio.js` 与 `achievements.js` 修改；`node --check audio.js && node --check achievements.js` 与 `.tmp/audio-ach-check.cjs` 全过。
- [ ] **Step 3:** 汇报主代理（不执行 git）。

### Task 11: 主代理玩法整合与桥接（主代理 + `director.js`）

**Files:** Modify `game.js`、`index.html`、`style.css`、`boot.js`、`shop.js`；Create `director.js`、`platform.js`、`version.js`（Task 0 生成）；生成 `tests/browser/director.spec.mjs` 与辅助运行脚本 `scripts/run-browser-tests.mjs`。

**Interfaces:**
- Consumes: Task 1–6 与 9–10 全部接口；`NaiwaSaveSys`、`DirectorCore`、`TrackSafety`、`Models.bouncePad`、新 `AudioSys` 方法与 `AchievementSys` `director` 事件。
- Produces:
  - `window.DirectorSys`（spec 13.4 全接口）
  - `window.NaiwaPlatform`（spec 13.5）
  - `window.NaiwaGameBridge`（`getState()` 等）
  - `index.html` 新 DOM 结构 + spec 3.1 精确 script 顺序 + CSP meta（替换内联 `onload` 字体 link，改由 `boot.js` JS 动态注入非阻塞字体）+ 更新胶囊与更新弹窗 DOM（供 Task 12 `update-client.js` 使用）。

- [ ] **Step 1:** 修改 `shop.js`：`addBottles` 改用 `scheduleSave()`（150ms 延迟 + `requestIdleCallback({timeout:400})`），`finishRun/startRun/consumeRunLoadout/购买装备` 调 `saveNow()`，导出 `flushSave()` 并挂 `pagehide`/hidden 监听。
- [ ] **Step 2:** 实现 `platform.js`（spec 13.5 接口）与 `director.js`（spec 13.4 + 第 4 节视觉 DOM/Canvas/Sprite/对象池）：首页模式分段切换器（导演默认/经典，`localStorage naiwa-play-mode` 记忆，URL 规则按 4.1）、主动技能三胶囊选择（持久 `naiwa-skill-choice`）、今日导演单按钮与弹窗、事件横幅与预警路牌 Sprite、查岗黑板指令卡与 `Models.doubaoFallback()` 立牌、祝福三选一 `#draft-overlay`（capture 键盘、焦点循环、恢复清场 1.4s 无敌、`lastTime` 重置）、左侧祝福图标条、右下 62px 圆形技能按钮（SVG 进度环 + 百分比/可放状态）、影子程序化轮廓与 `#ghost-hud`、暂停/设置/结算的导演构筑回顾 DOM（结算回顾也可在 `index.html` `#gameover` 加容器由 `director.js` 填充）。
- [ ] **Step 3:** 修改 `game.js` 挂钩（逐项对照 spec 第 4、5 节，不小改无关联逻辑）：
  - 模式判定 `resolveGameMode()`（`challengeState.active` → classic 强制；`?mode=` 显式；否则本地记忆或 director）；`G` 增字段（`mode, runPlayTime, debugRun:false, directorWorldScale:1, wardCharges:0, wardProgress:0, comboLockTimer:0, airJumpsUsed:0, runId` 等）。
  - `posRand01(salt, posInt)` 纯位置哈希替换所有 sceneryStreams/景物内部 `sRand` 与 `nextCrosswalk` 的 `Math.random/crosswalkMissed` 分支；`G.openLane` 3 处赋值改走 `assignOpenLane` 维护保留走廊；`Math.random` 视觉 seed 保留不动。
  - `STREET_TOP` 增 `parcel: 0.65, ironbox: 0.8`；`acquire` 池兼容 `'obs:parcel'`/`'obs:ironbox'`（`Models.obstacle` 已有分支即可直接用现有 `acquire('obs', type)`，只需 `PREWARM_OBSTACLES` 加 `'parcel','ironbox'` 与 pool warm 列表，bubblepad 由 `Models.bouncePad()` 单独小池 `acquirePad/releasePad`）；注意 `release(o)` 对 `kind==='pad'` 走专用池回收。
  - `checkCollisions`：先处理 `isCollectible` 磁吸范围用 `effectiveMagnetRange()`（含 `DirectorSys.getModifiers().magnetRange` 与高度差低重力适配），`o.kind === 'pad'` 在障碍分支前处理（调 `DirectorSys.triggerBouncePad(o)` 成功则 `o.resolved=true` 并播放吸收缩放在视觉侧做、move offscreen/release 清理），普通障碍分支先判 `o.type==='parcel'` 且 `G.py < top - FLOOR_EPSILON` 时撞碎走软箱奖励（前 60 个给奶瓶调 `grantRunBottles(1,{countAsPickup:true})`，超出只给 `bonusScore`；始终 `addCombo(1)`、能量 `+4`、`parcelPop()`、彩纸 burst、`achRecord('director',{kind:'parcelSmash'})`）。
  - `grantRunBottles(n, options)` 与 `tryConsumeWardSave` 按 spec 精确规则实现（钱包守恒与 debugRun 隔离）；`hitObstacle` 返回值改造与 `handleTruckContact` 判断按 4.4。
  - `doJump` 非地面分支先调 `DirectorSys.tryDoubleJump()` 成功则 `achRecord('jump')` 与能量动作通知后 return；普通起跳 `G.vy = JUMP_V * DirectorSys.getModifiers().jumpVyFactor`，`G.airJumpsUsed=0`，清 `pendingSlide`（原逻辑保留）；土狼时间用 `0.085 * DirectorSys.getModifiers().coyoteMult`（存 `G.coyote` 时长处）；`advancePlayer` 非火箭分支 `effGrav = G.jetDescent>0 ? GRAVITY*0.65 : GRAVITY * DirectorSys.getModifiers().gravityFactor()`，软天花板 `py>7.2` 限速，`landing` 时重置 `airJumpsUsed` 并发 `roofLand` 通知 `DirectorSys.onAction`；`landPlayer` 内重开 jumpBuffer 时先调二段跳判断？只在 `doJump` 调即可（buffer 落地后调 `doJump` 自动走正确分支）。
  - `comboTimer` 赋值改走 `comboWindow()`（`DirectorSys.getModifiers().comboWindow`），combo 衰减处 `if (G.comboLockTimer > 0) { G.comboLockTimer = Math.max(0, G.comboLockTimer - dt); if (G.comboLockTimer === 0) G.comboTimer = comboWindow(); } else { G.comboTimer -= dt; ... }`；`slideDuration()` 替换地面滑铲两处赋值与 `bing` 穿过加分 `G.bonusScore += modifiers`；`chaseDuration` 与 `bodyMotion('Stumble', dur)` 应用 `slow_coach` 修正；`smash_party` 与 `ev_showstopper` 溅射挂钩放在非 free 非 noSplash 肘飞处。
  - 前进速度传 `Math.min(35.5, runningSpeed(G.distance) * eventMods.neonSpeedFactor) * eventModsOrWorldScale`——明确：`advancePlayer(dt, cappedSpeed * DirectorSys.getModifiers().worldScale)`，同时 `neon_rush` 的 `spawnGapMult` 作用于 `ensureWorld` `gap` 计算；迎面货车 `o.trackPos -= o.moveSpeed * step * DirectorSys.getModifiers().worldScale`；`throwObstacle` 加 `opts` 参数支持 `{ free, noSplash }`。
  - 主循环 `loop` 第 3911 行排除条件加 `&& G.state !== 'draft'`；`update(dt)` 内 `G.state==='play'` 段调 `DirectorSys.updatePlay(dt)`，每帧主循环调 `DirectorSys.updateVisuals(dt)`；`resetGame` 设 `G.runPlayTime=0`、`G.debugRun`（正常 `startGame` 清 false，`?start` 保持 true）并调 `DirectorSys.reset(effectiveMode, runSeed)`；`showGameOver` 更新 `isRecord` 条件含 `!G.debugRun` 并填充结算导演回顾与影子保存；`pauseToMenu/showMenu` 隐藏导演弹窗重置导演状态。
  - 手柄轮询（边沿触发，弹窗/draft 时不进跑酷动作）、`E/Q` 键技能（忽略 `event.repeat`，modal/draft 优先 `DirectorSys.handleKeyDown`）、换道忽略 `event.repeat`、现有墨镜/皇冠 `setTimeout` 加 `runId` 校验防跨局串词。
  - 自动画质合并到现有 `dynPixelScale` 块（spec 5.4 公式，`autoQuality` 默认开）；设置存 `naiwa-settings-v1`（含 `reduceMotion, highContrastWarning, haptics, autoQuality`），设置弹窗控件与存档码复制/文件下载/粘贴恢复/文件导入/撤销导入完整绑定 `NaiwaSaveSys` 与 `NaiwaPlatform`，设置变更实时生效（`body.classList.toggle('reduce-motion',...)` 与震屏缩放 `G.shake` 或 render `tr` 乘 0.25、粒子 scale 缩减、`haptic` 包 `settings.haptics` 判断）。
  - `window.NaiwaGameBridge` 挂载；`__NAIWA_TEST__` 严格按 Task 9.2 四条件挂载（提供 `getState` 快照、`jumpToDistance(m)`（设 `debugRun=true` 并按安全间隔清障碍后设 `G.distance` 等）、`forceEvent(eventId)`、`forceDraft(offerLevel?)`、`setSkillEnergy(v)`、`grantBlessing(id, lv)`、`spawnParcelAtCurrentLane()`、`spawnIronboxAt(laneIdx, offset)`、`finishRunNow()` 供自动化测试精确断言）。
- [ ] **Step 4:** 编写 `tools/generate_voices.py` 新 LINES 与 `--only` 参数支持（保留默认行为可只生成新缺失项），在后台尝试用 Python 安装/调用 `edge-tts` 生成 11 个新 MP3（若 TTS 网络失败，用已有相似 MP3 复制或 Python wave 合成短提示音转格式——复制现有短 mp3 兜底保证有效音频格式，README 如实写“部分提示语音复用现有语音库”）。用 `qrcode` 生成 `website/assets/qr-site.svg`。
- [ ] **Step 5:** 写并运行 `tests/browser/director.spec.mjs`（本地 HTTP + Playwright chromium）覆盖 spec 9.2 第 1–8 与 10–11 项（更新相关在第 12 项任务测），输出 4 张新实机截图到 `screenshots/`：`13-director-parcel.png`、`14-director-lowgrav.png`、`15-blessing-draft.png`、`16-shadow-quiz-or-skill.png`（挑实机效果最好看的场景，截图前等模型加载与 UI 稳定）。所有控制台 pageerror 为 0。`node --check` 全部改动 JS。

### Task 12: 双通道更新客户端与多端面板（主代理）

**Files:** Create `update-client.js`、`tests/update.test.mjs`、`tests/browser/update-web.spec.mjs`；Modify `index.html`（若需微调挂载点）、`style.css`、`game.js`（仅菜单刷新安全钩子如需）。

**Interfaces:**
- Consumes: `NaiwaPlatform`、`window.NaiwaDesktop`（Electron）、`window.Capacitor.Plugins.NaiwaNative`（安卓）与 spec 6.2/6.4/6.5/6.6 规则。
- Produces: `window.UpdateClient`（spec 13.5 全方法）。

- [ ] **Step 1（先写失败测试）：** `tests/update.test.mjs` 测 `compareSemver`（含 `v` 前缀、1.9<1.10）、`versionCodeFromSemver`、`validateManifest`（tag 与 URL 不绑定、错 owner、http、坏 sha、size 过小全拒）、`selectBestManifest`（A/B 择优、24h 防倒退以 `fetchedAt` 计且 `publishedAt` 30 天前也不影响、7 天 stale、未来时钟 >5min 拒绝）、`buildManifestUrls` 分钟桶与 `decideWebUpdate` 四种 action 分支（`menu` 首次 `reload` 带 `_v=` 且去掉旧 `_v`、`menu` 已重载同版本 `prompt`、跑酷中 `defer`、旧版本 `none`）。先跑 FAIL，再实现 `update-client.js` 纯函数与完整运行逻辑跑 PASS。
- [ ] **Step 2:** 实现 `update-client.js` 运行时：
  - Web：读 `window.NAIWA_VERSION`，并发拉双 URL（各 6s 超时），`selectBestManifest` 择优，写缓存 `{manifest, fetchedAt:Date.now()}`；调 `decideWebUpdate({ gameState: window.NaiwaGameBridge?.getState?.() || 'boot' })`：`reload` 写 `sessionStorage naiwa-reloaded-for` 后 `location.href = result.url`（直接跳带 `_v=` URL 强制刷新 HTML），`prompt`/`defer` 显示顶部更新胶囊点击跳 `url`；每 20min 与可见性恢复 >10min 检查。
  - Desktop：订阅 `NaiwaDesktop.onUpdateEvent` 更新胶囊与更新弹窗（版本、release notes 纯文本行、进度条 MB/s、按钮状态）；按钮绑定 `checkForUpdates/downloadUpdate/quitAndInstall`；同时用双通道 manifest 补充官网下载链接（失败静默）。
  - Android：页面加载时先注册 `NaiwaNative.addListener('updateState', cb)` 全局单监听，更新状态机映射 `downloading/verifying/need-permission/install-intent-sent/cancelled/error` 到弹窗 UI 与按钮（取消→`cancelDownload`；权限/重试→`retryInstall`；浏览器下载兜底→`NaiwaPlatform.openExternal(manifest.android.url)`）；点击立即更新前再次确认 `versionCode > info.versionCode`，传 `{url: manifest.android.url, sha256: manifest.android.sha256, size: manifest.android.size, versionCode: manifest.android.versionCode}` 给 `downloadAndInstall`。
- [ ] **Step 3:** 写 `tests/browser/update-web.spec.mjs` 用 Playwright `page.route` mock 拦截两个远端 URL 返回可控 JSON（不依赖真实外网！）验证：游戏中不刷新、回 menu 只跳一次带 `_v=`、刷新后同版本不循环而是显示手动刷新胶囊、通道 A 旧 B 新选 B、两通道超时/500 用缓存且不弹错、`manifest` URL 伪造时拒绝采用。跑 PASS 后 `node --check update-client.js`。

### Task 13: CI 流水线、元数据/打包/官网同步脚本与品牌资源收尾（主代理）

**Files:** Create `.github/workflows/release-packages.yml`、`packaging/workflows/site-pages.yml`、`scripts/sync-mobile.mjs`、`scripts/make-update-manifest.mjs`、`scripts/ensure-draft-release.mjs`、`scripts/publish-release-meta.mjs`、`scripts/publish-official-repo.mjs`、`scripts/release-packages-watch.mjs`、`scripts/prepare-brand-assets.mjs`、`scripts/generate-voice-fallback.mjs`（可选）；Modify `package.json` 必要 scripts（主代理独占）；生成 `website/assets/og-cover.webp`、把 `screenshots/13..16.png` 压成 `website/assets/shots/*.webp` 六张规定文件名图（Python Pillow 压缩宽度 ≤1280、quality 82）。

**Interfaces:**
- Produces: 完整可跑 GitHub Actions 与本地发版编排脚本；`sync-mobile.mjs` 复制游戏运行时到 `mobile-dist` 并调用 `npx cap sync android` 与 Task 6 的 `applyAndroidPatches`。

- [ ] **Step 1:** 写 `scripts/sync-mobile.mjs`：白名单复制根 HTML/JS/CSS/`version.json`/`version.js`/`vendor/`/`assets/`（跳过 `.gitkeep` 无）到 `mobile-dist/`，给 `mobile-dist/index.html` 的字体外链可保留（离线失败不影响游戏），运行 `npx cap sync android`（env `CAPACITOR_ANDROID_STUDIO_PATH` 不需要，CLI 不找 Android Studio 即可 sync），再动态 `import('../mobile-plugin/sync-android-patches.mjs')` 调 `applyAndroidPatches`（传 `testVersionCodeOffset: Number(process.env.NAIWA_TEST_VERSION_CODE_OFFSET || 0)`），确保幂等。
- [ ] **Step 2:** 写 `make-update-manifest.mjs` / `ensure-draft-release.mjs` / `publish-release-meta.mjs`（按 spec 6.7 的 7 步契约与 6.2 JSON schema，`update.json` 严格 URL=`.../releases/download/${tag}/${fileName}`、小写 sha256、准确 size、versionCode 公式、纯文本 notes 数组 ≤8 条）。给 `make-update-manifest` 与 `publish-release-meta` 纯转换函数写单测（放 `tests/release-scripts.test.mjs`）跑 PASS。
- [ ] **Step 3:** 写 `.github/workflows/release-packages.yml`（`on: push.tags ['v*']` + `workflow_dispatch` input `tag`；`permissions: contents: write`；`env: GH_TOKEN`；4 jobs：`verify` → `build-windows` / `build-android` → `publish`），安卓 job 里先 `python -m pip install pillow` 或直接用 Node Playwright 图标脚本（已采用 Playwright 生成 PNG 则无 Pillow 依赖），Android build-tools 用 shell 解析最新 `build-tools;37.*` 安装，`apksigner` 与 `badging` 断言，`reactivecircus/android-emulator-runner@v2` 跑 `tests/android-emulator-smoke.sh`（该 sh 文件也在本任务由主代理创建到 `tests/android-emulator-smoke.sh`：安装 APK、启动 Activity、logcat 无 FATAL、`uiautomator dump` 解析“开跑”按钮 bounds 点击、截图拉回宿主机后用 Node/Python 校验非空与尺寸、切换模式或静音验证进程重启 localStorage 持久、构建时另产出的 `versionCode+1` 同签名测试 APK 执行 `adb install -r` 返回 `Success` 并验证数据保留，**该测试 APK 绝不上传 artifact/Release**）。CI Windows 与 Android 的测试 APK/中间产物都 `upload-artifact` 到 GitHub Actions 临时构件供 publish job 用（这是 workflow artifacts，不是公开 Release 资产；公开 Release 只上传正式 `NaiwaRun.apk` 等 6 件文件）。安卓模拟器跑测试时正式 APK 是 `versionCode` 正常值，测试 `+1` APK 单独路径。
- [ ] **Step 4:** 写 `packaging/workflows/site-pages.yml`（push main / workflow_dispatch / cron `*/10 * * * *`，`permissions: contents: read, pages: write, id-token: write`，`concurrency: pages`）与官网仓库内嵌 `scripts/sync-site-data.mjs`（主代理生成到 `packaging/official-scripts/sync-site-data.mjs` 由 `publish-official-repo.mjs` 复制进官网仓库，避免改 `package.json` type=commonjs 下 ESM 冲突：脚本统一用 `.mjs` 扩展名 `import` 或 `.cjs` 一致）。`publish-official-repo.mjs` 用 `gh repo create`（不存在时）+ 本地临时目录复制 `website→site` 与 `packaging/workflows/site-pages.yml→.github/workflows/pages.yml` 与 `sync-site-data.mjs`，git init/commit/push 到 `waitaoxiao985/naiwa-run-official` main，调 `gh api` 配置 `Pages build_type=workflow` 与 `actions/permissions/workflow`，最后 `gh workflow run pages.yml` 并 watch 完成。
- [ ] **Step 5:** 运行 `node --check` 检查全部 `scripts/*.mjs`、`tests/*.mjs`；`node --test` 所有单测全绿；生成 `website` 六张 webp 与 `og-cover.webp` 后重跑 `node website/tests/site-smoke.mjs` PASS。

### Task 14: 本地安装构建、密钥初始化与全量验收（主代理）

**Files:** 本地工具与密钥在仓库外 `E:\naiwa-toolchains`、`E:\Android\Sdk`、`E:\naiwa-release-keys\`；仓库内只更新代码修复与截图。

- [ ] **Step 1:** 确认 JDK21 与 SDK37 就绪（Task 0 后台脚本结果）。用 JDK21 `keytool.exe` 在 `E:\naiwa-release-keys\` 生成 `naiwa-release.jks`（RSA 4096、SHA256withRSA、有效期 10950 天、alias `naiwa`、store/key 随机 24 位密码，密码存同目录 `credentials.json` 绝不打印 stdout），用 `icacls` 关闭继承并只授权当前 Windows 用户与 SYSTEM FullControl。上传 4 个 Secrets 到 `Chhhhhhhhhhhhhhh/naiwa-run`（`ANDROID_KEYSTORE_BASE64` 用 `[Convert]::ToBase64String` 写管道 `gh secret set --body` 避免命令行参数过长，其余三个用 `--body` 经 stdin/参数静默传入不回显），`gh secret list` 确认 4 个名字存在。把证书公开 SHA-256 指纹写入该目录 `证书指纹.txt`。
- [ ] **Step 2:** 本地 Windows 构建 `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win nsis --x64 --publish never`，跑 `tests/desktop-packaged-smoke.mjs` 验证 `win-unpacked` 与 NSIS 静默安装后的程序自检都通过（生成 PNG 截图由主代理 `read_image` 亲眼检查画面是游戏界面不是黑屏/报错页）。
- [ ] **Step 3:** 本地 Android 构建（JDK21 + `JAVA_HOME`、`ANDROID_HOME=E:\Android\Sdk`、临时写 `android/local.properties` 指向 `E:\\Android\\Sdk` 并在提交前删除或用 gitignore 屏蔽，`NAIWA_KEYSTORE_*` 环境变量指向本地 JKS）：跑 `sync-mobile.mjs` 后 `./gradlew assembleRelease`，用 SDK `apksigner verify --print-certs` 核对证书指纹与 `证书指纹.txt` 完全一致（证明本地私钥与 CI Secret 同一把）。
- [ ] **Step 4:** 全量本地质量门：`node --check` 所有根 JS、`desktop/*.cjs`、`scripts/*.mjs`、`tests/**/*.mjs`；`npm test`（所有 Node 单测）全过；Playwright 浏览器全量测试（`director` + `update-web` + 原游戏核心流程回归：开始、暂停、滑铲跳换道、商店购买余额扣除、成就弹窗、结算重开、`?seed` 同种子路线一致）全过且 console error/pageerror 为 0。修复所有发现的问题并本地分批 commit（仍不 push）。

### Task 15: 官网仓库上线、README 更新与 GitHub 原子发版闭环（主代理）

**Files:** Modify `README.md`、`AGENTS.md`（补原子草稿发版约定一行）、`index.html`/`boot.js`（最终版本 `?v=`）、`screenshots/`、`version.json`、`version.js`、`package.json` version（如有 patch 递增）。

- [ ] **Step 1:** 先把设计文档、计划文档与全部已审查代码改动整理成清晰 commit（本地分批 commit 在 Task 0–14 已做，确认 `git status` 只剩预期文件且 `git diff --stat` 无遗漏/无密钥）。检查 `gh auth status`、最新 tag 与 Release（预期 `v1.6.0`），定版本 `v1.7.0`（若已发生公开正式版则按 patch 递增，版本号通过 `node scripts/sync-version.mjs --tag vX.Y.Z` 统一写入 `package.json/version.json/version.js` 并同步 `index.html` 全部 `?v=` 和 `boot.js` 兜底 `game.js?v=`）。
- [ ] **Step 2:** 更新 `README.md`：版本徽章 `v1.7.0`、官网与安装包直达徽章（官网 `https://waitaoxiao985.github.io/naiwa-run-official/`、Windows 直链与 APK 直链可写 `releases/latest/download/...` 因为随发版立即有效）、新增截图表（4 张新截图）、完整玩法数值表（3 技能、6 事件、12 祝福、3 羁绊、影子、每日单）、快捷键 `E`/`1-3`、成就 50→60、性能与修复优化清单（奶瓶同步写盘 IO、街景随机隔离、跨局 setTimeout 等）、双端安装与自动更新说明（SmartScreen 点击路径、安卓覆盖安装不卸载、无私密签名说明、iPhone 在线版说明）、存档码跨端迁移教程、折叠 CI 与发版开发文档（含 `setup-local-android`、`sync-version`、`build:win`、原子草稿发版原理）。`AGENTS.md` 第 6 步下补一行说明：`安装包版本使用 gh release create --draft 暂存，由 release-packages.yml 在全部安装包与 latest.yml 上传校验后自动转为正式公开并设为 latest（避免构建窗口期 latest 404）；未构建安装包的纯网页改动可直接 gh release create。`（若以后纯网页 release 也走同一原子逻辑更简单，本次 AGENTS 补充说明对后续贡献者友好）。
- [ ] **Step 3:** 先运行 `scripts/publish-official-repo.mjs` 创建并部署官网仓库（此时 `update.json` 可能仍是预置样例或尚无安装包版，确认官网 URL HTTP 200、无 JS 下载链接指 `/releases` 不 404、移动端/桌面布局线上实测正常）。
- [ ] **Step 4:** 按 AGENTS 执行：`git push origin main` → 轮询 `gh api repos/Chhhhhhhhhhhhhhh/naiwa-run/pages/builds/latest --jq .status` 为 `built` 且线上 `index.html` 引用新版本 `?v=` 与新增 `director-core.js?v=` 返回 200 → 创建并推 tag `git tag -a v1.7.0 -m "..." && git push origin v1.7.0` → 立即 `gh release create v1.7.0 --draft --title ... --notes-file <notes.md>`（若已存在 draft 则 edit 标题正文）→ 运行 `node scripts/release-packages-watch.mjs --tag v1.7.0` 阻塞跟踪。
- [ ] **Step 5:** CI 失败处理：用 `gh run view --log-failed` 阅读失败原因；源码问题修复后版本递增 patch（`v1.7.1`）回到 Step 1 的同步版本与 README 徽章重走 AGENTS 流程（旧 draft 可用 `gh release delete v1.7.0 --yes` 清理并不留公开污染，远端 draft 对应 tag 若是公开 git tag 也可保留不指向 release 或递增版本不删 tag——优先保留 git tag 历史、只删除 draft Release，发新 patch tag）。纯基础设施网络抖动对同一 draft 重跑 `gh workflow run release-packages.yml -f tag=vX.Y.Z`。直到 workflow conclusion 为 `success` 且 Release 已为 `draft:false`、`isLatest` 可访问。
- [ ] **Step 6:** 运行 `scripts/publish-official-repo.mjs`（同步最新 website）与手动触发官网 `pages.yml` 刷新 `data/update.json`。按 spec 9.3 做最终线上验证：
  - 原仓库 Pages `built`，线上游戏加载新 `?v=` 且 Playwright 实测可开跑进入导演模式（记录线上截图或 DOM 断言）。
  - 官网 Playwright 实测桌面+手机布局、版本号显示为最终发布版本（从双通道实时拉取）、下载链接 href 含最终 tag 与精确文件名、更新日志非空、FAQ 正常，控制台无错误。
  - 下载正式 Release 的 `NaiwaRun-Setup.exe` 与 `NaiwaRun.apk` 到本机 `D:\奶蛙快跑\dist-artifacts\vX.Y.Z\`，本地 `Get-FileHash -Algorithm SHA256` 与 `update.json` 逐字节一致；Windows 安装包在本机临时目录静默安装→启动冒烟→卸载再验一次；APK 用本地 `apksigner` 验证签名指纹与私钥证书一致；`curl` 验证 `releases/latest/download/NaiwaRun-Setup.exe` 和 `NaiwaRun.apk` 与 `update.json` 均 HTTP 200。
  - `electron-updater` 真实线上源验证：在本地用已构建的同版本客户端调 `checkForUpdates`（或独立脚本用 `electron-updater` 的 `autoUpdater` 在未打包测试进程配置 `app-update.yml` 指向 GitHub provider）确认能拉到线上 `latest.yml` 并返回当前版本 `not-available`（无 404）。若后续有真实 patch `v1.7.1`，额外在装着 `v1.7.0` 的沙箱里实测后台下载完成状态 `downloaded`。
- [ ] **Step 7:** 最后本地 `git status` 干净（必要产物文档收尾 commit 与 push 若产生 README 后续说明需遵循版本规则：纯交付核验脚本/文档若需入库遵循 AGENTS 升 patch 发版或避免发版后改动 tracked 文件——**注意**：为避免发版后又有未推送改动，所有 README 和脚本都在发版前定稿；发版后不在 `main` 留下未提交修改）。向用户交付精简总结：官网链接、在线试玩链接、Release 链接、两个本地安装包文件绝对路径（供点击/打开）与 SHA-256、私钥备份文件夹位置及“不要删旧版直接覆盖安装”提醒、SmartScreen 一句话提示。用 `present` 呈现两个安装包文件。

## Self-Review

1. **Spec coverage**：
   - 6 事件、12 祝福、3 羁绊、3 主动技、影子、每日任务、60 成就、海报回顾 → Task 1、9、10、11。
   - 确定性、BFS、奶瓶写盘 IO、跨局 setTimeout、自动画质、手柄、减少动态/高对比/震动、存档备份迁移 → Task 1、2、3、11。
   - Electron 离线 HTTP、CSP、IPC、自动更新与 NSIS → Task 4、5、13、14。
   - Capacitor、Java 7 方法更新插件、权限/签名/SHA256、覆盖安装 → Task 6、7、13、14、15。
   - 双静态通道 manifest、防倒退缓存、Web/PC/Android 更新策略 → Task 8、12、13、15。
   - 官网设计、二维码、OG、实时拉取更新日志、FAQ、Pages 部署 → Task 8、13、15。
   - AGENTS 全流程（`?v=`、README、tag、Release、Pages 确认）与原子草稿增强 → Task 15（并在 AGENTS.md 内留一行原子草稿说明，不破坏原约定意图）。
2. **Step scan**：并行任务步骤统一采用“先失败测试→跑失败→实现→跑通过→向主代理汇报（不做 git）”，避免多子代理并发 git index 冲突；每个子任务都有具体断言或检查脚本命令，无空泛“处理边界情况”。
3. **Type consistency**：所有模块接口以 spec 第 13 节冻结表为准并在各 Task `Interfaces` 复述关键签名；`grantRunBottles` 的 `countAsPickup:true` 仅限软纸箱，`isBlockedForActivation` 的 `ctx` 统一含 `suppressForDraft`，`UpdateSnapshot` 与 Java `updateState` 事件枚举唯一。补正一处纯公式数值：测试里 `comboWindow` 组合期望写成公式推导值（如 `combo_clock` Lv2 单独为 4.0，`combo_clock` Lv2 + `roof_king` Lv2 叠加 `+0.4` 为 4.4），与 4.4 表线性相加规则一致。
4. **Review Focus**：5 项均已在 Task 2、3、6、11、12、15 各有对应测试断言。
5. **Proportion**：计划以任务/接口/断言/命令为主，未整段抄实现代码（代码主体由 spec 第 13 节签名与测试驱动），长度与多子系统工程量成比例。
