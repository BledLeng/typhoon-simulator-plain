# Circling · .tmod

在地球页点「添加插件」，可同时选择多份文件。插件仅随当前设备保存；在管理页可暂停、导出、删除。四个官方插件均不预装。移除最后一个观测插件后，气旋信息不再显示观测按钮；已有路径和历史云图保留。

Choose **Add plugin** on the globe. All four plugins are optional, local to this installation and can be disabled, exported or removed. Removing the last viewer hides the observation button without deleting historical data.

- [快速生成卫星云图 / Satellite Studio](plugins/official-satellite.tmod)
- [暖心分析 / Warm core](plugins/official-warm-core.tmod)
- [预测分析 / Forecast](plugins/official-forecast.tmod)
- [2.5D 视角 / 2.5D view](plugins/official-incline.tmod) — `engine: "incline"`, `products: ["relief"]` (v1)

Download the raw file (not the HTML preview). 本地开发者可以把示例另存为 UTF-8 JSON 文件，扩展名为 `.tmod`，修改 ID 和名称，再从开始页导入。A manifest must contain `format: "circling.tmod"`, `version`, `engine`, `name` and `id` (3–63 lowercase letters, digits, periods or hyphens; first character a letter). `nameEn` is optional. `circling.` is reserved. Limit 64 KiB per file, 32 installed. Scripts, arbitrary HTML, external requests and file access are not supported.

## v2 · 仪表盘 / dashboard

[可直接导入的示例 / Working example](examples/intensity-lab.tmod). 选中气旋 → 气旋观测 → 插件名，拖动时间轴；可导出 CSV。A dashboard follows the current or saved storm's recorded track. Each of 1–16 metrics has a unique lowercase `key`, a `label` and a `formula`. Optional: `labelEn`, `unit`, `color` (#RRGGBB), `chart` (boolean), `decimals` (0–4). Earlier metrics can be referenced later. Up to 10 optional alerts with `when`, `text`, optional `textEn` and `color`.

- Fields: `wind` (kt), `pressure` (hPa), `lon`, `lat`, `hour` (simulation hours), `age` (hours since first available fix), `distance` (km), `speed` (km/h), `heading` (degrees), `change6`, `change24` (wind change in kt).
- 公式 / formulas: numbers, field strings or arrays. Example: `["*", "wind", 1.852]`. Binary operators: +, − (ASCII -), *, /, min, max, >, >=, <, <=, ==. Unary: abs, sqrt, round. Ternary: `["if", test, yes, no]`, `["clamp", value, low, high]`. Max depth 9, 480 nodes total. Missing values and invalid math display —; no extrapolation before the first sample.
- Optional v2 metadata: `description`, `descriptionEn`, `author`, positive integer `revision` (default 1). 升级时保持 ID，提高 revision 后再次导入。导入同版本不会覆盖。

## v2 · 地图 / overlay

[地图示例 / Working example](examples/pacific-watch.tmod). Each of 1–200 `features` contains `type` (point, line or polygon), `color` (#RRGGBB) and `points` as [longitude, latitude] pairs. Optional `label`, `labelEn`, `width` (0.5–8 px), `opacity` (0.05–1). 经纬度范围 ±180°、±85°，单要素最多 1200 点，合计 2400。Lines take the short way across the date line. The normal map information switch also hides overlays.

## v1 · 原有格式 / Legacy presets

[Satellite](examples/wide-ir.tmod): cloud, ir-ott, ir-rbtop, convection. `fps`: 1/2/4/6/8/12/15/24/30. `extent`: 0.7–1.6. [Warm core](examples/warm-core.tmod): amsu, atms. Forecast: track, members, passage. 每种产品使用原来的 products 数组。除 satellite 外，不使用 fps 和 extent。
