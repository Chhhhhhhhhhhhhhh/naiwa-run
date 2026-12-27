# 奶娃快跑 v1.8.0 全平台流畅度与性能适配设计（已获用户「全部往里做」授权）

## 0. 已确认决策基线（不再重开讨论）

- **痛点优先级（Q1）**：局内帧率稳定/消灭尖峰第一；手机温控省电、启动与首局资源上传尖峰并列硬指标；清晰度与适配只升不降。验收看 P95/P99 帧耗时与持续负载。
- **达标底线（Q2）**：中低端 Android（骁龙 665–695 / 4–6GB）、iPhone XR/11 档、Windows 核显轻薄本（含 125%/150% 缩放）。微信内置 WebView 稳定可玩不黑屏（允许自动低档位）。软件渲染（SwiftShader/llvmpipe）自动落到 `lite`。
- **帧率与高刷（Q3）**：默认锁稳 60 FPS；设置提供「省电 30 / 标准 60 / 高刷（跟随屏幕 90/120）」三档（含自动档内 30/60/120 手动上限选择）。高刷档内只做画质自适应，不在 60/120 之间来回跳帧率。不改物理步进语义（保留 `MAX_PHYSICS_STEP=1/120` 与 `dt≤0.05` 语义以守住公平性红线）。
- **画质底线与预设（Q4）**：
  - 保护：预警圈/危险提示、角色与皮肤本体、世界弯曲、核心速度感（可换廉价实现）。
  - 低档先砍：全屏多 Pass Bloom/色散、4×MSAA `sceneRT`、天气与远景装饰、小摆件/灯效、街景 LOD 距离。
  - 四档真预设：`自动 / ⚡流畅(lite) / ✨标准(standard) / 💎高画质(high)`，各自真实控制分辨率上限、后处理、MSAA、LOD、粒子与天气。
- **红线（Q5）**：同种子 `rngState` 消耗顺序、布局、跑速、碰撞结果不变，老影子兼容；离线压缩 GLB 提交静态产物（运行时零构建、无重型运行时依赖、外观无肉眼可见劣化）；存档/成就/商店/旧键（`naiwa-gfx-bloom`）无损迁移；完成后 `v1.8.0` 全流程发布。
- **可见性（Q7）**：自动降质对玩家完全静默（不弹 toast）；设置与暂停页显示当前生效档位；新增默认关闭的帧率监控（`?perf=1` 或设置开关，显示 FPS/P95/真实累加 Draw Call/内部像素比，默认 `false`）。
- **启动街景（Q8）**：选方案 A「开跑即正式街景」。并行预取 GLB + 离线量化压缩 + 真上传预热 + 真进度按钮状态，仅弱网超时兜底用程序化街景；保留 6.6s 可跳过开场动画但消除卡顿拉长。
- **Web 更新（Q9）**：取消未经点击的自动 `location.assign` 跳页（含菜单停留时自动跳页）；新版本只点亮胶囊角标，玩家点击后才跳转更新并先 flush 存档。
- **Android 返回键（Q10）**：对局→自动暂停；暂停→继续本局；结算/祝福/弹窗→关闭或回首页；首页→最小化到后台（`moveTaskToBack(true)`）不杀 WebView，并接入原生生命周期自动挂起音频。

## 1. 实测基线（v1.7.0，RTX 4060 Laptop + R7 7435H，1280×800）

