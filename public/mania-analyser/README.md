# 难度估计运行时

图池编辑器使用 `3.0.3/` 对谱面运行难度估算，在同源模块 Worker 中执行。

- v3.0.3 来自 `ManiaMapAnalyser-by-Leo_Black-v3.0.3.zip`，SHA-256 为 `856c131f94196d4b2ab568898fcecd18d942f1834a69022c11c1f2d6111ed833`。

> 历史版本 `2.0.0/`、`2026-11-13/` 与 `3.0.0/` 已从工作区移除；如需追溯可在 Git 历史中查看。

## 默认算法

`runDefaultEstimatorFromText`沿用压缩包`config.js`中的默认设置，开启SunnyWindow，Companella使用MinaCalc 0.74.0。Mixed可根据4K谱面融合XDC1或Companella，7K使用Polaris校准。网站入口`runWebsiteEstimate`单独计算Sunny、SW和SWR，调用Mixed时关闭SunnyWindow替换。返回的`numericDifficulty`始终用于RC，`estDiff`含LN时其右半段采用Sunny。

v3.0.3 的 `estimate.js` 按上游 `js/pipeline/runAnalysisPipeline.js` 和 `js/app/core/analysis.js` 组合估计步骤。4K 谱面首尾判定物件相距超过 300 秒时，先用默认 MinaCalc 0.72.3 计算时长修正所需的技能数据。网页通过同源模块 Worker 执行估计，模型和 WASM 按需加载并在同一 Worker 内复用。

运行时以原生 ESM 提供，通过 `import.meta.url` 从 `3.0.3/` 目录加载模型和 WASM。

## 4K长键高段标定

网站在`estimator/websiteLnScale.js`中将三路星数分别换算为段位。低于各自Yume星数时按原表查标签，从Yume开始分段线性插值，输出如`LN 15.50`，后台直接解析并应用两位小数。

15～17只用原速整段Yume（15.00）和Lnlism版Yeehee（17.00）作线性插值。xfpsb 6th、Final、Hypersovae和Snow两版Yokaze只作对照。原17 high上界9.589★衔接17.50。更高段暂按Kanji和Ketsuron整段分别定19和20，越过最后一个标杆返回`> LN 20`，保留人工录入。全局扩展表开关保持关闭。

核对新标杆时，用原速整段的`.osu`文本调用`runWebsiteEstimate`，依次读取`ln.sunny.star`、`ln.sunnyWindow.star`和`ln.mixedBlocks.star`，按六位小数记录。调整各列时保持星数递增。CET 4K 2026 GF的LN1～3和xfpsb Final作为近似同难度的跨键型对照。部分赛池定数含人工加分，历史录入值只用于观察改动范围。

## SWR按放节奏试验

仅4K的`mixedBlocks`分支调用`rework/swrRhythm.js`。SWR保留混合段中的短键，在原星数汇总后扫描已选物件。返回的`ln.mixedBlocks.star`和段位标签都使用修正后的星数。Sunny、SW及RC沿用各自的计算。

- 将5毫秒内的按放合并为一行，分别统计全局键头和左右手各自动作的间隔变化。单独松开一根长键时，若同手另一指在相邻动作中与它相距不超过110毫秒，计一次错开放手。节奏变化与错开放手同时突出时，最多增加0.20★。
- 连续快速等间隔的键头中，若长键结束时另一列起新长键，计作换面。规则换面超过长键的60%且单手节奏稳定时，最多降低0.10★。单纯的同列连叠和盾键不计作换面。
- 全谱和选中段落的长键占比都超过55%、保留长键超过64根时才启用，随占比和样本量逐渐加权。上调从8.20★开始，下调从8.36★开始。两项在8.90★以上逐渐减弱，到Yeehee归零。所有阈值都是试验值。

## 网站适配

- `worker.js` 只传回难度结果，不把算法调试数组复制到页面。
- 模型下载、计算失败时向网页报告估计失败，保留用户已填写的值；下次重试重新创建 Worker。原版 overlay 在模型失败时会继续显示前面的部分结果，网站采用明确失败，避免将部分结果当成完整估计。
- `estimator/companellaEstimator.js`、`ett/calc.js` 增加失败后清除初始化 Promise，允许重试。
- 模型、WASM 及模块都由网站自身提供。模型文件约 0.3MB，ONNX WASM 约 12.4MB；它们按需请求。
- 本目录只包含计算和配置文件。Node 测试通过 `onnxruntime-common` 运行上游 Node 版 ONNX 入口，网页使用独立的浏览器运行时。

作者原 MIT 许可保留在版本目录的 `LICENSE` 中。ONNX Runtime 1.24.3 的许可和第三方声明保留在 `estimator/companella/ort/` 中。

## 验证

`node --test --experimental-strip-types scripts/maniaAnalyser.test.mjs scripts/estimator-scale.test.mjs scripts/rawBeatmap.test.mjs`覆盖RC、HB、LN高段标定与越界、7K Polaris、失败重试、下载队列、上传版本变化和R2优先读取。
