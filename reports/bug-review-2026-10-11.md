**osu!mania Ladder bug 审查 — 2026-10-11**

代码基线：HEAD 0fee2bd，加审查开始时的工作区改动。确认 7 处可复现问题：3 处 P1（可能覆盖编辑内容或已保存数据），4 处 P2（正常操作失效或统计错误）。初次审查仅交付报告及本地复现材料；随后按用户要求完成下述修复。原始发现和旧复现输出保留为历史证据，文中原始行号对应审查时的源码。

**修复状态 — 2026-10-11**

B01–B07 均已修复，工作区中新增 26 项正式回归测试：16 项真实 React 组件交互/序列化测试与 10 项集合合并测试。

| 编号 | 最终行为 |
| --- | --- |
| B01 | v3 表单草稿保存并同时恢复原始 SHA 和内容快照。v2 草稿可恢复，缺少快照时不能自动三方合并；缺少 SHA 的编辑草稿必须先人工核对。 |
| B02 | 保存完成时读取最新输入，只推进实际写入版本的基准。保存期间继续输入会重新应用到已保存内容上并保持未保存状态；切换编辑对象后，迟到响应不会替换新表单。 |
| B03 | 同 ID 轮次/同槽位的并发新增内容相同才合并一次，内容不同进入人工冲突处理。 |
| B04 | 本地删除遇到服务器无关改动时保留删除；服务器也改了被删除项时显示删除与修改冲突。 |
| B05 | 表单序列化复用 recalcDifficulty，排除标记生效，HB 使用单个加权点；汇总模式的显式数值和整轮清空语义保留。 |
| B06 | RC、TB 和特殊槽位按未占用编号添加，删除中间槽位后不会生成重复名称。 |
| B07 | 只在上传从进行中转为成功完成时收起重传控件，旧 success 不影响再次重传；失败可重试、取消可收起。 |

额外覆盖草稿持久化的相邻边界：保存成功后不重新写回已清除草稿，切换页面再返回能恢复最新输入，旧 v2 新建草稿迁移后也会清理原键。手动“以最新版本为基准继续覆盖”的既有行为保留。

正式回归文件：[admin-editor-regressions.test.mjs](<D:/osumania ladder/scripts/admin-editor-regressions.test.mjs>)、[tournament-merge.test.mjs](<D:/osumania ladder/scripts/tournament-merge.test.mjs>)。React 测试使用真实组件和 Hook，网络、认证响应、存储及无关子面板使用替身。新增 react-test-renderer 19.2.6 仅用于开发测试，与当前 React 版本一致。

| 修复后检查 | 结果 |
| --- | --- |
| 全量测试（并发数 2） | 897/897 通过，0 失败、0 跳过 |
| 定向组件与合并测试 | 44/44 通过 |
| 前端、Functions、feedback Worker、charts Worker 类型检查 | 全部通过 |
| ESLint 全项目 | 0 错误、5 个既有警告；最终草稿清理补丁及测试的定向 lint 为 0 错误、0 警告 |
| 生产构建 | 成功编译与静态导出 |
| git diff --check | 通过 |

测试和构建均在本地完成，未部署、未提交远端，也未写入真实 GitHub/R2/Drive/反馈服务。以下“验证与证据边界”记录的是修复前审查结果，output 下的旧脚本断言的是历史故障行为；修复后的正确行为以 scripts 下的正式回归测试为准。

| 编号 | 优先级 | 问题 | 主要位置 |
| --- | --- | --- | --- |
| B01 | P1 | 恢复旧草稿后，自动合并可能覆盖他人已保存的修改 | [TournamentForm.tsx:116](<D:/osumania ladder/src/components/admin/TournamentForm.tsx:116>) |
| B02 | P1 | 保存期间继续输入，响应返回后表单回退到旧提交 | [admin/page.tsx:409](<D:/osumania ladder/src/app/admin/page.tsx:409>) |
| B03 | P1 | 两人新增同名轮次或槽位，自动合并直接选本地内容 | [tournamentMerge.ts:280](<D:/osumania ladder/src/lib/tournamentMerge.ts:280>) |
| B04 | P2 | 自动合并把本地删除的轮次或槽位重新添加 | [tournamentMerge.ts:269](<D:/osumania ladder/src/lib/tournamentMerge.ts:269>) |
| B05 | P2 | 表单导出重新计算难度，忽略排除标记且改变 HB 口径 | [TournamentForm.tsx:296](<D:/osumania ladder/src/components/admin/TournamentForm.tsx:296>) |
| B06 | P2 | 删除中间槽位后再添加，生成重复编号导致保存失败 | [RoundEditor.tsx:83](<D:/osumania ladder/src/components/admin/RoundEditor.tsx:83>) |
| B07 | P2 | 上传成功后再次点击“重传”，无法展开上传控件 | [MapUploader.tsx:1781](<D:/osumania ladder/src/components/admin/MapUploader.tsx:1781>) |

