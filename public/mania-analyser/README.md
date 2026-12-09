# 难度估计运行时

图池编辑器对同一份谱面运行`2.0.0/`和`3.0.3/`，可分别应用两版结果。两套算法各有独立的模块Worker。

- v2.0.0来自`ManiaMapAnalyser.by.Leo_Black (3).zip`，SHA-256为`790da04dd0b85dc0d67ff212560ca2ddca34c41a8c820fc94f70ef7297e75322`。
- v3.0.3来自`ManiaMapAnalyser-by-Leo_Black-v3.0.3.zip`，SHA-256为`856c131f94196d4b2ab568898fcecd18d942f1834a69022c11c1f2d6111ed833`。

## 默认算法

沿用压缩包`config.js`中的默认设置。网站使用Mixed，开启SunnyWindow，Companella使用MinaCalc 0.74.0。Mixed可根据4K谱面融合XDC1或Companella，7K使用Polaris校准。SunnyWindow按上游规则替换LN标签，随后需要Companella的分支完成模型预测。

v3.0.3的`estimate.js`按上游`js/pipeline/runAnalysisPipeline.js`和`js/app/core/analysis.js`组合估计步骤。4K谱面首尾判定物件相距超过300秒时，先用默认MinaCalc 0.72.3计算时长修正所需的技能数据。网页通过同源模块Worker执行估计，模型和WASM按需加载并在同一Worker内复用。

运行时以原生ESM提供，通过`import.meta.url`从对应的版本目录加载模型和WASM。

## 网站适配

- `worker.js`只传回难度结果，不把算法调试数组复制到页面。
- 模型下载、计算失败时向网页报告估计失败，保留用户已填写的值；下次重试重新创建Worker。原版overlay在模型失败时会继续显示前面的部分结果，网站采用明确失败，避免将部分结果当成完整估计。
- `estimator/companellaEstimator.js`、`ett/calc.js`增加失败后清除初始化Promise，允许重试。
- 模型、WASM及模块都由网站自身提供。模型文件约0.3MB，ONNX WASM约12.4MB；它们按需请求。
- 本目录只包含计算和配置文件。Node测试通过`onnxruntime-common`运行上游Node版ONNX入口，网页使用独立的浏览器运行时。

作者原MIT许可保留在版本目录的`LICENSE`中。ONNX Runtime 1.24.3的许可和第三方声明保留在`estimator/companella/ort/`中。

## 验证

`node --test --experimental-strip-types scripts/maniaAnalyser.test.mjs scripts/rawBeatmap.test.mjs`覆盖RC、HB、LN、7K Polaris、失败重试、下载队列、上传版本变化和R2优先读取。
