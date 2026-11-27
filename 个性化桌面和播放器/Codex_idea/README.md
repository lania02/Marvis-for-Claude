# 暗潮 · Dark Tide

一个离线运行的动态桌面网页：暗金色尘埃沿几何轨道缓慢流动，鼠标带来低幅度的空间响应。场景由代码生成；“高维”是几何造型方法，不是物理宇宙模拟。项目不需要 npm 依赖、联网资源或付费 API，也不播放音频。

## 本地运行

**最直接的方式：双击本目录的 `index.html`。** 已附自包含的 `app.bundle.js`，不需要服务、安装依赖或联网。浏览器若限制本地文件保存设置，可以使用下面的本地 HTTP 方式。

使用 PATH 中的 Node.js 20 或更新版本。在本目录打开 PowerShell：

```powershell
npm start
```

打开 <http://127.0.0.1:4319/>。在终端按 `Ctrl+C` 可停止这次前台服务。无需执行 `npm install`。

也可以运行 Windows 启动器；它会隐藏启动本项目的 Node.js 服务，确认就绪后打开默认浏览器：

```powershell
.\Start-Dark-Tide.ps1
```

若 PowerShell 的执行策略阻止脚本，可以继续使用 `npm start`，无需更改系统策略。关闭网页不会停止隐藏服务；启动器会输出本次服务的 PID，日志位于项目下 `logs/`。需要便于随时结束的预览时，使用前台 `npm start`。

端口被占用时，选择另一个端口：

```powershell
npm start -- --port 4320
# 或
.\Start-Dark-Tide.ps1 -Port 4320
```

服务器也接受 `PORT` 环境变量，命令行 `--port` 优先。它只监听 `127.0.0.1`，不向局域网开放。启动器仅在健康接口的项目标识和真实目录都相同时复用已有服务，否则报错；不会结束占用端口的其他进程。`-NoBrowser` 可只启动服务而不打开网页。

入口使用普通脚本而非 ES module，兼容本地文件打开及嵌入式壁纸浏览器；`src/` 保留模块化的可编辑源文件。

## 使用

初次提示约 8 秒后消失。鼠标移动产生轻微的空间形变；在设置中可将鼠标影响设为 0。

| 操作 | 快捷键 |
| --- | --- |
| 打开 / 收起设置 | `G` |
| 切换全屏 | `F` |
| 暂停 / 继续运动 | `空格` |
| 隐藏界面 | `H` |
| 关闭设置 | `Esc` |

鼠标影响默认 `0.20`，流动速度默认 `0.28`，亮度默认 `1.00`。设置保存在本机浏览器。节能、均衡、细腻画质的目标上限分别为 24、30、40 FPS，实际帧率取决于显卡、窗口大小和宿主。页面不可见、系统启用减少动态效果或收到宿主暂停消息时，场景停止运动。WebGL 不可用时提供 Canvas 2D 降级场景，视觉细节与 WebGL 版本不同。

## 接入动态壁纸宿主

设置里的“保存静态壁纸”可导出当前实际渲染尺寸的 PNG，不含文字与按钮。鼠标具有 0.08 软死区和 1.6 秒平滑；静止 6 秒后影响逐渐消退。

浏览器全屏是预览方式。将网页置于 Windows 桌面图标后面，需要 Lively Wallpaper 或 Wallpaper Engine 等宿主管理。项目中的脚本不会安装宿主、修改系统壁纸或添加开机启动。下面依据官方文档准备了导入材料与接口；本次未在这两款宿主内进行实机导入验证。

### Lively Wallpaper