**B01 — 恢复旧草稿后，合并基准与 SHA 不属于同一版本**

触发步骤：A 打开比赛，保存了难度为 10 的本地草稿，只修改曲名并离开；B 把同一谱面的难度改为 12 并保存；A 重新打开比赛、同意恢复草稿，再提交。

实测：先携带旧 sha-1 提交并收到 409，随后自动携带 sha-2 重试成功；服务器难度从 12 变回 10，曲名变为 A 的草稿曲名，没有字段冲突提示。

原因：打开比赛时，父组件在 [admin/page.tsx:761](<D:/osumania ladder/src/app/admin/page.tsx:761>) 把最新服务器内容设为 editingBaseline；恢复草稿时只通过 onBaseShaChange 更新旧 SHA，未恢复与它匹配的原始 baseline。收到 409 后，planConflictRecovery 把最新内容同时作为 base 和 theirs，于是把草稿里过期的字段误判成用户明确修改过的内容。

修复方向：草稿同时保存并恢复原始内容快照和 SHA。旧草稿缺少可信快照时，禁止自动三方合并，改为人工比较。不能只恢复 SHA 后保留最新 baseline。

**B02 — 保存完成的闭包判断读不到新输入**

触发步骤：正常保存一次；继续修改并第二次保存；让第二次 PUT 暂时等待，此时继续在表单输入新曲名，再让请求返回。

实测：等待期间表单曲名是 typed-while-saving；响应返回后变成 submitted-second，服务器也只有 submitted-second。即后来输入的内容从当前表单消失。测试中 localStorage 仍保留了部分后续输入，因此不声称所有恢复副本都被永久删除。

原因：submitted 与后面 JSON.stringify(tournament) 使用同一次渲染的闭包，unchanged 判断没有读到最新 React 状态。它仍进入“没有新输入”的分支，调用 setEditInitialData(written)、增加 saveSignal 并清除 dirty。单次提交期间外层 fieldset 也没有用 submitting 禁止编辑。

修复方向：用同步维护的最新值或编辑版本计数判断提交后有无新输入，并同时核对当前编辑对象；有新输入时只更新已提交版本的基准，保留表单。若产品选择提交期间禁止编辑，则必须锁住表单及切换编辑目标的入口。

**B03 — 同名新增项被无条件视为本地独有**

触发步骤：A/B 从同一版本分别新增相同 round.id 的轮次，或在同一轮新增相同 slot 的谱面，填写不同内容。B 先保存，A 随后触发自动合并。

实测：真实 planConflictRecovery 对上述两种输入都返回 action: retry；合并结果仅保留 mine，followed 为空，theirs 的内容被丢弃。父组件会拿该结果和最新 SHA 自动重试写入。

原因：mergeRounds/mergeMaps 已找到同名服务器项并标为 claimed，但 [mergeRound:280](<D:/osumania ladder/src/lib/tournamentMerge.ts:280>) 和 [mergeMap:384](<D:/osumania ladder/src/lib/tournamentMerge.ts:384>) 在没有 base 时直接返回本地副本，没有检查两边是否同时新增且不同。页面新增轮次和槽位使用确定性顺序编号，两人同时添加时很容易取得相同标识。

修复方向：base 缺失但 mine/theirs 都存在时，内容完全相同才可合并；不同则记录新增冲突并停止自动重试。

**B04 — 合并未区分“服务器新增”与“本地删除”**

触发步骤：A 删除原来存在的轮次或槽位；B 只修改比赛名称等无关字段并先保存；A 的保存遇到 409 后自动合并。

实测：原来有 2 个轮次或槽位，A 删除其中 1 个、保留另 1 个；合并结果数量又变成 2。被删除条目被描述成“服务器新增的轮次/谱面”，且继续返回 action: retry。

原因：服务器侧所有未被本地匹配的条目都会被追加，未检查它是否存在于 base。问题同时位于 [轮次合并:269](<D:/osumania ladder/src/lib/tournamentMerge.ts:269>) 和 [槽位合并:374](<D:/osumania ladder/src/lib/tournamentMerge.ts:374>)。