- 冷启动 `bootReady` **17.6s**，暖 Shader 缓存 **4.17s**；按钮 **1.2s** 假就绪；5 个 GLB 在 **13.73s** 才发起请求（本地 0.29s 就下完）。Shader `WebGLProgram` 编译占冷启动 CPU **10.7s（57.7%）**；`renderer.compile` 单任务造成 **2.03s** 原子长任务；隐藏云毯 65,536 次 `fillRect` self **612ms**；fallback 街景合并后拆掉 self **355ms**。
- Draw Call：常规段 **~455**（奶瓶单项 115–171），导演事件峰值 **550–720**；皮肤挂件全开 +48；白天路灯 discard 网格 +24–45。
- Bloom：3200m 开 Bloom **31.4 FPS (P95 38.7ms)** vs 关 Bloom **95.2 FPS (P95 13.4ms)**。
- JS 逻辑（4× CPU 降速、不渲染）：非渲染 `loop` body 均值 **9.47ms**、P95 **19.1ms**；`dailyMetric` 每秒 **17–39 次**同步 `localStorage.setItem`；碰撞循环每秒分配 **4,000–7,000** 个 `getModifiers` 对象。
- 泄漏：20 个超预热 `power` 回收后 `geometries` **274→354 不回落**；5 轮跨里程循环 `pool` **164→356**；开跑后纹理 **15→60**、几何体 **126→196** 才上传。
- 分辨率：PC 1080p 被压到 `pixelRatio 0.776`（1490×838），Windows 150% 缩放无清晰度收益；手机 DPR3 只渲原生 18.8%（触底 7.9%）。

## 2. 架构与文件责任

| 模块 | 文件 | 职责 |
|---|---|---|
| 画质策略纯模块（新） | `perf-policy.js`（UMD，暴露 `window.NaiwaPerfPolicy` / `module.exports`） | 四档配置、像素比计算、初始自动档位推断（含软件 GL 识别）、自适应调节状态机（带回差/冷却/vsync 基线，不误判 30fps 省电档）、旧键迁移解析。纯函数可 `node --test`。 |
| 策略接入与运行主循环 | `game.js` | 接入四档预设、像素比公式、动态调节、帧率上限 rAF 节流（30/60/原生）、奶瓶实例化渲染池、对象池容量与安全释放、碰撞零分配、预热真实上传+分帧编译、街景关键路径、触控恢复、后台节流与 context 恢复、性能 HUD。 |
| 程序化模型与后处理 | `models.js` | `power` 原型缓存共享、静态多网格按材质合并、白天路灯 `fx.visible=false`、云毯 `ImageData` 一次写入、树林滚动移到顶点着色器（0 矩阵上传）、`labelTexture` 字体就绪原地重绘、轻量多档 `postProcessor`（懒初始化、可释放、消除 31FPS 瓶颈）、context 恢复重烘环境贴图。 |
| 首页舞台 | `home-stage.js` | 云朵同材质合并（60→10 Draw），非活跃/被弹窗遮挡时降帧或按需重绘。 |
| 导演与影子存储 | `director.js` | `dailyMetric` 改 1.2s 防抖 + `requestIdleCallback` 合并落盘（新完成立即排入空闲写）、`refreshBlessingStrip`/`refreshQuizUI` 加脏缓存。 |
| 商店 | `shop.js` | `getModifiers` 缓存复用对象（升级/换装失效时重建）、`syncEntryBadges` 脏值缓存且跑图中跳过隐藏入口 DOM。 |
| 更新客户端 | `update-client.js` | `decideWebUpdate` 永不返回自动 `reload`（菜单返回 `prompt` 只亮角标），手动点击仍走 `buildUpdateNavigationUrl`；Android 流量提示文案。同步更新 `tests/update.test.mjs` 与 `tests/browser/update-web.spec.mjs`。 |
| 平台桥与启动 | `platform.js`、`boot.js`、`index.html`、`style.css` | `perf-policy.js` 脚本引入与 `?v=1.8.0`、`GLB` `<link rel="preload" as="fetch">` 并行预取、按钮真就绪门控与百分比进度、兼容模式按钮、性能监控角标 DOM、进度条/飘字 CSS 改 `transform` 合成、`.mode-switch` 去 `backdrop-filter`、设置面板新增预设/帧率上限/帧率监控控件。 |
| 桌面端 | `desktop/main.cjs`、`desktop/preload.cjs` | 首屏就绪前保持 `backgroundThrottling:false`，收到渲染端就绪 IPC 后恢复 `setBackgroundThrottling(true)`；窗口 `blur` 通知渲染端挂起音频与菜单降帧；新增带 Origin 校验的 `naiwa:relaunch-software-gl`（`app.relaunch` 加 `--use-gl=angle --use-angle=swiftshader`）与启动参数 `--software-webgl` 开关支持。 |
| Android 原生 | `mobile-plugin/java/NaiwaNativePlugin.java`、`mobile-plugin/sync-android-patches.mjs`、`android/...` 同步文件、`capacitor.config.json` | 保持 7 个 `@PluginMethod` 契约不变；原生 `OnBackPressedDispatcher` 拦截调 `window.__naiwaNativeBack()`；`handleOnPause`/`handleOnResume` 派发 `naiwa-app-state` CustomEvent；APK 下载 `Range` 断点续传（`.part` 保留，完成后再整文件算 SHA-256，签名/versionCode/白名单校验全保留）；`ACCESS_NETWORK_STATE` 与 metered 状态位；深色固定主题与状态栏浅色图标（通过 `sync-android-patches.mjs` 幂等实现，过 `test-contract.mjs` 与真机 Gradle Java 编译）。 |
| 离线资源压缩（新） | `scripts/optimize-models.mjs` + `devDependencies` `@gltf-transform/*` | 对静态非蒙皮 GLB（`street-kit`、`obstacle-kit`、`thanos-obstacle`）执行 `dedup` + `quantize`（`KHR_mesh_quantization`，r128 GLTFLoader 原生支持），保留 `street-kit` 的 node 名称、材质与 `COLOR_0`/`aGlow` 所需属性语义；原文件由 git 历史可回溯；压缩后 Playwright 实测外观与帧耗时。 |
| 验收脚本（新） | `scripts/benchmark-perf.mjs`、`tests/perf-policy.test.mjs` | 独立基准脚本（不进默认 `npm test`）：同种子确定性对比、内存与几何泄漏硬卡点、真实多 pass Draw Call、JS 单帧 1×/4×CPU 耗时、多分辨率矩阵，输出 JSON+Markdown。 |

