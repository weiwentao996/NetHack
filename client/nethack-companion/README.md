# NetHack Companion

基于 Wails 3 的 NetHack 原生桌面客户端，提供游戏内容本地汉化和 AI 攻略问答。客户端从同一仓库构建 `libnh`，通过独立的结构化助手进程运行游戏核心；助手退出不会关闭 Wails 主进程。

## 当前功能

- 结构化原生游戏区，直接接收地图 glyph、状态、消息、菜单、消息历史和键盘/位置输入请求；地图逻辑尺寸固定为 80×21。
- 游戏核心通过 `ZHLANG` 输出中文，覆盖物品、怪物、职业、游戏消息、菜单、帮助和任务对话；前端仅为少数结构化输入提示提供本地兜底。
- 确认、继续和文字输入使用底部像素 RPG 对话框；键盘原快捷键和可点击中文选项同时可用。
- 地图符号、数字、快捷键和未知角色名保持原样。
- 汉化不调用 AI，不会阻塞游戏键盘输入。
- 本地保存的 AI 攻略问答记录，向 DeepSeek 请求时自动附带当前游戏画面。
- 问题输入框使用 `Enter` 发送，`Shift+Enter` 换行。
- DeepSeek API 地址、模型和 API Key 可配置。
- 桌面与窄屏响应式布局。
- 调整窗口大小只改变 CSS 字符尺寸，不会向 NetHack 核心发送行列变化；滚轮也不会成为游戏输入。
- 完整支持结构化状态颜色、生命值比例、异常状态、多选菜单数量/全选/反选/搜索，以及角色、种族、性别和阵营设置。
- 游戏区一屏完整显示，不使用游戏区滚动条。找不到结构化引擎或运行资源时仍保留旧 PTY 模式作为兼容回退。

游戏规则和跨平台 UI 协议保持共用；Windows 只在上游入口文件中增加了结构化助手的编译开关。后续同步上游游戏更新后，只需重新构建内置运行资源和结构化引擎。

## 汉化来源

游戏核心汉化基于 [HmiaoH/nethack_zh](https://github.com/HmiaoH/nethack_zh) 的 `NetHack-5.0` 分支，使用其 `ZHLANG` 双语数组、游戏消息和中文数据文件。该部分继承仓库 `dat/license` 中的 NetHack General Public License。

## 启动游戏

1. 打开 A 区的“游戏设置”。
2. 推荐点击“导入到客户端”，选择同时包含 `nethack`（Windows 为 `NetHack.exe`）、数据文件（Unix 为 `nhdat`，Windows 通常为 `nhdat500`）、平台配置和 `save/` 的完整 `nethackdir`。客户端会把整个目录保存到 `game/<系统>-<架构>/nethackdir/`。
3. 也可以使用“自动查找”或“浏览”直接选择外部 NetHack 可执行程序。自动查找会优先使用已经导入客户端的副本，其次查找已保存路径、环境变量、PATH、常见安装目录和当前源码仓库的构建产物。
4. 工作目录留空时默认使用可执行程序所在目录；需要自定义 `HACKDIR` 布局时可显式填写。
5. 点击“保存并启动”，之后直接在 A 区终端中操作游戏。

再次“导入到客户端”可更新游戏文件。更新采用临时目录替换，成功前不会破坏当前副本，并会保留已有的 `save`、`bones`、`record`、`logfile`、`xlogfile` 和 `livelog`。

源码开发运行时，内置目录位于本项目：

```text
client/nethack-companion/game/darwin-arm64/nethackdir/
```

目录中的平台和架构会按实际系统变化，例如 `windows-amd64`、`linux-amd64`。安装后的正式客户端如果自身安装目录不可写，则使用系统用户配置目录中的同等托管目录。

macOS/Linux 开发者可以从项目根源码直接重新构建到该目录：

```sh
cd client/nethack-companion
./scripts/build-game-into-client.sh
./scripts/build-native-engine.sh
```

或使用 Task：`wails3 task game:build` 和 `wails3 task engine:build`。第一个脚本会获取 Lua、构建 NetHack 并安装完整运行文件；第二个脚本会生成基于 `libnh + win/shim` 的结构化助手。

Windows 的游戏运行资源和结构化助手使用 MSYS2 UCRT64 工具链。在 UCRT64 环境安装 `mingw-w64-ucrt-x86_64-gcc` 和 `mingw-w64-ucrt-x86_64-make`，确保 `mingw32-make` 可从 PowerShell 的 `PATH` 找到，再运行：

```powershell
wails3 task game:build
wails3 task engine:build
```

Windows 上游会把数据文件版本写入文件名（当前为 `nhdat500`），客户端会原样安装和识别；macOS/Linux 通常使用 `nhdat`。

三端使用相同的 React UI、Go 事件协议和 `nhengine.c`；平台差异只在进程启动、可执行文件后缀和构建工具。结构化助手不可用时，各平台都会回退到 PTY/终端模式，并非 Windows 专属 UI。

也可以在启动客户端前设置 `NETHACK_BINARY`，客户端会优先自动发现该路径。

“停止”按钮会强制终止游戏，可能丢失进度。正常情况下应先在 NetHack 内保存并退出。

## 开发运行

需要 Go 1.25、Node.js 和 Wails 3 alpha2.119。Go 可通过自动工具链获取 1.25：

```sh
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.0.0-alpha2.119
cd frontend
npm install
cd ..
wails3 dev
```

如果 `wails3` 不在 `PATH`，通常需要把 `$(go env GOPATH)/bin` 加入 `PATH`。

生产构建：

```sh
wails3 task engine:build
wails3 build
```

也可以不在界面中保存 Key，启动前设置：

```sh
export DEEPSEEK_API_KEY="sk-..."
wails3 dev
```

## 本地数据

配置和翻译缓存写入系统用户配置目录下的 `nethack-companion`：

- `config.json`：DeepSeek 设置，权限为当前用户读写。
- `game-config.json`：NetHack 可执行程序、启动参数和工作目录。
- 对话记录：保存在客户端 WebView 的本地存储中，最多保留最近 80 条消息。

## 检查

```sh
cd frontend && npm run build
cd ..
go test ./...
go vet ./...
```

PTY 自动测试会启动一个测试子进程，验证终端输出、退出状态和配置持久化。Windows 安装包建议在 Windows 环境中构建，以使用 Wails 的原生 WebView2 与 ConPTY 工具链。