修复方向：base 中没有才属于服务器新增；base 中有且服务器未修改时保留本地删除；服务器也修改了该条目时报告“删除与修改冲突”。

**B05 — 表单序列化覆盖了统一难度计算的结果**

触发步骤：使用“逐图难度”模式，保留一张难度 10 的普通图，并把另一张难度 25 的图勾选“不参与难度统计”；读取表单提交的 tournament。

实测：统一 recalcDifficulty 的结果为 min/max/average = 10/10/10；TournamentForm 导出却为 10/25/17.5，排除标记本身仍为 true。此外，一张 HB 图的 RF=10、LN=16 时，统一函数得到 14/14/14，表单导出为 10/16/13。

原因：roundWithMetaToOutput 另写了一套 nonTbDiffs 计算，既未调用 countableMaps，又把 HB 的两个难度当作两个独立样本。在逐图模式下，这个结果覆盖 RoundEditor 已用 recalcDifficulty 算好的 round.difficulty；汇总模式中 min/max 的回退也使用同一错误列表。详情弹窗直接展示存储的 min/max，因此会显示被排除谱面的极值。

修复方向：逐图模式直接复用 [roundDifficulty.ts](<D:/osumania ladder/src/lib/roundDifficulty.ts:29>) 的统一算法；汇总模式的回退也保持排除规则和 HB 单点计算口径，保留用户显式填写汇总值的语义。

**B06 — 用数量生成编号会撞到未删除的槽位**

触发步骤：原轮次有 RC1、RC2、RC3，删除 RC2，然后点击 +RC。

实测：真实 RoundEditor 的输出为 RC1、RC3、RC3；真实 validateTournament 拒绝它，错误为 rounds[0].maps[2].slot 与本轮其它谱面重复: RC3，正常添加操作最终使整份比赛无法保存。

原因：existingCount + 1 计算的是同前缀槽位数量，并不代表未占用编号。

修复方向：收集已用 slot，按当前命名规则选择未占用编号。相同处理需覆盖普通分类、TB 和特殊槽位。

**B07 — 旧 success 状态立即取消新的重传操作**

触发步骤：当前页面上传一张图成功，随后点击该槽位的 ⟳。

实测：相同 MapUploadCell 在无 success 状态时点击可出现文件输入；传入 uploadStatus: success 后再点击，文件输入数量始终为 0。

原因：点击设置 reuploading=true，但之前的 uploadStatus 仍为 success，isUploading=false，于是渲染期立刻又 setReuploading(false)。这个条件无法区分“刚完成重传”和“刚打开下一次重传”。

修复方向：按上传任务或 uploading 从 true 到 false 的成功完成事件收起控件，或在开始新的重传流程时清除旧成功标志。不能用残留 success 无条件关闭新操作。

**验证与证据边界**

| 检查 | 本次结果 |
| --- | --- |
| node --test --test-concurrency=2 --experimental-strip-types scripts/*.test.mjs | 871/871 通过，0 失败、0 跳过 |
| 前端 TypeScript（关闭增量写入） | 通过 |
| functions/tsconfig.json | 通过 |
| workers/feedback 与 workers/charts 类型检查 | 均通过 |
| ESLint | 0 错误、5 警告 |
| React 定向复现 | 使用真实 AdminPage、TournamentForm、useAdminDrafts、RoundEditor、MapUploadCell；非目标子面板替身；网络与浏览器存储为内存替身 |
| 纯逻辑复现 | 直接导入真实 planConflictRecovery、validateTournament、recalcDifficulty |

[React 实测输出](<D:/osumania ladder/output/bug-review-2026-10-11/react-evidence.json>)、[合并与校验实测输出](<D:/osumania ladder/output/bug-review-2026-10-11/logic-evidence.json>)、[复现使用说明](<D:/osumania ladder/output/bug-review-2026-10-11/README.md>) 已保留。

所有复现均在本地完成，没有对真实 GitHub、R2、Drive 或反馈服务执行写入。没有进行线上浏览器联调或生产构建。检查重点包括编辑保存、自动合并、上传、难度计算，以及现有下载页和反馈代码；不能据此断言未覆盖的路径不存在问题。历史报告中的删除/上传并发窗口和权限名单并发等已知风险没有在这里重复计入“新确认的 7 项”。

现有测试通过的原因是相关测试多覆盖纯函数或后端端点，没有覆盖本次的组件交互和上述集合合并情形。建议优先修复 B01–B03，并将本地复现改成断言正确行为的正式回归测试。

