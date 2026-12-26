# 《奶娃快跑》导演狂欢版 · 多端安装包 · 官网与自动更新设计文档

- 日期：2026-12-26
- 目标首发版本：`v1.7.0`（新玩法大特性升 minor；若发版后实测有修正，按 AGENTS.md 递增 patch 继续发 `v1.7.1`）
- 源码仓库：`Chhhhhhhhhhhhhhh/naiwa-run`（保留现有 GitHub Pages 在线试玩与 `main` 根目录发布方式）
- 官网仓库（新建）：`waitaoxiao985/naiwa-run-official`
- 官网地址：`https://waitaoxiao985.github.io/naiwa-run-official/`
- 安装包托管：**仍发布到源码仓库同名 GitHub Release**（与源码 tag 一一对应，安装包和版本说明永不脱节）

## 0. 用户已拍板的选择

1. 安装包平台：**Windows 10/11 x64 安装包（NSIS `.exe`）+ 安卓安装包（`.apk`）**。
2. 单机玩法方向：**1 · 导演狂欢版**（随机街道异变 + 里程碑三选一祝福与组合进化 + 主动梗技能 + 个人最佳影子竞速 + 每日任务），同时保留纯净经典模式与公平的同种子挑战链接。
3. 官网与托管：**新建独立官网仓库 `waitaoxiao985/naiwa-run-official`** 放 GitHub Pages 官网；安装包二进制放 `Chhhhhhhhhhhhhhh/naiwa-run` 的 Releases。
4. 沟通风格：言简意赅，不反复追问已给出的决定。

## 1. 现状、权限与已实测的平台事实

以下均已在本机/线上实测确认，不是假设：

- 当前 `gh` 登录账号为 `waitaoxiao985`（token scopes 含 `repo`、`workflow`、`delete_repo` 等）。
- 对 `Chhhhhhhhhhhhhhh/naiwa-run` 的权限：`push: true`、`admin: false`。
  - 可正常 commit/push `main`、创建/推送 tag、创建 GitHub Release、推送 `.github/workflows/*`。
  - **可以读写该仓库的 Actions Secrets**（已用临时 Secret 实测 set/delete 成功）。
  - 不能调用需要 admin 的接口读取/修改仓库 Actions 总策略、Pages source/build_type 或仓库 Secrets 管理之外的 admin 设置。因此原仓库继续沿用当前已开启的 legacy Pages：`main` 根目录，URL 为 `https://chhhhhhhhhhhhhhh.github.io/naiwa-run/`。
- `waitaoxiao985` 对自己名下的新仓库拥有 admin，可配置 Actions `pages: write`、Pages `build_type: workflow`、Secrets 等。
- 原仓库当前最新 Release 为 `v1.6.0`；最新 tag `v1.6.0`；工作区初始干净。
- 本机工具：Node `v24.14.0`、npm `11.9.0`、Python `3.11.15`、OpenJDK `25.0.2`（Temurin，`JAVA_HOME` 已配好）；没有 Android SDK、Gradle、Rust、Inno/NSIS 本机命令。可用 electron-builder 下载 NSIS，用 Android 官方 command-line tools 安装 SDK 37（装到剩余空间充足的 `E:` 盘，不挤 C 盘）。
- 依赖版本（以 `package-lock.json` 锁定）：
  - `electron` `45.8.2`（要求 Node >=22.12）
  - `electron-builder` `26.18.0`、`electron-updater` `6.8.11`
  - `@capacitor/core`、`@capacitor/android`、`@capacitor/cli` 锁定同一精确版本 `9.2.1`（CLI 要求 Node >=24，本机满足，CI 用 Node 24）
  - Capacitor 9.2.1 Android 模块内部使用 AGP `9.4.1`、默认 `compileSdk = 37`、Java source/target 21、minSdk 26；CI Android job 使用 `temurin` JDK **21**（Android Gradle 最稳 LTS），本地使用 JDK 25 跑构建验证（若本地 JDK25 与 Gradle/AGP 有兼容冲突，则下载 Temurin 21 到 `E:\naiwa-toolchains\jdk-21` 并在本地脚本自动优先使用 JDK21，CI 固定 JDK21）。统一采用 JDK21 最省心：实施时本地下载 Temurin 21 便携包到 `E:\naiwa-toolchains\jdk-21` 并让所有 Android 构建脚本指向它。
- **浏览器跨域与限流实测结论（决定更新架构的关键）**：
  1. GitHub Release 文件直链（`github.com/.../releases/download/...` 302 到 `release-assets.githubusercontent.com`）的最终 200 响应**不带 `Access-Control-Allow-Origin`**，浏览器 `fetch` 读 JSON 会被 CORS 拦截。但 `<a href>` 下载和原生模块下载完全不受 CORS 影响。
  2. 本机当前出口 IP 对 `api.github.com` 的匿名额度已耗尽（实测 `X-RateLimit-Remaining: 0` 返回 403），证明**不能依赖玩家浏览器调用匿名 `api.github.com` 做自动更新**。共享校园网/代理下同样会发生。
  3. GitHub Pages 静态文件响应带 `Access-Control-Allow-Origin: *`（实测确认），`raw.githubusercontent.com` 响应也带 `Access-Control-Allow-Origin: *` 且 `Cache-Control: max-age=300`（实测确认），两者均不消耗 `api.github.com` 的 core 限额。
- 因此更新元数据采用**双静态 JSON 通道并发竞速**（详见第 6 节），浏览器默认**不调用** `api.github.com`；所有二进制下载链接都是普通超链接或原生下载器。

## 2. 范围与非目标

### 做

- 为单机跑酷加入默认开启的「导演狂欢」玩法与完整配套 UI、视觉、音效/配音、成就、战绩海报、结算构筑回顾。
- 保留「经典狂奔」与 `?seed=...` 同种子挑战：该模式关闭导演事件、祝福、主动技能与影子干扰，做到公平一致。
- 多方面优化：确定性随机数审计、安全通道走廊保护 + 候选障碍可达性 BFS 校验、输入体验、动态画质调节、热路径对象复用、切后台自动暂停保护、版本化存档备份/导入导出、减少动态效果与色弱高对比、震动开关与手柄支持。
- Electron Windows 客户端（本地离线资源、原生自动更新、存档不丢、安全 preload 桥）。
- Capacitor Android 客户端（内置离线资源、自研原生更新插件下载/SHA-256/签名校验/调起系统安装、品牌图标与启动画面、target/compile SDK 37、minSdk 26）。
- 源码仓库 GitHub Actions：tag 推送 / `workflow_dispatch` 触发 Windows 安装包构建+真机冒烟、Android 签名 APK 构建+模拟器安装冒烟；Release 先以**草稿**暂存，等全部安装包、`latest.yml`、`update.json` 上传齐全后由 CI 原子发布并设为 latest，再通过 GitHub Contents API 维护 `release-meta` 分支静态 JSON。
- 独立官网仓库：设计鲜明的“放学黑板报 × 夜光跑道”中文官网、GitHub Actions Pages 自动部署、定时+手动同步下载数据、无 JS 也可下载的固定链接、二维码与 SHA-256 展示、玩法/更新日志/FAQ。
- 按 `AGENTS.md` 完整执行发版：缓存 `?v=` 更新、README 更新、版本徽章、`node --check`、本地 HTTP + Playwright 实测、commit、push `main`、tag、源码仓库 GitHub Release，最后确认线上 Pages 与官网均生效，并把实际安装包文件交付到本机目录和对话链接。

### 不做

- 不做实时联网对战、排行榜后端或账号系统；所有核心玩法断网可玩，好友 PK 继续走现有同种子挑战链接/房间号方式。
- 不做 iOS IPA / App Store 上架（Windows 无 Xcode 且无苹果开发者账号）；iPhone 用户可访问在线网页版，官网 FAQ 写清楚。
- 不做 macOS 包（用户未勾选）。
- 不做虚假“Windows 已商业签名”：Windows 包未购买代码签名证书，明确标注首次 SmartScreen 处理步骤；安卓使用自签名 Release 证书并在所有版本间保持一致。
- 不把 `android/` 构建中间产物、`node_modules/`、本机 SDK/密钥、打包输出提交进 Git；签名密码绝不写进源码、README、Release notes 或聊天回复。

## 3. 总体架构与目录边界

保持浏览器端“无构建即可运行”的根本原则：**根目录 `index.html` 依旧直接可被 GitHub Pages 静态托管**。新增代码用原生 ES5/ES2019 兼容 IIFE（挂 `window`）并同时兼容 Node `module.exports`（供纯函数单测），不使用浏览器侧打包器/ESM `import`（Electron 本地 HTTP 与 Capacitor 都直接加载同一批脚本）。

### 新增/修改文件分工

| 路径 | 职责 | 是否根静态页直接加载 |
| :--- | :--- | :---: |
| `director-core.js` | **纯逻辑**（无 DOM/THREE 依赖）：种子 PRNG、6 种事件定义与调度器、12 祝福/稀有度/保底/组合进化、3 主动技能配置、能量/冷却规则、每日任务生成与进度规则、常量配置 | 是（在 `game.js` 前） |
| `track-safety.js` | **纯逻辑**：安全走廊保留、事件实心障碍可达性 BFS 过滤、现有刷怪保护区审计 | 是（`director-core.js` 后） |
| `save-system.js` | **纯逻辑 + 可注入 storage**：存档快照收集、校验、FNV-1a 校验和、base64url 导入导出码、备份轮转、损坏恢复、撤销上次导入 | 是 |
| `director.js` | 桥接层 `window.DirectorSys`：把 `director-core` 状态接入 `G`、DOM 事件横幅/祝福卡/技能按钮/图标条、每日任务卡、影子模型与领先提示、组合特效、向 `achRecord` 发事件 | 是 |
| `update-client.js` | `window.UpdateClient`：环境识别（Web / Electron / Capacitor Android）、双静态通道并发拉取与择优、缓存兜底、PC IPC 事件订阅与更新面板、安卓下载进度/安装调用、网页安全时机自动刷新 | 是（在 `boot.js` 后独立 defer/普通 script 加载） |
| `platform.js` | `window.NaiwaPlatform`：统一平台能力（`kind`: `web`/`desktop`/`android`）、版本读取、外部链接打开、触觉震动开关、存档文件导出/剪贴板降级 | 是（`update-client.js` 前） |
| `version.json` / `version.js` | `version.json` 为 `{ "version": "1.7.0", "versionCode": 1007000 }`（供工具与安卓 Gradle 读取）；`version.js` 为同步生成的 `window.NAIWA_VERSION` / `window.NAIWA_VERSION_CODE` 两行脚本（游戏内同步读取） | script / Gradle |
| `models.js` | 增加程序化新模型 `parcel`、`ironbox`、缓冲垫模型 `bouncePad()` 与导演专用指示环/标牌复用材质 | 是 |
| `game.js` | 最小侵入挂钩：模式路由、导演状态接入、软障碍/缓冲垫碰撞分支、二段跳、重力/速度缩放挂钩、护盾吸收、草稿态冻结、确定性随机修正、输入保护、手柄、自动画质、存档脏标记延迟落盘、测试钩子 | 是 |
| `index.html` / `style.css` | 首页模式切换与主动技能三选一、今日导演单、更新胶囊、设置按钮与弹窗、HUD 事件条/技能键/祝福图标、祝福三选一覆盖层、更新进度弹窗；内联 `onload` 改到 JS 绑定以便严格 CSP | 是 |
| `audio.js` / `tools/generate_voices.py` | 新事件/技能/进化/超影子语音映射、新合成音效与事件期间滤波/节拍点缀 | 是 |
| `achievements.js` | 50 → **60** 项成就：新增 10 项导演成就与 `record('director', ...)` 分支、统计字段默认值合并、新段位台阶（不降低任何已有段位） | 是 |
| `desktop/main.cjs` | Electron 主进程：注册安全 127.0.0.1 本地静态服务器、BrowserWindow、严格 CSP、外链拦截、IPC、自动更新封装 | 桌面端专用 |
| `desktop/preload.cjs` | `contextBridge` 暴露最小 `window.NaiwaDesktop` API | 桌面端专用 |
| `desktop/updater-core.cjs` | 可注入 autoUpdater 的纯状态机（便于 `node --test`） | 桌面端专用 |
| `desktop/icon.ico`、`desktop/icon.png` | 奶瓶闪电徽标多尺寸图标（源 SVG 也存 `assets/brand-icon.svg`） | 打包资源 |
| `capacitor.config.json` | `appId: "com.naiwa.run"`、`appName: "奶娃快跑"`、`webDir: "mobile-dist"`、`server.androidScheme: "https"`、`backgroundColor: "#173632"` | 安卓构建 |
| `scripts/sync-mobile.mjs` | 复制运行时文件到 `mobile-dist/`（不复制文档/桌面端/android 源码），执行 `cap sync`，并幂等应用签名/versionCode/manifest/FileProvider/图标补丁 | 构建脚本 |
| `mobile-plugin/` | 原生插件源码模板：`NaiwaNativePlugin.java`（下载/校验/安装/震动/导出文件）+ `file_paths.xml` + AndroidManifest/Gradle 补丁说明数据，由 `sync-mobile.mjs` 复制/合并进 `android/` | 安卓构建 |
| `android/` | 由 `npx cap add android` 生成并纳入版本控制的 Capacitor 原生工程（剔除 build/.gradle/local.properties） | 安卓工程 |
| `website/` | 官网源文件（`index.html`、`style.css`、`app.js`、`assets/`、`data/` 初始兜底 JSON、图标、`404.html`） | 同步到官网仓库 |
| `.github/workflows/release-packages.yml` | 源码仓库：测试 → Windows 构建+冒烟 / Android 构建+模拟器冒烟 → 汇总上传 Release + 写 `release-meta` 分支 | CI |
| `packaging/workflows/site-pages.yml` | 官网仓库 Pages 工作流模板（部署官网 + 定时/手动从源码 Release 拉最新元数据镜像） | CI |
| `scripts/publish-official-repo.mjs` | 将 `website/`、官网 CI 工作流、元数据同步脚本同步并 push 到 `waitaoxiao985/naiwa-run-official`，配置 Pages/Actions 并触发首次部署 | 发版脚本 |
| `tests/*.test.mjs` | Node 内置 `node:test` 单元/属性测试；`tests/browser/*.mjs` Playwright 流程与截图测试；`tests/desktop-smoke.mjs`、`tests/android-emulator-smoke.sh` 真包冒烟 | 测试 |

### 3.1 脚本加载顺序与模块间桥接契约（防 TDZ 与读旧档）

根 `index.html` 底部 `<script>` **严格按以下顺序**（全部普通 `<script src="...?v=...">` 同步顺序执行，不用 module/defer 乱序）：
1. `vendor/three.min.js`、`vendor/GLTFLoader.js`
2. `save-system.js?v=...`（在所有会读 localStorage 的业务脚本之前；文件底部若 `typeof window !== 'undefined'` 自动执行一次 `NaiwaSaveSys.bootstrapHealth()`）
3. `version.js?v=...`（由 `scripts/sync-version.mjs` 同步生成的两行文件：`window.NAIWA_VERSION = "1.7.0"; window.NAIWA_VERSION_CODE = 1007000;`，纳入 Git 与桌面/移动打包清单；同步生成/核对 `version.json`，本地版本号一律读 `window.NAIWA_VERSION`，**不依赖 fetch `version.json`**，避免 CDN 缓存旧 JSON 导致版本误判）、`models.js`、`home-stage.js`、`audio.js`、`achievements.js`、`shop.js`（后三者在脚本求值时就读 localStorage，所以必须排在 `save-system` 健康检查之后）
4. `director-core.js`、`track-safety.js`（纯 UMD）、`platform.js`、`director.js`
5. `boot.js`（继续负责动态插入 `game.js?v=...`）
6. `update-client.js`（普通 script；轮询 `window.NaiwaGameBridge?.getState?.()` 判断游戏是否在 `menu`，桥未就绪前绝不自动刷新）

防 TDZ 硬规则：
- `top-level const G` 在经典 script 中属于全局词法绑定（不在 `window.G` 上），`director.js` 先于 `game.js` 加载，所以 **`director.js` 在 IIFE 求值时严禁读写 `G`、严禁读写未声明的 game.js 变量**。它只定义 `window.DirectorSys` 对象；由 `game.js` 在 `G`、`scene`、`player` 等全部初始化好之后调用一次 `DirectorSys.attach(host)` 注入宿主。
- `DirectorSys.attach(host)` 的 `host` 是主代理在 `game.js` 内构建的显式接口对象，最少包含：
  - `G`（引用，读最新字段）、`THREE`、`scene`、`player`、`LANE_X`；
  - 常量/查询：`constants: { GRAVITY, JUMP_V, FLOOR_EPSILON, OVERDRIVE_START, BASE_SLIDE_DURATION, BASE_COMBO_WINDOW }`、`shopMods`、`shopSkins`、`inBonusBand(pos)`、`isOverdrive() => G.distance >= OVERDRIVE_START`、`runningSpeed(d)`；
  - 动作函数：`addObs(type, laneX, trackPos)`、`addCoin(laneX, trackPos, y)`、`throwObstacle(o)`、`release(o)`、`burst(...)`、`landingRing(x, y, color, radius)`（包装 `landingRings.spawn`）、`popup(text, color)`、`haptic(pattern)`、`achRecord(ev, payload)`、`addCombo(n)`、`grantRunBottles(n, opts)`、`playSound(name)`（映射到 AudioSys 新合成方法）；
  - 安全状态回调：`clearNearColliders()`（祝福选完清 6m 内贴脸非货车障碍）、`assignOpenLane(nextX)`、`effectiveMagnetRange()` 由 `game.js` 读取 `DirectorSys.getMagnetBonusRange()` 合并计算而不在 host 反向递归调用。
- `window.NaiwaGameBridge` 由 `game.js` 在 `DirectorSys.attach` 同时挂载，给 `update-client.js` 提供只读与受控方法：`{ getState: () => G.state, getVersion: () => APP_VERSION, isBlockingModalOpen: () => ... }`。
- Electron 打包白名单包含上述所有新增根 JS 文件与 `version.js`（`version.json` 在 files 列表只写一次）。

`.gitignore` 增加：`node_modules/`、`mobile-dist/`、`dist-desktop/`、`dist-artifacts/`、`android/.gradle/`、`android/build/`、`android/app/build/`、`android/local.properties`、`*.jks`、`*.keystore`、`keystore.properties`、`.tmp/`、本地签名目录绝不进仓库。

## 4. 玩法模式与规则细节

### 4.1 三种进入路径

首页主标题下放一枚紧凑分段选择器（默认选中第一项，并用 `localStorage['naiwa-play-mode']` 记忆用户选择）：

1. `🎬 导演狂欢`（`mode='director'`，默认）
2. `🏃 经典狂奔`（`mode='classic'`）

URL 规则（优先级从高到低）：
- `?seed=...` 或现有挑战 target 参数存在：强制 `mode='classic'`，`CHALLENGE.active=true`，不弹模式切换遮挡，挑战 HUD 标明“公平基准 · 经典规则”。这是保护已有挑战链接的硬规则。
- `?mode=classic` 或 `?mode=director`：显式指定模式（但仍服从上一条挑战强制 classic）。
- 其他正常进入：读取本地记忆，默认 `director`。

首页模式选择器下方放 **主动技能三选一胶囊**（仅导演模式高亮可用，经典模式下显示为“经典模式无主动技”禁用态但保留位置不跳动布局；选择持久化 `naiwa-skill-choice`）：
- `shockwave` 🧨 **显眼包冲击**（默认）
- `timewarp` ⏱️ **班主任慢放**
- `guardian` 🛡️ **奶霸护体**

### 4.2 主动技能能量与三技能精确规则

- 能量 `energy ∈ [0, energyMax]`，默认 `energyMax = 100`；`skillBattery` 祝福 Lv1 降为 85、Lv2 降为 70。
- 能量来源（导演模式）：
  - 吃普通奶瓶 `+0.35`（磁吸大量奶瓶也能充但较慢），吃奶粉 `+4`。
  - 擦身而过 `+10`（基础值，受祝福加成），车顶落点/连跳 `+8`，肘飞障碍 `+3`（每次肘飞上限 12 个计能）。
  - 被动时间回复 `+1.2/s`（仅 `G.state==='play'` 且非过场）。
  - 事件专属奖励按事件规则发放。
- 释放条件：`G.state==='play'`、非 `intro/dying/over/draft/pause`、非火箭飞行期（`G.sprint<=0 && G.jetDescent<=0`，避免状态冲突）、`skillCooldown<=0`、`energy >= energyMax`。
- 释放后：先执行 `energy = 0`，随后**只**按 `skill_battery` Lv2 规则返还 `+20` 能量（上限不超过当前 `energyMax()`；`ev_endless_cut`「无限加更」羁绊**不返还任何能量**），并设 `skillCooldown = 12` 秒。若带 `ev_endless_cut` 羁绊，释放瞬间额外触发统一 5 秒加更窗口（见 4.4 表）。
- 操作：PC 键盘 `E` 或 `Q`（仅 `E` 为主提示，避免和浏览器快捷键冲突，`keydown` 忽略 `event.repeat`）；手机 HUD 右下角安全区上方一枚 62px 圆形按钮 `#btn-skill`（含 SVG 圆环进度、图标、未满时显示百分比，满能时呼吸光边与“可放！”标签）。手柄 `RB`/`X` 触发。游戏键监听必须忽略输入框与已打开的设置/商店/成就/祝福弹窗，并 `stopPropagation` 防冒泡。
- 三技能效果（全部纯表现对象池化，受“减少动态效果”开关降级震屏/闪光）：
  1. **显眼包冲击 `shockwave`**：向正前方发出青色-奶黄双层冲击波环，先收集快照 `targets` = 当前 `G.objects` 中满足 `trackPos > G.distance && trackPos <= G.distance + 70`、非货车、非已 `resolved/destroyed`、`kind==='obs'` 的障碍（包含普通热梗障碍、`chalk` 和软纸箱 `parcel`，不含卡车与未落地悬挂中的 `chalkPending` 预警，最多按距玩家由近到远取前 `60` 个）。清场动作：`targets` 前 12 个调用扩展后的 `throwObstacle(o, { free: true })`（带飞出动画），第 13–60 个直接 `o.resolved = true; release(o)` 并在其位置调用小爆粒子（同帧最多 12 个飞行 pivot，性能可控；全程遍历快照不修改正在迭代的数组引用）。奖励只结算一次：统计非软纸箱清除数 `hardCleared`（软纸箱在冲击波里被顺便清掉不另发单个撞碎奖励，防止双重刷瓶），仅调用一次 `grantRunBottles(Math.min(20, hardCleared), { countAsPickup: false })`（**绝不走 `achRecord('coin')`、绝不手动再调 `ShopSys.addBottles`**），另 `G.bonusScore += 20 * targets.length`，`addCombo(Math.min(12, targets.length))`。若正处于老师贴身追捕（`G.chaseActive`），解除本次追捕（`G.chaseActive=false; G.grace=0; G.chaseFromStumble=false`）并给予 `G.invuln = max(G.invuln, 2.5)`，弹字“显眼包清场！”。
  - **`throwObstacle` 可选参数扩展（向后兼容）**：签名改为 `function throwObstacle(obstacle, opts = null)`；第一行扣盾条件改为 `if (!opts?.free && G.sprint <= 0 && G.jetDescent <= 0 && G.shield > 0) G.shield--;`，`achRecord('elbow', ...)` 包在 `if (!opts?.free)` 中；`smash_party` 祝福溅射挂钩只在 `!opts?.noSplash` 且 `!opts?.free`（普通盾/火箭肘飞）时触发，溅射自身一律调用 `throwObstacle(target, { free: true, noSplash: true })`（不耗盾、不递归触发溅射、不无限连锁），溅射得分由 `DirectorSys` 单独加到 `G.bonusScore`（保证表里的 `×2` 是溅射得分不打折）。其余现有视觉/移除逻辑不变（默认 `opts` 为 null 时行为与原版 100% 一致）。`tryConsumeWardSave` 已采用直接回收不调 `throwObstacle`。
  2. **班主任慢放 `timewarp`**：持续 5 秒（按未缩放游戏 `dt` 计时 `timewarpRemaining`），**每帧派生** `G.directorWorldScale = timewarpRemaining > 0 ? 0.48 : 1`（事件代码绝不直接写 `G.directorWorldScale`，只由这个计时器派生，因此慢放与事件状态互不覆盖）。
     - 接入点：`advancePlayer(dt, speed)` 中 `travel = speed * G.directorWorldScale * step`，**玩家竖直物理仍用 `step`**（跳跃在慢放世界里相对腾空更高、更从容）。
     - 迎面货车位移 `o.trackPos -= o.moveSpeed * step * G.directorWorldScale`；老师扔粉笔下落计时也乘 `G.directorWorldScale`；其余道具/滑铲/护盾时长按真实 dt 走。
     - 计时口径：`timewarp` 只缩放**世界纵向推进与迎面车/粉笔落速**，所有**真实 dt 计时器**（`timewarpRemaining`、技能冷却、事件内磁潮 `2.6s` 极性翻转、查岗 `4.2s` 出题与 `2.4s` 作答窗口、`lucky_fountain` 26/18s 计时、`comboLockTimer`、祝福 `comboTimer` 衰减）都按未缩放 `dt` 走；里程碑/草稿/事件 `endTrackPos` 与霓虹红包 50m 刻度按物理里程 `G.distance` 判断（因此慢放期间物理里程推进变慢、红包触发间距按米算不变）。
     - **与 `neon_rush` 叠加公式（允许玩家在任何事件包括霓虹冲刺中按 E 放慢放）**：先算事件后未限速速度 `eventSpeed = runningSpeed(G.distance) * (1 + 0.12 * neonBlend)`，取硬上限 `cappedSpeed = Math.min(35.5, eventSpeed)`，再传 `travelSpeed = cappedSpeed * G.directorWorldScale` 给 `advancePlayer(dt, travelSpeed)`；即两者**相乘叠加**（霓虹冲刺中开慢放为 `1.12*0.48≈0.54` 倍推进，超爽且可解），不存在“同一时间只能有一个效果”的错误前提。注意事件互斥约束“同一时刻只存在一个**街道异变事件**”，主动技能不属于街道异变事件、不受事件互斥限制。
     - 期间自动开启半径 24m 磁吸（`effectiveMagnetRange()` 取 `max(G.magnet>0 ? shopMods().magnetRange : 0, DirectorSys.getMagnetBonusRange())`，其中 `getMagnetBonusRange()` 合并慢放 24m、常驻弱磁吸祝福 7/12m、磁潮 6m、guardian 磁吸走原 `G.magnet` 的最大值）；慢放本身**不锁连击计时**（靠持续吸瓶自然续连击），只有带 `ev_endless_cut` 时才有下面统一的 5s 锁连击窗口。
     - 视觉：淡蓝同心时间环与地面数字刻度减速线；音频：新合成低频扫频 + BGM 短暂低通滤波（AudioSys 提供 `setTimeWarp(on)`，不改变原 MP3 语音加载机制）。
  3. **奶霸护体 `guardian`**：立即 `G.shield = Math.min(5, (G.shield||0) + 2)`（现有光盾本来就是**次数**而不是秒数，复用现有光盾顶棚模型与计数 HUD），同时获得 6 秒强磁吸（把 `G.magnet` 设为 `max(G.magnet, 6)` 并同步 `magnetMax`），并立刻触发一次半径 18m 的小范围奶瓶冲击（只吸瓶 + 震飞周围 12m 内非货车小障碍最多 6 个，不给清屏级收益）。弹字“奶霸护体 +2 盾！”。

### 4.3 街道异变导演事件（6 种）

调度器在 `director-core.js` 中实现为**无副作用纯函数 + 可序列化状态对象**（所有事件随机数来自该状态内部的 `rng` uint32 Mulberry32 游标，由 `seed` 加盐哈希初始化，**绝不读写赛道 `G.rngState`**；祝福用另一份独立的 `blessing` 状态同理）：

