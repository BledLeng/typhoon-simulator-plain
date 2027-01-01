# Circling · 气旋模拟器

**[下载](#下载) · [本地运行](#本地运行与构建) · [制作插件](#制作插件) · [English](README.md)**

一场台风穿过菲律宾海，哪片海水被它搅得最凉？暂停模拟，把「卫星云图」切到「冷尾迹降温」，沿着路径往回看。

[![菲律宾海上的 01W，顶部信息栏显示风速、气压和移速](docs/views/zh-track.jpg)](docs/views/zh-track.jpg)

Circling 在你的设备上模拟全球气旋。可以让风暴自己生成，也可以在海面放下一个扰动，试着改变它的路径。**这里的风暴、卫星图和降水都是模拟结果，不是实况或天气预报。**

**[Circling 1.0.23 下载与更新说明](https://github.com/BledLeng/typhoon-simulator-plain/releases/tag/v1.0.23)** · [50 条模拟预报路径、离线地名搜索和新版插件格式](docs/1.0.23.md#中文)

这场台风是会转向，还是会登陆？装上「预测分析」，选一条你看好的路径放在地图上，然后继续跑。五天后再来对答案。

## 下载

| 平台 | 入口 | 使用说明 |
| --- | --- | --- |
| 网页 | [离线包](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-Web.zip) | 解压后用 Python 3.8+ [在本地运行](#本地运行与构建)，附 macOS 和 Windows 启动器。 |
| macOS 14 及以上 | [通用版 ZIP](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-macOS-Universal.zip) | 支持 Apple 芯片与 Intel，解压后打开 Circling.app。采用 SwiftUI 和 WebKit，已本地签名，未经 Apple 公证。若系统阻止运行，可用网页离线包或从源码构建。 |
| Android 11 及以上 | [ARM64 安装包](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-Android-arm64.apk) | 本地签名测试版。内置独立 Chromium，离线运行，不依赖系统 WebView。内核随 APK 更新。 |

[更新说明与校验值](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest) · [源码许可](LICENSE) · [数据来源](dist/data/README.md)

## 选装插件

首次安装不预装插件。在下表下载需要的 `.tmod` 文件，回到地球页点「添加插件」，可一次选多个。进地图选中气旋后，点顶部的观测按钮。只启用一个观测插件时会直接打开，启用多个时才会出现选择菜单。

| 下载 | 用法 |
| --- | --- |
| [预测分析](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-forecast.tmod) | 看未来 120 小时的 50 条模拟路径，比较单个成员和集合平均，选择路径叠加到地图。 |
| [快速生成卫星云图](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-satellite.tmod) | 云水、红外 OTT、红外 RB 和对流都能回放，从「分享」导出单帧或动图。 |
| [暖心分析](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-warm-core.tmod) | 对比同一时刻模拟的 ATMS、AMSU-A 扫描。 |
| [2.5D 视角](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-incline.tmod) | 一边回放，一边转动视角看眼墙起伏。 |

[![01W 的 50 条模拟路径，右栏为各成员的风速曲线和气压](docs/views/zh-forecast.jpg)](docs/views/zh-forecast.jpg)

「经过概率」统计的是到所选时刻为止，有多少成员的气旋中心经过指定地点周围 120 公里。它不代表当地遭遇大风的概率。

## 这次，什么时候升格由你决定

在**设置 → 分栏视图**中打开侧栏，气旋列表和图层会留在地图旁。拖动分隔线可以改宽度，重启后沿用上次选择。窄屏会自动换成横向滑动的气旋列表。

[![分栏查看 气旋列表 和地图图层](docs/views/zh-split.jpg)](docs/views/zh-split.jpg)

开启**气象厅模式**，按需勾选「发现新气旋时暂停」。选中系统，点「定级」并发布通报。首次发布起报门槛达到 34 kt 的等级时，系统会从所在洋区顺序取下一个可用名。预览不占名，之后点「复核」即可升降级。通报随存档保留，不会改写模拟风速和气压。

[![气象厅模式下的定级与复核记录](docs/views/zh-agency.jpg)](docs/views/zh-agency.jpg)

## 看看风眼里面

装好插件后选中气旋，点顶部的「气旋观测 → 暖心分析」。在同一时刻切换 ATMS 与 AMSU-A。扫描足迹比风眼宽时，一次采样可能同时覆盖眼区和眼墙。**Quality 看的是采样质量，不是台风强度。**

打开「2.5D 视角」，可以连续播放气旋的历史帧，播放时仍能旋转和缩放。云层起伏取自模拟云柱，并非实测三维体积。[暖心图和 2.5D 读图方法](docs/1.0.18.md#中文)。

在排行榜切到「ACE」，能看到全局、各洋区及单个气旋的累积气旋能量。模拟时间每天 00、06、12、18 时，1 分钟风速达到 34 kt 的热带或亚热带系统计入当时所在洋区。手动改级别不改变真实模拟风速。旧存档从读档后开始累计。

## 同一场台风，四种看法

下面四张图都是第 1 天 **19:00** 的 `01W`。对照云带、降水和海温，看看台风经过后，哪片海水降温最明显。这一局用种子 117 固定初始条件，路径由模拟器计算。

| 云带怎样卷进风眼？ | 最冷的云顶在哪里？ |
| :--- | :--- |
| [![关闭标注后看云水和风眼](docs/views/zh-bands.jpg)](docs/views/zh-bands.jpg) | [![同一时刻的 OTT 红外增强图](docs/views/zh-ir-ott.jpg)](docs/views/zh-ir-ott.jpg) |
| **云水**：按 H 或点眼睛按钮，隐藏地名、标注、轨迹和风圈。 | **红外 OTT**：颜色表示模拟亮温，不能把某种颜色直接换算成地面风速。 |
| [![同一时刻的降水强度和雨带](docs/views/zh-precipitation.jpg)](docs/views/zh-precipitation.jpg) | [![风暴经过后留下的海温降幅](docs/views/zh-cooling.jpg)](docs/views/zh-cooling.jpg) |
| **降水**：鼠标悬停，或在触屏上长按拖动，读取降水强度，单位为水当量 mm/h。 | **冷尾迹降温**：看中心东南侧，海洋记住了风暴刚走过的路。 |

**再做个实验。** 在干预前存档，让台风掉头穿过自己制造的冷尾迹。再读档一次，不去干预。两局跑到相同的模拟时刻，风速和中心气压差了多少？

## 从一局模拟开始

[![新版首页：地球入口、存档、添加和管理插件](docs/views/zh-home.jpg)](docs/views/zh-home.jpg)

- **进入地图**：点地球展开地图，点返回箭头收回。地球显示这一局的云层。语言和「关于 Circling」都在设置里。
- **生成**：卫星云图上，电脑单击空白海面，触屏长按。选择扰动并设定半径，展开「生成选项」确认。初始环流半径可在 70–800 km 间随机，也可手动指定 70–2600 km。滚轮、双指捏合或双击缩放。
- **查看与干预**：点击风暴只会打开上方信息栏，点名称展开详情。点「干预路径」或按 Shift 改变方向，Esc 解除。移速仍由环境决定。
- **时间**：点时间暂停或继续，点日期展开时间轴。拖动滑块预约暂停，不会倒放。点 × 取消。可选 1、3、6、12、24 h/s，时钟旁另有实际速度。
- **存档与历史**：回到「主页 → 存档」，点「存档」标题展开「存为新存档」，读档后保持暂停。用名字或编号搜索本局与存档中的气旋，不必恢复整局就能查看路径。这里查的是游戏历史，不是真实台风年鉴。
- **存储**：浏览器按站点和端口保存。Mac 与 Android 各自保存在本机。Android 独立 Chromium 版不会自动迁移旧 WebView 或 WPE 的存档。清除网站或应用数据可能删除存档。

## 制作插件

`.tmod` 是 UTF-8 编码的 JSON 文本。v1 用来配置观测产品，v2 还可以制作[带公式和 CSV 导出的仪表盘](examples/intensity-lab.tmod)和[地图叠加图层](examples/pacific-watch.tmod)。插件不执行脚本，也不能联网。详见[插件制作指南](PLUGINS.md)。下面做一个「广角双红外」：范围放宽到标准的 1.25 倍，只保留 OTT 和 RBTOP。

[下载可直接导入的 wide-ir.tmod](https://github.com/BledLeng/typhoon-simulator-plain/raw/refs/tags/v1.0.23/examples/wide-ir.tmod) · [查看示例源码](examples/wide-ir.tmod) · [官方插件](plugins/official-satellite.tmod)

```json
{
  "format": "circling.tmod",
  "version": 1,
  "id": "example.wide-ir",
  "name": "广角双红外",
  "nameEn": "Wide infrared",
  "engine": "satellite",
  "products": ["ir-ott", "ir-rbtop"],
  "fps": 6,
  "extent": 1.25
}
```

1. 下载示例，或用纯文本编辑器把上面的内容存成 `wide-ir.tmod`。注意别存成 `wide-ir.tmod.txt`。想另做一份时，先换一个 `id`。
2. 在主页点「添加插件」，选中该文件，再点地球进入地图。点选气旋，打开顶部观测按钮。若弹出菜单，选择「广角双红外」。
3. 在「红外 OTT」与「红外 RB」之间切换，拖动活动周期或以 **6 fps** 回放。点右上角「分享」，选 PNG 或 APNG，再展开「保存选项」确认。导出 APNG 需要多帧。

[![广角双红外实际运行画面，当前为 RB 色阶，回放速度 6 fps](docs/views/zh-plugin.jpg)](docs/views/zh-plugin.jpg)

| 字段 | 怎么填 |
| --- | --- |
| `format`、`version`、`engine` | 本例使用 `"circling.tmod"`、`1`、`"satellite"`，不要加未知字段。 |
| `id` | 3–63 个字符，以小写英文字母开头，其余可用小写字母、数字、点和短横线。`circling.` 前缀保留给官方。 |
| `name`、`nameEn` | 名称非空，每个最多 50 个字符。可省略 `nameEn`，英文界面会回退到 `name`。 |
| `products` | `cloud` 云水、`ir-ott` 红外 OTT、`ir-rbtop` 红外 RB、`convection` 对流。至少一项、不能重复。数组决定按钮顺序；优先显示当前地图图层，不支持时显示第一项。 |
| `fps` | 可选 `1, 2, 4, 6, 8, 12, 15, 24, 30`，只影响初始回放速度，不改变模拟速度。 |
| `extent` | 数字 `0.7–1.6`，标准为 `1`。越大看得越广，越小越靠近风眼。 |

[暖心分析示例](examples/warm-core.tmod)使用 `"engine": "warm-core"`，`products` 只填 `"atms"`、`"amsu"` 中的一种或两种，删掉 `fps` 和 `extent` 两个字段。[2.5D 视角](plugins/official-incline.tmod)使用 `"engine": "incline"`，产品为 `["relief"]`。

单个文件上限 **64 KiB**，含官方插件最多安装 **32 个**。v2 插件更新时保持 ID 不变，增加 `revision` 后重新导入。v1 插件需先移除旧版。「管理插件」中可停用、导出或删除插件。完整规则见 [mods.js](dist/mods.js)。

## 从模拟到云图

每年 365 天，海温和高空风以 1991–2020 年月平均资料为背景，随月份和位置插值。气旋受入流、地形、海洋混合与风切变影响。环流积分步长不超过 5 个模拟分钟，独立 Worker 每半个模拟小时推进云场，显示时在相邻状态之间插值。冬季可对照「降水」中正在下的雪和「积雪与冰盖」中留在地面的雪。

打开卫星图时，模拟暂停。插件读取已记录的观测场，先对齐风暴中心，按时间插值，再应用色阶。手动改「参考风压」只改出图标注，不会改变风暴。气旋消散后，已采集序列最多暂存 10 分钟（现实时间），共享 96 MiB 预算。较早的记录可能只剩少量帧或路径。

模型不接入实时资料同化，也不是三维大气分析。可继续查看[数据来源](dist/data/README.md)、[入流](dist/inflow.js)、[海洋](dist/ocean.js)、[云场存档](dist/cloud-archive.js)和[出图代码](dist/plates.js)。

## 本地运行与构建

解压网页离线包或克隆仓库，安装 Python 3.8+ 后双击 `Start-macOS.command` 或 `Start-Windows.cmd`，也可以在项目根目录执行：

```sh
python3 tools/serve.py --port 8786
```

启动器仅在本机回环地址提供 `dist/` 并自动打开浏览器。运行期间保持终端开启。部署到静态站点时发布 `dist/` 的内容并支持 WebAssembly 的 MIME 类型。仓库已带编译好的 WASM。

- **Mac**：使用 Xcode 工具链执行 `zsh macOS/build.sh --test`，产物在 `macOS/build/Circling.app`。
- **Android**：按[构建说明](android/README.md)配置环境，再执行 `bash android/build.sh`。
- **验证**：在新版 Node.js 中运行 `node --test tests/*.test.mjs`。有 Chrome 和 Playwright 时，启动本地回环，运行 `node tools/readme-captures.mjs` 可重拍本文演示并验证插件出图。

Circling 源码采用 [GNU AGPL v3，仅第 3 版](LICENSE)。[第三方数据](dist/credits.html)和 [Android 依赖](android/notices/)保留各自的许可。
