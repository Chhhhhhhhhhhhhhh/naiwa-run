# 奶娃快跑 v1.8.0 性能与流畅度实施计划

> 用户已明确指示「全部往里做」（放弃进一步问答门控，全权委托按推荐与实测最优执行）。本计划按文件所有权切分，避免并行代理互相覆盖。

## Task 1 — `perf-policy.js` 纯策略模块 + 单元测试
- **创建**：`perf-policy.js`、`tests/perf-policy.test.mjs`。
- **接口契约（`NaiwaPerfPolicy`）**：
  - `PRESETS`: `['auto','lite','standard','high']`
  - `LABELS`: `{ auto:'🔄 自动', lite:'⚡ 流畅', standard:'✨ 标准', high:'💎 高画质' }`
  - `PRESET_CONFIG`: 三档实体配置（`postFX`, `bloom`, `msaaSamples`, `bloomScale`, `lodScale`, `particleScale`, `weather`, `characterRim`, `pixelCapDesktop`, `pixelCapMobile`, `maxMPDesktop`, `maxMPMobile`, `minDynScale`）。
  - `computePixelRatio({ width, height, dpr, coarse, preset, dynScale })` -> `{ pixelRatio, internalWidth, internalHeight, tierConfig }`；`pixelRatio = max(0.6, min(dpr, capByPreset, sqrt(maxMP*1e6/(w*h))) * clamp(dynScale, cfg.minDynScale, 1))`；`internalWidth/Height = floor(w*pixelRatio)`。
  - `resolveEffectivePreset(userPreset, autoTier)` -> 实体档；`resolveInitialPreset(storedPreset, legacyBloom, coarse)` -> 迁移 `naiwa-gfx-bloom`。
  - `chooseInitialAutoTier({ coarse, isWebView, deviceMemory, hardwareConcurrency, rendererName })` -> `{ maxTier, startTier }`（软件渲染强制 `lite`）。
  - `createAutoState(init)`、`stepAutoControl(state, sample)`（`sample={medianMs,avgMs,p90Ms,dtMs,targetFps,vsyncBaselineMs}` -> 返回新 state 对象与 `changed` 布尔，带 ≥3s 冷却、坏窗口连续 2 次确认、好窗口 ≥7s 恢复、`resetAutoWindows`）。
- **测试**：UMD 导出与 VM 零泄漏、1080p/1440p/4K/手机各档像素比精确值、旧键迁移、30fps 目标不误降、连续差帧降档顺序（先 scale 后 tier）、恢复与冷却、软件渲染识别。

## Task 2 — Android 原生适配（独立文件所有权）
- **拥有文件**：`mobile-plugin/java/NaiwaNativePlugin.java`、`android/app/src/main/java/com/naiwa/run/NaiwaNativePlugin.java`、`mobile-plugin/sync-android-patches.mjs`、`android/app/src/main/AndroidManifest.xml`、`android/app/src/main/java/com/naiwa/run/MainActivity.java`、`android/app/src/main/res/values/styles.xml`、`capacitor.config.json`。
- **硬契约**：`mobile-plugin/test-contract.mjs` 原样通过（7 个 `@PluginMethod` 与名称顺序不变、字节级幂等、`handleOnResume` 与 `"updateState"` 字符串存在）。
- **接口**：原生 `OnBackPressedDispatcher` 异步调用 JS `window.__naiwaNativeBack()`，返回 `"background"` 或异常/缺失时 `moveTaskToBack(true)`，其他返回视为已处理；`handleOnPause/handleOnResume` 通过 `webView.evaluateJavascript` 派发 `window` 事件 `new CustomEvent('naiwa-app-state',{detail:{isActive:bool}})`；下载 `Range` 续传（`.part` 保留、200/206 分支处理、完成后整文件流式 SHA-256、安全签名校验不动）与 `updateState` 增加 `metered` 布尔；`ACCESS_NETWORK_STATE` 权限插到 `<application>` 前且幂等；`styles.xml` 改固定非 DayNight 深色主题 + 浅色状态栏图标属性，`SystemBars` 配置 `style:'DARK'`（先读 `node_modules/@capacitor/android` 源码确认 DARK 对应浅色图标）。
- **验收**：`node mobile-plugin/test-contract.mjs`、`node --check mobile-plugin/sync-android-patches.mjs`、本地 `E:/Android/Sdk` 下 `gradlew.bat :app:compileDebugJavaWithJavac`（若环境允许离线/缓存编译）通过。

## Task 3 — 离线静态 GLB 量化压缩（lead 执行）
- `npm i -D @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions`；创建 `scripts/optimize-models.mjs` 对 `street-kit.glb`、`obstacle-kit.glb`、`thanos-obstacle.glb` 做 `dedup()` + `quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8 })`（不动 node 名称层级、材质、`COLOR_0`），原地写回（git 历史即备份），记录压缩前后体积与三角/顶点数，Playwright 实测模型加载与外观截图对比。