**纯调度接口（子代理 1 严格按此签名实现，主代理 `director.js` 只负责调用与渲染）**：
- 常量导出：`EVENT_DEFS`（6 项 `{ id, name, icon, spanMeters: 360, preOverdriveOnly, color, summary, voiceKey, voiceText }`，其中 `low_gravity` 和 `neon_rush` 的 `preOverdriveOnly: true`，其余为 `false`）、`OVERDRIVE_START = 3000`、`EVENT_SPAN = 360`。
- `initSchedule(seed)` → 返回新状态 `{ rng, nextStart, plannedEventId, lastEventId: null, telegraphedForStart: null }`：其中 `nextStart = snapToAllowedWindow(450)`（结果必为 10 的整数倍，初值为 `450`），`plannedEventId = pickEligibleEventId` 按下面预过滤规则抽出的首个事件。
- 静态保护区间（半开区间 `[a, b)`，相交判定 `a0 < b1 && b0 < a1`）：
  1. **奶瓶雨完整纯净区（含前置 24m 不刷障碍缓冲与前后各 40m 余量）**：源码精确事实：`bonusBandBase` 对 `<1000` 返回 0，否则取 `Math.floor(pos/1000)*1000`，但 `base === OVERDRIVE_START(3000)` 时返回 0（跳过第 3000m）；真实奶瓶雨碰撞清空区间是 `[b + 24, b + 24 + 135) = [b+24, b+159)`（`BONUS_BAND_PAD=24`、`BONUS_BAND_SPAN=135`），`spawnPattern` 在 `[b, b+24)` 也直接不刷障碍。所以每个 `b = 1000*k`（`k = 1,2,4,5,6,...`，**排除 `k=3`**）对应的静态保护区间为 **`[b - 40, b + 199)`**（覆盖前置缓冲、走廊本体和前后安全余量）。
  2. **3000m 狂暴转场保护区**：固定半开区间 **`[2820, 3200)`**（不是对称含糊写法，且按整个 360m 事件窗口相交判断）。
  - `overlapsStaticForbidden(start, end)`：仅当 `[start, end)` 与上面**任意一个**区间半开相交（`start < bEnd && bStart < end`）时返回 true；绝不只检查两端点。
  - `getBonusProtectedIntervals(minPos, maxPos)`：返回落在 `[minPos-400, maxPos+400]` 内所有有效 `b`（跳过 `b===3000` 与 `b<1000`）对应的 `[b-40, b+199]` 数组，供测试直接核对。
  - `snapToAllowedWindow(startCandidate)`：先 `let S = Math.ceil(startCandidate / 10) * 10`（向上对齐 10m 网格），然后 `while (overlapsStaticForbidden(S, S + EVENT_SPAN) && guard++ < 300) S += 10;` 返回最终 `S`（保证返回后整个 360m 窗口不与任何静态保护区相交）。例：`snapToAllowedWindow(1000)` 必然跳过 `[960, 1199)` 区间而返回 `1200`。
- 预过滤事件抽取 `pickEligibleEventId(rngState, startTrackPos, lastEventId)`（返回 `{ id, rngState }` 新游标）：
  - 第一步过滤 `preOverdriveOnly`：若 `startTrackPos + EVENT_SPAN > 2800`（即 `startTrackPos > 2440`），把 `low_gravity`、`neon_rush` **直接从候选池剔除**，不改变 `startTrackPos`、**不顺延窗口**（窗口该在哪还在哪，只是重抽一个允许在这里发生的事件 ID）；若 `startTrackPos + 360 <= 2800` 两者都在候选池。
  - 第二步排除 `lastEventId`（同种事件不连续出现）：从第一步列表去掉 `id === lastEventId` 的项；若因此变空列表则退回第一步列表。
  - 第三步**只抽取一次**：`idx = Math.min(list.length - 1, Math.floor(nextRand01() * list.length))` 取 `list[idx]`（**不用重抽 4 次的循环**，候选列表长度固定后单次抽样游标推进次数恒定）。
- `shouldTelegraph(schedule, distance)`：`schedule.nextStart !== null && schedule.telegraphedForStart !== schedule.nextStart && distance >= schedule.nextStart - 70`（活动期 `nextStart === null` 时必须为 false，绝不能拿 `null - 70` 当 0 计算！预告提前 70m，每计划只播一次）。`markTelegraphed(schedule)` 返回 `telegraphedForStart = schedule.nextStart` 的新状态。
- `isBlockedForActivation({ distance, state, sprint, chaseActive, suppressForDraft })`：当 `state !== 'play' || sprint > 0 || chaseActive || suppressForDraft === true` 为 true（其中 `suppressForDraft` 由 `director.js` 在存在未弹出的里程碑草稿 `pendingDraftCount > 0` 或草稿冷却 `draftCooldownTimer > 0` 时传 true，**防止新异变事件抢走已排队的祝福三选一**）。
- `canActivateAt(schedule, ctx)`：`!isBlockedForActivation(ctx) && ctx.distance >= schedule.nextStart && !overlapsStaticForbidden(schedule.nextStart, schedule.nextStart + EVENT_SPAN)`（返回 true 才可开启）。注意开启后事件的固定里程起点 `startTrackPos` 取 **`schedule.nextStart`**（晶格原值），不是本帧浮点 `G.distance`；正常无阻塞开跑时首帧 `G.distance` 只比 `nextStart` 大不到 1m，所有波次最小偏移 ≥12m 仍在玩家前方。
- `rescheduleAfterBlock(schedule, distance)`（返回新状态）：仅当 `ctx` 处于阻塞且 `distance > schedule.nextStart + 20` 时由 `director.js` 调用（保证重排后 `newNextStart >= distance + 60`，条件 `distance > nextStart + 20` 立即变 false，**不会每帧连续重抽**）：计算 `raw = Math.max(schedule.nextStart, Math.ceil((distance + 60) / 10) * 10)`，`nextStart = snapToAllowedWindow(raw)`；若 `nextStart !== schedule.nextStart`，用推进后的 `rng` 重新 `pickEligibleEventId` 更新 `plannedEventId`，并将 `telegraphedForStart` 置回 `null`（到新起点 70m 内重新预告）；若 `nextStart` 未变则只原样返回状态（不消耗 `rng`）。
- `activateSchedule(schedule)`（返回 `{ plan, schedule: nextSchedule }`）：`plan = { eventId: schedule.plannedEventId, startTrackPos: schedule.nextStart, endTrackPos: schedule.nextStart + EVENT_SPAN, rng: schedule.rng }`（`plan.rng` 把当前已推进过调度抽样的 uint32 `schedule.rng` 交给事件实例作为 `instance.rng` 初始游标，纯取当前值不再额外消耗调度游标）；`nextSchedule` 暂存 `{ ...schedule, lastEventId: plan.eventId, telegraphedForStart: plan.startTrackPos, nextStart: null, plannedEventId: null }` 表示正在活动（活动期间不再预告/开启第二事件，下一周期起点由完成时 `completeEvent` 填入）。
- `completeEvent(activeSchedule, eventId, endTrackPos)`（返回 `{ schedule: nextSchedule }`）：要求 `activeSchedule.nextStart === null`（防止重复结算）；先 `gap = roundTo10(180 + nextRand01()*110)`（范围 180–290m 对齐 10m），`rawNext = endTrackPos + gap`，`nextStart = snapToAllowedWindow(rawNext)`，再以 `lastEventId = eventId` 调一次 `pickEligibleEventId` 得到新 `plannedEventId`，返回恢复非空 `nextStart` 的新调度状态（`telegraphedForStart: null`）。
- 上述纯函数共同保证：**`initSchedule(seed)` 后连续模拟 50 次 `activateSchedule → completeEvent` 的结果序列与里程完全确定**；所有计划窗口 `[start, end)` 均不与奶瓶雨保护区或 `[2820, 3200)` 相交；`preOverdriveOnly` 事件恒有 `endTrackPos <= 2800`；同一 `lastEventId` 不连续出现。
- 事件结束平滑淡出与调度解耦：**首次到达 `endTrackPos` 当帧**立即发一次 `eventComplete` 成就事件并调用 `completeEvent` 推进下一周期计划（`nextStart` 至少从 `endTrackPos + 180` 起算，绝不重叠）；同时 `activeVisual` 独立播放剩余淡出（`low_gravity` 0.9s、`neon_rush` 1.5s，淡出期间 `finishing=true`，不再生成新波次/红包/查岗新题，只把 blend 线性衰减回 0）。`DirectorSys.isEventOrFadeActive()` 只有在 `schedule.nextStart === null`（活动主体中）或 `activeVisual` 淡出未归零时返回 true（祝福草稿必须等它返回 false 才弹出，不在淡出中抢屏）。`resetGame` / `DirectorSys.reset()` 同步立即清空 `activeVisual`、所有 blend 与 timer，并令 `G.directorWorldScale = 1`。

**事件内生成物的“绝对里程晶格”规则（保证 30fps 与 144fps 刷出的位置一致）**：
- 每个事件开始时初始化自己的游标 `nextWaveTrackPos = startTrackPos + firstOffset`（如快递 `12m`、泡泡 `14m`、低重力奶瓶弧 `20m`）。
- 在 `play` 更新中执行确定性 `while (nextWaveTrackPos < Math.min(G.distance + 140, endTrackPos))` 循环：每次在**精确坐标 `nextWaveTrackPos`** 生成这一波物体，然后调用专属 `eventRng` 把游标推进固定区间随机量（如快递 `+= eventRand(9, 14)`）。若游标位置 `< G.distance + 8`（已经在玩家身后/贴脸，正常情况因每帧最多推进 <1.2m 不会跳过，断帧恢复时可能出现），则只推进游标与消耗同样的 `eventRng` 次数，**不生成贴脸物体**。
- 这样刷怪波次的数量、坐标、种类序列只取决于 `(seed, startTrackPos, G.distance)` 跨越的晶格集合，与帧率无关；从不在 `setTimeout` 回调或真实时钟秒数里生成场景物体。事件内纯 UI 计时（如老师查岗出题倒计时）按游戏 `dt` 递减，奖励奶瓶生成位置用前方固定偏移 `G.distance + 36`（奖励奶瓶不是障碍，位置轻微帧差不影响可解性）。
- 运行期互斥开启规则（全部并入上面纯函数 `canActivateAt` / `rescheduleAfterBlock` / `completeEvent`）：另一个事件主体或淡出未结束（`isEventOrFadeActive()`）、火箭飞行（`G.sprint > 0`）、非 `play` 状态、老师贴身追捕（`G.chaseActive`）、窗口静态保护区相交，任一成立则不开启；因动态状态（火箭/追捕）阻塞且 `distance > nextStart + 20` 时按 `rescheduleAfterBlock` 一次性对齐到 10m 网格顺延；跨草稿里程时草稿等 `isEventOrFadeActive() === false` 再弹（草稿本身冻结世界，玩家安全选择）。

六种事件具体规则：

| ID / 名称 | 视觉与预告 | 核心机制 | 安全约束 |
| :--- | :--- | :--- | :--- |
| `parcel_storm` 📦 **快递爆仓** | 纸箱雨贴纸横幅、橙黄胶带色路灯光带；语音“快递爆仓，纸箱随便撞！” | 每 `9–14m`（用独立 `eventRng`）生成一波定制纸箱阵：软纸箱 `parcel`（`STREET_TOP.parcel = 0.65`）每波 2–3 个分布在不同车道（可出现在保留道，因为无害），`ironbox` **到付铁箱**（`STREET_TOP.ironbox = 0.80`）每波最多 1 个且必须通过下方 4 层硬约束。软纸箱在 `checkCollisions` 通用障碍分支之前拦截（`o.type==='parcel'`）：`o.resolved=true`，不掉盾、不踉跄、不断连，`grantRunBottles(1, { countAsPickup: true })` 一次（前 60 个给奶瓶，超出只给连击/技巧分，不发奶瓶也不触发 coin 事件）+ `addCombo(1)` + 能量 `+4` + 纸箱彩屑飞散 + 清脆纸箱音；玩家在地面 `py < top` 或擦边都会撞碎它（高度判断沿用原碰撞：若 `G.py >= top - FLOOR_EPSILON` 表示跳过箱子顶，则不撞碎继续飞，视觉不矛盾）。铁箱顶高 `0.8m` 必须跳或换道（滑铲不免疫，与 alarm 一致）。 | 铁箱走 4 层硬约束 + BFS，绝不进保留走廊或基础跳/滑动作保护区。 |
| `low_gravity` 🪐 **晚风低重力** | 蓝紫晚霞渐变、漂浮粉笔云与上升光粒；横幅“重力请假中” | 低重力混合权重 `lowGravBlend` 在开始后 `1.0s` 从 `0` 平滑升到 `1`，到 `endTrackPos` 后在 `0.9s` 平滑回到 `0`（淡出期停止生成新高空奶瓶串，物理参数跟 blend 平滑恢复）。峰值 `gravityFactor = 1 - 0.42*lowGravBlend`（峰值 `0.58`，有效重力 `GRAVITY*factor = 15.08`）；普通地面跳与土狼跳共用 `doJump()` 后半段，起跳初速统一乘 `jumpVyFactor = 1 + 0.12*lowGravBlend`（峰值 `vy=9.408`，单跳理论高度 `≈2.93m`，原 `1.36m`）。二段跳速度用当前有效重力按固定增高公式计算（见 4.4）。土狼有效时间乘 `1 + 0.76*lowGravBlend`（峰值约 `0.15s`）。在三条道 `y=2.1~2.8m` 生成高奶瓶弧线与风环。设软天花板 `py <= 7.2m`（超过则 `vy = Math.min(vy, 0)`）。若中途捡到火箭（`G.sprint>0`），火箭分支照常优先接管飞行与降落，重力 blend 照常衰减/结束。 | 由调度器保证 `endTrackPos <= 2800`；事件自身不生成任何实心障碍，原有安全道的跳/滑动作照常可通；高空奶瓶串落点 5m 内不新增事件障碍。 |
| `teacher_quiz` 🙋 **老师动作查岗** | 懒加载独立实例化一次 `Models.doubaoFallback()` 得到全新程序化老师 Group（自带 `userData.arms` 左右手臂 Group，**绝不 clone 蒙皮骨骼 chaser、也绝不动全局追玩家的 chaser/chaserBackup**）；开启时放到镜头左侧路缘 `x = -4.05, z = -8.5`（在跑酷车道碰撞区之外，无碰撞逻辑），入场 0.6s 由 x=-6 滑入，挥臂用 `arms[1].rotation.x` 周期摆动与身体轻微起伏，头顶挂一个池化 Sprite 标签“查岗!”，结束时 0.6s 滑出并 `visible=false`；顶部下方出粉笔黑板指令卡 | 出题精确时间表：事件主体开启后 `quizClock` 初值 `1.5s`（首题在主体开始后 1.5s 出现）；每次答题窗口固定 `2.4s`（期间有玩家匹配动作立即判对结束本题，倒计时归零未做判超时结束本题）；本题结束后间隔 `1.8s` 再出下一题；每个 360m 事件主体最多出 `5` 题（`quizCount` 达 5 后不再出）；非 `play` 或追捕中答题计时**冻结暂停**（不清题不超时，恢复后继续当前剩余窗口），主体到达 `endTrackPos` 时清空未答窗口且不再补题（不触发失败处罚、不重置历史连续答对 `quizStreak`）。题目动作池固定为 `jump`（窗口内完成一次地面或土狼普通起跳；二段跳不算）、`slide`（窗口内触发滑铲或空中急坠）、`lane`（窗口内 `G.lane` 实际改变）三种，用**三项洗牌袋（Fisher–Yates 打乱 `['jump','slide','lane']` 顺序依次弹出，袋空再重洗一袋）**：因为每袋三项各出现一次，数学上保证任意连续两题跨袋也最多同种 2 次、绝不连续 3 题相同，且洗牌次数确定可复现。成功：能量 `+12`、`grantRunBottles(2, { countAsPickup:false })`（礼包入口）、`addCombo(2)` 并刷新连击计时、黑板打绿勾、`achRecord('director', { kind:'quizResult', correct:true })`；连续成功 3 题额外在前方安全晶格放 8 个奶瓶奖励（额外奶瓶不再重复给查岗 2 瓶奖励，仅吃瓶自然入账）。失败/超时：`achRecord('director', { kind:'quizResult', correct:false })`，只做调侃弹字与老师立牌摇头（`rotation.z` 左右摆），**不掉血、不触发追捕、不清连击、不扣奶瓶**。 | 非惩罚性小游戏，动作不要求特定车道，任何时候不破坏地面可解性。进入被捕过场或事件结束时立即清空当前未答题目（不触发失败处罚、不重置历史 `quizStreak`，因为非作答行为中断不惩罚）。 |
| `magnet_tide` 🧲 **奶瓶磁场潮汐** | 左右交替青/品红磁极门柱贴图、空气磁感线（轻量 Points 流） | **只改变奶瓶（coin/powder）的位置与奖励，不生成或移动任何障碍**：每 `2.6s` 切换一次磁极方向（交替左/右），磁极激活侧外车道（左极→左道、右极→右道）生成一条斜向“风口奶瓶串”（每串 8 个，跨 24m，从中间道斜连到目标外道）并给外道奶瓶 `×2` 奶瓶币收益（每颗普通奶瓶在磁潮期若 `wx` 接近当前极性目标外道 `|o.wx - targetLaneX| < 0.6` 则 `+2🍼` 而非 +1）；地面同时有青色箭头指示当前高收益道。玩家被贪心吸引到外道时，原基础刷怪安全走廊本身仍可无伤通过。磁潮期常驻弱磁吸 `6m` 让贴外道更容易吃到奖励。 | 不动障碍、不改速度；收益诱导但绝不把地面玩家推进必撞位（外道本来就是基础生成器的合法车道，且有 6m 磁吸容错）。 |
| `neon_rush` 🌃 **放学霓虹冲刺** | 天空/地平线在 `neonBlend`（主体 0→1 用 1.2s 平滑过渡，跨越 `endTrackPos` 后 1.5s 平滑归 0）下混入霓虹紫蓝晚霞、路侧霓虹灯带点亮、电子鼓点滤波增强 | 按里程窗口结束：`endTrackPos - startTrackPos = 360m`（`endTrackPos`/`startTrackPos` 全程统一字段名，禁用 `endDistance/startDistance`）。`G.distance` 与最佳分公式不改。事件本身提供速度系数 `1 + 0.12*neonBlend`，实际传入 `advancePlayer` 的前进速度严格按 4.2 公式 `Math.min(35.5, runningSpeed(G.distance)*(1+0.12*neonBlend)) * G.directorWorldScale`（因此可与主动技慢放 `0.48` 正常相乘叠加，互不打断）。红包按里程刻度发放：`nextNeonRedPacket = startTrackPos + 50`（绝对里程晶格），每跨过一个 `+50m` 刻度且未进入 `finishing` 时发一次 `grantRunBottles(5, { countAsPickup:false })` 与 `+8` 能量，最多 6 次（刻度值只递增 50m，故与帧率无关）。同时事件主体未 `finishing` 期间基础障碍生成 `gap` 乘 `1.2`（间距放大 20%）。 | 速度提升 12% 但刷怪间距放大 20%，单位距离/时间决策压力不增；预留走廊规则不变。调度器保证 `endTrackPos <= 2800`。 |
| `bubble_lane` 🫧 **泡泡弹射带** | 青绿透明大泡泡沿地面漂浮、弹力波纹；横幅“踩泡泡，弹上天！” | 每 `14–20m` 在**非保留安全走廊**车道放一个非伤害触发器 `kind:'pad', type:'bubblepad'`（`trackPos` 波内最多两两间隔 ≥ 车道宽度，绝不与 `bing` 等 overhead 障碍同车道重叠）：玩家经过水平判定 `|z|<=1.2`、`|o.wx-G.px|<=1.05` 且 `G.py < 0.7` 时触发 `triggerBouncePad`：`effGravity = GRAVITY * currentGravityFactor()`，`G.vy = sqrt(2 * effGravity * 2.6)`（无论是否在低重力，恒定弹到 `2.6m` 高度），`G.py = max(G.py, 0.05)`、`G.grounded=false`、`G.jumping=true`、`G.surface=null`（若在车顶上踩不到地面泡泡，因为 py>=2.5 不满足 `<0.7`）、`G.pendingSlide=false`、`G.sliding=0`、`o.resolved=true` 并播放 Boing 合成音与泡泡破裂粒子；同时沿该弹跳抛物线预放 7 颗高空奶瓶（生成时按抛物线计算 `y`）。 | 泡泡在**非保留走廊**，踩不踩由玩家决定；不踩留在地面毫无影响。生成点车道在 `[pos, pos + 30]` 内不得已有 `bing` 或平顶卡车无斜坡封道（检查现有 `G.objects` 及当前基础生成位置，若冲突则换到别的非保留空道或本波跳过）。 |

**`G.openLane` 保留走廊与基础障碍保护区的精确定义（游戏侧维护）**：
- 源码实测：游戏用 `G.openLane`（`LANE_X` 值 `-2.4 / 0 / 2.4`）维护基础安全通道，全文件只有 3 处赋值（约 line 1038 / 1076 / 1171），统一改为调用 `assignOpenLane(nextX)` 写入 `G.openLane` 并维护历史。注意 `openLane` 在狂暴期有 62%→75% 概率被放置 `openBlocked`（`low` 低栏 0.7m 需跳，或 `bing` 画饼需滑）——所以安全走廊含义是“存在一条基础跳/滑动作可通过的路线”，不是“完全不按键也畅通”。
- 保留集合 `directorReservedLanes`：始终含当前 `{ x: G.openLane, untilPos: Infinity }`；每次 `assignOpenLane` 使值变化时追加 `{ x: 旧openLane, untilPos: G.distance + max(32, speed*1.35) }`；若新旧 `x` 相隔 2 条道（`-2.4 ↔ +2.4`），再额外保留中间道 `x=0` 到 `untilPos = G.distance + max(38, speed*1.45)`。每帧清理 `untilPos < G.distance` 的过期项。
- 导演唯一实心新障碍 `ironbox` 必须同时通过以下 **4 层硬约束**，任一不满足就不放铁箱（改为软纸箱或本波跳过）：
  1. **保留走廊**：候选 `trackPos` 落在 `[G.distance - 2, G.distance + 95]` 内时，`|c.wx - reserve.x| >= 1.45`（对所有未过期保留道）。
  2. **基础低障/画饼动作走廊保护**：扫描当前 `G.objects` 中所有 `kind==='obs'`、非货车、未销毁、且（`STREET_TOP[o.type] <= 0.85`（如 alarm/gang/chalk）或 `o.type === 'bing'`）的实体，取其纵向动作保护区 `[o.trackPos - 14, o.trackPos + max(34, speed*1.45)]` 与横向区间 `[o.wx - 1.45, o.wx + 1.45]`（`chalkPending` 预警粉笔也包含在内）；候选铁箱与该矩形相交即禁止（保证跳栏滞空/落地段和滑铲段不会落进铁箱）。
  3. **物体不重叠与反应间距**：候选铁箱与 `G.objects` 现有所有非软 `obs`/货车包络框（货车含全长与斜坡）横向重叠 `<1.8` 时纵向净距必须 `>= 7m`；候选铁箱之间若横向间距 `<3.6`（同道或相邻道），纵向间距必须 `>= 12m`（防止两排铁箱形成无法横穿的错位墙）。
  4. **动态地面轨迹 BFS**：通过前 3 条几何约束后的铁箱候选仍逐个经 `TrackSafety.filterSolidPlan` 验证，保证从玩家当前 `G.px` 出发存在不撞上任何已接受铁箱的地面横移轨迹。
- 若某时刻三条道都被上述保护区覆盖，本波铁箱全部降级为软纸箱——宁少一波铁箱也绝不吃无解伤害。

### 4.4 里程碑三选一「梗祝福」与组合进化

- 触发与顺延唯一规则（**没有 260m 硬上限、也绝不打断当前事件**）：
  - 只在导演模式、非挑战、非 `debugRun` 开启（若 debug 测试用显式接口直接调开草稿则只测 UI 不写成就钱包）。维护整型队列计数 `pendingDraftCount`（初始 0，上限 3）与游标 `nextDraftMilestone`（初始 `800`）：每当 `G.distance >= nextDraftMilestone` 时执行 `pendingDraftCount = Math.min(3, pendingDraftCount + 1); nextDraftMilestone += 800;`（循环处理跨越多里程碑的情况，绝不漏记或重复记同一个里程碑）。
  - 每次选择一张祝福卡后，设 `pendingDraftCount -= 1`（最少 0）并设 `draftCooldownTimer = 6` 秒（真实游戏 dt 递减，仅 play 时递减），防止连续排队的两张卡背靠背弹出。
  - **弹出条件（必须全部同时满足）**：`G.state === 'play'`、`pendingDraftCount > 0`、`draftCooldownTimer <= 0`、`!DirectorSys.isEventOrFadeActive()`（当前没有活动异变主体也没有淡出收尾）、`!G.chaseActive`（无老师贴身追捕）、`G.sprint <= 0 && G.jetDescent <= 0`（不在火箭/急坠）、`!inBonusBand(G.distance)`（不在奶瓶雨走廊）、不在狂暴转场过渡 `[2940, 3060]` 内。
  - **为什么不会饥饿**：因为 `pendingDraftCount > 0` 或 `draftCooldownTimer > 0` 时 `suppressForDraft=true` 会禁止开启**任何新的**异变事件（已通过 `canActivateAt` 接入），所以一旦当前正在进行的异变主体跨过其 `endTrackPos`（剩余最多 ≤360m）并完成 ≤1.5s 淡出，只要没有追捕/火箭，草稿立刻弹出；追捕或奶瓶雨都是有限时长的状态，结束后立即弹出。既不强行打断进行中的事件/追捕，也绝不会被后续新事件无限插队。
- 弹出时游戏完全冻结：
  - 设 `G.state = 'draft'`，`activeTouch = null`、`G.jumpBuffer = 0`、`G.pendingSlide = false`、`needsRender = true`。
  - **源码核对**：`game.js` 的 `loop(now)`（line 3911–3916）原文为 `if (G.state !== 'pause' && G.state !== 'over') { update(dt); const chaserSurface = updateChaser(dt); updateActorShadows(chaserSurface); needsRender = true; }`——必须把判断改成 `if (G.state !== 'pause' && G.state !== 'over' && G.state !== 'draft')`，否则 `draft` 仍会调 `update(dt)` 害死玩家！冻结期间不执行上面三行更新，仅由下方已有的 `if (needsRender) { ...渲染...; needsRender = false; }` 在刚进 draft 时渲染一帧静态画面（overlay 加半透明深色底 + `backdrop-filter: blur(5px)`），不推进 `G.distance`、`G.t`、障碍/老师/计时器。键盘 `P/Esc` 在 draft 状态不能关闭或恢复游戏；`window.blur`/`visibilitychange` 只在 `G.state==='play'` 调 `togglePause(true)`（已有逻辑天然跳过 draft），从后台回来仍处于 draft。
  - 恢复选择后：给 `G.invuln = max(G.invuln, 1.4)`（已有无敌字段），用倒序 splice + `release` 直接回收距离玩家 `<6m`、横向 `|o.wx - G.px| < 1.5` 的非货车障碍（不调 `throwObstacle`、不加连击/奶瓶，纯安全清场），清空同样距离内的 `chalk`，确保“选完牌不被贴脸杀”，且 `pendingDraftCount` 已减 1、`draftCooldownTimer = 6`。
- 卡片抽取纯逻辑 `DirectorCore.drawDraft(draftState)`：
  - 候选 12 个祝福，每个 `maxLevel` 见下表，已满级祝福不再进入牌池；每次 3 张卡牌 ID 互不重复；若某祝福 Lv0→Lv1 且与已拥有祝福能形成未激活组合，给该卡 1.6 倍权重并在卡面右上角标“✨可进化”角标。
  - 稀有度权重基础：普通 `62%`、稀有 `30%`、史诗 `8%`；连续 3 次三选一没有出现史诗卡后，第 4 次保底至少 1 张史诗（牌池仍有未满史诗时，重置计数）。每 3 张卡 rarity 独立按权重抽但去重祝福 ID。
  - 特殊金色「进化卡」：只要存在已满足条件但尚未激活的羁绊，**下一次草稿必在第 1 张槽位放该羁绊的金色进化卡**（若有多个满足，按羁绊定义顺序取；若槽位已满则替换普通第 1 张，不进普通去重冲突）。选进化卡不占用普通祝福位，激活组合效果；若玩家不选它而选了别的，下次满足条件仍会再出现（不丢羁绊）。
