# 🛠️ 本地运行、调试与目录结构

## 🛠️ 本地运行与调试参数

纯静态站点、零构建步骤。由于浏览器限制，需通过 HTTP 服务加载本地 GLB 模型（**不要直接双击 `index.html` 用 `file://` 打开**）：

```bash
# 任选其一（在项目根目录执行）
npx serve . -l 8080
# 或者
python -m http.server 8080
```

然后浏览器打开 [http://localhost:8080](http://localhost:8080)。

**URL 调试/挑战参数**：

| 参数 | 示例 | 说明 |
| :--- | :--- | :--- |
| `seed` | `?seed=123456` | 指定赛道随机种子；点「开跑」直接进跑图，重开保持同一种子 |
| `target` | `?seed=123456&target=888` | 配合 `seed` 设定好友目标成绩，用于实时比分差与结算胜负判定 |
| `start` | `?start=3000` | 空降调试起点米数（调试模式不写最佳纪录、商店成就、商店奶瓶与每日导演单进度/奖励，不影响正常存档） |
| `mode` | `?mode=classic` / `?mode=director` | 显式指定本局模式（`seed` 挑战链接始终优先强制经典规则） |
| `perf` | `?perf=1` | 临时打开左上角性能监控浮层（FPS / P95 / 跨 pass Draw Call / 内部分辨率） |
| `shaderdebug` | `?shaderdebug=1` | 开发排障：打开 three.js 同步 Shader 编译/链接日志校验（平时默认关闭以加速启动） |
| `nobatch` | `?nobatch=1` | 性能对照排障：关闭街景/建筑/树影 `InstancedMesh` 合批，回退到逐 Mesh 渲染 |

**安装包构建与测试命令**（Node 24；安卓需 JDK 21 与 Android SDK 37）：

```bash
npm install
npm test                       # 115 项 Node 单测 + 桌面/存档/安全/更新/安卓契约测试
node mobile-plugin/test-contract.mjs     # Android 原生插件契约测试
node --test website/tests/site-smoke.mjs # 官网静态/契约测试（7 项；CI verify 同样执行）
node scripts/run-browser-tests.mjs       # Playwright：导演 40 项 + 网页更新 8 项 + 触屏手势 5 项 + 稳定性回归 6 组 + 模型自愈 4 项 + v1.9.0 性能 8 组
npm run sync:version -- --tag v1.9.2     # 同步 package.json / version.json / version.js
node scripts/sync-version.mjs --tag v1.9.2 --check   # 校验版本文件一致（CI 必过项；?v= 需同步手动更新）
node scripts/optimize-models.mjs --check # 校验已提交的量化压缩 GLB（--check 不改动文件）
node scripts/optimize-models.mjs         # 从原始 GLB 重新执行 dedup+quantize 压缩
node scripts/benchmark-perf.mjs --with-v170-replay   # 独立性能基准 + 13 项硬卡点（自动从 git archive 解包 v1.7.0 对比）
npm run build:win             # Windows NSIS 安装包（dist-desktop/）
node tests/desktop-packaged-smoke.mjs   # 对 win-unpacked 与静默安装的 NSIS 安装包做实机冒烟
npm run cap:sync              # 复制网页资源到 mobile-dist、cap sync 并打安卓补丁
```

> 性能基准报告默认输出到已被 `.gitignore` 忽略的 `artifacts/performance/`（JSON 原始数据 + Markdown 报告），可通过 `--out <目录>`、`--baseline <json>`、`--no-baseline` 调整。请勿在基准运行时同时跑安装包构建或其他浏览器测试，以免污染帧耗时采样。

---

## 🧱 技术栈与目录结构

- **渲染**：three.js r128 + GLTFLoader（本地 `vendor/` 内置，无需外网 CDN）；骨骼 GLB 角色 + Blender 街景组件 + 程序化道具模型；可选 Bloom 辉光后处理与专属边缘光 Shader。
- **音频**：WebAudio 实时合成多轨电音 BGM（狂暴自动变速、带空间回声）与清脆音效；edge-tts 预生成离线中文配音（`assets/voice/`），断网也能有梗有声。
- **前端**：原生 HTML / CSS / JavaScript，字体使用自托管 ZCOOL KuaiLe 子集（`assets/fonts/`，OFL 许可，加载失败自动回退系统字体），纯静态可部署到 GitHub Pages。

```text
index.html        页面入口、HUD、连击/挑战角标、菜单/商店/成就/海报/结算弹窗、画质/帧率设置项与性能 HUD 容器
preload-glb.js    <head> 最前的 GLB 并行预取（早于全部大脚本解析，失败项交由 game.js 绕缓存重试）
boot.js           诚实百分比进度与「开跑」解锁控制、按需加载 game.js、软渲染兼容入口
game.js           状态机、相位网格限帧/弹窗休眠主循环、物理碰撞、种子生成、奶瓶实例化与池管理、材质隔离真预热、原生生命周期/返回键桥
shop.js           奶瓶商店（购买/升级、消耗品携带、装扮特权数据与 3D 试衣间交互）
achievements.js   60 项热梗成就、10 阶段位、图鉴与浮动解锁队列
audio.js          WebAudio 合成音效、BGM 调度、语音解码播放与多控件音量同步
models.js         程序化模型、程序化 CubeTexture 摄影棚环境光、GLB 量化反量化烘焙与共享材质合并、街景/建筑/树影 InstancedMesh 合批、非枚举克隆引用重绑、懒分配后处理与天气/树林实例化
home-stage.js     首页动态舞台与商店 3D 试衣间镜头系统
style.css         视觉样式、动画、海报弹窗与全尺寸移动端适配
director-core.js  v1.7.0 导演玩法纯函数核心（事件调度/6事件晶格/技能/祝福/每日任务，零 DOM 依赖）
track-safety.js   v1.7.0 铁箱可达性时间分层 BFS 与四层安全走廊过滤
perf-policy.js    v1.8.0 画质四档预设表、像素预算内部分辨率公式、初始档位选择（含弱 GPU 识别）与自动升降质纯函数控制器（UMD，v1.9.2 新增绝对帧预算）
save-system.js    v1.7.0 版本化存档码(NW2)/校验/事务导入导出/撤销/备份自愈
director.js       v1.7.0 导演玩法桥接层（DOM/抽卡弹层/影子模型/查岗立牌/设置与存档迁移 UI）
platform.js       v1.7.0+ 跨平台桥（Web / Electron / Capacitor Android、震动与 AppInfo）
update-client.js  多端实时更新客户端（双静态通道择优/防倒退缓存/下载续传与 metered 提示；Web 只手动跳转绝不自动跳页）
version.json|js   版本与 versionCode 单一来源（由 scripts/sync-version.mjs 生成）
desktop/          Electron 主进程、preload 安全桥、127.0.0.1 本地 HTTP、自动更新状态机与图标
android/          Capacitor 9 Android 工程（含自研 NaiwaNative 更新插件）
mobile-plugin/    NaiwaNative 插件 Java 源码、幂等补丁脚本与图标/启动图生成器
website/          v1.9.1 官方网站静态源码（简洁单页下载站，自托管字体 + 双通道实时数据）
scripts/          版本同步、GLB 离线量化(optimize-models)、独立性能基准(benchmark-perf)、安卓同步、更新清单、原子发布与测试脚本
tests/            Node 单测、安卓契约、Playwright 浏览器实测与打包/模拟器冒烟脚本
.github/workflows/release-packages.yml  Windows + Android 云端构建、冒烟、原子发版流水线
assets/           GLB 模型、自托管 ZCOOL KuaiLe 字体子集（fonts/）、海报素材与 voice/ 离线配音
tools/            Blender 建模、骨骼动画、导出与语音生成脚本
vendor/           three.js r128 与 GLTFLoader
screenshots/      实机截图
docs/             设计计划文档
AGENTS.md         项目发版与协作约定
```

<details>
<summary><b>🧩 角色与街景资产重建说明（Blender 建模脚本，展开查看）</b></summary>

### 角色模型

- `assets/naiwa-runner.glb` 含待机、跑步、招手、跳跃、滑铲、左右闪身、落地、踉跄和被抓住动作。
- `assets/doubao-teacher.glb` 含待机、追跑、跳跃、招手和伸手抓捕动作。

角色网格以三视图为参考，在 Blender 中绑定骨骼。原图的颜色、五官和衣服细节存于贴图。用下列命令生成带骨骼、动作和参考图的 Blender 源文件（第三个参数是源文件保存目录，GLB 输出到 `assets/`）：

```bash
blender --background --factory-startup --python tools/build_blender_characters.py -- "/path/to/naiwa.jpg" "/path/to/doubao.jpg" "../naiwa-run-art"
```

已有 Blender 角色源文件时，可以把新动作导出到单独的目录：

```bash
blender --background --factory-startup --python tools/build_blender_characters.py -- --reanimate "../naiwa-run-art" "../naiwa-run-next-art"
```

### 灭霸与街景资产

使用 Blender 编辑生成 `thanos-obstacle.blend`、`street-kit.blend` 和 `obstacle-kit.blend` 的脚本如下，输出到 `assets/`：

```bash
blender --background --factory-startup --python tools/build_thanos.py -- "../naiwa-run-art" --turnaround "../naiwa-run-art/thanos-turnaround.png"
blender --background --factory-startup --python tools/build_street_kit.py -- "../naiwa-run-art"
blender --background --factory-startup --python tools/build_obstacle_kit.py -- "../naiwa-run-art"
```

灭霸采用适合游戏视角的 Q 版比例，造型参考电影概念设计和 Hot Toys 收藏模型：[电影概念设计](https://jsmarantz.artstation.com/projects/OyAnlw?album_id=6196360) · [Hot Toys 造型图](https://www.sideshow.com/collectibles/marvel-thanos-hot-toys-904600)。

游戏运行本身只需要静态文件服务，Blender 与建模脚本仅在重新生成角色和街景资产时需要。

</details>

