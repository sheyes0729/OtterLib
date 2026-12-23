# 桌面发布检查证明边界

## Background

桌面发布包含可移植检查、PostgreSQL live 验收、以及按平台 stage／打包。把可移植检查串在 PG gate 之后、或在发布 job 内再次 stage／electron-builder，会拉长关键路径；Mac 双架构若各自 `--publish always`，还会竞态覆盖 `latest-mac.yml`。

## Decision

- Windows-only 正式版并行执行 `pg-live-gate`、`release-checks` 和 `build-windows`。签名后的安装版、blockmap、便携版与 `latest.yml` 必须同时通过清单复核；仅由工作流指定 `--platform win-x64`，不能按磁盘已有文件猜发布范围。
- `release-checks` 只产出可移植证明，不依赖、不下载 PG proof。
- 每个平台只 stage／pack 一次（`--publish never`）；Windows 签名在构建阶段完成。
- 唯一上传入口 `publish-release` 在全部所需检查成功后，校验双证明 + 构建清单摘要，再上传既有产物与更新元数据；不再次 stage 或 electron-builder 重建。
- Mac 双架构的 `latest-mac.yml` 在上传前集中合并，避免竞态丢架构。

## Current Rule

### 日常联调与发布

`pnpm verify:delivery` 在 PR 中运行精选用例和隔离 API 验收。开书方向复核、整书交付、正文预算、资料写入、首本书引导、实时重连等曾在全量测试中暴露的契约问题也纳入精选检查。调整 Prompt、国际化依赖和查询接口时，要同时维护测试替身及其业务断言。精选检查使用的初始数据库可能没有业务表，需要真实数据的测试必须显式建立独立夹具。

发布检查还会执行 `pnpm test:all`。服务端失败时该命令会在客户端运行前退出，排查时应分别运行两端完整套件。类型检查会重新生成 Prisma Client，须先完成这一步，再启动依赖它的服务端测试。

### 可移植检查证明

必须同时匹配：

- checkout 的 `HEAD`；
- `GITHUB_RUN_ID` 与 `GITHUB_RUN_ATTEMPT`；
- `desktop/package.json` 的稳定版本；
- 固定可移植检查清单（含 `test:quality`）；
- `status=passed`。

工作区中的 `.tmp/desktop-release/<SHA>.json` 只服务本地检查复用，不能作为 CI 信任根。

### PG live proof

`.tmp/pg-live-gate.json` 仍是 run-scoped 发布证据。上传入口与 `verify-proof.cjs` / `verifyUpload` 必须 fail-closed。`check.cjs`（含 `workflow_dispatch` verify-only）在 CI 中仍要求当前 run 的 PG proof；本地非 CI 仍执行 `test:pg-live`。

正式标签前可在 `beta` 的候选提交手动运行 Desktop Release。Linux 运行与正式发布相同的可移植测试（包括符号链接负例），Windows 并行验证目录包。两项均成功后，快进到同一提交的发布工作区可从该次运行下载 `desktop-preflight-<SHA>-<attempt>` 的原始检查记录到 `.tmp/desktop-release/`，继续执行发布脚本的 dry-run。核对工作流、触发分支、提交、版本与运行结论后才复用记录。正式标签的发布任务仍会针对本次运行重新生成证明和各平台构建清单。

### 构建清单

每个 `build-*` job 写入 `build-manifest.json`，绑定 head／run／attempt／version／os／arch，并记录允许上传文件的 size／sha256／sha512。上传前必须：

- 清单与当前 run／attempt／HEAD／版本／平台一致；
- 文件名为 basename，路径不得逃逸构建目录；
- 拒绝符号链接与非普通文件；
- 磁盘字节摘要与清单一致；
- 现网所需安装包、blockmap（如有）与 `latest*.yml` 齐全。

构建 job 权限为 `contents: read`，不提供发布用 GH token。签名／打包字节在写入 `build-manifest.json` 之前固定；manifest 与 `latest*.yml` 的 sha512／size 必须一致。上传 job 只上传已校验字节，不得改写安装包后再传；先传安装包与 blockmap，再传更新元数据。Mac 双架构在上传前合并为完整 `latest-mac.yml`，并与两侧 manifest 摘要核对。各平台各自 `stage:desktop`，不得跨 OS／arch 共用 native stage 产物。