## 3. 关键技术方案细节

1. **奶瓶实例化（零外观变化、最大单项省 Draw）**
   - 保留逻辑层 `o.mesh` 为轻量 `THREE.Object3D` 变换代理（不挂子 Mesh，不加入 `scene` 子树以免全树矩阵遍历；`position`/`rotation`/`scale`/`visible` 与 `userData.beacon` 代理照常工作，所有 `collectCoin`、`o.mesh.position` 逻辑零改动），或在 `updateWorldMeshes` 末尾统一把活跃 coin（与 `powder`）的世界矩阵写入 3 个共享 `InstancedMesh`（瓶身 Lathe、瓶盖奶嘴合并网格、BackSide 反向壳描边，容量按可见峰值动态扩到如 320）。
   - 每帧只写 `instanceMatrix`（已用 `DynamicDrawUsage`），按 `trackPos` 屏幕前向范围做视锥裁剪（只把 `z` 在相机前方的奶瓶写进实例缓冲），未使用实例以 `count = visibleCount` 截断。非实例化 fallback（抓飞奶瓶仍需要独立 Group）通过非池化 `acquire` 标志仅在飞行过渡时保留完整模型（或直接以同一 Group 结构作飞行特效，数量 <5，开销极小）。
   - `InstancedMesh` 材质与原型完全一致（`toonGrad`、`milkBottleTexture`、BackSide 黑壳），外观与描边不变；实例矩阵每帧上传仅 ~60×16 floats ≈ 3.8KB，Draw Call 从 ~150 降到 **3**。