- 交互与可访问性：
  - 全屏 `#draft-overlay`（`role="dialog" aria-modal="true" aria-labelledby="draft-title"`），三张竖版卡牌显示图标、稀有度色边、名称、当前等级 `Lv.0→Lv.1`、一句话精确数值效果、底部快捷键角标 `1` `2` `3`。
  - 键盘 `1/2/3` 直选、`←/→` 移动焦点、`Enter/Space` 确认；触屏点击卡片；`Tab` 焦点限制在 3 张卡内循环。打开时 capture 阶段监听并 `stopImmediatePropagation()`，防止底层跳跃/暂停键触发。
  - 选完关闭 overlay，`G.state = 'play'`，`needsRender = true`，`AudioSys.duckBGM(false)`，`lastTime = performance.now()`（`loop` 使用的外部变量名就叫 `lastTime`，约 line 3864；dt 本身已 clamp 到 `0.05`，显式重置 `lastTime` 双保险）。
  - 左侧 HUD 已有 `#powerbars` 下方加一条紧凑 `#blessing-strip` 小图标（最多显示 6 个 + `+N`，点击/键盘聚焦可看当前构筑小气泡，暂停面板和结算页展示完整构筑列表与已激活羁绊）。

**12 种祝福（精确数值）**：

| ID | 名称 | 稀有度 | 满级 | Lv1 效果 | Lv2 效果 |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `spring_knees` | 弹簧膝盖 | 稀有 | 2 | 解锁 **1 次二段跳**（在空中未落地且非火箭状态时按跳，清除 `pendingSlide/sliding`，按固定增高 `1.05m` 给二段跳速度并播放翻转动作） | 二段跳增高目标从 `1.05m` 提高到 `1.35m`，并在每次二段跳起跳点触发一次半径 `12m` 的瞬时吸瓶脉冲（把半径内奶瓶置为现有磁吸飞行态，不与下方 `ev_galaxy_straw` 的 22m 持续脉冲冲突） |
| `greedy_mouth` | 奶瘾犯了 | 普通 | 2 | 普通奶瓶收益乘区额外 `+50%`（见下方精确 `collectCoin` 小数入账规则） | 普通奶瓶收益乘区额外合计 `+100%`，且吃瓶充能 `+50%` |
| `near_miss_fan` | 刀尖舞者 | 普通 | 2 | 擦身而过技巧加分 `×1.5`（在基础加分上乘），在基础充能 `+10` 之上**额外** `+4` 能量（单次擦身合计 `+14` 能量） | 擦身技巧加分 `×2`，基础充能之上**额外** `+8`（合计 `+18` 能量） |
| `roof_king` | 屋顶之王 | 普通 | 2 | 车顶连跳/落点技巧加分 `×1.5`，在车顶落点基础充能 `+8` 之上**额外** `+6` 能量（合计 `+14`） | 车顶技巧加分 `×2`，车顶落点基础充能之上**额外** `+12`（合计 `+20`），连击窗口额外 `+0.4s`（与 `combo_clock` 线性相加：`comboWindow() = 2.6 + 0.7*comboClockLv + (roofKingLv>=2 ? 0.4 : 0)`） |
| `magnet_soul` | 磁场体质 | 稀有 | 2 | 非火箭/非事件时拥有常驻弱磁吸半径 `7m` | 常驻弱磁吸半径提升到 `12m`（与道具磁吸取较大值，不叠双倍） |
| `ward_charge` | 护奶金光 | 史诗 | 2 | 解锁护奶罩：获得祝福时立即补 1 层；局内累计前进距离每 `750m`（仅未满层时累计进度，满层不囤进度）充能 1 层，层数上限 1。抵挡下一次本会导致踉跄或被抓的碰撞（含货车），不耗商店金牌 `passUsed` | 充能间隔缩短为 `550m`，层数上限提高到 `2`（升到 Lv2 瞬间若当前上限提升也立即 +1 层至新上限） |
| `combo_clock` | 心流延时 | 普通 | 2 | 连击超时时间由 `2.6s` 延长到 `3.3s`（所有给 `G.comboTimer` 赋值的地方统一走 `comboWindow()`，HUD 连击进度条比例用 `G.comboTimer / comboWindow()`；仅当 `G.comboLockTimer > 0` 时连击计时器不衰减） | 延长到 `4.0s` |
| `smash_party` | 肘击派对 | 稀有 | 2 | 光盾/火箭的普通肘飞（非 `free` 调用）非货车障碍技巧加分 `×2`；每第 2 次普通肘飞（本局计数器 `smashCounter % 2 === 0`，纯计数确定性，不用随机数）向左右相邻车道各溅射肘飞最近 1 个 `8m` 内小障碍 | 每次普通肘飞都触发溅射，两侧 `10m` 内各最多 2 个小障碍，溅射得分同样 `×2` |
| `skill_battery` | 显眼包电池 | 普通 | 2 | 主动技能量上限降到 `85` | 能量上限降到 `70`，且释放主动技后立即返还 `20` 能量 |
| `slow_coach` | 老师掉鞋 | 普通 | 2 | 老师贴身追捕持续时间 `-0.8s`（在 `startChase` 计算 `G.chaseDuration` 处减去该值并 `Math.max(2.5, ...)` 兜底），受撞僵直 `bodyMotion('Stumble', dur)` 的 `dur` 乘 `0.85` | 追捕时间共 `-1.6s`，受撞僵直乘 `0.75` |
| `slide_pro` | 奶蛋宗师 | 普通 | 2 | 所有地面滑铲时长赋值（`doSlide` 与落地 `pendingSlide` 处）统一改走 `slideDuration()`：由 `0.75s` 提到 `0.95s`，滑铲穿过 `bing` 画饼时 `G.bonusScore += 25`（只加技巧分，不加奶瓶钱包） | `slideDuration()` 为 `1.10s`，穿过 `bing` 时 `G.bonusScore += 50` |
| `lucky_fountain` | 奶瓶锦鲤 | 史诗 | 2 | 每 `26s` 游戏时间（仅 play 状态计时）在玩家前方 `32m` 找一条在 `[pos, pos+22m]` 内无任何非软障碍与货车的车道，生成一列 7 颗奶瓶；找不到干净车道则顺延 3s 重试 | 每 `18s` 生成一列 10 颗奶瓶（同样过安全检查） |

**`greedy_mouth` 与磁潮奶瓶的自然拾取公式（只在 `collectCoin` 内改 `gain`，绝不另调 `grantRunBottles`）**：
- 源码 `collectCoin` 原 `baseGain = (G.doubleMilk ? 2 : 1) * (G.distance >= OVERDRIVE_START ? 2 : 1)`；导演模式把它替换为纯整数公式：
  `gain = Math.round(baseGain * (1 + 0.5 * greedyLevel)) + (isMagnetTideOuterCoin(o) ? baseGain : 0)`
  - `greedyLevel` 取 `0/1/2`：`multBonus` 分别为 `1 / 1.5 / 2`（`baseGain=1` 时三档得 `1/2/2`；`baseGain=2` 时三档得 `2/3/4`；始终 `Math.round` 得整数，无小数累加器）。
  - `isMagnetTideOuterCoin(o)` 只在 `magnet_tide` 主体活动（非淡出）且 `|o.wx - activeOuterLaneX| < 0.6` 且 `o.kind === 'coin'` 时为 true，额外 `+baseGain`（外道奶瓶翻倍）。
  - 计算后走 `collectCoin` 原有**唯一一次** `o.resolved = true; G.coins += gain; ... achRecord('coin', { amount: gain, fromMagnet })`，自然完成商店钱包入账（绝不再调 `grantRunBottles` 或 `ShopSys.addBottles`）。奶粉 `powder` 不受 greedy/magnetTide 翻倍（保持奶粉原有 5/10 与狂暴倍率）。
  - `greedy_mouth` Lv2 吃瓶充能 `+50%` 指 `collectCoin` 给技能充能的那次调用 `addSkillEnergy(0.35 * (greedyLevel >= 2 ? 1.5 : 1))`。

**局内奶瓶与商店钱包统一入账（源码核对后的硬约束，杜绝重复或漏加）**：
- 源码核对结论：`achRecord` 首行先调 `AchievementSys.record(ev, payload)`，随后对 `'coin'/'powder'/'meme'` 再调 `ShopSys.addBottles(payload.amount)`（共一次商店入账）。`AchievementSys` 的 `'coin'` 分支会增加成就统计 `s.totalCoins += amount` 与 `run.coins`（并触发奶瓶数成就解锁检查），但钱包由 `ShopSys` 管。`ShopSys.addBottles(n)` 默认 `fromRun=true`，同时增加 `data.bottles`（钱包）、`totalEarned`、`currentRunEarned` 与 `data.lastRunBottles`；结算 `finishRun(G.coins)` 仅在 `G.coins > currentRunEarned` 时补差额。因此只要局内每笔奖励让 `G.coins` 与 `ShopSys` 的 `currentRunEarned` 同额增加，结算差额即为 0。
- `grantRunBottles(n, options = {})` 精确语义（`n = Math.floor(Number(n)||0)`，若 `n <= 0` 立即 return）：
  - 默认 `walletOnly = options.walletOnly ?? (G.state !== 'play')`（**非 play 状态例如菜单/结算自动只发商店钱包**，绝不改菜单态 `G.coins` 或 `currentRunEarned`）。
  - **若 `G.debugRun` 为 true（测试防刷）**：只做 `if (!walletOnly) G.coins += n`（用于界面碰撞测试），**绝不调用 `ShopSys.addBottles`，也绝不调用 `achRecord`**，随后 return。
  - **正常局内分支（`walletOnly === false`）**：执行 `G.coins += n`；随后：
    - 若 `countAsPickup === true`（**只允许“软纸箱撞碎”这一个调用场景传入 true**）：调用一次 `achRecord('coin', { amount: n, bonus: true })`（内部一次给商店入账 `n`，并计入吃瓶成就 `totalCoins`；调用方不可再手动调 ShopSys）；软纸箱每局超过 60 个后不再给奶瓶，只给连击与 `bonusScore`。
    - 若 `countAsPickup === false`（冲击波清场、查岗奖励、祝福/红包/每日任务礼包等）：调用一次 `ShopSys.addBottles(n)`（默认 `fromRun:true`，商店钱包与 `currentRunEarned` 同步 +n，结算差额为 0；**绕过 AchievementSys `'coin'`**，因此成就统计 `s.totalCoins` 不变）。
  - **纯钱包分支（`walletOnly === true` 且非 `debugRun`）**：仅调用一次 `ShopSys.addBottles(n, { fromRun: false })`（钱包 +n，不改 `currentRunEarned`/`G.coins`，不影响局内结算），不调用 `achRecord`。
  - 软纸箱碰撞分支只调 `grantRunBottles(1, { countAsPickup: true })` 一次，另加 `addCombo(1)`、`+4` 技能能量与 `G.bonusScore += 15`，不在碰撞分支手动再加 `G.coins`。每日任务奖励在 `recordDailyMetric` 返回 `newlyCompleted` 时由桥接层调用一次 `grantRunBottles(reward, { countAsPickup: false })`（自动按当前 `G.state` 走局内或纯钱包分支）。
  - 正常非 debug 局内测试断言：一次 `walletOnly:false` 奖励 `n` 后，`G.coins` 增量、`ShopSys.getState().bottles` 增量、`lastRunBottles`（`currentRunEarned`）增量全部**精确等于 `n`**；`countAsPickup:false` 奖励前后 `AchievementSys.getState().stats.totalCoins` 不变；`debugRun:true` 时三者中的商店钱包与成就统计增量都为 **0**（只有 `G.coins` HUD 变）。
- **已发现的真实性能 Bug 顺带修复**：`ShopSys.addBottles` 目前在每次吃一颗奶瓶时都同步执行 `saveData()` → `localStorage.setItem`（磁吸或奶瓶雨一秒几十次同步磁盘 IPC 阻塞帧）。直接照搬 `achievements.js` 已有的 `dirty + saveTimer + scheduleSave + saveNow + requestIdleCallback` 模式：内存数据与 `notifyChange` 立即更新（首页角标实时跳），`addBottles` 调用 `scheduleSave()`（`delay` 设 `150ms`，`requestIdleCallback` 超时 `400ms` 写一次）；`finishRun`、`consumeRunLoadout`、购买/装备/重置仍立即调 `saveNow()` 强制落盘。`ShopSys` 与 `AchievementSys` **各自在 return 对象中导出 `flushSave()`**（实现 `function flushSave() { if (dirty || saveTimer) saveNow(); }`——两者都有 `dirty` 和 `saveTimer` 或 ShopSys 新增同名局部变量）。两者各自在模块内注册 `pagehide` 和 `visibilitychange`（hidden 时）调用 `flushSave()`。所有存档导出、自动备份、导入前快照先调 `ShopSys.flushSave?.()` 和 `AchievementSys.flushSave?.()`，保证读到的 localStorage 是最新内存状态。

**二段跳精确物理**：
- `G.airJumpsUsed` 在落地/踩上货车坡道或车顶/缓冲垫起跳/开局重置为 `0`（普通地面/土狼跳不计入 `airJumpsUsed`，只标记已离开地面；每次离地后可用二段跳次数 = `spring_knees` 存在 ? `1` : `0`）。
  - **二段跳唯一权威公式（固定增高，不用“初速百分比”以免混淆）**：`riseHeight = springLv >= 2 ? 1.35 : 1.05`（米），`vy = Math.sqrt(2 * currentEffGravity * riseHeight)`，其中 `currentEffGravity = GRAVITY * currentGravityFactor()`（与 `advancePlayer` 非火箭分支用同一个 `currentEffGravity()` 函数，含低重力 `0.58` 系数，不包含火箭 `jetDescent` 的 0.65 因为火箭期禁止二段跳）。删除任何“初速提高 12%”的提法。
- `maxAirJumps` 只由 `spring_knees` 决定（0 或 1）。

**护奶罩免伤精确接入（`tryConsumeWardSave()`）**：
- 状态存 `G.wardCharges` 与 `G.wardProgress`（距离米），`resetGame` 时若祝福不存在清 0（新选祝福时按上面规则补层）。
- `game.js` 新增 `tryConsumeWardSave()`（仅当 `G.state==='play'`、`G.invuln<=0`、且 `G.wardCharges>0` 时消耗 1 层并执行免伤）：
  - 设置 `G.invuln = 2.8; G.grace = 0; G.chaseActive = false; G.chaseFromStumble = false; G.chalkTeacherT = 0; G.jumpBuffer = 0;`（不清已有连击、不 `breakCombo()`），对距离玩家 `<8m`、同车道 `|wx-px|<2.4` 的非货车障碍通过**倒序遍历 `G.objects` 直接 `splice(i,1)` 并 `release(o)`**（先 `o.resolved = true`）干净移除——不调 `throwObstacle` 所以绝不误扣 `G.shield` 或发肘击事件；发出金色光环/彩带、`popup('🍼 护奶金光挡下撞击！')` 与合成护盾音效，返回 `true`。
  - 调用点两处保证覆盖：① `crash()` 开头（state 检查之后、`tryPassSave()` 之前）；② `hitObstacle(o)` 在 `if (G.invuln > 0) { ... return true; }` 分支之后、标记 `destroyed`/`breakCombo` 之前（让 `hitObstacle` 所有“已处理/免伤/进入过场”分支返回 `true`，只有普通首次踉跄分支返回 `false`；`handleTruckContact` 改为 `if (hitObstacle(truck) || G.state !== 'play') return;` 防止免伤后又被侧撞推位，初始 `G.grace>0` 回退分支也 `if (!hitObstacle(truck)) ...` 或直接调用后 return）。
  - 优先级：玩家有免费护奶罩时优先消耗护奶罩，商店购买的免交金牌（`G.passUsed`）留到护奶罩用完后再救命（玩家买了道具不吃亏）。以上行为写单元/浏览器测试断言 `passUsed` 在有护奶罩碰撞后仍为 false。

**3 组组合进化（金色卡，自动拥有前置祝福即满足）**：

| 羁绊 ID | 名称 | 前置 | 效果 |
| :--- | :--- | :--- | :--- |
| `ev_galaxy_straw` | 🌌 银河吸管 | `spring_knees` + `magnet_soul`（各 ≥Lv1） | 每次二段跳触发一次半径 `22m` 的全高度奶瓶吸引（`py` 高度差放宽到 9m），持续 2.5s 的彩虹拖尾 |
| `ev_showstopper` | 💥 全场焦点 | `near_miss_fan` + `smash_party`（各 ≥Lv1） | 每次擦身而过立即获得 `+12` 额外能量（叠加祝福本身充能），且擦身后 `3s` 内下一次撞飞小障碍必定触发满额双侧溅射 |
| `ev_endless_cut` | ♾️ 无限加更 | `skill_battery` + `combo_clock`（各 ≥Lv1） | **统一 5 秒加更窗口，对三种主动技能效果完全一致**：每次成功释放任意主动技（`shockwave`、`timewarp`、`guardian` 一视同仁）立即设 `comboLockTimer = 5` 并把 `comboTimer = comboWindow()` 刷新满；在 `comboLockTimer > 0` 的 5 秒内（按未缩放游戏 dt 递减，与其他技能剩余时长无关）连击计时器不衰减；`comboLockTimer` 从正数降到 ≤0 的那一帧再执行一次 `comboTimer = comboWindow()` 并把 `comboLockTimer` 归零（本效果不返还能量，能量返还只来自 `skill_battery` Lv2 的 +20） |

### 4.5 个人最佳“影子奶娃”

- **口径分离（源码核对后定死）**：原版 `G.score = Math.floor(G.distance) + G.bonusScore`（含技巧加分），`showGameOver` 里 `isRecord = DEBUG_START_DIST === 0 && G.score > G.best`，并把 `G.score` 存进 `naiwa-best-distance`。**原版全局最佳 `G.best`、`naiwa-best-distance`、`isRecord` 与首页“最佳”显示逻辑 100% 不改**（`?seed=` 挑战局也照旧按原逻辑写 `naiwa-best-distance`）。影子专用“模式最佳里程”是另一套纯物理米数口径：`naiwa-best-by-mode-v1 = { director: 0, classic: 0 }` 存物理 `G.distance`，仅用于决定影子刷新与影子差值显示，绝不覆盖 `naiwa-best-distance`。
- 影子读写条件：键名 `naiwa-ghost-director-v1` / `naiwa-ghost-classic-v1`。`challengeState.active`（含 `?seed=` / `?target=` 挑战局）与 `?start=` 空降局或 `debugRun`（测试模式）**不读也不写影子文件，也不更新 `naiwa-best-by-mode-v1`**（但它们照常执行原版 `G.best`/`naiwa-best-distance` 逻辑，不受改动）。
- **固定四元组采样格式（全文统一，废除三元组写法）**：JSON `{ v: 1, mode, bestDistance, updatedAt, samples: [...] }`，其中 `samples` 是扁平**四元组**整数数组 `[tMs, xCm, yCm, distCm, tMs2, xCm2, yCm2, distCm2, ...]`（`samples.length % 4 === 0`）：
  - `tMs`：本局纯 `play` 累计时间毫秒——`game.js` 在 `G` 新增 `runPlayTime`（`resetGame` 置 0，仅在 `G.state==='play'` 的 `update(dt)` 内累加 `dt`；不用 `G.t`，因为 `G.t` 在 intro/dying 也涨），记录时 `tMs = Math.round(G.runPlayTime * 1000)`。
  - `xCm = Math.round(G.px * 100)`，`yCm = Math.round(G.py * 100)`，`distCm = Math.round(G.distance * 100)`。
  - 采样方式：进入 `play` 时先 push 第 0 个样本（`tMs=0` 的初始位置）；之后维护 `sampleAccum += dt`，每当 `sampleAccum >= 0.25` 时 push 当前四元组并 `sampleAccum -= 0.25`（严格只在 `G.state==='play'` 分支里做）。最多保留 **3000 个四元组**（`samples.length <= 12000`，约 50–65KB JSON，按均速可覆盖 >12km）；超出后停止追加新样本。
- 保存时机（在 `showGameOver` 或玩家中途退出已结算局统一收口一次，`G.ghostSavedForRun` 防重）：当非挑战非 debug 的正常局结束且本局有效样本数（`samples.length/4`）≥ 20 时，若 `Math.floor(G.distance) > (bestByMode[mode] || 0)`，写入新 `{ mode, bestDistance: Number((lastDistCm/100).toFixed(2)), updatedAt: Date.now(), samples }` 到对应 ghost 键，并把 `bestByMode[mode]` 更新为 `Math.floor(G.distance)`（存 `naiwa-best-by-mode-v1`）。
- 回放与视觉：
  - 新开局若存在对应模式影子（校验 `Array.isArray(samples)`、长度是 4 的倍数、`40 <= samples.length <= 12000`、数值有限且 `tMs` 非递减，不合格静默丢弃不崩）且设置“影子竞速”开启（默认开）且非挑战非 debug，在场景中创建一只**程序化半透明青蓝发光“影子奶娃”轮廓**（不 clone 蒙皮骨骼：圆润梨形身体 + 头顶小奶毛 + 背带线条 + 脚底光圈，统一透明材质 opacity 0.42 + additive 光晕 Sprite，头顶贴 Sprite 小标签 `最佳影子`）。对象预热池 1 个实例。
  - 插值方法 `sampleGhostAt(samples, targetMs)`：二分查找最后一个 `samples[i*4] <= targetMs` 的索引 `i`；若 `targetMs <= samples[0]` 返回第 0 点；若 `i` 是最后一点或 `targetMs >= samples[last]` 返回最后一点；否则在 `i` 与 `i+1` 间按 `alpha = (targetMs - t0)/(t1 - t0 || 1)` 线性插值 `xCm/100, yCm/100, distCm/100`。每帧 `ghostPose = sampleGhostAt(samples, Math.round(G.runPlayTime * 1000))`，模型世界坐标设为 `x = ghostPose.x`、`y = ghostPose.y`、`z = G.distance - ghostPose.dist`（与源码 `z = G.distance - o.trackPos` 完全一致：负 z 在前方；当玩家跑超 3000 样本后 `ghostPose.dist` 保持最后样本里程，影子停在终点等玩家超越，自然合理）。
  - 若影子距离玩家 `|ghostDist - G.distance| > 65m`（影子已跑远或落后很多）则隐藏 mesh，仅 HUD 小条继续显示差值；距玩家超过 65m 时不显示 3D 模型避免看不到或穿帮。
  - HUD 新增迷你胶囊 `#ghost-hud`（在连击徽标下方或顶部中央不挡视线处，竖屏缩为一行小字）：实时显示 `影子 +34m`（玩家领先，绿色）或 `影子 -18m`（玩家落后，蓝灰色）。
  - **首次超越事件**：当玩家从落后/持平状态首次跨到领先影子 `> 2m` 且影子已跑过 `80m` 时，弹字“🏆 超越最佳影子！”、粒子彩带、`+15` 能量，并发 `achRecord('director', { kind: 'ghostPass' })`（每局最多触发一次奖励，之后再次领先不重复刷能量）。

### 4.6 每日导演单（本地离线三任务）

- 存 `naiwa-daily-v1`：`{ date: 'YYYY-MM-DD'（本地时区）, tasks: [{ id, target, progress, reward, completed, rewarded }], variantSeed }`。
- 每天本地日期变化时按日期字符串 FNV 哈希生成新 seed 抽取 3 个任务，跨刷新不重置进度；奖励在达成瞬间自动发放（`+30/+40/+50🍼` 用安全礼包入口入账，弹提示“今日导演单达成 +40🍼”），不需要手动领取因此永不漏领。
- 任务池 10 种（挑 3 个不同类型的指标，避免同一天两个重复刷同一动作）：
  1. 单局跑过 `1000m`（目标跨局取最高单局 `max` 进度）
  2. 累计擦身而过 `12` 次（累计）
  3. 累计车顶连跳落点 `10` 次
  4. 单局最高连击达到 `30`（max）
  5. 累计撞碎快递纸箱 `30` 个（导演模式）
  6. 累计释放主动梗技能 `4` 次（导演模式）
  7. 累计查岗答对 `8` 题（导演模式）
  8. 累计完成祝福三选一 `4` 次（导演模式）
  9. 累计滑铲穿过画饼 `6` 次
  10. 累计使用光盾/冲击肘飞障碍 `25` 个
- 若玩家只玩经典模式，第 5–8 类导演专属任务不会在当天抽取时占满 3 个：生成规则固定保证 **3 个任务里最多 1 个“导演专属标签”任务**，其余从通用任务池抽，保证纯经典玩家也能完成至少 2 个（并在每日卡明确标出“导演限定”标签）。
- 首页放一个轻量入口按钮 `#btn-daily`（紧挨商店/成就行），角标显示完成数 `1/3`；点开弹窗展示 3 个进度条、奖励奶瓶数与完成印章，弹窗逻辑复用现有 modal 管理器与 Esc/焦点规则。

### 4.7 成就（50 → 60）与海报/结算

新增 10 项成就放入现有 5 个分类（不新增横向 tab）。源码核对：`achievements.js` 成就对象字段为 `id, cat, tier, icon, name, condText, summary, detail, teacherNote, goal, unit, progress`（隐藏彩蛋另带 `secret: true, hint`）；`loadState()` 只把 `defaultStats()` 的键名逐个按 `Number(parsed.stats[key])` 合并（非数值或负数回默认），因此 **`defaultStats()` 新增字段必须全部是数值**，禁止放数组（已触发事件集合用 6 位 bitmask 整数 `directorEventMask`）。`freshRun()` 增加本局计数 `dirParcels, dirDrafts, dirSkills, dirOverdriveEvents, quizStreak`（纯局内变量，不入 localStorage stats，新增或 reset 在 `freshRun()` 里）；本局峰值/最佳连续数同步写到数值 stats 字段供卡片进度条使用。在 `record` 新增 `case 'director'` 按 `payload.kind` 累计与解锁（该分支开头与现有 `'coin'` 一样检查 `if (!run.active) return;`，正常开局已触发 `runStart` 故 `run.active=true`；`debugRun` 由 `achRecord` 首行拦截不污染成就）。

已有 `RANKS` 原 8 阶阈值不动（`RANKS` 元素字段是 `{ min, icon, title, desc }`），末尾追加：
- `{ min: 53, icon: '🎬', title: '导演系系主任', desc: '整条街的剧本都归你管' }`
- `{ min: 60, icon: '🏆', title: '满编梗导大宗师', desc: '六十成就全收录，建议直接出道！' }`

`AchievementSys` 新事件统一走 `achRecord('director', { kind, ... })`。`director.js` 发出的 `kind` 清单：`eventStart`（正式开启，`payload.eventId`）、`eventComplete`（首次到达 `endTrackPos` 主体完成时发一次，`payload.eventId, startTrackPos`；提前被抓中断不发）、`parcelSmash`（撞碎软箱，计 `run.dirParcels`）、`quizResult`（`payload.correct` 布尔，对则 `quizStreak++` 错则归 0，更新 `s.bestQuizStreak`）、`draftPick`（`run.dirDrafts++`）、`skillUse`（`run.dirSkills++`）、`evolution`（`payload.activeCount` 当前已激活羁绊组数，在新激活一组或开新局/读档计算当前羁绊组数变化时发）、`ghostPass`（每局最多发一次）。`eventComplete` 时若 `eventId` 属于 6 事件位映射（`parcel_storm:1, low_gravity:2, teacher_quiz:4, magnet_tide:8, neon_rush:16, bubble_lane:32`）则 `s.directorEventMask |= bit`；**若 `payload.startTrackPos >= OVERDRIVE_START`（由于静态 `[2820,3200)` 区间保护，实际等价于 `startTrackPos >= 3200`，整个事件窗口完全位于 3000m 后的狂暴区）** 则 `run.dirOverdriveEvents++`（绝不按结束瞬间的浮点 `G.distance >= 3000` 把跨界事件算进来）。测试同时模拟“在 2700m 前结束（不可能跨到 3000）”与“`startTrackPos=2800` 合成负载”（若手动伪造 startTrackPos=2800 即使 end=3160 也不计狂暴事件），直接验证口径为 `startTrackPos >= 3200`（`>= OVERDRIVE_START` 在合法调度下等价）。