安装包 `artifactName` 固定使用 `OtterLib-${version}-...`，避免磁盘文件名与 `latest*.yml`／GitHub Release 资源名分叉。不能混入其他项目的同版本安装包。应用 ID、缓存和独立数据目录约定见[桌面打包边界](../../../desktop/scripts/packaging/README.md)。

### 平台专属保留

- Windows：真实 Prisma 生产 probe（`windows-publish-path-verify`）、PE／布局验证（`verify-desktop-package`）、NSIS／portable 打包与构建期签名。
- 已在 Ubuntu `test:all`／`test:quality` 覆盖的迁移与 quality 门禁不在 Windows 发布路径重复执行。
- macOS／Linux 的原生构建检查保留在跨平台 PR 验收中。Windows 正式版及手动预检不调度这些执行机。
- `--mac --x64` 只指定产物架构，不能把 `macos-latest` 调度到 Intel。若任务没有执行步骤、`runner_id=0`，并显示 `The job was not acquired by Runner`，先核对[托管执行机容量和标签](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)。重跑须选 **Re-run all jobs**，因为清单与上传产物绑定同一次 `run_attempt`。
- macOS 代码签名与封签守卫：`desktop/electron-builder.config.cjs` 在未提供 Apple Developer ID 证书（`CSC_LINK` / `MAC_CSC_LINK`）时必须显式设置 `mac.identity: "-"`、`hardenedRuntime: false`、`timestamp: "none"`，不得改回 `identity: null`；否则产物缺少 `Contents/_CodeSignature/CodeResources` 完整封签，仅剩编译期 `linker-signed` 半签名，会在 Apple Silicon（arm64）上触发「已损坏」或直接 `SIGKILL`。`pack-mac` 在打包后、写 `build-manifest.json` 之前必须运行 `desktop/scripts/packaging/verify-mac-signature.cjs`，校验 `CodeResources` 非空、`codesign --verify --deep --strict` 通过，并显式拒绝 `linker-signed` 与 `Sealed Resources=none`。
- Linux AppImage：Sharp 的 `.node` 和同架构 `libvips-cpp.so.*` 必须按原有相邻依赖结构部署在 `app.asar.unpacked`。ELF loader 按 Sharp 的相对 RPATH 从磁盘加载共享库，无法读取 ASAR 内的文件。`afterPack` 必须校验两者的磁盘路径和 ELF 架构，不能只看归档文件清单。

### 非发布三平台打包验收

`Desktop Pack Verify`（`.github/workflows/desktop-pack-verify.yml`）在涉及桌面打包路径的 `beta` 推送时仅打包并复核 Windows x64；目标为 `main` / `beta` 的 PR 额外验证 Mac x64／arm64 DMG、Linux AppImage 与双架构 `latest-mac.yml` 合并。均使用 `contents: read`、`--publish never`，由 `verify-pack-artifacts.cjs` 重算摘要并核对更新文件。该路径：

- 不创建 tag、不上传 GitHub Release、不提供发布用 `GH_TOKEN`；
- PR 中 macOS 两种架构在生成清单前均执行签名与封签验证，确认实际产物中的 `OtterLib.app` 可被定位并通过 `codesign`；
- 不替代正式 tag 发布的双证明（PG + release-checks）；
- 与 `windows-publish-path-verify` 并行保留：后者继续覆盖 Windows Prisma 生产 probe，本 workflow 的 Windows job 保留 PE／布局验证。

首次创建远端 `beta` 时，若同一提交已推到其他分支，带 `paths` 筛选的检查可能没有运行。核对候选 SHA 上的 `Desktop Pack Verify` 等实际运行记录，不能把未触发视为通过。后续变更应先推到已有的 `beta` 分支，或通过指向 `beta` / `main` 的 PR 验证。

手动 `workflow_dispatch` Desktop Release 若因集成权限返回 403，属于正常授权缺口；不得用其他身份或内部 API 绕权，应改走本非发布打包验收或正式 tag 路径。

