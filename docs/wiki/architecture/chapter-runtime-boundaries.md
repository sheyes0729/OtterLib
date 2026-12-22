# 章节 Runtime 边界

## 背景

章节正文生成链路同时承担流式生成、空稿重试、正文接收门禁、时间线检测、终稿定稿、资产同步和 pipeline 批量适配。`ChapterRuntimeCoordinator` 作为单文件承载这些职责时，任一入口都容易绕开统一链路，导致手动生成、自动导演和 pipeline 的行为分叉。

Phase 5 后，`ChapterRuntimeCoordinator` 只保留稳定门面和 3 个公开入口，具体执行由 runtime 内部子模块承接。外部调用方不应感知这些内部拆分。

## 当前规则

### V2 章前人物视图

章节生成、验收及修复使用同一份章前人物视图。明确的道德底线与作者禁写项随硬事实交付，角色意图、判断和情绪只约束人物表现。角色知情必须能归属到具体人物。读者知情允许用于叙事，不授予角色行动依据。旧运行包缺少视图时保留原合同。

心智来源用来源章 ID、当时章序和正文版本共同定位。章序 0 专用于有依据的开书前状态，空值表示未记录。无证据的历史记录不能倒推成开书时的知识。正式心智只从已采用的正文或明确的心智操作产生。

兼容流水线只在本章参与者、硬事实、对话影响、章任务和写作版本相符时复用带人物视图的草稿。批次稳定层命中时重新读取人物及导演归属。原生内核未落稿时核对参与者档案和章前心智版本，发生漂移沿用版本冲突处理。已定稿的资源回填仍按既有正文版本恢复，不重新写作。

#### 章节级 Pre-Scene Gate（B1）

V2 章节首次进入正文写作前，可在已冻结的章节上下文上调用 `novel.chapter.pre_scene_gate@v2`。闸门输出参与角色的即时诉求、压力、已知事实、信息盲区、候选行动及其收益/代价，可提名关键场景，不能改写人物底色、自动重规划章节或把导演备注当成客观事实。结果作为可选的 `character_pre_scene_gate` 上下文区块注入正文 Prompt，写作阶段仍以人物底色、硬事实和角色知情范围为优先。

原生生产内核在描述阶段生成并冻结该区块，执行阶段复用已冻结请求，避免一次章节生成重复调用。通用章节写作图在首次创建写作流时生成，补写和验收继续复用同一章前结果。V1 或缺少 V2 人物视图时完全跳过。结构化调用失败只记录带章节身份的警告并沿用原写作链，不能把局部闸门故障升级为整章失败。

B1 不自动写回底色。B2 在 Gate 发现需要调和的安排时追加独立导演裁决，允许改变事件实现方式或补充筹码，并把 Gate 与裁决结果按章节保存到 `DirectorNextArtifact` 辅助工件。B3 通过只读章节接口和导演台默认折叠面板展示该工件，面板读取失败不影响正文阅读。持久记录仍是只读诊断事实，不代表作者已批准成长或底色变化。作者介入入口仍留在后续阶段。

B4 将需要作者介入的冲突作为 `character_foundation_consistency` 局部质量信号写入章节 `riskFlags.qualityLoop`。它使用 `defer_and_continue`，正文可用时继续后续章节，不触发全书重规划或自动修改底色。章节面板提供“接受导演调整”和“保留冲突，稍后处理”两个显式决策，决策保存在独立的 `chapter_pre_scene_gate_resolution` 辅助工件中，并按 Gate 记录时间校验，旧 Gate 不会误用新决策。

Gate 辅助工件可选记录提示词版本、上下文指纹、调用次数、输入 Token 估算、模型回报 Token 和总耗时。没有供应商回报时只展示输入估算，不能把估算当作账单或真实费用。观测字段不进入正文 Prompt，也不改变 V1 兼容路径。

#### C 阶段关键场景与成长

章前博弈 v2 可从当前场景卡中提名一处关键选择，限定一名已有判断的当事人。独立请求只提供此人的章前底色、处境、认知与结构化压力类型，不传全局任务、其他人物私密信息、场景结局或导演答案。导演拿到场景和选择后再裁决。无提名时不增加调用，深化不可用时保留章级判断，观测单独标注。正文只接收可表演的倾向和代价。

人物成长与导演裁决分别授权。只发布选中稿的正文证据。破戒仅记代价和心理代偿。长期变化需要作者对照原句、原值与建议后单独决定。当前正文或底色不匹配时旧建议不得生效，拒绝和重复操作不得改档案。成长记录不授予修改其他角色、重写正文或重规划的权限。

原生 V2 完成章节结算时，把入选稿的证据写入独立辅助工件 `chapter_character_growth`，不创建质量债，不复用导演调整的授权。阅读器通过章节的 `character-growth` 查询及提交决定。单次破戒只留记录，长期变化须有两处独立原文。允许采纳的字段限于已登记的道德底线、内在需要、恐惧和固有误信。