2. **后处理管线重构（先实测定位 MSAA RT vs FBO ping-pong 根因再落地）**
   - `lite` / `standard`：直接 `renderer.render(scene, camera)` 一次上屏（1 pass），用零 WebGL pass 的 `#fx-vignette` DOM `opacity` 提供受击红晕与速度暗角（GPU 合成器属性，不触发重排）。
   - `high`：保留 Bloom 辉光 + 狂暴色偏，但消除多余开销：非 4×MSAA 高带宽配置（按探针实测结果选 `samples=0 + 合成内 FXAA` 或 `samples=2`）、惰性创建 `sceneRT`（切到 `lite` 立即 `dispose` 释放显存）、`composite` 仅在 `uChroma > 0.004` 且明确开启时走色散纹理采样，消除常驻无谓分支；`resize` 尺寸与 `drawingBuffer` 严格一致。
3. **真预热（消灭首局纹理/VBO 上传尖峰与 2s compile 单块）**
   - `boot.js` 或 HTML 预加载阶段立即并行 `fetch` 5 个 GLB 到 `ArrayBuffer`（存 `window.__naiwaGlbBuffers`），`game.js` 直接 `GLTFLoader.parse` 本地缓冲，0 重复请求、下载与脚本初始化重叠。
   - 预热门控只硬等**核心角色与障碍包** + 街景包（方案 A 下全部并行秒下，不再串行等待主线程初始化完才发请求）；`boot.js` 注入脚本时保持按钮 `disabled=true`、文案显示「资源加载中 x%」，直到 `bootReady` 才解锁并恢复「开跑」。
   - 预热池拆成小批次（每批 ~8 个对象）放进带**完全相同灯光数量与雾**的预热场景/或挂在主 `scene` 相机视锥外特定位置，分多帧执行 `renderer.compile` + 渲染到 **16×16 离屏 RenderTarget**，强制 VBO 与全部 `CanvasTexture` 上传 GPU，同时每帧控制在数毫秒预算内（4ms 时间片真正生效）。删除丢弃返回值的 `alleyFiller/crosswalk` 假预热 job（crosswalk 正确进 `sceneryPools` 预热）。`power` 共享原型后不再每次新建几何。
4. **同种子与回放公平性保护**
   - 实例化与合并只改渲染节点结构，不改 `G.objects` 的生成顺序、`nextSeedRand` 调用顺序、碰撞循环顺序与 `advancePlayer` 子步逻辑。
   - `crash`/`checkCollisions` 结果由自动化确定性回放测试在修改前后对同一 `seed` + 固定输入序列比对（`G.distance`、`G.score`、`G.objects` 轨迹快照、碰撞时间点全部一致）。

## 4. 验收目标（相对 v1.7.0 实测基线）

- 冷启动 `bootReady`：目标 < 6s（独显本机无热 Shader 磁盘缓存），暖启动 < 2s；按钮**零假就绪窗口**，加载全程显示真实百分比。
- Draw Call：常规跑图从 ~455 降到 **≤ 180**，事件峰值从 ~550 降到 **≤ 260**（目标降幅 ≥ 50%）。
- 同场景 `💎高画质` 在 RTX 4060 本机从 31–70 FPS 提升到 **≥ 90 FPS 级**（P95 接近 60Hz 预算），`⚡流畅` 与 `✨标准` 在桌面独显本机稳定 **> 120 FPS 且无 P95 尖峰退化**。
- 4× CPU 降速下非渲染 `loop` body P95 从 19.1ms 降到 **< 6ms**，消除每秒 17–39 次同步 `localStorage` 写入（局内目标 0 次同步写盘）。
- 内存/泄漏：反复 5 轮跨里程 + 超量 `power` 回收后，`renderer.info.memory.geometries` 增量 **≈ 0**（≤ +8 容忍一次性缓存预热），对象池有上限不无限膨胀。
- 兼容与回归：默认 `npm test`（含新增 `perf-policy` 测试、更新后的 `update` 测试）、`mobile-plugin/test-contract.mjs`、`website/tests/site-smoke.mjs`、`scripts/run-browser-tests.mjs`（本地 Chromium 实测更新后的两个 Playwright 套件）、`node --check` 全部通过；本地 `electron-builder` 打包 + `tests/desktop-packaged-smoke.mjs` 通过（条件允许时验证），Android Gradle Java 编译通过。