## Failure Modes

发布清单的额外文件和链接文件要分别测试。验证链接时保留预期文件数与安装包后缀，确保实际执行文件类型检查。Windows 仅在创建文件符号链接遇到 `EPERM` 时改用临时目录联接，并验证它确实是链接。Linux 仍使用文件符号链接。桌面启动测试的模块表应同步维护局域网偏好和前端资源目录，避免误读本机配置。

缺少 PG proof、缺少 checks 证明、失败状态、错误 head／run／attempt／version／os／arch／hash、缺更新文件、路径逃逸或符号链接，都必须拒绝上传。`workflow_dispatch` 不得进入上传。`publish-artifacts.cjs --dry-run` 可验证计划但不上传。非发布 pack verify 在摘要／双架构／所需包名失败时同样 fail-closed，且不得开启上传开关。

### Windows Prisma 子进程

Windows 本地执行 `pnpm test:pg-live` 时，若只有 `pnpm.cmd` 而没有 `pnpm.exe`，直接 spawn `pnpm` 会报 ENOENT。通过 pnpm 脚本环境中的 `npm_execpath` 用 Node 启动 pnpm 的 JS 入口。PG 验收使用独立临时实例，结束后本地开发需重新生成 SQLite Client。

PG 17 的外键拒绝通常映射为 Prisma `P2003`。PG 18 的 `ON DELETE RESTRICT` 可直接返回 SQLSTATE `23001`，此时还需核对具体的大纲绑定约束。两种路径都须确认直接删除被拒后原书和绑定仍在，再验证业务删除与重新开书。

Windows 的 `.cmd` 批处理入口不能通过 `spawnSync(..., { shell: false })` 直接运行；典型证据是 `EINVAL` 且 status/signal 均为 null，此时 Prisma 尚未执行。官方 PostgreSQL 部署脚本从 server 工作区解析 `prisma/build/index.js`，用 `process.execPath` 和参数数组启动，避免 shell 解释路径空格与元字符，并保留超时、signal、stdout/stderr 和启动错误诊断。

非发布 Windows probe 必须复用生产 `runPrisma()`，不能另写包管理器启动逻辑。Linux 定向测试通过只能证明可移植路径和迁移断言；真实 Windows runner 的 probe 与后续测试通过才是 Windows 验证证据。`migrate diff --from-empty --to-schema` 不连接数据库，无需启动 PostgreSQL。

### Windows runnerIsolation fixture（已知限制）

`server/tests/testInfrastructure/runnerIsolation.test.js` 中「runner initializes separate SQLite databases…」在 Windows GitHub Actions 上可能因 30s fixture 超时失败。这是测试基础设施自测，不是生产 Prisma/迁移/打包路径。

规则：

- 不得删除该测试或放宽断言来“变绿”；
- 不得把它塞进桌面打包验收或 `Windows Publish Path Verify` 的阻塞清单；
- 保留在常规 server 测试 CI；打包路径只验证生产 probe、`postgresMigrateDeployPath`、必要 quality/布局与平台产物。
`Windows Publish Path Verify` 只覆盖生产 Prisma probe、`postgresMigrateDeployPath` 与 desktop build。可移植 `test:release-guards`（含 Mintlify 路径断言）由 Ubuntu `release-checks` 执行，避免把可移植测试的路径分隔符差异误判为 Windows 打包阻塞。

## Related Modules

- `.github/workflows/desktop-release.yml`
- `.github/workflows/desktop-pack-verify.yml`
- `.github/workflows/desktop-beta-release.yml`
- `.github/workflows/windows-publish-path-verify.yml`
- `desktop/electron-builder.config.cjs`
- `desktop/scripts/packaging/verify-mac-signature.cjs`
- `scripts/desktop-release/guard.cjs`
- `scripts/desktop-release/run.cjs`
- `scripts/desktop-release/verify-proof.cjs`
- `scripts/desktop-release/write-build-manifest.cjs`
- `scripts/desktop-release/verify-pack-artifacts.cjs`
- `scripts/desktop-release/publish-artifacts.cjs`