| id | tier / cat | name（图标） | 解锁条件与 `progress` 来源 | goal / unit |
| :--- | :--- | :--- | :--- | :--- |
| `dir_first` | common / skill | 导演首秀（🎬） | 首次自然完成异变；`s.dirEventsCompleted`（`eventComplete` 时 +1） | 1 次 |
| `dir_parcel_40` | common / item | 快递自由（📦） | 单局撞碎 40 软纸箱；`s.bestRunParcels`（取 `run.dirParcels` 最大值） | 40 个 |
| `dir_quiz_streak` | rare / skill | 老师的心腹大患（🙋） | 查岗**连续**答对 5 题（跨查岗事件只要中间没答错/超时即连续，答错或超时 `quizStreak` 归 0）；`s.bestQuizStreak` | 5 题 |
| `dir_draft_5` | rare / skill | 构筑大师（🃏） | 单局完成 5 次祝福三选一；`s.bestRunDrafts`（取 `run.dirDrafts` 最大值） | 5 次 |
| `dir_skill_5` | rare / skill | 梗力全开（⚡） | 单局释放 5 次主动梗技能；`s.bestRunSkills`（取 `run.dirSkills` 最大值） | 5 次 |
| `dir_ghost_pass` | common / skill | 我超越了我（👻） | 首次超越最佳影子（收到 `ghostPass`）；`s.ghostPasses` | 1 次 |
| `dir_evolve` | rare / item | 羁绊觉醒（✨） | 首次激活任意组合进化；`s.evolutionsActivated`（每次新激活羁绊 +1） | 1 次 |
| `dir_overdrive_events` | legend / chaos | 狂暴制片人（🔥） | 同局在 3000m 后完成 2 次异变；`s.bestOverdriveEvents`（取 `run.dirOverdriveEvents` 最大值） | 2 次 |
| `dir_all_six` | `cat:'secret', tier:'legend'`（普通可见卡，不标 `secret:true`） | 六边形导演（🎞️） | `directorEventMask` 6 位全齐（`mask === 63`）；`progress` 计算 mask 中 1 的位数（0..6） | 6 种 |
| `dir_combo_evolve` | `cat:'secret', tier:'secret'`（带 `secret:true` 与提示 `hint`，与现有第 593 行隐藏成就完全一致） | 神仙构筑（🌟） | 单局同时激活至少 2 组组合进化；`s.bestEvolutionCount`（取收到 `evolution` 时 `activeCount` 最大值） | 2 组 |

`defaultStats()` 对应新增 **10 个数值键**（默认全 0）：`dirEventsCompleted, bestRunParcels, bestQuizStreak, bestRunDrafts, bestRunSkills, ghostPasses, evolutionsActivated, bestOverdriveEvents, directorEventMask, bestEvolutionCount`（10 个键一一对应上表全部 10 个 `progress` 来源，其中 `dir_all_six` 的 `progress` 是对 `directorEventMask` 做 popcount）。每个新成就补齐 `condText, summary, detail, teacherNote` 热梗文案与 `icon`，`ACHIEVEMENTS.length` 由 50 变 60，原有成就 ID 与统计键一个不动。已核对 `TIER_META` 合法键为 `common/rare/legend/secret`，`CATEGORIES` 数组现有 5 项为 `{ id:'all' }` + `skill/item/chaos/secret`（4 个具体 cat + all tab）；因此新成就的 `cat` 只用 `skill|item|chaos|secret`（绝不写 `all`），`tier` 只用 `common|rare|legend|secret`，完全不新增 `CATEGORIES` 项。
`AchievementSys.unlock(id, snapshot)` 已有内部幂等保护（已解锁不重复弹窗发奖），直接复用。成就 ID 总数核对 = 60。

结算页新增一小块“本局导演回顾”（经典模式隐藏，保持原版式）：本局经历的事件图标、祝福构筑 chips（含 Lv）、激活羁绊、释放技能次数、是否超越影子。战绩海报 canvas 在副标题区追加一行最多 3 个构筑标签 + 1 个事件标签（不遮挡原有分数/二维码区域），同种子挑战分享文案在经典模式保持不变，导演模式额外附一句“我这局开出了【xxx】构筑，你能复刻吗？”（普通分享仍不带强制 seed，经典挑战按钮仍生成带 seed 的链接）。

## 5. 优化专项（具体落点与验收标准）

### 5.1 确定性与种子公平

- **三条随机流严格分离（源码核对后的公平性硬规则）**：
  - **绝不把装饰街景改成消耗 `G.rngState`**！原因（源码已证实）：`menu` 状态主循环每帧也调用 `ensureWorld()`，每帧最多推进 3 条街景流；若斑马线/天桥用 `sChance/sRand`，玩家在首页停留秒数与帧率不同就会改变 `G.rngState`，导致同一个 `?seed=` 链接生成**不同障碍路线**！
  - 改为 **`G.rngState` 专供玩法赛道对象**（障碍、货车/车队、来车、奶瓶/道具/奶粉位置与间距、pickPowerType 等只在 `!menu` 分支执行的生成器调用），保持与原版完全一致（原版玩法对象本来就用 `sRand/sChance/sPick`，原版玩法对象生成器内没有影响坐标的 `Math.random`——只有 `seed` 视觉旋转用 `Math.random` 与景物函数用 `rand`）。
  - 装饰街景（`sceneryStreams` 的 `nextBuildingL/R`、`nextBackdrop`、`nextScenery`、`nextLandmark`、`nextCrosswalk`、`nextLamp`、`nextGantry` 以及 `spawnScenery/spawnBuildingSide/spawnBackdrop/spawnLandmarks` 内部）**禁止调用 `sRand/sChance/sPick`**（检查把其中现有的 `sRand` 也换掉），改用**无状态位置哈希纯函数** `posRand01(salt, posInt)`（局部混合整数哈希 `hash32(runSeedBase ^ hashSalt(salt) ^ imul(posInt|0, 0x85EBCA6B))` 返回 `[0,1)`，`runSeedBase` 为本局种子整数）：它不修改任何游标，同一个 `pos` 无论调用几次、菜单停了多久都返回完全相同的值。
    - `nextCrosswalk(pos)`：用 `posRand01('crosswalk-show', Math.round(pos)) < 0.68` 决定是否放斑马线（不再依赖容易跨局残留的 `G.crosswalkMissed` 分支；`crosswalkMissed` 不再影响结果），间隔固定 `return 38 + posRand01('crosswalk-gap', Math.round(pos)) * 20`（38–58m）。因为游标推进量只取决于游标自身坐标 `pos`，序列位置完全不受菜单停留帧数与 `preserveScenery` 影响。
    - `nextGantry(pos)`：`return 165 + posRand01('gantry-gap', Math.round(pos)) * 80`（165–245m）。其他景物位置偏移用 `posRand01('scenery-x-'+key, Math.round(pos*10))` 映射区间；纯粒子颜色/抖动/障碍自身贴图旋转 seed 继续用普通 `rand`（不消耗 `G.rngState`，不影响碰撞）。
  - **验证测试**：模拟 A（菜单空转 600 帧、不同帧间隔）与 B（菜单只空转 5 帧）再用同一个 `seed` 进入经典模式生成前 3000m 障碍/货车/来车/奶瓶列表，断言序列逐对象完全相同。
- 导演调度/祝福/技能辅助随机数各自使用自己的独立 uint32 PRNG 状态（从主种子加不同盐哈希初始化），**不调用也不改变赛道 `G.rngState`**；经典模式下导演核心完全不消耗这些随机流，纯净可复现。
- 新开局无显式 seed 时用 `crypto.getRandomValues`（有则用，否则 `Math.random` 兜底）生成 32 位非零种子，并支持在暂停/结算里复制“本局种子”生成 `?seed=` 经典同赛道挑战链接（导演局的精彩瞬间也能分享给朋友在同一起点跑经典图）。

### 5.2 手感与输入

- 保留已有跳跃缓冲 `0.12s`、土狼 `0.085s`、空中急坠滑铲 `pendingSlide`；`doJump()` 的二段跳分支显式清理 `pendingSlide/sliding/jumpBuffer`，杜绝“二段跳后被 pendingSlide 立刻砸地”。
- 键盘长按换道不连跳：`keydown` 换道键忽略 `event.repeat`（若当前已忽略则保持并补测试）。
- 手柄支持（纯增强，PC/安卓手柄均可）：主循环每帧用 `navigator.getGamepads?.()` 读取第一个非空手柄：左摇杆 X（死区 `0.5`）与十字键左右做**边沿触发**换道（回中 `<0.25` 后才允许下一次触发），按钮 `0`（A）跳、`1`（B）滑铲/急坠、`2`（X）或 `5`（RB）主动技、`9`（Start）暂停/继续；弹窗打开时不把手柄输入送进跑酷层（手柄可不管弹窗导航，键盘/触屏完整支持）。
- 导演草稿、设置、每日任务、更新弹窗任意一个打开时：跑酷键盘、画布 touch、手柄输入一律短路；Escape 只关闭允许关闭的顶层弹窗，草稿态 Esc 不生效。

### 5.3 可解性与安全走廊

- `track-safety.js` 提供两个纯函数：
  - `hasGroundPath({ solids, fromPx, distance, speed, horizon = 85, laneX = [-2.4, 0, 2.4] })`（`solids` 为待校验的实心铁箱候选集合，元素形如 `{ type: 'ironbox', wx, trackPos }`；基础障碍的跳/滑保护区已由 `filterSolidPlan` 的 `protectedRects` 几何排除，无需在地面 BFS 里假装撞低栏）：
  - 离散步长固定 `dt = 0.05s`，步数精确公式 `steps = Math.min(300, Math.ceil(horizon / (Math.max(speed, 6) * dt)))`（`horizon` 单位米、默认 85，`speed` 单位 m/s 为玩家实际前进速度 `cappedSpeed * G.directorWorldScale`，最小按 6m/s 兜底）。在 `horizon <= 85` 且 `speed >= 6` 时 `steps` 最大只有 `ceil(85/0.3)=284 <= 300`，**绝不触发 300 步截断**，且模拟总距离 `steps * dt * speed >= horizon`（低速低重力/慢放 8m/s 时走满 213 步、11.6s 完整覆盖 85m，不会被错误 6s 封顶砍掉视距）。
  - 状态为 `px`，动作是目标车道索引 `0/1/2`；状态去重桶为 `round(px*8)`（每 0.125m 一桶）+ 当前目标车道索引。
  - 横向更新与真实代码一致：`px' = px + (targetX - px) * (1 - exp(-11*dt))`。
  - 碰撞模型按地面保守判定：当实心障碍相对纵向距离 `z = (s.trackPos - (s.moveSpeed || 0) * t) - (distance + traveled)` 满足 `|z| < 1.5` 且 `|s.wx - px| < 1.28`（比真实 `1.1` 更严的安全余量）视为碰撞；`moveSpeed` 可选（铁箱不传或传 0 表示静态；若外部把迎面动态障碍传入 `solids` 并带 `moveSpeed` 也可正确模拟）。软纸箱/缓冲垫/奶瓶**绝不放进 `solids`**。
  - 逐层时间扩展 BFS（每一时间步 `k` 单独维护本层可达 `px` 桶 Map，跨层不合并——因为障碍位置随时间移动）：状态去重键 `${targetLaneIndex}:${Math.round(px*8)}`，单步桶数上限 `300`（3 条目标道 × 最多约 80 个 0.125m 位置桶，超过 300 按确定性插入顺序截断保护），步数上限 `300`。若任一步骤因超上限无法扩展则返回 `false`（宁可少放铁箱，开销有界且确定性可预测）。
  - `filterSolidPlan({ candidates, fromPx, distance, speed, horizon = 85, protectedRects = [], existingSolidRects = [], laneX = [-2.4, 0, 2.4] })` 返回 `accepted` 数组（`candidates` 的原对象引用子集，顺序保持原顺序）：
    1. 按输入顺序逐个检查候选与 `protectedRects`（上节 4 层约束的第 1、2 条矩形：`{ minX, maxX, minTrackPos, maxTrackPos }`）不相交，且与 `existingSolidRects`（调用方用现有非软障碍/货车算出的矩形 `{ minX, maxX, minTrackPos, maxTrackPos }`，含余量）不相交；
    2. 候选与已 `accepted` 铁箱之间满足上节第 3 条间距；
    3. `hasGroundPath({ solids: [...accepted, c], fromPx, distance, speed, horizon, laneX })` 为真，才将 `c` push 进 `accepted`。
    纯函数、同输入同输出、不修改入参数组；调用方把未被 `accepted` 接收的铁箱候选改成软纸箱或丢弃（改为软纸箱的位置同样与已有物体几何检查不重叠）。
  - **当前安全道全窗口保护区**：`director.js` 调用 `filterSolidPlan` 时传入的 `protectedRects` **必须包含** `{ minX: G.openLane - 1.45, maxX: G.openLane + 1.45, minTrackPos: G.distance - 2, maxTrackPos: G.distance + horizon }`（当前 `openLane` 未来 `horizon` 全程留空）以及历史保留车道对应区段——因此通过几何第 1 条就已经结构上保证当前安全道全程无铁箱（对迎面来车也成立：基础来车波本身给 `openLane` 留安全道，铁箱又不许进去）。`hasGroundPath` 只对它收到的 `solids` 负责（不知道“保留走廊”概念），单测不要把保留走廊语义错塞给 `hasGroundPath`。
- 运行时基准：低重力的预测落点辅助函数（原 `predictLanding` 中用 `GRAVITY` 的地方）改用当前 `effGravity`，防止原教练/安全提示在低重力算错落点。

### 5.4 帧率、内存与发热优化

- 所有新模型（`parcel`、`ironbox`、`bubblepad`、风环/标牌/粒子环）进现有 `acquire/release` 对象池或自带小对象池，`prewarmPools` 预热（parcel 6、ironbox 4、bubblepad 4）并在预热阶段 `renderer.compile`，避免第一次撞快递卡顿。
- 磁潮箭头、霓虹灯带、低重力风环使用 `THREE.InstancedMesh` 或共享几何/材质，`release` 时绝不 dispose 共享 geometry/material（遵循现有 `userData.sharedAsset` 约定）。
- 事件触发的 `setTimeout` 弹字改为**受游戏状态/时间驱动的到期队列**或记录在 `G` 内的 timer 并在 `resetGame/showMenu` 清空（避免重开一局后旧局的 900ms 回调弹在新局上——现有墨镜/皇冠两个 `setTimeout` 也一并加 `runId` 校验，防止跨局串台词！这是一个已发现的真实小 bug 修复）。
- 动态分辨率与画质（源码核对：`loop` 约 line 3878 已有手机端 `dynPixelScale` 每 1400ms 按 `avgMs` 在 `[0.62, 1]` 调节的机制；**不另造第二套缩放器与其打架**，而是统一扩展这一处）：
  - 设置 `autoQuality`（存于 `naiwa-settings-v1` JSON，默认 `true`）。当 `autoQuality && inRunNow && rawDeltaMs > 0 && rawDeltaMs < 180` 时（桌面与手机都纳入同一段逻辑；`autoQuality=false` 且非手机时 `dynPixelScale` 复位到 `1`）累计 1400ms 窗口平均帧间隔 `avgMs`：
    - `avgMs > 23.8`（<42fps）且 `dynPixelScale > 0.65`：`dynPixelScale = max(0.65, dynPixelScale - 0.1)`；
    - `avgMs < 18.2`（>55fps）且 `dynPixelScale < 1`：`dynPixelScale = min(1, dynPixelScale + 0.06)`；
    - 值变化才调用 `resize()`。保留手机原 `autoQuality=false` 时的原基础阈值逻辑或统一按上述阈值（直接统一按上述阈值最简洁，`autoQuality=false` 固定当前 scale 不自动变）。
  - 不自动篡改 `bloomEnabled` 布尔值（保留用户手动的 `✨高画质 / ⚡流畅` 按钮语义），但在自动分辨率降到 `<0.8` 时后处理像素开销自然随渲染分辨率下降。切出后台或状态切换帧已有 `rawDeltaMs < 180` 与 `document.hidden` 保护，并在非 `play` 状态把 `perfAccumMs/perfFrameCount` 清零（沿用现有 else 分支）。
  - 手机默认低像素比与粒子倍率沿用原逻辑，新粒子系统调用统一乘 `particleScale`（低画质 `0.5`，减少动态效果 `0.25`）。

### 5.5 版本化存档、备份与跨端迁移

`save-system.js` 以 `storage` 接口操作，键全部以 `naiwa-` 开头：

- **收集范围**：所有以 `naiwa-` 开头且**不属于** `naiwa-backup-`、`naiwa-import-undo`、`naiwa-save-tmp` 前缀的内部存储键（涵盖奶瓶商店 `naiwa-shop-v1`、成就 `naiwa-achievements-v2`、最佳 `naiwa-best-distance`、音量/静音/画质/新设置/模式/技能/影子/每日任务等）。
- **导出格式**：
  1. 文本码 `NW2.<base64url(UTF8(JSON.stringify(envelope)))>.<fnv1a32Hex>`；其中 `envelope = { format: 'naiwa-save', schema: 2, appVersion, createdAt, entries: { [key]: string } }`（entries 值就是 localStorage 原始字符串，避免双重序列化破坏结构）。
  2. 导入时解码 `entries`，校验：总解码字节 `≤ 768KB`、键全部匹配 `/^naiwa-[a-zA-Z0-9_-]{1,60}$/` 且不在备份黑名单、`entries` 键数 `≤ 200`；对已知 JSON 键（`naiwa-shop-v1`、`naiwa-achievements-v2` 等）试 parse 确保为 object 且非 null；校验 checksum（对 `format + schema + entries` 的规范化稳定序列化字符串算 FNV-1a 32 位，键排序后序列化，防止导出端键顺序差异）。任何一步失败都不写任何键。
- **覆盖保护**：
  - 正式写入前先把当前所有受管键保存到 `naiwa-import-undo`（一个 envelope 字符串），同时写一份滚动备份 `naiwa-backup-latest`（每次成功写入后置 dirty 由空闲任务更新 `naiwa-backup-latest`，最多保留当前 + 上次两份：`naiwa-backup-latest`、`naiwa-backup-prev`）。
  - 覆盖导入时：先写所有新 entries，再删除“当前受管但不在导入 entries 中”的键（避免旧存档残留污染新档），刷新页面或原地重载各系统状态（简单可靠做法：写入成功后显示“存档已恢复，点击重新加载生效”并 `location.reload()`；重载前 `G` 不在 play 状态，最安全）。
  - 提供“撤销上次导入”按钮：若 `naiwa-import-undo` 存在，按同样流程恢复覆盖前的快照并清除该键，然后刷新。
- **损坏自愈**：启动时（在 `achievements.js` 等读取存储前尽早由 `save-system.js` 的 `bootstrapHealth()` 执行——因此 `save-system.js` script 标签放在 `achievements.js` 之前）检查已知核心 JSON 键能否 parse；若失败且 `naiwa-backup-latest` 自身可验证通过，则用备份覆盖损坏键并在 `sessionStorage` 写标记，页面加载后弹一次温和提示“检测到存档异常，已自动恢复最近备份”。没有备份则把损坏值隔离到 `naiwa-quarantine-<timestamp>`（仅保留一份）后让对应系统用默认值启动，不白屏。
- **UI 入口**：设置弹窗“存档与迁移”区：
  - “复制存档码”按钮（同时显示码长度；复制成功 toast）；
  - “下载存档文件”按钮（桌面端通过 Electron IPC 安全保存对话框写 `.naiwa.txt`；安卓调用自研插件写入系统 Downloads 或分享面板；网页用 Blob `<a download>`）；
  - 文本框（粘贴存档码）+“校验并恢复”（弹二次确认“将覆盖当前奶瓶、成就与纪录，可撤销”）+“选择存档文件导入”（`<input type="file" accept=".txt,.naiwa,.json">` 读文本走同一校验）+“撤销上次导入”（存在 undo 时可用）。
- **跨端提醒**：浏览器网页与安装版的数据沙箱天然分开（不同 origin），安装版首次启动是全新档；官网 FAQ 和游戏内设置提示“可用存档码把网页进度搬到安装版”。

### 5.6 后台暂停、无障碍与舒适度

- 新增设置项（存 `naiwa-settings-v1` JSON）：`autoUpdate`（默认 true）、`ghost`（默认 true）、`reduceMotion`（默认跟随 `matchMedia('(prefers-reduced-motion: reduce)')`）、`highContrastWarning`（默认 false）、`haptics`（默认 true）、`autoQuality`（默认 true）。
- 减少动态效果开启时：震屏幅度乘 `0.25`、色差脉冲/屏幕强闪关闭或降到 `0.2`、粒子数乘 `0.3`、跳过主动技全屏白闪、祝福卡入场动效改淡入（CSS 类 `reduce-motion` 同时被 `prefers-reduced-motion` 媒体查询支持）。
- 高对比预警开启时：所有障碍/来车/粉笔预警增加**形状+粗描边**（红色危险三角符号 `▲` + 文字，不只靠红圈颜色）；`ironbox` 顶面加黄黑斜纹，软纸箱加亮橙胶带与笑脸，色弱一眼区分。
- 切后台保护：已有 `visibilitychange` 暂停保留；额外接 Capacitor App 状态（通过自研原生插件发 `pause`/`resume` 事件或监听 `window` `pagehide`/`freeze`）在安卓切到后台的瞬间触发 `togglePause(true)`，确保 WebView 恢复时不被老师在后台偷家。
- 所有新增按钮有中文 `aria-label`，键盘 `:focus-visible` 高亮 3px 奶黄色描边；`#stage` 设置 `touch-action: none; overscroll-behavior: none`（检查保留原规则）；弹窗打开给背景主容器加 `inert`（不支持 inert 的 WebView 用 aria-hidden + 手动焦点循环）。

## 6. 官网、更新通道与自动更新（重点工程）

### 6.1 版本与编号规范

- `version.json`、`version.js` 与根 `package.json.version` 同步为 `1.7.0`（统一由 `node scripts/sync-version.mjs` 生成/校验）。
- Android `versionCode` 公式：`major * 1_000_000 + minor * 1_000 + patch`（`1.7.0 → 1007000`），严格单调递增且远离默认 1；`scripts/sync-version.mjs --tag vX.Y.Z` 同时校验 tag 语义化格式 `vX.Y.Z`（不带 prerelease 才允许正式 Release，若以后有 `-beta` 则不发布正式 latest 镜像）。
- 静态缓存参数：`index.html` 所有本地 CSS/JS `?v=1.7.0`（或 `20261226-1.7.0`，统一用版本号最直观），`boot.js` 兜底 `game.js?v=1.7.0` 同步更新。新增脚本标签同样带 `?v=1.7.0`。

### 6.2 双静态元数据通道（零匿名 API 依赖、绕过 CORS）

每个正式版本发布流程产出一个 `update.json`：

```json
{
  "schema": 1,
  "version": "1.7.0",
  "versionCode": 1007000,
  "tag": "v1.7.0",
  "publishedAt": "2026-12-26T12:00:00.000Z",
  "minSupportedVersion": "1.0.0",
  "notes": ["一句话亮点", "……"],
  "notesHtmlSafeText": "……纯文本合并……",
  "releaseUrl": "https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/tag/v1.7.0",
  "web": { "version": "1.7.0", "url": "https://chhhhhhhhhhhhhhh.github.io/naiwa-run/" },
  "windows": {
    "fileName": "NaiwaRun-Setup.exe",
    "url": "https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun-Setup.exe",
    "sha256": "64位小写hex",
    "size": 98765432
  },
  "android": {
    "fileName": "NaiwaRun.apk",
    "versionCode": 1007000,
    "url": "https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun.apk",
    "sha256": "64位小写hex",
    "size": 23456789
  }
}
```

渠道与拉取策略：

1. **通道 A（官网 Pages 镜像）**：
   `https://waitaoxiao985.github.io/naiwa-run-official/data/update.json?_=<分钟桶时间戳>`
   由官网仓库 Pages workflow 在 push / `workflow_dispatch` / 每 10 分钟 `schedule` 时，在服务端用 runner 的 token 读取源码仓库 Release 资产 `update.json` 生成。GitHub Pages 带 CORS `*`、`max-age=600`，带 `_=` 查询参数避开浏览器与中间缓存（分钟桶让一分钟内的多次请求共享 CDN URL，减少回源）。
2. **通道 B（源码仓库 `release-meta` 孤儿分支 raw）**：
   `https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/update.json?_=<分钟桶时间戳>`
   由源码仓库 `release-packages.yml` 在二进制全部上传 Release **之后**立即写入 `release-meta` 分支根目录（不碰 `main`，不触发在线版游戏重新部署）。raw 带 CORS `*`、`max-age=300` 与 CDN 分发，不走 API 限额。
3. **并发择优算法**（`update-client.js` 内纯函数可测）：
   - 默认并发拉取通道 A 与 B（各 6.5 秒 `AbortController` 超时，`cache: 'no-cache'`）；`Promise.allSettled` 后**不必等满两个超时**：采用“先返回的合法结果若在 350ms 内另一方未返回更高版本就先采用”或简单清晰策略：等 `Promise.race([bothSettled, timeout(7s)])`——为简单可靠，采用 **各自 6s 超时 + 全部 settle 后处理（正常网络两者都在 0.5–1.5s 返回，慢通道最多拖到 6s，期间 UI 显示现有缓存或“检查中”不阻塞操作）**。
   - 校验 manifest schema、semver 格式、`versionCode` 公式一致、`notes` 数组长度上限、sha256 正则 `/^[0-9a-f]{64}$/`、URL 必须是 `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/` 开头的合法路径（拒绝 `javascript:`、其他域、其他仓库，防钓鱼替换安装包）。
   - **缓存存储结构与时间基准（纯函数签名固定）**：`localStorage['naiwa-last-manifest']` 存 JSON **包装对象** `{ manifest: <校验通过的 update.json 原对象>, fetchedAt: <客户端抓取并验证成功时的 epoch 毫秒 Date.now()> }`（`fetchedAt` 绝不写进 `manifest` 内部，判断年龄**绝不使用 `manifest.publishedAt`**——因为发版可能已是几周前！）。
   - 纯决策函数签名 `selectBestManifest({ candidates, cacheRaw, nowMs })`（`candidates` 为已通过 schema/URL/sha 校验的 manifest 数组，`cacheRaw` 为 localStorage 原始字符串或 null，`nowMs` 由调用方传 `Date.now()` 以便单测）：
     - 解析 `cacheRaw`：必须是 object、`manifest` 通过同一校验器、`fetchedAt` 为有限数字且 `nowMs - fetchedAt >= -5*60*1000`（容许多 5 分钟时钟误差；超过未来 5 分钟视为篡改/时钟异常直接弃用缓存），并令 `ageMs = Math.max(0, nowMs - fetchedAt)`。
- **URL 与 tag 强绑定校验**（在 schema 校验器内执行）：`manifest.windows.url` 必须**精确等于** `` `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/${manifest.tag}/${manifest.windows.fileName}` ``（其中 `fileName` 固定为 `NaiwaRun-Setup.exe`），`manifest.android.url` 同理精确等于 `.../download/${manifest.tag}/NaiwaRun.apk`（`manifest.tag` 必须等于 `v${manifest.version}`），`windows.sha256` 与 `android.sha256` 均为 64 位小写 hex，`windows.size`/`android.size` 为 `> 1_000_000` 的安全整数，`versionCode === major*1e6 + minor*1e3 + patch`。任何一项不符整条 manifest 判非法丢弃。
- 多个在线 `candidates` 同时有效时选语义化版本最高者（同版本优先含全部 windows/android 字段完整者）。按以下 **4 条互斥规则依序**返回 `{ manifest, stale, source }` 或 `null`：
       - 在线非空且选在线版本（含在线版本 ≥ 缓存版本）→ `{ manifest: bestLive, stale: false, source: 'live' }`（成功后调用方把该结果连当前 `fetchedAt: nowMs` 写回缓存）；
       - 在线为空但有效缓存 `ageMs < 7 天` → `{ manifest: cached.manifest, stale: true, source: 'cache' }`；
       - 在线非空但缓存因 24h 内更高而胜出 → `{ manifest: cached.manifest, stale: false, source: 'cache' }`（不重复写回更高 `fetchedAt` 也没问题，保持原 fetchedAt 防止旧缓存无限续命）；
       - 缓存超过 7 天或无效且在线为空 → 返回 `null`（自动检查静默跳过，UI 保留当前版本号不报错；仅手动检查提示网络不佳）。