项目提供 `LivelyInfo.json` 与 `LivelyProperties.json`，以及 `dist/Dark-Tide-Lively.zip` 导入包。ZIP 根目录直接包含这两个文件、`index.html`、`styles.css`、`app.bundle.js`，并附 `src/` 源码；本地 Node 服务、日志、测试文件无需加入。将 ZIP 拖入 Lively 的库，再选择应用。[官方 ZIP 说明](https://github.com/rocksdanister/lively/wiki/Lively-Wallpaper-File)、[官方根目录结构示例](https://github.com/rocksdanister/lively/wiki/Application-Wallpaper)。

网页类型使用 `Type: 1`、入口 `FileName: "index.html"`、相对路径 `IsAbsolutePath: false`，对应作者的 [Rain 网页壁纸示例](https://github.com/rocksdanister/rain/blob/threejs/LivelyInfo.json)。本项目的 `AppVersion`、作者和预览素材字段保留为 `null`，未冒充宿主制作版本，也未附虚构截图；具体版本的导入行为仍待实机确认。

右键库中的壁纸并选择自定义，可调节鼠标影响、流动速度、微光亮度。`LivelyProperties.json` 使用实际小数值，与网页设置一致。宿主通过全局 `livelyPropertyListener(name, val)` 发送属性；初始化也会调用。Lively 默认仅向壁纸提供鼠标输入，键盘快捷键需由用户在宿主的壁纸输入设置中启用。Lively 属性设置由宿主管理，不依赖普通浏览器的本机存储。[官方交互与属性说明](https://github.com/rocksdanister/lively/wiki/Web-Guide-IV-:-Interaction)。

`Arguments: "--pause-event true"` 启用暂停通知；全局 `livelyWallpaperPlaybackChanged(data)` 接收 JSON 字符串，解析后的 `IsPaused` 为布尔值。官方说明暂停渲染时 JavaScript 仍可能执行，因此应用另行响应这个状态。[官方暂停事件说明](https://github.com/rocksdanister/lively/wiki/Web-Guide-V-:-System-Data#--pause-event)。

Lively 使用 WebView2 或 CEF 网页播放器；具体显卡、WebGL 和性能表现由环境决定。它默认采用内存缓存，退出后浏览器设置可能不保留，因此建议通过宿主自定义菜单保存壁纸偏好。[官方 Web Player 说明](https://github.com/rocksdanister/lively/wiki/Web-Player)。

### Wallpaper Engine

准备一个只含网页运行资源的专用目录：`index.html`、`styles.css`、`app.bundle.js`。将 `index.html` 拖到编辑器的“创建壁纸”入口；编辑器会复制整个目录及子目录，并生成自己的 `project.json`。修改原项目不会自动同步到导入后的副本。[官方创建网页壁纸说明](https://docs.wallpaperengine.io/en/web/first/gettingstarted.html)。

应用预留全局 `window.wallpaperPropertyListener`：`applyUserProperties(properties)` 读取已配置属性的 `.value`，`setPaused(isPaused)` 接收暂停状态。自定义菜单还需要在 Wallpaper Engine 编辑器配置对应属性；Lively 的 JSON 不会直接变成 Wallpaper Engine 菜单。[官方属性接口](https://docs.wallpaperengine.io/en/web/api/propertylistener.html)。

## 开发与验证

```powershell
npm test
```

测试使用 Node.js 内置测试运行器。服务器测试覆盖中文及空格目录、编码 URL、查询串、MIME、GET/HEAD、路径穿越与目录联接越界、端口冲突，以及 Windows 启动器的身份核对和隐藏启动。测试中的服务只使用临时端口，并在完成后清理自身创建的进程。浏览器画面、交互与宿主兼容性需要分别验证；服务器测试通过不代表显卡性能或原生桌面兼容性已验证。

`index.html` 和 `styles.css` 管理界面，`src/` 管理渲染、场景、交互与动态计算。修改 `src/` 后运行 `npm run build` 更新 `app.bundle.js`，再刷新网页。修改 HTML/CSS 只需刷新。`server.mjs` 仅提供本地静态资源与专用健康接口 `/__dark_tide_health`。

`?debug=1` 显示当前渲染器、缓冲区、帧率和交互幅度；`?renderer=canvas` 可验证轻量降级画面。诊断参数仅影响当前页面，不改动系统配置。
