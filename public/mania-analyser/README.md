# 难度估计运行时

图池编辑器使用 `3.0.3/` 对谱面运行难度估算，在同源模块 Worker 中执行。

- v3.0.3 来自 `ManiaMapAnalyser-by-Leo_Black-v3.0.3.zip`，SHA-256 为 `856c131f94196d4b2ab568898fcecd18d942f1834a69022c11c1f2d6111ed833`。

> 历史版本 `2.0.0/`、`2026-11-13/` 与 `3.0.0/` 已从工作区移除；如需追溯可在 Git 历史中查看。

## 默认算法

沿用压缩包 `config.js` 中的默认设置。网站使用 Mixed，开启 SunnyWindow，Companella 使用 MinaCalc 0.74.0。Mixed 可根据 4K 谱面融合 XDC1 或 Companella，7K 使用 Polaris 校准。SunnyWindow 按上游规则替换 LN 标签，随后需要 Companella 的分支完成模型预测。

v3.0.3 的 `estimate.js` 按上游 `js/pipeline/runAnalysisPipeline.js` 和 `js/app/core/analysis.js` 组合估计步骤。4K 谱面首尾判定物件相距超过 300 秒时，先用默认 MinaCalc 0.72.3 计算时长修正所需的技能数据。网页通过同源模块 Worker 执行估计，模型和 WASM 按需加载并在同一 Worker 内复用。

运行时以原生 ESM 提供，通过 `import.meta.url` 从 `3.0.3/` 目录加载模型和 WASM。

## 网站适配

- `worker.js` 只传回难度结果，不把算法调试数组复制到页面。
- 模型下载、计算失败时向网页报告估计失败，保留用户已填写的值；下次重试重新创建 Worker。原版 overlay 在模型失败时会继续显示前面的部分结果，网站采用明确失败，避免将部分结果当成完整估计。
- `estimator/companellaEstimator.js`、`ett/calc.js` 增加失败后清除初始化 Promise，允许重试。
- 模型、WASM 及模块都由网站自身提供。模型文件约 0.3MB，ONNX WASM 约 12.4MB；它们按需请求。
- 本目录只包含计算和配置文件。Node 测试通过 `onnxruntime-common` 运行上游 Node 版 ONNX 入口，网页使用独立的浏览器运行时。

作者原 MIT 许可保留在版本目录的 `LICENSE` 中。ONNX Runtime 1.24.3 的许可和第三方声明保留在 `estimator/companella/ort/` 中。

## 验证

`node --test --experimental-strip-types scripts/maniaAnalyser.test.mjs scripts/rawBeatmap.test.mjs` 覆盖 RC、HB、LN、7K Polaris、失败重试、下载队列、上传版本变化和 R2 优先读取。