4. **电脑端 `electron-updater`** 不依赖上述 JSON 拉二进制：
   - 直接 GitHub provider 检查 `Chhhhhhhhhhhhhhh/naiwa-run` Release 上的 `latest.yml`（Node 原生 https 请求，无浏览器 CORS；二进制下载也不走 API core 限额）。同时渲染层显示更新说明时优先用上面的双通道 `update.json` 中 `notes`。
   - 若 electron-updater 在极个别网络下检查失败，更新面板提供“前往官网手动下载最新安装包”按钮（官网地址）。

### 6.3 安装包固定文件名与永久无 JS 下载链接

electron-builder 的 NSIS 配置固定产物名：

- `artifactName: "NaiwaRun-Setup.${ext}"` → 产出 `NaiwaRun-Setup.exe`、自动产生 `NaiwaRun-Setup.exe.blockmap` 与 `latest.yml`（其 `path`/`files[].url` 都为 `NaiwaRun-Setup.exe`，`sha512` 每次更新）。
- `gh release upload "$TAG" NaiwaRun-Setup.exe NaiwaRun-Setup.exe.blockmap latest.yml ... --clobber` 上传到**源码仓库该 tag 的 Release**。
- APK 在 CI 中重命名为 `NaiwaRun.apk` 一并上传。
- 因为文件名跨版本固定，下面两个 URL **永远是当前最新正式版的安装包**（GitHub 的 `releases/latest/download/<asset>` 自动跳过草稿和预发布）：
  - Windows：`https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/` 的永久最新别名：`https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/latest/download/NaiwaRun-Setup.exe`
  - Android：`https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/latest/download/NaiwaRun.apk`
  - Release 页：`https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/latest`
- **无 JS 兜底链接绝不指向可能 404 的文件**：官网 HTML 里两个下载按钮 `<a>` 的静态 `href` 默认写死**永远 200 的发布列表页** `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases`（即便首个安装包还没发出来或未来某次异常，无 JS 也绝不会 404，点进去就是安装包列表）。JS 启动拉到双通道择优后的 `update.json` 后，把 href 升级为 manifest 中已严格校验的**精确带 tag 资产 URL**（如 `.../releases/download/v1.7.0/NaiwaRun-Setup.exe`，由于原子发布保证这些文件已存在，所以也绝不会 404），并动态显示版本号、文件大小（MB）、SHA-256 摘要与复制按钮、更新时间。上述两个 `releases/latest/download/...` 固定永久链接（在存在至少一个正式安装包 Release 后永久有效）在页面“直链备用”折叠区与 FAQ 中展示，方便朋友收藏或发给手机。
- Electron 首版前提示：`desktop/updater-core.cjs` 捕获 electron-updater 错误消息含 `404` / `latest.yml` 时映射为友好中文 `线上尚未发布自动更新索引（首个安装包版本上线后即生效）或暂时连不上 GitHub`，自动检查静默、手动检查在更新弹窗显示并提供官网下载按钮；一旦本设计首个安装包 Release 原子上线，`latest.yml` 永久存在于 latest Release 中，此后每台装有 `v1.7.0+` 的电脑都能正常自动更新。

### 6.4 电脑端自动更新（electron-updater + NSIS）

- `package.json` `build.publish` 配置：`[{ "provider": "github", "owner": "Chhhhhhhhhhhhhhh", "repo": "naiwa-run", "releaseType": "release" }]`；`build.nsis`：`oneClick: false`（允许选择安装目录）、`perMachine: false`（默认每用户安装免管理员权限，减少 UAC 摩擦）、`allowToChangeInstallationDirectory: true`、`createDesktopShortcut: true`、`createStartMenuShortcut: true`、`shortcutName: "奶娃快跑"`、`uninstallDisplayName: "奶娃快跑"`、`installerIcon` 和 `uninstallerIcon` 用 `desktop/icon.ico`。
- `build.files` 精确白名单：
  - `index.html`、`style.css`、`boot.js`、`game.js`、`models.js`、`home-stage.js`、`audio.js`、`achievements.js`、`shop.js`、`director-core.js`、`track-safety.js`、`save-system.js`、`version.js`、`platform.js`、`director.js`、`update-client.js`、`version.json`
  - `vendor/**`、`assets/**`、`package.json`
  - `node_modules/electron-updater/**` 及其生产依赖由 electron-builder 自动从 `dependencies` 打包（`electron-updater` 放 `dependencies` 而不是 `devDependencies`；electron 与 electron-builder、capacitor cli 放 `devDependencies`，`@capacitor/core` 不需要打包进桌面页）。
  - 显式排除 `website/**`、`android/**`、`tools/**`、`tests/**`、`docs/**`、`screenshots/**`、`mobile-dist/**`（注意 `assets/**` 已包含所有模型与语音，官网用的海报图放 `website/assets/`，不要塞大截图进桌面安装包）。
- 本地静态服务（避免 AGENTS 提到的 `file://` 加载 GLB 失败）：
  - Electron 主进程用 Node `http.createServer` 监听 `127.0.0.1:0`（系统分配空闲端口，仅回环地址，不暴露局域网）。
  - 只服务预定义根目录内的白名单扩展名（`.html .js .css .json .glb .mp3 .wav .webp .png .jpg .svg .ico .woff2`）与文件（`path.resolve` 后必须以根目录 + `path.sep` 开头防目录穿越；拒绝含 `..` 与隐藏文件路径；`/index.html` 为默认文档）。正确设置 MIME（`.glb → model/gltf-binary`，`.js → text/javascript; charset=utf-8`，`.mp3 → audio/mpeg` 并支持 HTTP Range `206 Partial Content`，**MP3 语音 `<audio>` 播放必须支持 Range 或完整 200 字节流**——实现简易 Range 解析确保拖动/播放顺畅）。
  - 不缓存响应或给 HTML/`version.json` 设 `Cache-Control: no-store`（桌面端内置版本本来就固定）；所有请求先校验 `Host` 头以 `127.0.0.1:` 开头防 DNS rebinding。
  - `app.whenReady()` 后先启动本地 HTTP 再创建窗口加载 `http://127.0.0.1:<port>/index.html`。
- 安全基线：
  - `webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, allowRunningInsecureContent: false }`。
  - 窗口 `will-navigate` 若目标 origin 不是当前本地服务器 origin 则 `preventDefault()` 并用 `shell.openExternal` 打开白名单外部 URL（仅允许 `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run...` 与 `https://waitaoxiao985.github.io/naiwa-run-official...`）；`setWindowOpenHandler` 同样一律 deny 外部窗口并转 `shell.openExternal`（白名单外拒绝）。
  - 去掉默认应用菜单（`Menu.setApplicationMenu(null)`），单实例锁 `app.requestSingleInstanceLock()`（二次双击桌面图标聚焦已有窗口而不是再开一个吃内存），`Alt+F4` 正常退出，`Ctrl+Shift+I` 开发工具仅在环境变量 `NAIWA_DEVTOOLS=1` 时开启。
  - `index.html` 加 CSP meta：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://waitaoxiao985.github.io https://chhhhhhhhhhhhhhh.github.io; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'`。
    - 先把 `index.html` 第 13 行 `<link ... onload="this.media='all'">` 的内联 onload 移除，改由 `boot.js` 用 JS 添加非阻塞字体 link（避免内联脚本被 CSP 拦截，同时断网时不会等 Google Fonts：设置 1500ms 超时不阻塞任何游戏启动）。
    - 注意 CanvasTexture/GLB 内嵌纹理用 data/blob 已放行；`connect-src` 包含 self（GLB 从本地 HTTP fetch）与两个元数据域。若 GLTFLoader 内部用 `FileLoader` fetch `blob:`，把 `blob:` 也加进 `connect-src` 最稳。
- `desktop/updater-core.cjs` 状态机与 IPC：
  - `autoUpdater.autoDownload = settings.autoUpdate`（默认 true：检测到更新后**后台自动下载**安装包）；`autoUpdater.autoInstallOnAppQuit = true`。
  - 检查时机：窗口加载完成后 6s 首次检查；之后每 15 分钟一次；窗口从最小化/后台恢复且距上次检查 >5 分钟时再检查。网络离线时 electron-updater 抛错→自动检查静默记录状态 `error`（更新面板显示“暂时连不上更新服务器，游戏可继续离线玩”），手动点“检查更新”才弹提示。
  - 状态枚举：`idle | checking | available | downloading | downloaded | not-available | error`，事件字段含 `{ state, version, percent, transferred, total, bytesPerSecond, message, notes, manualUrl }`。
  - IPC 通道（主进程只接受来自本地主窗口 `webContents` 的消息并校验 `event.sender === mainWindow.webContents`）：
    - `naiwa:update:get-state`（invoke）返回 `{ state, currentVersion, settings, lastCheckedAt, errorMessage }`
    - `naiwa:update:check`（invoke）手动立即检查
    - `naiwa:update:set-auto-download`（invoke，boolean）切换后台自动下载（若关闭则 `autoDownload=false`，检测到 available 时渲染层给“下载更新”按钮触发 `naiwa:update:download`）
    - `naiwa:update:download`（invoke）手动开始下载
    - `naiwa:update:quit-and-install`（invoke）调用 `autoUpdater.quitAndInstall(false, true)`（防重复点击锁 `installing=true`；调用前写存档 dirty flush）
    - 主进程向渲染层推送 `naiwa:update:event`；preload 用 `ipcRenderer.on` 订阅并返回取消订阅函数（防止多次挂监听内存泄漏）。
  - 退出前提醒：若更新已下载完成且用户直接关窗口，依赖 `autoInstallOnAppQuit` 静默装好；同时在菜单主页/结算页显示明显的“新版本 vX 已下载 · 点击立即重启更新”胶囊按钮（游戏中只在小角落显示不抢操作，或暂停菜单里也显示）。
- Windows 未签名说明：electron-builder 命令/配置关闭证书自动查找（env `CSC_IDENTITY_AUTO_DISCOVERY=false`，`sign: null` 无需配置）保证云端不会卡在找证书；官网 FAQ 图示说明 SmartScreen “更多信息 → 仍要运行”。`electron-updater` 在 `publisherName` 未设置时按 `latest.yml` 的 SHA-512 校验文件完整性后安装，适用于未签名 NSIS 包。

### 6.5 安卓端自动更新（Capacitor 9 + 自研原生插件）

原生工程：
- `npx cap add android` 基于 Capacitor `9.2.1` 生成，`appId = com.naiwa.run`，`appName = 奶娃快跑`（同步 `strings.xml` `app_name` 与 `title_activity_main`），包名目录相应为 `com/naiwa/run`。
- `android/variables.gradle` 确保 `minSdkVersion = 26`、`compileSdkVersion = 37`、`targetSdkVersion = 37`；`android/app/build.gradle` 读取仓库根 `version.json`（用 Groovy `new groovy.json.JsonSlurper().parse(file('../../version.json'))`）设置 `versionCode` 与 `versionName`；`namespace 'com.naiwa.run'`。
- 本地 WebView 通过 Capacitor 自带本地服务器以 `https://localhost` 提供 `webDir` 资源，`fetch` GLB、localStorage 存储均正常；`localStorage` 在覆盖安装（`adb install -r` 或系统更新安装器）时由 Android WebView 保留，前提是 **包名不变且签名证书一致**。
- `AndroidManifest.xml` 增加：
  - `<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />`
  - `<uses-permission android:name="android.permission.INTERNET" />`（Capacitor 默认已有，幂等检查）
  - `<uses-permission android:name="android.permission.VIBRATE" />`（用于震动开关）
  - 在 `<application>` 内声明非导出 `FileProvider`：`android:name="androidx.core.content.FileProvider"`、`android:authorities="${applicationId}.fileprovider"`、`android:exported="false"`、`android:grantUriPermissions="true"`，meta-data `android.support.FILE_PROVIDER_PATHS` 指向 `@xml/file_paths`。`file_paths.xml` 包含 `<files-path name="updates" path="updates/" />` 与 `<cache-path name="shared" path="exports/" />`。
- 签名配置：`android/app/build.gradle` 在 `signingConfigs` 中配置 `release`（读取环境变量 `NAIWA_KEYSTORE_FILE`、`NAIWA_KEYSTORE_PASSWORD`、`NAIWA_KEY_ALIAS`、`NAIWA_KEY_PASSWORD`），若 env 存在则赋给 `buildTypes.release.signingConfig`；若 env 缺失执行 `assembleRelease` 直接 `throw new GradleException('Missing release signing env for NaiwaRun')`（宁可构建失败也绝不误发 debug 签名 APK，否则用户后续无法覆盖升级！debug 构建 `assembleDebug` 不受影响）。`minifyEnabled false`（JS 已在 Web 资产中，Java 插件不能被混淆删方法；加 `proguard-rules.pro` keep 自定义插件类兜底）。`versionCode` 注入随根 `version.json` 同步。

自研插件 `NaiwaNativePlugin`（Java，`@CapacitorPlugin(name = "NaiwaNative")`，通过主 Activity `registerPlugin(NaiwaNativePlugin.class)` 或 Capacitor 自动注册清单注册——Capacitor 9 自定义本地插件最稳做法是在 `MainActivity.onCreate` 的 `super.onCreate` **之前**调用 `registerPlugin(NaiwaNativePlugin.class)`；实现按官方 Capacitor Android custom native plugin 规范核对，确保 `bridge` 初始化正常）：

**插件名与方法名/事件名全局冻结**：插件注册名 `@CapacitorPlugin(name = "NaiwaNative")`；**唯一进度/结果事件名**为 `"updateState"`（废除早期文档里出现过的 `"updateProgress"` 别名）；共 **7 个 `@PluginMethod`**，全部按下列契约 resolve/reject——**下载/外部设置跳转类方法绝不把 `PluginCall` 挂起等用户操作，一律立即 resolve，后续状态只走 `notifyListeners("updateState", ...)` 事件**：

事件 `updateState` 载荷统一为 JSObject：`{ state: string, received?: number, total?: number, percent?: number, message?: string, versionCode?: number }`。`state` 合法枚举：`downloading`、`verifying`、`need-permission`、`install-intent-sent`、`cancelled`、`error`（没有其他隐藏 state 名；权限已授予自动拉起成功就是 `install-intent-sent`，权限仍被拒就再发一次 `need-permission` 带提示 `message`）。

1. `getAppInfo()` → `call.resolve(...)`：`{ platform: "android", versionName: string, versionCode: number, packageName: string }`。
2. `vibrate({ durationMs })` → `call.resolve({})`：`durationMs` clamp 到 `[1, 80]` 整数，`VibrationEffect.createOneShot` 震动；异常只 reject 不写盘。
3. `downloadAndInstall({ url, sha256, size, versionCode })`：
   - 同步参数检查（失败立即 `call.reject(msg, code)`，不启动任务）：`url` 经 `Uri.parse` 解析必须 `scheme == "https"`、`host` 精确等于 `"github.com"`、`path` 以 `/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/` 开头（同时必须严格匹配 `/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/vX.Y.Z/NaiwaRun.apk` 形式）；`sha256` 必须 64 位 hex；`size` 为 `>0` 数字；`versionCode` 必须 `> 当前已安装 versionCode`。若正在下载中（`AtomicBoolean downloading` 为 true）立即 reject `"正在下载中，请勿重复点击"`。
   - 检查通过后**立即 `call.resolve({ started: true })`**，后台 Executor 执行下面的状态流：
     - **缓存复用**：若私有目录 `filesDir/updates/NaiwaRun-<versionCode>.apk` 已存在，先发 `verifying` 事件并直接执行第 5 步 SHA-256+包名+签名校验（不必重下，秒过则直接进第 6 步安装）；文件不存在或校验不过则删除旧文件进入下载。
     - 发 `{ state: "downloading", received: 0, total: size, percent: 0 }` 事件，开始 HTTPS 下载到 `NaiwaRun-<versionCode>.apk.part`（私有目录无需任何存储权限）。`HttpsURLConnection`（不用 HttpURLConnection 以强制 TLS）连接超时 15s、读取超时 30s，`setInstanceFollowRedirects(false)` 手动跟随最多 5 次 301/302/307/308；每跳后 URL 必须 `https` 且 host 为 `github.com`、`objects.githubusercontent.com`、`release-assets.githubusercontent.com` 或以 `.githubusercontent.com` 结尾，否则中止。每写 256KB 或间隔 ≥150ms 发一次 `downloading` 事件（`percent = total>0 ? min(100, floor(received*100/total)) : 0`）。
     - 下载字节流完整读完（若 HTTP `Content-Length > 0` 且实际收到字节数与 Content-Length 不同，先判失败；外部 `size` 与文件大小不符且 sha256 也不符在下一步拦截，sha256 匹配为准）后重命名 `.part` → `.apk`。
     - 发 `{ state: "verifying" }` 事件，在 worker 线程计算文件 SHA-256，与 `sha256.toLowerCase()` 用 `MessageDigest.isEqual` 比较：不符则删除文件、发 `{ state: "error", message: "安装包 SHA-256 校验失败，已删除" }` 事件并结束（已 resolve 的调用不能再 reject）。
     - **包名、版本、签名核验**：`PackageManager.getPackageArchiveInfo(path, PackageManager.GET_SIGNING_CERTIFICATES)`（异常兼容捕获），要求 `packageName` 等于当前包名、`longVersionCode > 当前 versionCode`；提取归档 APK 签名证书 SHA-256 指纹集合与当前已安装应用 `signingInfo`（API>=28 用 `getSigningCertificates()` / `GET_SIGNING_CERTIFICATES`，minSdk 26 兼容分支用 deprecated `signatures` 但本工程 target 37 现代设备走新 API；直接按 Android 版本分支写对）证书 SHA-256 集合比对，集合不相等则删除 APK 并发 `error`（`安装包签名与当前应用不一致，已拦截`）。
     - **权限与拉起安装**：`pm.canRequestPackageInstalls()` 为 true → 直接拉起安装器；为 false → 记录成员字段 `awaitingInstallPermission = true`、保存已验证文件路径 `verifiedApkFile`、发 `{ state: "need-permission", message: "请在系统设置中允许奶娃快跑安装未知应用，完成后返回自动继续", versionCode }` 事件，并尝试 `startActivity(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)`（`Uri.parse("package:" + context.getPackageName())` + `FLAG_ACTIVITY_NEW_TASK`，包 try/catch）。
     - 拉起安装 Intent：`Intent(Intent.ACTION_VIEW)`，`setDataAndType(FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apkFile), "application/vnd.android.package-archive")`，`addFlags(FLAG_ACTIVITY_NEW_TASK | FLAG_GRANT_READ_URI_PERMISSION)` 并 `setClipData(ClipData.newRawUri("apk", uri))`；try `startActivity`（捕获 `ActivityNotFoundException` fallback `Intent(Intent.ACTION_INSTALL_PACKAGE, uri)` 同样 flags），成功后发 `{ state: "install-intent-sent", versionCode }` 事件，`downloading` 原子锁复位 false。若两次 Intent 都抛异常则复位锁并发 `error` 事件。
   - `handleOnResume()`（Capacitor `Plugin` 生命周期回调，`protected void handleOnResume()`）：若 `awaitingInstallPermission == true` 且 `verifiedApkFile` 存在：检查 `pm.canRequestPackageInstalls()`，为 true 则置 `awaitingInstallPermission=false` 并复用与上面第 6 步相同的安装拉起方法（成功自动发 `install-intent-sent`，用户授权完返回 App 无需再点任何按钮！）；仍 false 则发 `{ state: "need-permission", message: "尚未允许安装权限：请开启“允许来自此来源的应用”后返回" }` 事件。
4. `cancelDownload()` → 立即 `call.resolve({})`：置取消标志、断开当前连接（若正处下载中）并删除 `.part`、复位 `downloading` 锁，发 `{ state: "cancelled" }` 事件；没有活动任务时静默 resolve `{}`（不报错）。
5. `retryInstall()` → `call.resolve({ launched })` 或 `{ launched: false, needPermission: true }`：若当前有正在下载的任务，reject `下载尚未完成`；否则检查内存中 `verifiedApkFile` 存在且大小 >0，在工作线程快速重验该文件 SHA-256/包名/签名通过后，按第 3 步第 6 点检查权限并拉起（`retryInstall` 的 resolve 在 worker 完成后用 `call.resolve` 回调一次；若 `canRequestPackageInstalls()` false 则走 `need-permission` 分支并发事件，resolve `{ launched:false, needPermission:true }`）。
6. `saveExportText({ filename, text })` → `call.resolve({ uri, location })` 或 `call.resolve({ shared: true })`：`filename` 过滤为 `[A-Za-z0-9._-]`（默认 `naiwa-save.txt`），`text` 长度 ≤ 1MB；API ≥ 29 用 `MediaStore.Downloads` 写入 `下载/奶娃快跑/`（`RELATIVE_PATH = DIRECTORY_DOWNLOADS + "/奶娃快跑"`，`IS_PENDING` 1→0）返回 `{ uri, location: "Downloads/奶娃快跑/" + filename }`；API <29 或 MediaStore 异常时写 `cacheDir/exports/` 并发 `ACTION_SEND` chooser 分享，resolve `{ shared: true }`。失败 `call.reject`。
7. `openInBrowser({ url })` → `call.resolve({ opened: true })`：仅允许 `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/` 前缀的 URL（白名单外 `call.reject`），用 `Intent(Intent.ACTION_VIEW, Uri.parse(url))` 交给系统浏览器打开（不在游戏 WebView 内跳走）。

安卓 JS 检查与 UI（`update-client.js`）：
- 启动先通过桥调用 `getAppInfo()` 拿真实 `versionCode`/`versionName`（不依赖页面缓存版本）。
- 自动检查时机：本地 Web 资源加载完成后 `8s` 第一次；每 `20` 分钟一次（页面可见时）；从后台切回前台且距上次检查 `>10` 分钟时。自动发现新版本：非阻断顶部胶囊“发现新版本 vX · 点我更新”（首页显示胶囊；若正在跑酷 `G.state==='play'`，只在暂停按钮旁显示小蓝点，跑完进结算/主页显示完整提示卡，绝不弹窗挡跑酷操作）。
- 手动检查入口：首页版本号胶囊 + 设置页“检查更新”。手动点按会立刻显示检查中状态，已是最新显示绿色勾，发现新版显示更新内容卡（版本号、亮点列表、安装包大小、“立即下载并安装”按钮 + “去浏览器下载”兜底链接 + SHA-256 前 12 位展示）。
- 下载中显示大进度条（百分比、已下载/总 MB）、当前阶段文字（连接中/下载中/校验签名/等待系统安装）、“取消下载”按钮。`need-permission` 时展示图文提示“请在系统设置中允许‘奶娃快跑’安装未知应用，完成后回到本页点继续安装”。`install-intent-sent` 后弹提示“已调起系统安装器；若没有弹出，请点下方重试”。
- 断网/弱网完全不影响正常游玩：所有自动检查失败都静默；缓存有旧提示也不阻塞开跑。

### 6.6 网页在线版更新

- `update-client.js` 在 Web 环境（非 Electron、非 Capacitor）直接读同步脚本 `window.NAIWA_VERSION`（`version.js` 已注入）得到当前运行版本，并监听上述双静态通道得到的 `web.version` / `version`。
- 自动检查时机：页面加载 10s 后、每 20 分钟、标签页重新可见且超过 10 分钟。
- 发现 `remoteVersion > localVersion`：
  - 若当前 `G.state` 为 `menu`（主界面空闲）：在 `sessionStorage` 记录 `naiwa-reloaded-for = remoteVersion`（若尚未为该版本自动刷新过）后执行 `location.reload()`，玩家打开网页**自动无感拿到新版**；若刚刷新过还是旧版（HTML CDN 缓存 10 分钟未过期），不再死循环 reload，改为顶部显示胶囊“新版已发布，点此立即刷新”并在点击时跳转带 `?_v=<remoteVersion>` 查询参数的当前 URL（URL 变化强制绕过 HTML 缓存；游戏内支持忽略未知查询参数 `_v`——确认现有 URL 解析只读 `seed/target/start/mode` 等白名单，多个 `_v` 不影响）。
  - 若当前 `G.state` 不是 `menu`（正在跑酷/过场/结算）：**绝不强制刷新打断游戏**，显示不挡视线的提示胶囊“新版本已就绪，本局结束后自动更新”；在返回 `menu`（`showMenu` 或 `resetGame` 回主页事件由轮询状态检查即可）时若尚未为该版本重载过则执行一次带 `?_v=` 的跳转。

### 6.7 CI/CD 流水线（源码仓库 `.github/workflows/release-packages.yml`）

**原子发布原则（解决 `latest` 404 窗口与旧玩家自动更新断链）**：
- 绝不先发非草稿 Release 再等 CI 传包（GitHub `/releases/latest` 只跳过草稿和预发布；若 v1.7.0 先公开而 `latest.yml` 还没传上去，`electron-updater` 会解析到 v1.7.0 下不存在的 `latest.yml` 报错且不回退旧版，`releases/latest/download/...` 也会 404）。
- 采用 **tag push 触发 CI + 草稿 Release 暂存 + 产物齐全后一次 API 翻转 `draft:false, make_latest:'true'`**：
  - 草稿期间 GitHub `latest` 与 `electron-updater` **完全看不到它**，继续指向上一个完整正式版；`?seed` 网页在线版在 push main 时已更新到新版，但网页版代码本身不依赖安装包资产。
  - 最终落地后 `vX.Y.Z` 仍是**正式公开的 GitHub Release**（非草稿、非预发布、设为 latest、含完整标题与正文与试玩/官网链接），满足 AGENTS 发版目标；`gh release create` 会带上 `--draft` 暂存参数并在 CI 验收后正式发布（README 折叠发版文档说明这一防 404 原子发布约定）。

触发条件（**只监听 tag push 与手动 dispatch，不监听 `release` 事件**，防止翻转 draft=false 或编辑正文引起重复构建）：
- `push: { tags: ['v*'] }`（tag 指向 commit 内已包含此 workflow）。
- `workflow_dispatch`（输入 `tag` 必填，格式 `^v\d+\.\d+\.\d+$`，用于失败后重跑同一 tag）。
- 统一环境变量 `RELEASE_TAG`：push 事件取 `github.ref_name`，dispatch 取 `inputs.tag`。顶层 `env: { GH_TOKEN: ${{ secrets.GITHUB_TOKEN }} }`，权限 `permissions: { contents: write }`。
- `concurrency: group: naiwa-packages-${{ github.ref_name || inputs.tag }}` 且 `cancel-in-progress: false`（防止两次构建同时往同一 Release 传同名文件）。

四个阶段：

1. **`verify`（ubuntu-latest）**：
   - `actions/checkout@v4`（`with: { ref: "${{ env.RELEASE_TAG }}", fetch-depth: 0 }`），`actions/setup-node@v4`（`node-version: '24'`, `cache: 'npm'`），`npm ci`。
   - 先执行 `node scripts/sync-version.mjs --tag "$RELEASE_TAG"` 强制把工作副本里的 `package.json.version`、`version.json`、`version.js`（含 `versionCode`）同步为 tag 版本（不写回 main，只作用于构建工作区，杜绝忘改 package.json 打出旧版本号安装包）；随后可跑 `--check` 断言一致。`build-windows` 和 `build-android` 在各自 job checkout tag 后也同样先跑这一步再编译。
   - `node --check` 检查所有根目录 JS 与 desktop/scripts/tests JS；运行 `node --test tests/*.test.mjs`。
   - Playwright 核心流程测试（`npx playwright install --with-deps chromium`）：本地 HTTP 启动根目录，跑 `tests/browser/web.spec.mjs` 验证模式切换、经典挑战无导演、各事件/祝福/技能/影子/存档导入导出/模拟更新 UI、竖屏与横屏无致命错误。