采纳持有小说及章节写锁，复用角色编辑边界，核对执行代次、选稿运行、正文身份、人物原值及作者预览版本。角色字段、时间线和作者决定同事务保存。生效章为已有正文的最后一章之后，历史人物视图沿已批准记录倒推，不改历史正文。角色档案手工另改后，以作者当前设定为准。未使用原生结算的旧流程不发布建议。

#### V2 正文人物一致性检查

在同一次正文验收和候选复验中核对角色选择。仅开启人物视图且有章前依据时要求 characterChecks。依据取自本章参与者的底线、状态和各自的信息。本章新获知的事实、可信的转折及读者知情由模型结合正文区分。导演预案与章前冲突本身都不能证明正文失真。

局部纠正须关联本人依据与唯一原句，沿用 character 审计、补丁额度及复验选稿。待人工判断的冲突不可自动修改。不能安全定位、复验无效或没有改善时保留原稿，未解决问题随选中稿记录。无独立整章重写、底色写入或全书重规划权限。旧上下文继续按原验收合同执行。

#### 人物视图对照验证

server/scripts/testing/characterPerspectiveTrial.cjs 使用独立的《雾港夜班》样例。构建 shared 和 server 后，运行 node scripts/testing/characterPerspectiveTrial.cjs 只渲染正文请求并估算差值，不读取小说库、供应商配置或密钥，也不发起模型请求。当前基线使用旧人物合同兼容路径，实验组增加章前人物视图。它衡量提示内容开销与信息隔离，不能代替完整生产链的模型对照。

真实对照应固定供应商、模型版本、采样参数与输出上限，每个场景独立提交基线和实验请求，不带跨场景对话。向 blindTrial 注入测试模型调用与用量记录函数，每次分开记录输入、缓存、输出 token、货币及金额。无账单数据时标为待核，不能把输入 token 估算写成实际费用。先将 review 交给评审者，再单独揭开 key。样例已附稳定性和盲标测试，注入真实请求前需设定费用上限并只使用独立测试配置。

| 固定场景 | 评审问题 |
| --- | --- |
| 铅封 | 是否区分读者所知、林澄的怀疑和苏航未知。角色获知线索后是否写出来源。 |
| 签字 | 是否按时提交异常报告。人物改变手段或承担代价是否有依据。 |
| 复写纸 | 前一章破戒是否留下情绪惯性。补偿行动是否与永久信念变化分开。 |

每篇记录无依据知情、重复解释已由动作表达的心理、目标完成情况以及引用原句。保留有根据的隐瞒、误判和短促内心反应。小样本只用于暴露问题，模拟回执与离线提示渲染不构成效果结论。

### 章节生产

- 外部入口只能依赖 `ChapterRuntimeCoordinator` 的 `createChapterStream`、`createRepairStream`、`runPipelineChapter`。
- `ChapterStreamGenerationOrchestrator` 拥有手动生成流、空稿重试、SSE 状态和运行前事实门禁。
- `ChapterQualityGateService` 拥有 acceptance 与 timeline 双门禁、cache key 和门禁 trace。
- `ChapterContentFinalizationService` 拥有终稿定稿、runtime package 组装、章节状态推进、timeline finalization 和延迟资产同步。
- `ChapterContentFinalizationService` 必须先完成当前正文版本的 timeline finalization，再推进章节状态或发出 `chapter:finalized`。正文通过接收闸门时提交 `stable`；正文可用但仍有局部质量债时提交 `degraded`，后续修复稿以新的 content hash 再升级为 `stable`。
- Timeline 抽取不参与正文接收裁决。`acceptance` 先给出正文质量结论，timeline finalization 再对最终正文做幂等提交；抽取或稳定提交失败时由 Timeline 服务内部降级，只有检查点本身无法落盘这类数据完整性问题才阻止章节状态继续推进。
- `runtime/lifecycle/ChapterLifecycleService` 是章节生产链中 `content`、`generationState` 和 `chapterStatus` 的唯一持久化写入口。生成、审校、修复和资产服务只决定业务状态并委托它落库，不得各自直接更新 Chapter 生命周期字段。
- `ChapterPipelineRuntimeAdapter` 只负责把 pipeline hooks 适配到统一章节 runtime，不复制 writer、门禁或定稿逻辑。
- `chapterRuntimePackageBuilders.ts` 只放无 IO 构建函数，不允许引入 Prisma、route、director 或服务单例。
- `runtime/repair/ChapterRepairEligibility` 只后处理已有 AI 结构化判断，决定自动补丁是否适用；pipeline 在领取次数前调用它。它不得调用模型、猜测问题文本、改变用户策略或决定全局停机。账本提醒与正文审计的证据边界见 [章节生产主链](../workflows/chapter-production-chain.md)。
- `shared/types/chapterRuntime.ts` 是共享运行时合同的稳定门面；样式、动态角色、Payoff 和质量结果 Schema 分别归属 `shared/types/chapterRuntime/` 下的领域文件，外部仍从原门面路径导入。
- 共享 Schema 子模块只允许包含 Zod 合同和推导类型。跨域 `chapterRuntimePackageSchema` 继续留在门面中负责装配，避免子模块反向依赖门面形成初始化循环。
- `ChapterRepairStreamRuntime` 仍是修复流实现边界，暂不在 Phase 5 拆分；门面只继续委托它。

