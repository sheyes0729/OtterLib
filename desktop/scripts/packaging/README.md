# 桌面打包边界

根目录 `logo.png` 是獭祭的完整原画。更新原画后，在仓库根目录执行 `node desktop/scripts/generate-desktop-icons.cjs`，使用工作区已有 Sharp 生成 PNG、ICO、ICNS、网页和文档图标。小图标取水獭面部、毛笔和书卷，分享图保留完整插画。发布流程只读取已提交的素材。

獭祭使用 `OtterLib` 作为系统显示名与安装包前缀，应用 ID 为 `io.github.sheyes0729.otterlib`。源码仍通过 `@ai-novel/desktop` 运行工作区命令，打包时通过 `extraMetadata.name` 指定 `otterlib`，让安装器和更新缓存与上游隔离。不要把 pnpm 工作区名称用作安装身份。

安装版数据目录与原版平行，便携版固定使用可执行文件旁的 `OtterLib-data/`，不跟随版本号变化。桌面主进程仅接受 `OTTERLIB_APP_DATA_DIR` 覆盖；启动托管服务时将最终目录通过内部参数 `AI_NOVEL_APP_DATA_DIR` 传下去。应用启动不自动复制或迁移原版数据。作者可手动选择兼容的旧备份进行恢复。

`scripts/desktop-release/repository.cjs` 统一解析发布仓库，GitHub Actions 以当前 `GITHUB_REPOSITORY` 为准。`update-feed.cjs` 同时提供 builder 的发布配置和 staging 的 `app-update.yml`。正式版构建标识 `release` 对应客户端 `latest`，不能把 `release` 作为更新文件名前缀。运行时从打包后的 `package.json` 读取通道，避免依赖构建机环境变量。

`build-desktop.cjs` 为全部构建步骤固定 SQLite 配置，只生成客户端和编译代码，不执行迁移。不要根据开发者的 PostgreSQL 环境生成桌面 Prisma client。`stage-desktop.cjs` 继续拥有依赖部署、Prisma 生成目录内嵌和原生包物理副本，避免 Electron 重编译修改源码工作区的硬链接。

electron-builder 为每个目标架构重编译 better-sqlite3，所有 `.node` 文件保持 asarUnpack。Prisma 7 使用生成客户端及 SQLite adapter；运行时的本地 SQLite 能力来自 better-sqlite3。`verify-native-runtime.cjs` 在每个 afterPack 检查 PE/Mach-O/ELF 的目标架构、内嵌 Prisma client 和 SQLite schema，架构错误或漏包必须阻止生成可发布产物。

`rebuild-native.cjs` 在 beforePack 通过既有 @electron/rebuild 将 buildPath 与 projectRootPath 都固定到 staging；npmRebuild=false 禁止默认重编译。仅设置 appDir 仍会让默认重编译扫描 workspaceRoot，把源码 Node 使用的 SQLite 替换为 Electron ABI。不能以 beforeBuild 返回 false 来替代，这会让 builder 将依赖视为外部管理并跳过依赖收集。验证打包时须比较源码原生二进制散列并确认 Node 仍可加载 SQLite；staging 的物理副本和受限重编译缺一不可。

Mac 以独立 x64/arm64 job 构建 DMG，不合并成 universal 包；暂不签名、不公证、关闭客户端自动更新。Linux 以 x64 构建 AppImage。pnpm 同时安装当前 OS 的 x64/arm64 可选依赖，让 sharp 等按运行架构选择本地二进制。Windows 保留 NSIS/portable、签名规则和 NSIS 模板补丁；跨平台构建不使用 NSIS 模板。

增加平台时同时更新 builder 目标、窗口图标、workflow 和原生架构验证。Windows 本机目录打包不能替代 Mac/Linux runner 的实际构建与启动验收。