2. **`build-windows`（windows-latest，needs: verify）**：
   - Node 24，`npm ci`，同步工作副本版本号到 tag。
   - 设置环境 `CSC_IDENTITY_AUTO_DISCOVERY=false`，运行 `npx electron-builder --win nsis --x64 --publish never`（输出目录 `dist-desktop/`）。
   - **打包后冒烟（主进程自检机制，不开远程调试端口、不用网页作弊钩子）**：`desktop/main.cjs` 支持环境变量 `NAIWA_SMOKE_OUT`（网页无法设置进程环境变量，正式用户不会设它）：若存在该路径，主进程在窗口加载完成后执行自检流程——收集渲染进程 `console-message`（level error）与 `preload-error`/`did-fail-load` 错误，用 `webContents.executeJavaScript` 等待 `#btn-start` 存在且 `disabled === false`（最长 60s，说明 GLB/预热流程跑完），调用 `document.getElementById('btn-start').click()`，若进入开场过场则模拟键盘 `Enter`（用 `webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })` + keyUp 或直接 dispatch KeyboardEvent 触发已有跳过逻辑）跳过过场，随后断言 `window.NaiwaGameBridge?.getState() === 'play'`（若开场需特定动作则调用真实 DOM 跳过按钮 `#btn-skip` 等以源码实际 ID 为准），并验证 `typeof THREE !== 'undefined'` 与 `document.getElementById('hud')` 可见。用 `webContents.capturePage()` 把 PNG 截图写到 `NAIWA_SMOKE_OUT` 同名 `.png`，把结果 JSON `{ ok, url, state, errors }` 写到 `NAIWA_SMOKE_OUT`，再 `app.exit(ok ? 0 : 1)`（外层测试脚本设 75s 超时强杀兜底）。测试脚本 `tests/desktop-packaged-smoke.mjs` 依次：① 直接运行 `dist-desktop/win-unpacked/` 下 exe 自检通过；② 对 `dist-desktop/NaiwaRun-Setup.exe` 执行静默安装到临时目录（`/S /D=<临时目录>`，`/D` 作为最后一个参数不加引号）→ 运行安装后的 exe 自检通过 → 运行卸载程序 `/S` 清理并结束进程。确保交付的 NSIS 安装包本身安装后真正能跑。
   - `actions/upload-artifact@v4` 上传 `win-package`：`dist-desktop/NaiwaRun-Setup.exe`、`NaiwaRun-Setup.exe.blockmap`、`latest.yml` 与冒烟截图。
3. **`build-android`（ubuntu-latest，needs: verify）**：
   - 写临时 keystore：用 `echo "${{ secrets.ANDROID_KEYSTORE_BASE64 }}" | base64 --decode > "$RUNNER_TEMP/naiwa-release.jks"`（注意 secrets 为空时直接报错退出，给出明确提示），设置 env `NAIWA_KEYSTORE_FILE`、password、alias 等（全部来自 `secrets.*`，不写进日志）。
   - `actions/setup-java@v4`（`distribution: temurin`, `java-version: '21'`）。
   - `npm ci`；`node scripts/sync-mobile.mjs`（复制网页运行资源到 `mobile-dist`，执行 `npx cap sync android` 并幂等应用插件/清单/签名/图标/versionCode 补丁）。
   - 安装 Android SDK 37：runner 自带 `$ANDROID_HOME`，执行 `yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null || true`，再 `sdkmanager "platform-tools" "platforms;android-37" "build-tools;37.0.0"`（若 37.0.0 build-tools 尚未发布该小版本号，先查 `sdkmanager --list` 可用最高 `build-tools;37.*` 再安装，脚本自动解析最新 37.x，不写死补丁号）。
   - 运行 `./gradlew assembleRelease --no-daemon --stacktrace`（工作目录 `android/`）；把 `android/app/build/outputs/apk/release/app-release.apk` 复制到 `artifacts/NaiwaRun.apk`。
   - 用 SDK build-tools 的 `apksigner verify --verbose --print-certs` 验证签名存在，并用 `aapt2 dump badging`（或 Python/Node 解析 apkanalyzer）断言 `package name='com.naiwa.run'`、`versionCode` 等于公式值、`versionName` 等于 tag 版本、含 `REQUEST_INSTALL_PACKAGES` 权限、label 为 `奶娃快跑`。
   - `actions/upload-artifact@v4` 上传 `android-package`：`NaiwaRun.apk`、包信息 JSON、证书 SHA-256 指纹文本。
   - **安卓模拟器冒烟子步骤（同一 job 内紧接构建，避免多 job 重新签名）**：使用 `reactivecircus/android-emulator-runner@v2`（`api-level: 34`、`target: google_apis`、`arch: x86_64`、KVM 开启脚本）执行 `tests/android-emulator-smoke.sh`：
     - `adb install -r artifacts/NaiwaRun.apk`；`adb shell monkey -p com.naiwa.run -c android.intent.category.LAUNCHER 1` 或 `am start -n com.naiwa.run/.MainActivity`。
     - 等待 15s 让 GLB 加载；抓取 logcat 并断言无 `FATAL EXCEPTION`、无 Capacitor 插件加载失败（`NaiwaNative` 找不到）异常；`adb shell uiautomator dump` 或直接坐标点击“开跑”（解析 XML 中文字按钮 bounds 中心点击），再等待 8s 截图 `adb exec-out screencap -p > android-gameplay.png` 拉回宿主机用 Python/Node 校验图片尺寸与非纯色（像素方差阈值）并上传 artifact 供人工看图验收。
     - 存档持久性验证：通过 `adb shell input tap` 切换首页静音图标（位置固定读 uiautomator `content-desc` “调节音量” 或 mode 切换按钮），杀进程 `am force-stop`，重启进程确认 UI 选择状态保持（间接证明 WebView localStorage 可用且落盘）。
     - 同签名覆盖安装验证（证明以后应用内更新可覆盖安装）：在构建阶段额外打一个**仅测试用、绝不上传 Release** 的 `versionCode + 1` APK（通过环境变量 `NAIWA_TEST_VERSION_CODE_OFFSET=1` 让 `sync-mobile.mjs`/Gradle 临时给 versionCode +1 打包到另一个临时文件），模拟器上安装正式 `NaiwaRun.apk` 并留下状态后，执行 `adb install -r <versionCode+1.apk>`（不加卸载）必须返回 `Success`，再启动验证应用可运行、之前设置的 UI 状态仍在；随后用 `adb install -r artifacts/NaiwaRun.apk` 装回正式版验证降级保护由系统正常拦截或保持。跑完清理测试 APK。此验证非常硬核地保证“自研应用内下载更新”最后一步不会撞上签名冲突。
4. **`publish`（ubuntu-latest，needs: [build-windows, build-android]，严格按下列 7 步顺序执行）**：
   - 下载 `win-package` 与 `android-package` 到合并目录；再次校验产物文件名与大小存在。
   - **第 1 步 确保草稿 Release 存在（幂等）**：运行 `node scripts/ensure-draft-release.mjs --tag "$RELEASE_TAG"`：先用带 `GH_TOKEN` 的 `gh api repos/Chhhhhhhhhhhhhhh/naiwa-run/releases/tags/$RELEASE_TAG` 检查（draft 也在 tags 查询接口可见）；若 404 则执行 `gh release create "$RELEASE_TAG" --draft --title "奶娃快跑 $RELEASE_TAG" --notes-file <由仓库 RELEASE_NOTES 或默认亮点模板生成的临时 md>` 创建**草稿**（绝不创建非草稿！）；若已存在非草稿正式版（例如同 tag 重跑补传失败资产）则报错拒绝覆盖已公开正式版（保护已上线版本不被中途替换，按 AGENTS 走新 patch tag）。
   - **第 2 步 本地生成 `update.json` 与 `SHA256SUMS.txt`**：运行 `node scripts/make-update-manifest.mjs --tag "$RELEASE_TAG"` 计算 `NaiwaRun-Setup.exe` 和 `NaiwaRun.apk` 的 SHA-256 与精确字节大小、从草稿 Release body 提取前 8 条亮点文本写入 `notes`（`publishedAt` 先写当前 ISO 时间或随后刷新），生成 `update.json` 与 `SHA256SUMS.txt`。
   - **第 3 步 往草稿 Release 上传全部 6 件资产**：`gh release upload "$RELEASE_TAG" NaiwaRun-Setup.exe NaiwaRun-Setup.exe.blockmap latest.yml NaiwaRun.apk update.json SHA256SUMS.txt --clobber --repo Chhhhhhhhhhhhhhh/naiwa-run`。上传后用 `gh api repos/Chhhhhhhhhhhhhhh/naiwa-run/releases/tags/$RELEASE_TAG --jq .assets[].name` 逐一核对 **6 个文件名全部存在**（含 `latest.yml`），并下载回 `update.json`/`latest.yml`（用 `gh api -H "Accept: application/octet-stream" .../releases/assets/<id>` 服务端下载）核对 `latest.yml` 内 `sha512` 与本地 exe 的 SHA-512 base64 完全一致，不一致立即报错终止（草稿保持不公开，绝不上线坏包）。
   - **第 4 步 原子公开并设为 latest**：调用 `gh api -X PATCH repos/Chhhhhhhhhhhhhhh/naiwa-run/releases/<release_id> -f draft=false -f prerelease=false -f make_latest=true`（`-F make_latest=true` 字符串注意按 API 要求 `make_latest` 为 string `"true"`，使用 `--raw-field make_latest=true` 或 Node fetch JSON body `{ draft: false, prerelease: false, make_latest: "true" }`，Node fetch 最稳不会把字符串变布尔）。从这一刻起 `releases/latest` 指向它且所有资产、`latest.yml` 同时 100% 就位，`latest/download` 与 `electron-updater` **零 404 窗口**。
   - **第 5 步 幂等更新 Release 正文**：追加/替换标记 `<!-- NAIWA_PACKAGES_START -->` … `<!-- NAIWA_PACKAGES_END -->` 区块到正文末尾（Windows 一键下载、安卓一键下载、官网地址、在线试玩、SmartScreen/未知来源提示、游戏内自动更新说明），写临时 `.md` 文件后 `gh release edit "$RELEASE_TAG" --notes-file <tmp.md>` 更新。
   - **第 6 步 通过 GitHub Contents API 维护 `release-meta` 分支（不用 git worktree，不写 git 配置）**：运行 `node scripts/publish-release-meta.mjs --tag "$RELEASE_TAG"`，内部用 `child_process.execFileSync('gh', ['api', ...])` 带 `GH_TOKEN` 调用 REST：
     - 先 GET `repos/.../git/ref/heads/release-meta`；若 404 则用 Git Data API 创建无父提交：`POST git/blobs`（README 说明文本 base64）→ `POST git/trees` → `POST git/commits`（`parents: []`）→ `POST git/refs`（`{ ref: "refs/heads/release-meta", sha }`）创建孤儿分支。
     - 用 `GET .../contents/<path>?ref=release-meta` 取现有 `sha`（不存在则不传 `sha`），用 `PUT .../contents/update.json` body `{ message, content: base64, branch: "release-meta", sha? }` 写入 `update.json`（遇 409 sha 冲突重新 GET sha 重试一次）；同样方法写 `releases.json`。
     - `releases.json` 数据来自带 `GH_TOKEN` 的 `GET repos/.../releases?per_page=20`（带 token 不会耗尽访客匿名额度，且只保留 `draft===false && prerelease===false` 的正式 Release，不泄露任何草稿！），整理成 `{ updatedAt, releases: [{ tag, name, publishedAt, body(纯文本截断 6000字), htmlUrl, assets: [{ name, size, browser_download_url }] }] }` 供官网更新日志静态拉取。
     - **为什么在公开 Release 之后才推 `release-meta`**：保证 raw 分支上的 `update.json` 里的下载链接在被玩家看到之前对应的 Release **已经是公开状态**，不会出现 manifest 指向 draft URL 的几秒钟窗口。
   - **第 7 步 输出 step summary**：Markdown 表格列出各文件大小、SHA256、下载链接、官网 URL、`latest.yml` 与 `release-meta` raw URL，便于 GitHub Actions 页面审计。
5. **端到端自动验证工作流后续（由本地发版编排脚本等待并验证）**：
   - 本地执行 `scripts/release-packages-watch.mjs --tag vX.Y.Z`：用 `gh run list --repo Chhhhhhhhhhhhhhh/naiwa-run --workflow release-packages.yml --branch "$TAG" --json databaseId,headSha,status,conclusion,event`（`--branch vX.Y.Z` 匹配 tag ref，找不到再过滤 `event` 为 `push`/`workflow_dispatch`）找到最新一次 run，`gh run watch <id> --exit-status` 阻塞等待完成；若失败打印失败 job 名与 `gh run view --log-failed` 尾部并停止后续步骤（此时 Release 仍为 draft，不污染线上 latest，绝不把一个没构建好的版本说成已交付）。
   - 构建成功后，脚本立即：
     - 下载 Release 上的 `update.json`、校验 `NaiwaRun-Setup.exe` 与 `NaiwaRun.apk` 本地文件 SHA256 与 update.json 一致。
     - 触发官网仓库 workflow `gh workflow run pages.yml --repo waitaoxiao985/naiwa-run-official`，等待其完成部署，使官网 Pages 静态 `data/update.json` 与 `data/releases.json` 也在 1–2 分钟内同步为最新（不用干等 10 分钟 cron）。
     - 轮询 `raw.githubusercontent.com/.../release-meta/update.json?_=random` 与官网 `data/update.json` 均返回 `version == 目标版本`（各给最长 10 分钟超时）。
     - 用 Playwright 打开线上官网 URL 和线上游戏 URL（带时间戳参数）实测：
       - 官网展示目标版本号，Windows/Android 下载链接 HTTP 状态有效（302/200），点击无 404，更新日志非空。
       - 线上游戏 `index.html` 引用的 `?v=` 为新版本资源（curl 检查 HTTP 200 且含新版本号/特征标识），线上原仓库 GitHub Pages 最新 build status 为 `built`。
     - 把两个安装包从 GitHub Release 下载到本机交付目录 `D:\奶蛙快跑\dist-artifacts\vX.Y.Z\`（该目录被 gitignore），再核对 SHA-256，供最终答复给出可点击本地文件路径。

### 6.8 官网仓库（`waitaoxiao985/naiwa-run-official`）与 Pages 部署

仓库内容与自动化：
- 本地建一个干净的工作目录 `D:\naiwa-official-site-work`（放在仓库外，避免污染源码 git 状态，也加进 `.gitignore` 不需要；或用 `.tmp/official-repo` 内被忽略的临时目录）。脚本 `scripts/publish-official-repo.mjs` 幂等完成：
  1. 若 `gh repo view waitaoxiao985/naiwa-run-official` 不存在则 `gh repo create waitaoxiao985/naiwa-run-official --public --description "奶娃快跑官方网站 · Windows / Android 下载与自动更新"`；存在则复用（不覆盖不相关文件，只覆盖本项目管理的 `site/`、`scripts/`、`.github/workflows/pages.yml`、README）。
  2. 将源码仓库 `website/` 内容复制为官网仓库的 `site/`；`site/data/update.json` 与 `site/data/releases.json` 初始值由脚本本地先用认证 `gh api` 拉源码已原子发布的安装包 Release 生成（若首个安装包尚未发布则写入合法占位 `{ schema:1, version:null, pendingFirstBuild:true }`，此时官网按钮显示当前已内置的真实版本号兜底与“网页版先玩”提示，无 JS href 仍是 `/releases` 发布页绝不 404）。`scripts/sync-site-data.mjs` 放进官网仓库 `scripts/`，规则统一为：拉 `releases` 列表（`draft:false && prerelease:false`）选择**第一个同时包含 `update.json`、`latest.yml`、`NaiwaRun.apk`、`NaiwaRun-Setup.exe` 四件资产的 Release**（由于原子发布，拥有 `update.json` 就证明包已传齐；四件套检查是双保险），下载它的 `update.json` 写入 `site/data/update.json`；若无任何安装包 Release 则保留初始占位/旧 `site/data/update.json`，不清空成坏文件。
  3. 写入官网仓库 `.github/workflows/pages.yml`：
     - 触发：`push` 到 `main`、`workflow_dispatch`、`schedule: '*/10 * * * *'`。
     - `permissions: { contents: read, pages: write, id-token: write }`；`concurrency: { group: pages, cancel-in-progress: false }`。
     - 步骤：checkout → 运行 `node scripts/sync-site-data.mjs`（服务端带 `Authorization: Bearer ${{ github.token }}` 拉公开源码仓库正式 Release，选含四件套的已发布版本生成 `site/data/update.json` 与 `site/data/releases.json`；生成逻辑为**纯读远端 + 写本次 Pages 构建目录**，workflow 不需要 commit/push 回官网仓库）→ `actions/configure-pages@v5` → `actions/upload-pages-artifact@v3`（`path: site`）→ `actions/deploy-pages@v4`。由于玩家客户端与官网浏览器同时并发拉 raw `release-meta`（源码 CI 发版后秒级更新），官网页面上的版本和下载链接在 `vX.Y.Z` 原子发布后**几秒内就能实时显示新版**，Pages 镜像 `data/update.json` 随后也在手动触发或 10 分钟 cron 内追上作为兜底。
     - `actions/configure-pages@v5` → `actions/upload-pages-artifact@v3`（`path: site`）→ `actions/deploy-pages@v4`。
  4. 用 `gh api` 开启 Actions 并设置 Pages `build_type=workflow`：
     - 查询 `GET /repos/waitaoxiao985/naiwa-run-official/pages`：若 404 则 `POST .../pages` body `{ "build_type": "workflow" }`；若已存在则 `PUT .../pages` body `{ "build_type": "workflow" }`（新 API 支持 PUT build_type，若 PUT 返回字段不接受则 PATCH，脚本兼容三种方式并打印最终 `GET` 校验结果 `build_type === 'workflow'`）。
     - `PUT /repos/.../actions/permissions/workflow` body `{ default_workflow_permissions: 'write', can_approve_pull_request_reviews: false }`（我们是 admin，可设）。
  5. push 到官网仓库 `main` 后，`gh workflow run pages.yml` 立即触发首次部署，`gh run watch` 等完成；轮询 `https://waitaoxiao985.github.io/naiwa-run-official/` HTTP 200 且包含官网标识与正确资源路径（注意 Pages 子路径是 `/naiwa-run-official/`，官网 HTML 内所有本地 CSS/JS/图片/`data/` 引用一律使用**相对路径** `./style.css`、`./app.js`、`./assets/...`、`./data/update.json`，禁止写 `/assets/...` 根绝对路径导致子路径 404！）。

## 7. 官网视觉与内容设计（frontend-design 方向）

**设计概念：「放学黑板报 × 夜光跑道」**——不是通用蓝紫渐变 SaaS 模板，而是直接长在游戏世界里的视觉语言：校园墨绿黑板 `#173632`、粉笔米白 `#FFF4D8`、奶瓶黄 `#FFCF3F`、跑道珊瑚橙 `#FF6B4A`、磁铁青 `#5EC8F2`。硬边粗描边、微倾斜贴纸标签、粉笔画出的三车道虚线、里程碑里程牌作为页面分节编号（`00M 放学路口` → `420M 异变街口` → `800M 祝福站` → `∞ 一路更新`）。标题中文使用站酷快乐体/系统圆体粗黑回退（外链字体加载失败也好看），正文用清晰无衬线（`"PingFang SC","Microsoft YaHei",system-ui`），数字里程用紧凑等宽/几何字体。

**页面结构（单页官网 + 内嵌锚点，手机自适应）**：

1. **顶部粘性路牌导航**：奶瓶闪电 SVG Logo + “奶娃快跑”字标、右侧 `实时版本胶囊`（绿色脉冲点 + `v1.7.0` + 数据来自静态双通道说明 tooltip）、锚点链接 `新玩法` `下载` `更新记录` `常见问题`、醒目按钮 `在线试玩 ↗`（指向原仓库 Pages）。移动端折叠为简洁横向可滚标签或菜单按钮（键盘可展开，aria-expanded 正确）。
2. **首屏 Hero（放学路口 · 0m）**：
   - 左侧：
     - 贴纸眉题 `🎬 v1.7.0 导演狂欢版 · 电脑 / 安卓双端离线可玩`
     - 大标题两行（带粉笔手绘下划线 SVG）：`放学别走，` / `装上就跑。`
     - 一句话副文案：躲过热梗障碍、甩开豆包老师；随机街道异变、三选一梗祝福、主动梗技能和最佳影子同屏竞速，全装进你的电脑和手机。
     - **智能下载主按钮组**（根据 `navigator.userAgent` / `userAgentData` 自动判断当前设备并高亮对应主卡）：
       - Windows 主按钮：`⬇ 下载电脑版安装包`（下方小字 `Windows 10/11 64位 · 约 XX MB`）
       - 安卓主按钮：`⬇ 下载安卓安装包`（下方小字 `Android 8.0+ · 约 XX MB`）
       - 次按钮：`🌐 免安装网页直接玩` + `查看源码 Release ↗`
     - 实时状态行：`当前最新安装包版本`（实时从双静态通道 `update.json` 拉取更新，拉取期间显示页面内置的当前已知版本兜底，不会闪“加载失败”）、发布日期、`SHA-256 校验`折叠/复制、更新源状态点（`实时`/`离线缓存`）。不向访客展示未发布草稿 tag（草稿本来就是为了后台悄悄构建）。
   - 右侧：
     - 一张带“监控器取景框/导演场记板”边框的主视觉实机画面（使用新版本实机截图 webp），上面有可切换的小标签预览不同玩法瞬间（`📦 快递爆仓` / `🪐 低重力` / `🃏 祝福三选一` / `👻 影子超越`）——点击标签切换截图与一句短说明，像场记翻牌；无 JS 时默认显示一张主图。
     - 下方放**安卓直链二维码**卡片（二维码指向官网 URL 或直接指向最新 APK 下载 URL？手机扫码直接下载 APK 最省事，但扫码环境若是微信会拦截直链下载 APK！设计：二维码内容指向**官网地址** `https://waitaoxiao985.github.io/naiwa-run-official/#download`（短且稳定，微信里打开官网后提示右上角浏览器打开或直接跳转 GitHub 下载），卡面文案“手机扫码打开下载页（微信内请点右上角用浏览器打开）”。二维码 SVG 在构建/同步时用 Node `qrcode` 依赖生成**静态内联 SVG 文件**提交到 `website/assets/qr-site.svg`，官网运行时不依赖第三方二维码 JS 或外部图片服务）。
3. **下载中心（锚点 `#download`）**：
   - 三张卡片：Windows 安装包、Android APK、网页在线版。前两卡各自展示：适用系统、版本号、文件大小、更新日期、主下载按钮、备用链接（GitHub Releases 页）、SHA-256 前 16 位 + 一键复制完整哈希、更新方式说明（PC：后台自动下载→一键重启安装；安卓：游戏内检测→下载校验→系统安装器覆盖升级，进度保留）。
   - 电脑小白指引折叠卡：SmartScreen 蓝色提示怎么点（“更多信息”→“仍要运行”），卸载方式（系统设置应用列表正常卸载“奶娃快跑”）。
   - 安卓小白指引折叠卡：允许“安装未知应用”步骤、微信内扫码需用浏览器打开、覆盖安装不丢奶瓶存档的条件（不要先卸载旧版！直接覆盖安装；卸载会清空本地存档，卸载前先导出存档码）。
4. **玩法街区（锚点 `#features` · 420m–2400m）**：
   - 错落 Bento 网格但用里程牌/跑道串联：6 种异变事件各一张带图标与真实新截图的小卡（每张不超过 80 字，说清玩家能得到什么爽感），三主动技与祝福构筑单独一条“跑前选招 → 局内充能 → 800m 三选一 → 组合进化”的横向跑道流程图，旁边放“影子奶娃 + 每日导演单 + 60 成就 + 存档搬家”四张功能票根卡。
   - 兼容性保证横幅：`🏃 想公平 PK？经典模式与 ?seed 挑战链接依然 100% 保留`。
5. **更新雷达（锚点 `#updates`）**：
   - 三列“更新如何工作”图解：电脑端（自动拉 `latest.yml` → 后台下载 SHA-512 校验 → 重启装好）、安卓端（双静态通道并发查版本 → 应用内下载 → SHA-256 + 包名 + 签名指纹三重核验 → 系统安装器）、网页版（菜单安全时机自动刷新，绝不打断跑酷途中）。
   - **实时拉取的更新日志**：页面加载及每 90 秒（标签页可见时）并发拉取 `release-meta` raw 分支 `releases.json` 与官网本地 `./data/releases.json`，合并去重按发布时间排序取前 8 个 Release 渲染卡片（tag、日期、标题、亮点 Markdown 简单安全渲染——**不用 innerHTML 注入原始 HTML**：只把文本按行读取，链接解析用 DOM `textContent` + 创建受白名单 https 域名校验的 `<a>` 节点，彻底防 XSS）。失败时保留 `website/data/releases.json` 打包的静态初始列表，永不空白。
6. **FAQ 与页脚（锚点 `#faq`）**：
   - 原生 `<details><summary>`（无 JS 也能展开！）回答：离线能玩吗、更新会清存档吗、Windows 报蓝色警告怎么办、安卓提示禁止安装未知应用怎么办、iPhone 怎么玩（在线网页版或添加到主屏幕，说明暂无 IPA）、卸载会不会丢存档与存档码迁移、支持哪些系统（Win10/11 x64、Android 8.0+）。
   - 页脚：源码仓库链接、两个仓库 Release 记录、开源许可/素材说明、ICP 备案不需要（GitHub Pages 海外静态站）不画蛇添足。
7. **SEO/分享与质量细节**：
   - `<html lang="zh-CN">`、完整 meta description、Open Graph（`og:title/og:description/og:image` 指向官网绝对路径海报图 `https://waitaoxiao985.github.io/naiwa-run-official/assets/og-cover.webp`）、canonical 官网地址、`theme-color #173632`、内联 data favicon 或 `./assets/icon.svg`。
   - 官网本地资源完全自包含（JS 不依赖 CDN 框架，字体有优雅系统回退，离线打开也能看到完整文案与永久下载链接）。
   - `404.html` 做成赛道跑偏风格并给“返回官网 / 下载游戏”两个按钮。
   - 响应式断点：360px 小屏手机、390/430px 常规手机、768px 平板、1280/1440px 桌面均实测截图检查无横向溢出；所有动画尊重 `prefers-reduced-motion`。

## 8. 安全与隐私红线