## Task 4 — 模型、后处理与首页合批（lead 执行 `models.js` + `home-stage.js`）
- 云毯 `ImageData` 直写替代 65,536 次 `fillRect`；`power` 原型共享 + 按材质静态合并（保留 `beacon` 引用查找与 label）；路灯白天 `fx.visible = false`（`duskGlowUniform` 状态联动）；`outskirtForest` 顶点着色器内滚动消除逐帧矩阵上传；`labelTexture` 字体 `document.fonts.ready` 后原地重绘缓存纹理；静态多网格 `ironbox/parcel/chalk/bouncePad` 安全合批（保护所有 `userData` 动画引用与 `sharedAsset` 共享语义）；后处理轻量多档 + 懒初始化 + 切档释放 + 单帧开销治理；`home-stage.js` 云朵合并。

## Task 5 — 启动、主循环、池、渲染合批与平台交互（lead 执行 `game.js` `boot.js` `index.html` `style.css` `director.js` `shop.js` `update-client.js` `platform.js`）
- 按设计文档第 3 节执行：并行 GLB 预取与 `parse`、按钮真就绪百分比与无假就绪、分帧小批真上传预热（同灯光配置离屏渲染）、四档预设 UI（暂停键循环 + 设置面板单选/下拉）与 `naiwa-gfx-bloom` 兼容读写、帧率上限节流（30/60/高刷 rAF 跳过 + 仅 play 态推进逻辑）、自适应控制器接入（对 30fps 目标使用对应预算）、奶瓶 `InstancedMesh` 批次与飞行过渡代理、碰撞 `shopMods` 循环外提与 `getTruckSurface` 临时对象治理、`dailyMetric` 空闲防抖写盘、`pool` 容量上限与 `disposeObject` 精确释放、`Desktop` 后台节流恢复与失焦挂起音频/菜单降帧、触控恢复（`touchmove` 无 activeTouch 自动接管与 `touchend` 剩余触点接管 + `touchcancel`）、`handheld` 动态 coarse 与最近输入类型提示、Android `__naiwaNativeBack` 与 `naiwa-app-state` 接线、WebGL context lost/restored 恢复环境贴图与提示、`?perf=1` 帧率监控角标（正确累加多 pass Draw Call）。
- 更新 `tests/update.test.mjs` 与 `tests/browser/update-web.spec.mjs` 匹配 Q9「不自动跳页」契约。

## Task 6 — 桌面端配套（lead 执行 `desktop/main.cjs` `desktop/preload.cjs`）
- 保持打包 smoke 兼容：首屏未就绪 `backgroundThrottling:false`，收到 `naiwa:boot-ready` IPC 后 `setBackgroundThrottling(true)`（smoke 模式下也可安全开启）；新增 Origin 白名单校验 IPC `naiwa:notify-boot-ready`、`naiwa:relaunch-software-gl`；`--software-webgl` 命令行参数支持；`desktop/preload.cjs` 暴露 `relaunchSoftwareGL`、`notifyBootReady`、`onWindowFocusChange`（可选，或渲染端自身用 window focus/blur 事件即可，主进程无需转发 focus）。

## Task 7 — 集成接线、全量验证与性能复测（lead）
- 补齐 `index.html`/`boot.js`/`platform.js` 的 `perf-policy.js` 引用和 `package.json build.files`、`scripts/sync-mobile.mjs` `MOBILE_ROOT_FILES` 注册；`node scripts/sync-version.mjs v1.8.0` + `?v=1.8.0`（`index.html` 全部 `?v=`、`boot.js` 兜底、`platform.js` fallback 版本、`game.js` fallback 版本、`package-lock.json`）。
- 创建并运行 `scripts/benchmark-perf.mjs` 输出优化后实测对比，确认全部验收目标达标且零控制台错误。
- 本地运行：所有 `node --check`、`npm test`、`node mobile-plugin/test-contract.mjs`、`node --test website/tests/site-smoke.mjs`、`node scripts/run-browser-tests.mjs`（Chromium）、Windows Electron 本地打包 `npx electron-builder --win nsis --x64 --publish never` 与 `node tests/desktop-packaged-smoke.mjs`（或至少 unpacked smoke）验证后提交。

## Task 8 — 发版全流程（按 `AGENTS.md`）
- README 全面更新：版本徽章 `v1.8.0`、顶部介绍、新增「v1.8.0 流畅度与性能适配」亮点与性能实测对比表、画质四档与帧率设置说明、参数表同步、折叠开发文档更新。
- commit/push `main` → 先建草稿 Release（`gh release create v1.8.0 --draft --title ... --notes-file ...`）→ 创建并推送 annotated tag `v1.8.0` 触发 `release-packages.yml`（如 workflow 找不到草稿会报错，按 workflow `publish-release-pipeline.mjs` 查询逻辑确认草稿创建时机）→ 轮询 GitHub Actions `verify / build-windows / build-android / publish` 至成功（`gh run watch` / API 轮询，遇 CI 失败立即排查修复并按 patch 或重打 tag 处理）→ 确认 Release 自动转正式并含全部安装包资产 → 轮询 GitHub Pages 构建与线上 `https://chhhhhhhhhhhhhhh.github.io/naiwa-run/` 版本号为 `1.8.0` 且资源加载正常。