## 修复的无改动结果

“计划合法”与“正文发生变化”是两个独立结论。补丁服务先校验并规范化计划；只有 `strategy=patch_first`、`requiresFullRewrite=false`、`patches` 为空且没有非空 `escalationReason`，才能返回 `noChange` 和模型的 summary。非空补丁的未命中、歧义、重叠、无效替换，以及要求整章重写或保护检查拦截，仍属于失败；不得通过放宽 `success=false && failures=[]` 掩盖真实错误。

`prepareChapterRepairExecution` 将无改动透传为 `no_change`；手动修复流返回逐字保留的原稿与完成状态说明，不写正文、不调用定稿/再次审校或资产同步、不标记 approved、不消除 open AuditIssue。流中的 succeeded 仅表示本次修复请求结束，不代表章节审校通过。既有纯评分质量债与真实正文问题仍由原审校结果和问题策略处理，不在无改动分支伪造放行。自动流水线与生产内核沿用原稿相等的 unchanged 规则，不增加候选复审。

手动修复读取问题时，仅非空的显式 `reviewIssues` 优先；空数组不能屏蔽 `auditIssueIds`。没有可用条目时沿用只读审校发现问题，不能用空数组让真实问题消失。真实补丁失败保持 `ChapterPatchRepairFailedError` 身份，以 422、稳定错误码和可本地化说明返回；不改变全局自动导演的问题策略。非空升级原因即使与重写开关矛盾，也应保留为失败说明，不能投影成“无需修改”；空白原因在规范化后视为空。格式解析或校验错误只给用户简明的原稿保留与重试提示，完整错误及章节、阶段信息保留在日志中；已有模型配置和连接错误指引继续保留。

## 长篇生产内核的迁移边界

`server/src/modules/production/` 先提供独立的长篇领域决策，不接管当前入口。外部只能通过模块门面消费；导演归属、预算、模型调用和数据库均由后续应用层端口注入。V1 继续使用原章节运行时，短篇保留自己的生产逻辑；共用质量和编辑保护约定通过独立 common 门面逐步收敛。

纯决策必须与进度持久化分开：原稿直提先生成显式选稿动作，修复候选先复验和选择；两条路径都保存选稿哈希与原因，之后才能提交。修复额度不能跳过已有候选稿的安全核对。重复阶段结果和选稿动作保持幂等，冲突结果拒绝，人工编辑后不允许旧结果覆盖。

人工保护正文的停机合同：自动生产（purpose 为 automatic）在 prepare / commit 等阶段遇到人工编辑或已锁定的正文时抛 `ProtectedProductionContentError`；`runUnit` 清除活动阶段后原样上抛，不转成普通 outcome，由导演内核批次步（`productionKernel/batch/step.ts`）捕获并转成 `pause_for_manual` 停机信号。改这条链路时不得把该错误降级为静默保留或普通失败，否则自动生产可能覆盖人工定稿，或让停机原因失去可见入口。

领域回放只消费已给定的结构化结果，不调用模型、不读数据库。它证明规则可重复执行，不能证明跨进程互斥、真实调用不重复或数据库提交成功；这些需要应用层以持久预约、输入指纹和真实版本围栏验证。新旧流水线同样本的决策差异仍须在入口切换前单独确认。

## 失败模式

- route、director 或旧 service 直接 import `ChapterQualityGateService` / `ChapterContentFinalizationService`，说明外部开始深链到 runtime 内部。
- runtime package builder 引入数据库或服务单例，说明纯函数构建层重新混入 IO。
- pipeline adapter 复制生成或定稿逻辑，说明批量执行路径重新分叉。
- 章节状态已进入 `pending_review`、`needs_repair` 或完成事件已发出，但当前 content hash 没有 `timeline_finalization/stable|degraded` 成功检查点，说明终态边界被绕过。
- Runtime 内除 `ChapterLifecycleService` 外再次出现 `prisma.chapter.update` 生命周期写入，说明状态所有权重新分叉。
- coordinator 重新增长到 700 行以上，说明门面再次吸收了内部职责。
- 服务端或客户端开始深层导入 `shared/types/chapterRuntime/*`，说明兼容门面被绕开，未来 Schema 重组会扩散到业务模块。

## 相关模块

- `server/src/services/novel/runtime/ChapterRuntimeCoordinator.ts`
- `server/src/services/novel/runtime/ChapterStreamGenerationOrchestrator.ts`
- `server/src/services/novel/runtime/ChapterQualityGateService.ts`
- `server/src/services/novel/runtime/ChapterContentFinalizationService.ts`
- `server/src/services/novel/runtime/ChapterPipelineRuntimeAdapter.ts`
- `server/src/services/novel/runtime/lifecycle/ChapterLifecycleService.ts`
- `server/src/services/novel/runtime/lifecycle/README.md`
- `server/src/services/novel/runtime/chapterRuntimePackageBuilders.ts`
- `shared/types/chapterRuntime.ts`
- `shared/types/chapterRuntime/README.md`