- 所有自动更新元数据只从源码仓库 `Chhhhhhhhhhhhhhh/naiwa-run` 的 Release 产物、`release-meta` 分支或官网 Pages 固定路径读取；安装包 URL 在客户端三层（JS manifest 校验、Electron provider 固定 owner/repo、Java 插件 Uri host/path 强校验）锁死在受信仓库。
- 安卓安装前强制：HTTPS 下载（仅允许 GitHub 与 GitHub 资产跳转域）→ SHA-256 与 manifest 一致 → `PackageManager` 解析包名一致且 versionCode 更大 → 签名证书 SHA-256 指纹与当前已安装应用一致。任意一项失败删除 APK 并明确报错。
- Electron：`contextIsolation/sandbox` 开启、`nodeIntegration` 关闭；preload 只暴露更新、版本、外链白名单、存档文件对话框、平台信息这几个明确函数，不暴露通用 `ipcRenderer.invoke` 或文件系统任意读写；本地 HTTP 只绑 `127.0.0.1` 并防目录穿越与 DNS rebinding；严格 CSP 禁内联脚本与 eval。
- 官网与游戏内渲染远端 Release 正文一律文本节点/DOM 白名单构建，不用未净化 `innerHTML`。
- 签名私钥（`.jks`）与密码只放在：① 本机仓库外私密目录 `E:\naiwa-release-keys\`（NTFS ACL 收紧仅当前 Windows 用户可读，目录内附 `备份必读.txt` 提醒用户离线备份 U 盘/网盘，不附明文写在 README）；② GitHub Actions Secrets（`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`）。生成随机 24 位高强度密码，alias 固定 `naiwa`，RSA 4096 位（兼容性：Android apksigner 支持 RSA 4096 + SHA256withRSA，jks keyalg RSA keysize 4096 valid 10950 days），使用 JDK 的 `keytool`（JDK21 `bin/keytool.exe`）。生成与上传过程中不把密码回显到终端/工具输出（命令里用环境变量或管道静默赋值，stdout 只打印“已生成/已上传”及证书公开 SHA-256 指纹）。
- 最终在聊天答复里告知用户私钥备份目录位置（不含密码明文），提醒其备份该文件夹；后续任何人换机器重签都可以用它，**这个文件丢了以后安卓老用户就无法覆盖安装更新**，必须重点叮嘱一句。

## 9. 测试与验收矩阵

### 9.1 纯逻辑自动测试（`node --test`，Node 24 内置测试器，不装笨重框架）

`tests/core.test.mjs`（或按模块拆 4 个文件）覆盖：

- **semver 与版本码**：`compareVersions` 处理 1.9.0 < 1.10.0、相等、`v` 前缀；`versionCode` 计算 `1.7.0 → 1007000`，严格递增。
- **导演调度确定性**：同 seed 从 `initSchedule(seed)` 连续模拟 50 次 `activateSchedule → completeEvent` 的事件 ID/`startTrackPos`/`endTrackPos` 序列完全相同，且多个不同 seed 序列有差异；同一 `lastEventId` 绝不连续；`low_gravity/neon_rush` 的 `endTrackPos` 恒 `<= 2800`；`snapToAllowedWindow` 输出的每个窗口与 `getBonusProtectedIntervals`（精确 `[b-40,b+199)`，跳过 `b=3000`）及 `[2820,3200)` 均不相交（含专门回归例 `startCandidate=1000` 不能被误判通过）；`canActivateAt` 对追捕/火箭/非 play 状态返回 false，`rescheduleAfterBlock` 只在对齐阈值外消耗 rng。
- **装饰与玩法随机流隔离**：模拟“菜单空转 N 帧（不同 N、不同 dt）后再以同一 seed 开跑经典模式”生成的前 3000m 玩法对象（障碍/货车/来车/奶瓶位置与类型）逐对象一致（装饰位置哈希 `posRand01` 不修改 `G.rngState`）。
- **安全走廊与 BFS**：
  - `hasGroundPath` 直接测试（只传它的 `solids` 契约）：三车道在玩家前方 `+25m` 被同时横穿轨迹封死且两侧贴边（构造相邻铁箱把 3 道在碰撞窗内全封且横向间距不足以穿插，例如给 `laneX` 自定义紧凑 `[0, 2.4, 4.8]` 与足够近障碍或直接三车道宽封墙 `[{wx:0,...},{wx:±1.3,...}]` 使横向区间重叠覆盖全路宽）时返回 `false`；把封墙撤去一条通道后返回 `true`；带 `moveSpeed` 的迎面 `solids` 横扫所有逃生窗口的用例返回 `false`（测试里先用极短间距构造必然撞条件，避免凭直觉猜边界距离）；
  - `hasGroundPath` **单调性属性测试**（数学上必然成立）：随机生成 5,000 组 `solids` 与随机追加点 `extra`，凡原 `hasGroundPath(S)` 为 `false`，加入任何新实心障碍后 `hasGroundPath(S ∪ {extra})` 必须仍为 `false`（绝不允许加障碍反而让路变通的逻辑 bug）；
  - `filterSolidPlan` 负责走廊/保留道语义：候选落在 `protectedRects`（含历史换道保留车道或当前 `openLane` 全窗口保护区）或 `existingSolidRects` 内时被**拒绝出现在 `accepted` 中**（即使三条道都被保留走廊矩形覆盖导致 `accepted` 为空也正常返回空数组而非报错）；`filterSolidPlan` 输出是输入的对象引用子集（顺序不变、不改坐标），且结果对铁箱 `solids` 通过 `hasGroundPath`；
  - 属性测试跑 **10,000 个随机 seed × 4 个速度档位（13, 21, 27, 34.5m/s）**，对每个模拟事件生成波调用过滤后断言 `hasGroundPath` 为真且保留走廊内没有实心障碍。
- **祝福与羁绊**：抽取 3 张不重复；满级祝福不再出现；第 4 次保底史诗逻辑生效；祝福不足不触发进化，满足前置后下次草稿第 1 槽必出对应金色进化卡；二段跳次数、重力参数、`comboWindow()`（2.6/3.3/4.0）、能量阈值计算边界正确。`ev_endless_cut` 激活时释放三种技能各自都触发同一 `comboLockTimer=5`：5s 内 `comboTimer` 不衰减、第 5s 归零帧回满 `comboWindow()`，且不产生额外能量返还。
- **主动技能**：能量未满/冷却中/非 play/火箭中不能放；三种技能释放后能量先清零、`skillCooldown=12`：默认与 Lv1 `skill_battery` 返还 0；仅 `skill_battery` Lv2 返 20；`ev_endless_cut` 本身返 0；能量来源累计上限正确。
- **每日任务**：同日期生成 3 个任务可复现；跨日重置；导演专属任务最多 1 个；奖励发放幂等（同一天同一任务调用 3 次 reward 只入账一次奶瓶）。
- **存档系统**：中文/emoji 存档往返无损；篡改任意字符 checksum 失败且原 storage 零改动；拒绝 `__proto__`、非 `naiwa-` 键、超大 >768KB、坏 JSON 已知键；覆盖导入删除多余旧键、写入 undo、undo 恢复完整原快照；坏备份不会覆盖原键；核心键损坏时健康检查从有效备份恢复。
- **更新 manifest 与择优**：不可信域 URL、错误 owner/repo、`http://`、坏 sha256、非语义化版本一律拒绝；A 返回 1.7.0、B 返回 1.7.1 时选 1.7.1；使用 `{ manifest, fetchedAt }` 包装缓存并以注入的 `nowMs` 计算 `ageMs`（即使 `publishedAt` 已是 30 天前，只要 `fetchedAt` 在 `nowMs` 前 2 小时内，`24h` 内高版本缓存仍能防 CDN 旧版倒退；`ageMs` 在 24h–7 天之间在线为空时不作为高版本防倒退但可作 stale 兜底；`ageMs >= 7` 天或 `fetchedAt > nowMs+5min` 时彻底弃用）；两通道都失败有 `<7` 天有效缓存时返回 `stale:true`；安卓 versionCode 不大于本地不提示更新；URL `_=` 分钟桶正常拼接。
- **PC updater 状态机**：mock autoUpdater 跑 `idle→checking→available→downloading→downloaded`、手动下载、自动下载开关切换、断网 error 后可再次检查恢复、`quitAndInstall` 连点只调一次、状态快照字段一致。

### 9.2 浏览器 Playwright 实测（本地 HTTP 服务）

用本地 `python -m http.server` 或 Node 静态服务器在 `127.0.0.1` 起服务（遵循 AGENTS：不能用 file:// 测 GLB）。Playwright 使用本机安装或 `npx playwright install chromium` 的 Chromium：

- 测试专用 `window.__NAIWA_TEST__` **必须同时满足全部条件**才挂载：`location.protocol === 'http:'`（Capacitor 是 `https://localhost` 故天然排除）且 `['127.0.0.1', 'localhost'].includes(location.hostname)` 且 `new URLSearchParams(location.search).get('test') === '1'` 且 **`!window.NaiwaDesktop`**（排除 Electron 桌面端，即使传 `?test=1` 也不挂载）且 **`!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())`**（双保险排除 Capacitor）。线上 `chhhhhhhhhhhhhhh.github.io`、官网、正式桌面安装包、正式 APK 均**不可能**出现此对象。
- `debugRun` 防刷隔离（测试跳转里程或强制触发事件时立即设 `G.debugRun = true` 直到下次正常 `startGame`/`resetGame` 清除）：`achRecord` 首行改为 `if (DEBUG_START_DIST > 0 || G.debugRun) return;`（所有商店 `addBottles`、`finishRun`、成就 `record` 全部在 `achRecord` 内部因此被一并短路，结算差额入账绝不会发生）；`grantRunBottles` 在 `G.debugRun` 时只改当局 HUD 的 `G.coins += n` 而**不调 `ShopSys.addBottles`**；`showGameOver` 的 `isRecord` 条件改为 `DEBUG_START_DIST === 0 && !G.debugRun && G.score > G.best`，`G.debugRun` 时绝不写 `naiwa-best-distance`、`naiwa-best-by-mode-v1` 或影子。正常钱包精确增量 `+n` 测试在非 debug 正常局内（用受控动作/真实碰撞触发少量奖励，关闭后检查前后差值）以及 Node 层注入 mock ShopSys 的测试里断言。
- 用例：
  1. 首页新模式切换器、3 主动技能选择、今日导演单入口渲染正常，无横向溢出（桌面 1280×800、手机竖屏 390×844、手机横屏 844×390 三档截图）。
  2. 默认开跑进入导演模式；`?seed=12345` 开跑强制经典模式且草稿/事件永不触发、HUD 显示公平基准。
  3. **事件测试与技能测试分开断言**：通过测试接口依次单独触发 6 个街道事件并核对各自参数——`parcel_storm`（软纸箱穿过不掉盾不破连且 HUD 奶瓶按规则增加、`G.debugRun` 下商店钱包不变；铁箱碰撞走普通受撞判定）、`low_gravity`（跑满 1.1s 后 `gravityFactor≈0.58`、`jumpVyFactor≈1.12`）、`teacher_quiz`（指令卡出现、超时无追捕不扣血、`quizResult` 事件计数正确）、`magnet_tide`（`polarity` 翻转、目标外道奶瓶 `gain` 翻倍、事件本身不生成任何 `ironbox`/实心障碍）、`neon_rush`（主体 `neonBlend` 接近 1 时事件速度系数 `≈1.12`、基础 `gap` 放大 20%、50m 刻度红包发放）、`bubble_lane`（泡泡垫触发 `vy = sqrt(2*effGravity*2.6)` 公式）。每事件**自然跨过 `endTrackPos` 后再推进超过其淡出时长（低重力 >0.95s、霓虹 >1.6s）**后断言该事件自己的修正参数回到基线（`gravityFactor===1`、`neonBlend===0`、极性奖励关闭、查岗立牌隐藏）；`DirectorSys.reset()`/`resetGame` 后断言所有事件修正**立即同步归零**。另单独做 `timewarp` **技能**测试：释放后 `G.directorWorldScale===0.48`、前进 travel 与迎面车步进乘 0.48，持续 5s 后回到 `1`，且不与事件 `lowGravBlend/neonBlend` 互相覆盖（可额外验证与 `neon_rush` 同时开启时 travel 速度系数相乘 `≈1.12*0.48`）。截取 4 张代表性实机图保存到 `screenshots/`（更新 README 表格与官网素材）。
  4. 触发祝福草稿：断言 `G.distance` 在 400ms 内完全不变（世界冻结），按 `1` 选卡后恢复 `play` 且获得祝福；测试 3 组组合进化卡正确发放与生效。
  5. 能量充满后按 `E` 释放三种技能各自表现正常，`#btn-skill` 触控点击也有效；弹窗打开时按空格/方向键不触发底层跳跃或换道。
  6. 跑完一局创造最佳与影子样本 → 重开一局影子模型出现且位置随时间插值 → 超越后触发提示与一次性能量奖励 → 存档重载后影子仍在。
  7. 每日任务进度推进与奖励入账幂等。
  8. 存档导出码 → 修改奶瓶数/商店物品 → 导入码恢复一致；导入坏码原档不变；撤销导入恢复；导出文件下载在桌面桥接模拟下调用成功。
  9. 模拟远端更高版本 manifest：游戏中不刷新页面、显示“本局后更新”；回到主页触发一次带 `_v` 的安全刷新（用 beforeunload/导航事件计数验证不循环刷新）。模拟 Electron 桥状态事件更新胶囊与“立即重启更新”按钮回调正确。
  10. 全程收集 `pageerror` 与 console `error` 必须为空（允许的已知第三方字体离线网络失败不算 JS 异常，单独过滤 `fonts.googleapis` 网络报错）。
  11. 性能与泄漏冒烟：在 3100m 狂暴+导演事件连续模拟 60 秒逻辑帧，断言活动对象数不无限增长、无未捕获异常。

### 9.3 安装包级与线上实测

- Windows：本机跑一次 `npm run build:win` 产出真实 `NaiwaRun-Setup.exe`（同时 CI 也产出并用 CI 的同名同 tag 产物作为最终 Release 资产与本地交付文件；若本机与 CI 构建时间不同 SHA 会不同，**本地交付文件必须下载自最终 Release 的 CI 产物**，保证用户拿到的和链接里 SHA-256 完全一致）。本机对 CI 下载回来的正式安装包再执行一次**静默安装到临时目录 → 启动安装后的程序冒烟自检 → 退出**，证明交付文件本身可用。
- 自动更新真实闭环：
  - 首发 `v1.7.0` 安装包内置 `electron-updater`，检查线上 `latest.yml` 返回 `not-available`（当前就是最新）。
  - 若本需求在首发后产生真实修复，按 AGENTS 递增 patch 发 `v1.7.1`，则在仍装着 `v1.7.0` 的临时沙箱里启动它，观察真实从 GitHub Releases 后台检测到 `v1.7.1` 并下载完成的日志/状态事件（`downloaded` 状态真实到达）作为端到端铁证；若无后续补丁，可用本地 `--generic` provider 覆盖测试参数（仅当显式传 `--updater-test-feed=<local http url>` 环境变量 `NAIWA_UPDATER_FEED` 生效，正式包不设该 env 永远走 GitHub）配合本地伪造的更高版本 `latest.yml` 实测 electron-updater 完整下载状态链路。两种方式互补，至少做到“线上 latest.yml 实拉成功 + 本地测试 feed 完整下载流跑通”。
- 安卓：CI 模拟器冒烟截图、同签名覆盖安装 `Success` 证据；`apksigner` 证书指纹与本地私密 keystore 的证书 SHA-256 指纹一致（确保 CI 用的密钥和交付给用户备份的密钥是同一把，绝不会出现“本地备份了 A 密钥，CI 用了 B 密钥”的灾难）。本地也下载 Release APK 用 `apksigner verify --print-certs` 复核指纹。
- 线上确认（AGENTS 第 7 条 + 本需求第 2 条）：
  - `gh api repos/Chhhhhhhhhhhhhhh/naiwa-run/pages/builds/latest --jq .status` 为 `built`，线上 `https://chhhhhhhhhhhhhhh.github.io/naiwa-run/` 引用 `?v=1.7.0`（或最终版本号）且 `game.js`/`director-core.js` HTTP 200。
  - 官网 `https://waitaoxiao985.github.io/naiwa-run-official/` Playwright 实测首屏、下载卡、截图切换、实时拉取的更新日志、FAQ、移动端布局正常，控制台无 JS 错误，页面实时拉取到 `update.json` 版本等于目标版本。
  - 两个固定永久下载 URL（`releases/latest/download/NaiwaRun-Setup.exe` 与 `NaiwaRun.apk`）用 `curl -L` 下载一小段或完整下载校验 HTTP 200 与 Content-Length 一致（实际完整下载后比对 SHA-256 最稳）。

## 10. 实施顺序、子代理并行与发版顺序

### 阶段 A：设计与计划（本次审批后立即进行）

- 人批准后调用 `writing-plans` 技能，写详细实施计划（精确到文件、接口、测试与命令步骤）到 `docs/superpowers/plans/`。
- 先本地提交本设计文档与计划文档（**不在此阶段 push main、不打 tag、不发 Release**，避免半成品上线）。这与 AGENTS “每次修改完成后必须发版”不冲突：单次大特性作为一个完整改动单元，在最终验证全部通过后统一发版。

### 阶段 B：环境与并行施工

- 先建立根 `package.json` + `package-lock.json`（依赖一次锁定，由主代理拥有 `package.json` 写权限，其他子代理不改它，需要加依赖通过消息请主代理加），安装 dev 依赖与本地 Playwright Chromium。
- 并行子代理切分（写范围严格不相交）：
  - **子代理 1（玩法纯核心 + 安全 + 存档 + 测试）**：只写 `director-core.js`、`track-safety.js`、`save-system.js`、`tests/core*.test.mjs`（纯 Node 单测，边写边跑 TDD）。
  - **子代理 2（PC 桌面壳与自动更新状态机）**：只写 `desktop/`、`tests/desktop*.mjs`、`desktop/updater-core.cjs`（ Electron 主/preload/HTTP 服务/安全外链/updater-core；图标源先由主代理或子代理生成到 `desktop/`）。
  - **子代理 3（安卓工程与原生更新插件）**：只写 `capacitor.config.json`、`mobile-plugin/`、`android/`（生成与补丁脚本放子代理的专属目录 `mobile-plugin/sync-android-patches.mjs`，由主代理集成进 `scripts/sync-mobile.mjs`，避免两个子代理抢 `scripts/`）和安卓说明自测；若本地装 SDK37 下载量大，子代理先把原生代码/补丁/Gradle 配好并用 Node 静态检查脚本测试，完整 assemble 在环境就绪后或 CI 跑。
  - **子代理 4（官网静态站与样式交互）**：只写 `website/`（不碰根 `index.html`、不改 README），按第 7 节设计实现并用占位 `data/` JSON 自测响应式与交互；截图素材等玩法截图产出后由主代理统一压成 webp 放进 `website/assets/`。
  - **主代理（整合者）**：负责 `game.js`、`models.js`、`index.html`、`style.css`、`boot.js`、`audio.js`、`achievements.js`、`shop.js`（若需存档 flush 钩子）的挂钩整合、`platform.js`、`update-client.js`、所有 `scripts/*.mjs` 总装、品牌图标生成、语音生成、Playwright 整合测试、README、子代理代码合并审查与跨模块集成。若工作量允许，也可将 `models.js`/`audio.js`/`achievements.js` 各自明确文件单独再派一个子代理（各自文件独占，主代理不并发改同一文件），最终统一由主代理 review diff 并跑全量测试。
- 技能要求：实施遵循 `executing-plans` / `subagent-driven-development` 与 `test-driven-development`（先写失败测试再实现），完成后按 `requesting-code-review` 与 `verification-before-completion` 做独立审查与实测取证。

### 阶段 C：构建环境准备与密钥初始化（发版前完成）

1. 提前创建官网仓库 `waitaoxiao985/naiwa-run-official` 并部署好官网骨架与 Pages workflow（验证 URL、布局、样式、交互、无 JS `/releases` 兜底链接都正常）。首包安装包构建完成前，无 JS 下载链接指向 `/releases` 发布页、JS 未拿到含四件套的 `update.json` 时主按钮提示优先去在线版或 Releases 列表；等 `v1.7.0` 原子发布后双通道 `update.json` 自动就位，首屏两个下载按钮自动变成 `v1.7.0` 精确安装包直链。
2. 下载 Temurin JDK 21 到 `E:\naiwa-toolchains\jdk-21`（SHA256 校验官方发布包），Android command-line tools 到 `E:\Android\Sdk`（安装 `platform-tools`、`platforms;android-37`、build-tools 37.x，接受 license）。加进 `.gitignore` 无需担心（在仓库外 E 盘）。
3. 在 `E:\naiwa-release-keys\` 生成 release keystore 并做 ACL 限制；上传 4 个 Secrets 到 `Chhhhhhhhhhhhhhh/naiwa-run`；本地保留同一份 keystore 供本地 APK 构建（本地与 CI 用**同一个 keystore 文件**，确保两者签名 100% 一致，用户无论从 CI Release 下还是本地构建测试包都不会冲突——不过最终交付文件统一来自 CI Release）。把 keystore 公开证书 SHA-256 指纹记录到本地凭据说明文件，验证 CI `apksigner` 输出指纹一致。

### 阶段 D：发版与线上闭环（严格遵循 AGENTS.md）

1. 确认 git tag 最新为 `v1.6.0`、Release 最新 `v1.6.0` → 本次大特性定为 `v1.7.0`（后续 bug 修复按 patch 递增）。
2. 同步 `index.html` 与 `boot.js` 所有 `?v=` 为新版本号；`package.json.version` 与 `version.json` 为新版本。
3. 更新 `README.md`：顶部版本徽章改 `v1.7.0`、新增版本亮点、官网链接与安装包直达徽章、导演玩法参数表（6 事件、3 技能、12 祝福、羁绊、数值）、快捷键补充 `E` 技能/`1-3` 选卡、新增成就数量 50→60、双端自动更新原理说明、SmartScreen/安卓安装说明、存档迁移说明、更新实机截图表（新截图替换/新增到 `screenshots/`）、折叠的开发与 CI 发版文档。排版保持原有漂亮徽章/表格风格。
4. 运行 `node --check` 检查所有根目录与 desktop/scripts/tests 改动的 JS 文件；本地 HTTP + Playwright 完整跑通第 9.2 节。
5. `git add` 相关文件 → `git commit`（清晰中文/英文提交说明）→ `git push origin main`。等待 GitHub Pages 线上加载新版本资源。
6. 创建并推送 tag：`git tag -a v1.7.0 -m "..." && git push origin v1.7.0`（tag push 立即触发 `release-packages.yml`）。
7. 紧接着（秒级内）创建**暂存草稿 Release**（防 404 原子发布，不提前移动 `latest` 指针）：
   - 写 Release notes 文件（亮点、6 种异变、祝福构筑、主动技、影子竞速、优化修复、试玩链接、官网链接，并预写“安装包由云端构建完成后自动附到本 Release 底部区块”，CI `publish` 第 5 步会幂等追加精确下载链接区块）。
   - 执行 `gh release create v1.7.0 --draft --title "奶娃快跑 v1.7.0 · 导演狂欢与双端安装包" --notes-file <notes文件>`（若 CI `ensure-draft-release.mjs` 因极端时序抢先建好了 draft，`gh release create` 报已存在时改跑 `gh release edit v1.7.0 --title ... --notes-file ...` 更新草稿标题正文即可，保持 draft 不动）。
8. 主代理用 `scripts/release-packages-watch.mjs --tag v1.7.0` 跟踪 `release-packages.yml` 直到成功（脚本会先验证 30–60s 内出现了对应 tag 的 run，没自动触发才用 `gh workflow run release-packages.yml -f tag=v1.7.0` 补触发）。CI `publish` 上传全部资产、校验通过后**自动把 draft 翻为正式公开并设 latest**，随后推 `release-meta`。若 CI 失败：草稿不对玩家可见，修复代码后按 AGENTS 递增 patch 发 `v1.7.1`（或仅基础设施抖动时用 `workflow_dispatch` 重跑原 tag；绝不强推已公开 tag）。
9. 正式 Release 上线后：运行 `scripts/publish-official-repo.mjs` 同步最新 `website/` 到官网仓库并手动触发 `pages.yml` 立即刷新 `data/update.json`（其实 raw `release-meta` 已即时生效）；按 9.3 节完成线上端到端验证。
10. 把正式 Release 上的 `NaiwaRun-Setup.exe`、`NaiwaRun.apk` 下载到 `D:\奶蛙快跑\dist-artifacts\v1.7.0\` 并核对 SHA-256 与 `update.json` 一致，用本地绝对路径链接交付给用户；同时给出官网地址、在线试玩地址、正式 Release 地址和私钥备份提醒。

## 11. Builder's calls（实现者可自行决定、不影响方向的事项）

以下细节授权给实现者在不改变本设计约束的前提下做合理工程决定：
- 各弹窗的精确圆角像素、阴影、入场过渡毫秒数、卡牌稀有度具体渐变配色微调（只要符合第 7 节品牌色板与可读性对比度）。
- 纯内部辅助函数命名、测试文件拆分粒度、CSS 类命名组织方式。
- 导演事件中的程序化装饰网格具体顶点/面片造型（不得引入外部版权模型或超大贴图，必须对象池/共享材质）。
- 官网二维码生成库的选型（用 MIT 许可的 `qrcode` npm 包在构建时生成静态 SVG，不运行时请求外部二维码 API）。
- 若 `reactivecircus/android-emulator-runner` 在当期 GitHub runner 镜像上出现临时 KVM 镜像兼容问题，可换用其支持的 `api-level`（34/35）或 `target`（`google_apis`/`default`），但“模拟器安装启动 + 冒烟截图 + 覆盖安装”的验证目标不变。
- 若 edge-tts 在线语音服务暂时连不上导致新 MP3 生成失败：新台词进入 `AudioSys` 文本映射时使用已有的合适短语音兜底或关闭该条语音只保留新合成音效（绝不用外部 TTS 在线 API 在游戏运行时联网发声，保持离线可玩），README 如实说明；可连通时必须生成独立 MP3 放入 `assets/voice/`。

## 12. 主要风险与对策

1. **Actions 默认 token 权限或触发差异**：workflow 显式 `permissions: contents: write` 与顶层 `GH_TOKEN`；触发采用 tag push + `workflow_dispatch`（不用易与草稿翻转冲突的 `release` 事件），脚本发版时会确认 run 真的被创建（60 秒内没出现新 run 就用 `workflow_dispatch` 补触发，绝不傻等）；Release 草稿翻转使用 Node fetch 调 GitHub REST `PATCH`（精确 JSON 布尔/字符串类型），发布后用 GitHub Contents API 写 `release-meta` 分支避免本地 git 认证/worktree 复杂度。
2. **未签名 Windows 的 SmartScreen 与 macOS 无关**：官网和 FAQ 如实写清步骤，绝不建议用户关闭杀毒软件（只点系统 SmartScreen 的“仍要运行”针对该安装包，或提供 SHA-256 自行核验）。
3. **安卓 APK 静默安装不可能**：明确设计为“应用内一键下载校验 + 系统安装器确认”，所有文案不承诺“无感静默安装 APK”。
4. **新玩法破坏原有手感或公平挑战**：导演模式与经典模式隔离；同种子挑战强制经典；纯随机流分离（事件/祝福 RNG 不消耗赛道 `G.rngState`）；草稿冻结世界并给恢复保护。
5. **更新缓存导致越更越旧或刷新死循环**：双静态通道并发取最高版本 + 本地 24h 高版本缓存防倒退 + 网页刷新每版本只自动一次 + `_v=` 查询参数强制绕过 HTML 缓存。
6. **APK 签名密钥丢失导致后续无法覆盖更新**：同一 keystore 本地加密 ACL 保存 + GitHub Secrets 保存 + CI 构建后用指纹断言核对，最终明确提醒用户备份 `E:\naiwa-release-keys\`。

## 13. 跨模块冻结接口总表（签名唯一依据，防并行子代理接口错位）

> 本节规定**函数/方法名、参数对象字段名、返回值结构与导出挂载名**。各模块纯逻辑行为与数值以第 4、5、6 节精确定义为准；正文中早期出现的口语别名若与本表不一致，实现一律按本表方法名落地。所有新增浏览器 JS 文件统一用**零顶层变量泄漏的 IIFE 外壳**：
> `(() => { 'use strict'; ...内部所有辅助函数与 const...; const api = { ...公开导出... }; if (typeof window !== 'undefined') window.DirectorCore = api; if (typeof module !== 'undefined' && module.exports) module.exports = api; })();`
> （把 `DirectorCore` 替换为各自全局名 `TrackSafety`、`NaiwaSaveSys`、`DirectorSys`、`NaiwaPlatform`、`UpdateClient`。这样内部辅助名绝不与 `game.js` 的全局词法 `rand/pick/clamp/hash` 等冲突；Node 侧用 `createRequire` require 时不进入 `window`/`document` 分支、IIFE 顶层也不触碰 DOM/localStorage——`save-system.js` 的自动 `bootstrapHealth()` 只在 `typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'` 时执行。）
> 所有纯逻辑方法：**不修改入参对象/数组**（返回新对象或新数组）。

### 13.1 `DirectorCore`（`window.DirectorCore`，`director-core.js`）

**常量/配置导出**：
- `EVENT_SPAN = 360`、`OVERDRIVE_START = 3000`
- `EVENT_DEFS`：6 项，固定顺序 `[parcel_storm, low_gravity, teacher_quiz, magnet_tide, neon_rush, bubble_lane]`，每项 `{ id, name, icon, spanMeters: 360, preOverdriveOnly, color, summary, voiceKey, voiceText, fadeSec }`（`fadeSec`：`low_gravity=0.9`、`neon_rush=1.5`、其余 `0.3`；`low_gravity`/`neon_rush` 的 `preOverdriveOnly: true`）。
- `EVENT_BITS = { parcel_storm: 1, low_gravity: 2, teacher_quiz: 4, magnet_tide: 8, neon_rush: 16, bubble_lane: 32 }`
- `BLESSING_DEFS`：12 项 `{ id, name, icon, rarity: 'common'|'rare'|'epic', maxLevel: 2, desc1, desc2 }`，ID 严格为 4.4 表的 12 个小写下划线 ID（`spring_knees, greedy_mouth, near_miss_fan, roof_king, magnet_soul, ward_charge, combo_clock, smash_party, skill_battery, slow_coach, slide_pro, lucky_fountain`）。
- `FUSION_DEFS`：3 项 `{ id, name, icon, requires: [a, b] }`，ID 严格为 `ev_galaxy_straw, ev_showstopper, ev_endless_cut`。
- `SKILL_DEFS`：3 项 `{ id: 'shockwave'|'timewarp'|'guardian', name, icon, cooldownSec: 12, baseEnergyMax: 100, summary }`。
- `DAILY_TASK_DEFS`：10 项 `{ id, label, metric, unit, target, reward, aggregation: 'sum'|'max', directorOnly }`。`metric` 与 `directorOnly` 固定映射（与 4.6 十条一一对应）：
  1. `run_distance`（target 1000，unit `米`，aggregation `max`，reward 30，`directorOnly:false`）
  2. `near_miss`（12，`次`，`sum`，reward 30，`false`）
  3. `roof_land`（10，`次`，`sum`，reward 40，`false`）
  4. `max_combo`（30，`连击`，`max`，reward 40，`false`）
  5. `parcel_smash`（30，`个`，`sum`，reward 40，`true`）
  6. `skill_use`（4，`次`，`sum`，reward 40，`true`）
  7. `quiz_correct`（8，`题`，`sum`，reward 50，`true`）
  8. `draft_pick`（4，`次`，`sum`，reward 40，`true`）
  9. `bing_slide`（6，`次`，`sum`，reward 40，`false`）
  10. `elbow_smash`（25，`个`，`sum`，reward 40，`false`）
  （每项 `reward` 在生成任务对象时也随任务存好，方便直接读 `task.reward`。）

**方法与签名**：
| 签名 | 返回/契约 |
| :--- | :--- |
| `fnv1aHex(str)` | 8 位小写十六进制字符串（FNV-1a 32bit） |
| `hashSeed(seed, salt = '')` | 非零 uint32（整数混合） |
| `initSchedule(seed)` | `{ rng, nextStart, plannedEventId, lastEventId: null, telegraphedForStart: null }` |
| `getBonusProtectedIntervals(minPos, maxPos)` | `[[a,b], ...]` 半开保护区间（精确 `[b-40,b+199)`，跳过 `b<1000` 与 `b===3000`） |
| `overlapsStaticForbidden(start, end)` | boolean（与所有奶瓶雨保护区间及 `[2820,3200)` 半开相交） |
| `snapToAllowedWindow(startCandidate)` | 10 的倍数 S（满足 `[S, S+360)` 不撞静态保护区） |
| `shouldTelegraph(schedule, distance)` | boolean（`nextStart === null` 时恒 false） |
| `markTelegraphed(schedule)` | 新 schedule |
| `isBlockedForActivation(ctx)` | boolean；`ctx = { distance, state, sprint, chaseActive, suppressForDraft }`（`suppressForDraft === true` 即阻塞） |
| `canActivateAt(schedule, ctx)` | boolean（`!isBlockedForActivation(ctx) && schedule.nextStart !== null && ctx.distance >= schedule.nextStart && !overlapsStaticForbidden(...)`） |
| `rescheduleAfterBlock(schedule, distance)` | 新 schedule（若 `schedule.nextStart === null` 直接返回拷贝不变；只有 `nextStart` 实际改变才消耗 rng 重抽 `plannedEventId` 并重置 `telegraphedForStart:null`，否则内容不变拷贝） |
| `activateSchedule(schedule)` | `{ plan: { eventId, startTrackPos, endTrackPos, rng }, schedule: activeSchedule }`（`plan.rng` 取当前 `schedule.rng` 供实例 RNG 初始化；`activeSchedule.nextStart = null, plannedEventId = null`） |
| `completeEvent(activeSchedule, eventId, endTrackPos)` | `{ schedule }`（`nextStart` 非 null，已抽好新 `plannedEventId`；`eventId` 写入 `lastEventId`） |
| `createEventInstance(plan)` | 可序列化实例对象（`plan` 为 `activateSchedule` 返回的 `{ eventId, startTrackPos, endTrackPos, rng }`，以 `plan.rng` 初始化 `instance.rng`；内部保存 `nextWaveTrackPos` 晶格游标、`quizClock/quizWindow/quizCount/quizConsecutiveSuccess/quizBag`、磁潮极性与计时器、`neonNextPacket/neonPacketCount`、`bodyDone:false`、`fadeRemaining:0`、`fadeDuration: EVENT_DEFS 对应 fadeSec`） |
| `stepEventInstance(instance, input)` | `{ instance: nextInstance, modifiers, actions }`。`input = { distance, dt, playing, openLaneIndex, playerActions?: { jumped?: boolean, slid?: boolean, laneMoved?: boolean } }`（`playing` 仅在 `G.state==='play'` 时 true；非 playing 不推进任何计时、晶格或答题窗口；`openLaneIndex` 为 `LANE_X.indexOf(G.openLane)` 即 0/1/2）。实例内部含自己的 uint32 `rng` 游标与 Fisher-Yates 洗牌袋游标（均只由 instance 推进，输入对象不改）。`modifiers` 固定字段：`{ gravityFactor, jumpVyFactor, coyoteMult, neonSpeedFactor, spawnGapMult, magnetRange, outerBonusLaneX }`（基线依次为 `1,1,1,1,1,0,null`）。`actions` 为下列封闭纯 JSON 联合类型：`spawnParcelWave{trackPos,parcelLanes,ironCandidateLanes}`、`spawnHighArc{trackPos,laneIndex,yBase}`、`placeBubblePad{trackPos,laneIndex}`、`spawnTideRibbon{trackPos,fromLaneIndex,toLaneIndex,count,spanMeters}`、`spawnBonusBottles{count,trackPos}`、`polarityChanged{polarity,outerLaneX}`、`quizPrompt{kind}`、`quizResult{correct,kind}`、`grantBottles{amount}`、`grantEnergy{amount}`、`grantCombo{amount}`、`bodyCompleted{eventId,startTrackPos}`（首次 `distance >= plan.endTrackPos` 当步发一次并置 `bodyDone=true`、`fadeRemaining=fadeSec`）、`visualDone{eventId}`（`fadeRemaining` 减到 ≤0 当步发一次，每个实例最多一次）。各事件主体内部晶格推进（仅 `!bodyDone && playing` 时执行 `while` 游标 `< Math.min(distance+140, endTrackPos)`；若游标 `< distance+8` 已贴脸/落后，仍消耗相同次数 `rng` 和推进步长但**不 push 生成动作**）：① `parcel_storm` 游标初值 `start+12`、步长 `rand(9,14)`，每波对 `[0,1,2]` 做 Fisher-Yates 得 `perm`，发 `parcelLanes=perm.slice(0,2)`、`ironCandidateLanes=[perm[2]]`（`parcelLanes` 与铁箱候选道严格不相交；桥接对铁箱候选跑 `TrackSafety.filterSolidPlan`，被拒则在 `perm[2]` 道补放一个软纸箱，所以每波最终是 2 个或 3 个软箱、0 或 1 个铁箱）；② `low_gravity` 游标初值 `start+20`、固定步长 `16m`，每波对 `laneIndex=0,1,2` 各发一个 `spawnHighArc{trackPos, laneIndex, yBase:0.8}`（桥接每弧放 5 颗奶瓶，相对偏移 `[-6,-3,0,3,6]`、高度 `[0.8,2.0,2.7,2.0,0.8]`，用 `spawnSafeCoin` 跳过与实心障碍重叠点）；③ `teacher_quiz` 按上方精确出题时间表（`quizClock` 首题 1.5s、答题窗 2.4s、题间 1.8s、最多 5 题、`quizCount` 达 5 不再出题，未答题在主体结束清空不判错），答对发 `quizResult{correct:true,kind}` + `grantEnergy{amount:12}` + `grantBottles{amount:2}` + `grantCombo{amount:2}`，且实例内连续答对数达 3 的倍数时再发 `spawnBonusBottles{count:8, trackPos: distance+36}`；超时/答错只发 `quizResult{correct:false,kind}`（答题窗因玩家动作立即答对则提前结算本题并进入 1.8s 题间间隔）；④ `magnet_tide` 极性映射写死：`polarity = 1` → 右外道（`outerLaneIndex = 2`，`outerBonusLaneX = 2.4`）；`polarity = -1` → 左外道（`outerLaneIndex = 0`，`outerBonusLaneX = -2.4`）。事件主体第一次 `stepEventInstance` 立即设 `polarity = 1` 并发首个 `polarityChanged{polarity:1, outerLaneX:2.4}` 与 `spawnTideRibbon{trackPos: distance+36, fromLaneIndex:1, toLaneIndex:2, count:8, spanMeters:24}`；之后每 `2.6s`（dt 累计，可在单次 dt 内用 `while` 追平多次但 dt 上限 0.05 不会跨两次）翻转 `polarity`（`1 ↔ -1`）并重发对应的这两个动作（`outerLaneX`/`toLaneIndex` 同步对应）。主体期间 `modifiers.magnetRange = 6`、`modifiers.outerBonusLaneX = polarity === 1 ? 2.4 : -2.4`（纯核心直接输出数值 `±2.4`）；桥接把 `spawnTideRibbon` 在 `[trackPos, trackPos+spanMeters]` 上从 `LANE_X[fromLaneIndex]` 线性插值到 `LANE_X[toLaneIndex]` 放 `count` 颗 `y=0.6` 奶瓶（用 `spawnSafeCoin` 跳过与实心障碍重叠点）；进入 fade 当步 `outerBonusLaneX` 立即归 `null`、`magnetRange` 归 0；⑤ `neon_rush` 主体期间 modifiers 为 `neonSpeedFactor: 1+0.12*neonBlend`、`spawnGapMult: 1.2`，游标 `nextNeonPacket` 初值 `startTrackPos+50`，每当 `!bodyDone && distance >= nextNeonPacket && neonPacketCount < 6` 循环发一次 `grantBottles{amount:5}` 与 `grantEnergy{amount:8}` 并 `nextNeonPacket += 50, neonPacketCount += 1`（纯里程判断与帧率无关）；`neonBlend` 主体 `min(1, 已过主体dt / 1.2)`、fade 期 `fadeRemaining / fadeSec`；⑥ `bubble_lane` 游标初值 `start+14`、步长 `rand(14,20)`，每波从 `[0,1,2].filter(i => i !== openLaneIndex)` 用 `rng` 随机取一个 `laneIndex`（不在当前保留安全道放泡泡）发 `placeBubblePad{trackPos,laneIndex}`（桥接再检查该道 `[trackPos, trackPos+30]` 内无 `bing` 与卡车包络且无重叠才放置，否则跳过本泡泡）。`low_gravity` 的 `lowGravBlend` 主体 `min(1, 主体已运行dt / 1.0)`、fade 期 `fadeRemaining / fadeSec`，由此直接算 `gravityFactor=1-0.42*blend`、`jumpVyFactor=1+0.12*blend`、`coyoteMult=1+0.76*blend`；fade 期其余事件修正全部回基线。桥接处理 `grantBottles` 统一调 `host.grantRunBottles(amount, {countAsPickup:false})`（`G.debugRun` 隔离规则由 host 保证），`grantCombo` 调 `host.addCombo(amount)`（原函数自带刷新 `comboTimer`）。 |
| `getDefaultEventModifiers()` | 上述 `modifiers` 的全基线拷贝 |
| `initSkillState(skillId = 'shockwave')` | `{ skillId, energy: 0, cooldown: 0, activeTimer: 0 }`（非法 skillId 回退 `'shockwave'`） |
| `energyMaxFor(levels)` | `levels.skill_battery >= 2 ? 70 : levels.skill_battery >= 1 ? 85 : 100`（`levels` 为 `{ [blessingId]: lvNumber }`，缺省视为 0） |
| `stepSkillState(skillState, dt, levels)` | 新 skillState：`cooldown`/`activeTimer` 按 dt 递减到 ≥0，`energy` 加被动 `1.2*dt` 并 clamp 到 `[0, energyMaxFor(levels)]`（桥接层只在 play 时调用它推进 dt） |
| `addSkillEnergy(skillState, amount, levels)` | 新 skillState（`energy` 加 `amount` 后 clamp 到 `[0, energyMaxFor(levels)]`） |
| `canUseSkill(skillState, levels, ctx)` | `{ ok, reason }`；`ctx = { state, sprint, jetDescent, modalOpen }`（须 `state==='play' && sprint<=0 && jetDescent<=0 && !modalOpen && cooldown<=0 && energy>=energyMaxFor(levels)`） |
| `activateSkill(skillState, levels)` | 校验 `energy>=energyMaxFor(levels) && cooldown<=0`（不满足返回 `{ ok: false }`）；成功返回 `{ ok: true, skillState: { ...skillState, energy: levels.skill_battery>=2 ? 20 : 0, cooldown: 12, activeTimer: skillState.skillId==='timewarp' ? 5 : 0 }, effect: { kind: skillState.skillId } }` |
| `getSkillWorldScale(skillState)` | `skillState.skillId==='timewarp' && skillState.activeTimer > 0 ? 0.48 : 1` |
| `initDraftState(seed)` | `{ rng, levels: {}, fusions: [], missedEpicDrafts: 0, draftsTaken: 0, lastOptions: null }` |
| `openDraft(draftState)` | `{ options: [3 张卡], openedState }`（规则：有满足 `requires` 且未激活的羁绊则槽 0 放第 1 个羁绊卡 `{ kind:'fusion', id, name, icon, rarity:'fusion', currentLevel:0, nextLevel:1, desc, canFuse:false }`，其余槽抽不重复未满级祝福；稀有度权重 62/30/8；当 `draftState.missedEpicDrafts >= 3` 且存在可抽史诗且有非羁绊槽时，把最后一个非羁绊槽强制改为史诗；`openedState.lastOptions = options`，且 `openedState.missedEpicDrafts` 按本次 `options` 是否含 `rarity==='epic'` 重置为 0 或 `+1`；`draftsTaken` 在 `applyDraftChoice` 时才 +1，`openDraft` 不改 `draftsTaken`） |
| `applyDraftChoice(openedState, selectedIndex)` | 新 draftState（按 `openedState.lastOptions[selectedIndex]` 应用：blessing 升 `levels[id]` 1 级不超过 maxLevel；fusion 加入 `fusions` 若尚未包含；`draftsTaken + 1`；`lastOptions = null`；索引越界时抛 `RangeError`） |
| `getActiveFusions(levels)` | 当前满足前置的所有羁绊 ID 数组（按 `FUSION_DEFS` 顺序） |
| `computeBlessingModifiers(levels, fusions = [], extra = {})` | 统一派生对象，字段固定：`{ maxAirJumps, doubleJumpRise, doubleJumpPulseRange, greedyLevel, nearMissScoreMult, nearMissExtraEnergy, roofScoreMult, roofExtraEnergy, roofComboWindowBonus, magnetRange, smashScoreMult, smashEveryN, smashMaxPerSide, smashRange, skillRefund, chaseDurationReduction, stumbleDurationMult, comboWindow, slideDuration, bingSlideBonus, wardMax, wardInterval, galaxyPulseRange, showstopperBonusEnergy, comboLockDuration, luckyInterval, luckyCount }`（数值严格取 4.4 各表与羁绊定义：`doubleJumpPulseRange` Lv2=12，羁绊 `galaxyPulseRange`=22，`smashEveryN` Lv1=2、Lv2=1、无祝福=Infinity） |
| `localDateKey(date = new Date())` | 本地时区 `'YYYY-MM-DD'` |
| `ensureDailyState(savedStateOrNull, dateKey)` | `{ date: dateKey, tasks: [{ id, label, metric, unit, target, reward, aggregation, directorOnly, progress, completed, rewarded }] }`（同 date 且 tasks 合法时恢复进度并补齐元数据；跨日或损坏时按 `hashSeed` 对 `dateKey` 确定性抽 3 个任务，且 `directorOnly:true` 最多 1 个） |
| `recordDailyMetric(dailyState, metric, value, mode)` | `{ state: nextDailyState, newlyCompleted: [{ id, reward }] }`（只对 `t.metric===metric && (!t.directorOnly || mode==='director') && !t.completed` 的任务按 `sum`/`max` 更新并封顶 `target`；首次达标的任务同时置 `completed=true, rewarded=true` 并加入 `newlyCompleted`；后续重复调用因 `t.completed` 已为 true 绝不重复发奖） |

### 13.2 `TrackSafety`（`window.TrackSafety`，`track-safety.js`）

- `hasGroundPath({ solids, fromPx, distance, speed, horizon = 85, laneX = [-2.4, 0, 2.4] })` → boolean（参数/步数/碰撞规则按 5.3；`solids` 元素 `{ wx, trackPos, moveSpeed? }`）。
- `filterSolidPlan({ candidates, fromPx, distance, speed, horizon = 85, protectedRects = [], existingSolidRects = [], laneX = [-2.4, 0, 2.4] })` → 返回 `candidates` 的原元素引用子集数组（顺序保持；按 5.3 三层规则逐个筛选）。
- `rectsOverlap(a, b)` → boolean（半开区间 `{ minX, maxX, minTrackPos, maxTrackPos }` 相交判断）。

### 13.3 `NaiwaSaveSys`（`window.NaiwaSaveSys`，`save-system.js`）

- 工厂导出：`createSaveSystem(storage, hooks = {})` → 返回下述接口实例（`storage` 接口为 `getItem/setItem/removeItem/key/length`，`hooks` 可传 `{ flush?: () => void, getAppVersion?: () => string, now?: () => number }`，方便 Node 测试注入内存 Map storage）。
- 单例方法（`NaiwaSaveSys`）：
  - `bootstrapHealth()` → `{ restored: boolean, quarantined: string[] }`（浏览器单例脚本底部自动执行一次；幂等：同一次页面会话重复调用直接返回缓存结果，不重复隔离/覆盖）。
  - `exportEnvelope()` → `{ format: 'naiwa-save', schema: 2, appVersion, createdAt, entries }`（先调 `hooks.flush?.()`；`entries` 只收集满足 `/^naiwa-[A-Za-z0-9_-]{1,60}$/` 且**不**匹配排除正则 `/^naiwa-(backup-latest|backup-prev|import-undo|quarantine)(-|$)/` 的键，值全为字符串；`createdAt = hooks.now?.() ?? Date.now()`，`appVersion` 默认读 `window.NAIWA_VERSION || '0.0.0'` 或 hooks）。
  - `encodeEnvelope(envelope)` → `'NW2.' + base64url(UTF8(JSON.stringify(envelopeWithoutChecksum))) + '.' + checksum`，其中 `checksum = fnv1aHex(stableStringify(envelopeWithoutChecksum))`（`stableStringify` 对对象 key 递归按字典序排序后 JSON.stringify，保证跨引擎字节一致）。
  - `decodeAndValidate(code)` → `{ ok: true, envelope }` 或 `{ ok: false, reason }`（检查 `NW2.` 三段格式、base64url 解码与 UTF-8 合法、原始 UTF-8 字节 `<= 768*1024`、字段类型/schema=2/format 匹配、`checksum` 相等、entries 键数 `<= 200` 且全部通过键名正则与黑名单排除、已知 JSON 键 `['naiwa-shop-v1','naiwa-achievements-v2','naiwa-settings-v1','naiwa-daily-v1','naiwa-best-by-mode-v1','naiwa-ghost-director-v1','naiwa-ghost-classic-v1','naiwa-last-manifest']` 若存在必须 `JSON.parse` 为非 null object；拒绝键名含 `__proto__`、`constructor`、`prototype`；**绝不修改 storage**）。
  - `exportCode()` → 合法存档码字符串（`encodeEnvelope(exportEnvelope())`）。
  - `validateImportText(text)` → `{ ok, reason?, envelope?, summary?: { keysCount, bottles, best } }`（纯校验不改 storage）。
  - `importText(text)` → `{ ok, reason? }`（校验通过后：先 `flush` 收集当前快照并写 `naiwa-import-undo`（旧快照编码串）与 `naiwa-backup-prev`；然后用 `try { ... } catch(e) { 回滚写入快照; return {ok:false, reason:'写入失败已回滚'} }` 执行：写入导入所有 entries → 删除“当前受管但不在导入 entries 中”的键（同样排除备份/undo 黑名单键不删）；全部成功返回 `{ ok: true }`，调用方 UI 提示后执行 `location.reload()`）。事务过程中如果 `naiwa-import-undo` 写入失败（如配额满），立即停止且原数据未动、返回 `{ ok:false }`。
  - `undoLastImport()` → `{ ok, reason? }`（用 `naiwa-import-undo` 里的合法编码快照按同样事务恢复覆盖前状态，成功后 `removeItem('naiwa-import-undo')`）。
  - `canUndoImport()` → boolean。
  - `createBackupNow()` → boolean（把当前快照编码串写 `naiwa-backup-latest`，原 `naiwa-backup-latest` 先写入 `naiwa-backup-prev`，任何失败不影响游戏）。
  - `consumeNotice()` → `string | null`（`bootstrapHealth` 恢复过备份时首次返回提示文案并清除内部标记，供 UI 显示 toast）。

### 13.4 `DirectorSys`（`window.DirectorSys`，`director.js`，主代理编写）

- `attach(host)`：注入 3.1 节 host 与场景/DOM 引用（只做一次初始化 DOM 绑定与对象池创建，不读 G 直到 attach 被调用）。
- `reset(mode, seed)`：每局 `resetGame` 末尾调用；`mode='classic'` 或挑战强制 classic 时进入禁用态（清空草稿/事件/技能计时、`G.directorWorldScale=1`、隐藏事件 UI/立牌/影子草稿，但经典模式仍允许非挑战局按设置回放 `classic` 影子！注意区分：经典模式**关闭事件/祝福/主动技能**，但**个人最佳影子在经典非挑战局也启用**——4.5 本来就是两种模式各存影子。所以 `reset` 在非挑战非 debug 局对两种模式都加载对应模式影子，事件/祝福/技能则仅 `mode==='director'` 激活）。
- `updatePlay(dt)`：仅在 `G.state==='play'` 时由 `game.js` 的 play 更新段调用，推进 `G.runPlayTime`、技能计时、事件步进与动作执行、护奶罩充能、草稿里程队列与弹出、每日任务检查。
- `updateVisuals(dt)`：每帧（包括非 play 时检查是否需要隐藏）调用，更新影子模型插值坐标与可见性、查岗老师立牌位置/手臂动作、`DirectorSys` HUD 条（DOM 文本写入按 ~10Hz 节流或值变化才写，避免每帧 layout）。
- 查询/动作接口：
  - `isActive()` → 当前模式是否 `director`
  - `isDraftOpen()` / `isModalOpen()` → 草稿或导演弹窗（今日任务弹窗等）是否打开
  - `isEventOrFadeActive()` → 事件主体或淡出是否进行中
  - `getModifiers()` → `{ gravityFactor, jumpVyFactor, coyoteTime, slideDuration, comboWindow, worldScale, spawnGapMult, magnetRange }`（合并当前事件/fade modifiers 与祝福 modifiers 与技能 `worldScale`）
  - `getCoinContext()` → `{ greedyLevel, outerBonusLaneX }`
  - `onAction(type, payload = {})` → 游戏侧事件通知，固定 `type`：`'coin'`、`'powder'`、`'jump'`（`{ isDoubleJump }`）、`'slide'`、`'laneMove'`、`'nearMiss'`、`'roofLand'`、`'elbow'`（普通非 free 肘飞）、`'bingSlide'`、`'stumbleEscaped'`（桥接层据此给能量/溅射/每日指标/查岗动作；每日指标通过 `DirectorCore.recordDailyMetric` 更新，返回 `newlyCompleted` 时逐项调 host `grantRunBottles(reward, {countAsPickup:false})`）
  - `tryActivateSkill()` → boolean（响应 E/Q 键、按钮、手柄）
  - `tryDoubleJump()` → boolean（在 `doJump()` 的 `!G.grounded && coyote<=0` 分支里优先调用：若可用则完成二段跳并返回 true，`doJump` 立即 return 不再写 `jumpBuffer`；不可用返回 false 走原 `jumpBuffer` 逻辑）
  - `triggerBouncePad(o)` → boolean（碰撞 `o.kind==='pad'` 分支调用，检查 `|z|<=1.2 && |wx-px|<=1.05 && py<0.7` 成功则弹跳返回 true）
  - `handleKeyDown(event)` → boolean（草稿打开时拦截 `1/2/3/ArrowLeft/ArrowRight/Enter/Space/Escape/Tab` 等并返回 true 表示已消费；未打开且导演弹窗未开时返回 false）
  - `getSummary()` → `{ mode, events: string[], blessings: [{ id, name, icon, level }], fusions: string[], skillUses, passedGhost }`

### 13.5 `platform.js` 与 `update-client.js` 冻结接口

- `window.NaiwaPlatform`（`platform.js`）：
  - `kind()` → `'desktop' | 'android' | 'web'`（有 `window.NaiwaDesktop` → desktop；`window.Capacitor?.isNativePlatform?.() === true && window.Capacitor.getPlatform?.() === 'android'` → android；否则 web）
  - `getAppInfo()` → `Promise<{ platform, versionName, versionCode }>`（desktop 走 `NaiwaDesktop.getInfo()` 映射 `versionName: info.version`；android 走 `window.Capacitor.Plugins.NaiwaNative.getAppInfo()`；web 读 `window.NAIWA_VERSION` 与 `versionCode` 计算值）
  - `openExternal(url)` → `Promise<{ opened: boolean }>`（desktop `NaiwaDesktop.openExternal`；android `NaiwaNative.openInBrowser`；web 校验 https 后 `window.open(url, '_blank', 'noopener')`）
  - `saveTextFile(filename, text)` → `Promise<{ saved: boolean, location?: string, message?: string }>`（desktop/android/web Blob `<a download>` 三分支）
  - `vibrate(durationMs)` → void（先检查设置 `haptics` 开启，再调原生 `vibrate` 或 `navigator.vibrate`）
- `window.NaiwaDesktop`（Electron preload `contextBridge.exposeInMainWorld('NaiwaDesktop', ...)`）固定 10 个成员：
  - `platform: 'desktop'`
  - `getInfo(): Promise<{ platform:'desktop', version:string, isPackaged:boolean }>`
  - `getUpdateState(): Promise<UpdateSnapshot>`
  - `checkForUpdates(): Promise<UpdateSnapshot>`
  - `downloadUpdate(): Promise<UpdateSnapshot>`
  - `quitAndInstall(): Promise<{ started: boolean }>`
  - `setAutoDownload(enabled: boolean): Promise<UpdateSnapshot>`
  - `onUpdateEvent(callback): () => void`（返回取消订阅函数，移除对应包装后的 `ipcRenderer` listener）
  - `saveTextFile(payload: { defaultName: string, text: string }): Promise<{ saved: boolean, filePath?: string }>`
  - `openExternal(url: string): Promise<{ opened: boolean }>`
  - 其中 `UpdateSnapshot` 固定结构：`{ state: 'idle'|'checking'|'available'|'downloading'|'downloaded'|'not-available'|'error', currentVersion, latestVersion?, percent?, bytesPerSecond?, transferred?, total?, notes?, message?, autoDownload: boolean, lastCheckedAt? }`。
- `window.UpdateClient`（`update-client.js`，浏览器自动初始化一次，同时 `module.exports` 导出纯函数供 Node 测试）：
  - 纯函数（Node 测试直接 require）：`compareSemver(a, b)`、`versionCodeFromSemver(v)`、`validateManifest(obj)`（含 6.2 URL/tag/sha/size 强绑定规则）、`selectBestManifest({ candidates, cacheRaw, nowMs })`、`buildManifestUrls(nowMs)`（返回 `[pagesUrl, rawUrl]`，`_<floor(nowMs/60000)>` 分钟桶参数）、`decideWebUpdate({ localVersion, remoteVersion, gameState, reloadedFor })` → `{ action: 'none' | 'reload' | 'prompt' | 'defer', url? }`（`remote <= local` → `none`；`gameState !== 'menu'` → `defer`；`menu` 且 `reloadedFor !== remoteVersion` → `{ action:'reload', url: <带更新 `_v=<remoteVersion>参数且去掉旧 _v 的当前 URL>` }`；`menu` 且 `reloadedFor === remoteVersion` → `{ action:'prompt', url }`）。
  - 运行方法：`init()`、`checkNow({ manual = true } = {})` → `Promise<manifest|null>`、`openPanel()`、`closePanel()`、`getState()`（返回 `{ platform, checking, currentVersion, remoteVersion, lastResult, desktopState?, androidStage?, progress?, message? }`）。所有远端文本写入 DOM 用 `textContent`，禁 `innerHTML` 注入。
