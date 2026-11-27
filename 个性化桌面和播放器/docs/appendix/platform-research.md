# Wallpaper Engine Web 壁纸平台能力核实（WE 2.8.42，本机 + 线上文档）

> 置信度分四级：**官方**＝官方文档确认；**本机**＝本机代码/文件实证；**社区**＝社区报告（开发者在 Steam 论坛的发言也算这一级）；**推断**＝推断。
> 本机只做了只读检查，没有改动任何文件、注册表或设置。WE 可执行文件的字符串已导出到 `C:\Users\User\AppData\Local\Temp\claude\C--Users-User-Desktop------------------\51fe2821-d8be-4076-bdd8-107e393398ae\scratchpad\ww_strings.txt`。

## 结论速查表

| # | 问题 | 结论 | 置信度 | 来源 |
|---|---|---|---|---|
| 1 | 音频数据 | 回调给一个长度 128 的浮点数组：0–63 是左声道，64–127 是右声道；每个声道内下标越小越偏低频。数值一般在 0–1，偶尔远超 1，需要自己截断。回调频率约每秒 30 次。project.json 里要有 `general.supportsaudioprocessing: true`。监听器要在 body 末尾立即注册，不要放进 onload | 官方 + 本机 | docs `/web/audio/visualizer.html`；本机 `1278092907\project.json`、`defaultprojects\corsair_o_tron\project.json` 和 `js\main.js:273-326` |
| 2a | 媒体 API | 共 5 个：`wallpaperRegisterMedia{Status,Properties,Thumbnail,Playback,Timeline}Listener`。能拿到曲名、歌手、专辑、封面（低分辨率 base64 PNG）及封面取色、播放状态、进度和总时长（单位秒） | 官方 + 本机 | docs `/web/audio/media.html`；本机 `bin\webwallpaper64.exe` 里的字符串 |
| 2b | 引入版本 | WE 2.2（2022-10）加入 Scene 和 Web 壁纸的媒体集成。Timeline 监听器是哪个版本加的：未找到证据 | 社区（媒体转述官方发布说明） | player.one 报道；Steam 公告 3275829772736032226（正文没能抓取到） |
| 2c | 数据来源 | Windows 全局媒体会话，也就是 SMTC | 官方 + 本机 | docs；本机 `bin\winrtutil64.exe` 含 `Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager` |
| 2d | 网易云是否发布到 SMTC | 客户端带 SMTC 代码，服务端下发的开关也是开的。但 2026-09-29 本机实测时，SMTC 里只有 Chrome 一个会话，没有网易云（网易云进程在运行）。**目前没能证实它正在发布** | 本机 + 社区 | 本机 `winrt_utils.dll`、`configCenter`、SMTC 实时查询；GitHub Lyricify#655、Python-island#149 |
| 3 | 用户属性类型 | Web 壁纸可用 color、slider、bool、combo、textinput、file、directory，外加 group。回调有 applyUserProperties、applyGeneralProperties（其中有 fps）、setPaused，以及 userDirectoryFilesAddedOrChanged 和 userDirectoryFilesRemoved | 官方 + 本机 | docs `/web/customization/properties.html`；本机 `ui\dist\scripts\scripts.js` 的 typeOptions；`webwallpaper64.exe` |
| 4a | 鼠标 | 移动、点击会传给壁纸，按住拖动也能用 | 社区 + 本机（间接） | Steam 帖子；`webwallpaper64.exe` 导入了 GetCursorPos / ScreenToClient |
| 4b | 滚轮 | 不支持，WE 开发者 2021 年说是技术限制。之后有没有改：未找到证据 | 社区（开发者） | Steam 帖 3096760955425773632 |
| 4c | 键盘 | 默认关闭（安全原因）。只有「从 URL 打开」的壁纸，并且用热键隐藏桌面图标之后才会传键盘 | 社区（开发者）+ 本机 UI 文案 | Steam 帖 3035978213221471274；`locale\ui_en-us.json:262` |
| 4d | 点在图标上、窗口遮挡时是否传递 | 未找到官方说明 | — | — |
| 5a | CEF 版本 | CEF 146.0.11+g3a0fcf1，Chromium 146.0.7680.179 | 本机 | `bin\libcef.dll` 的版本信息；`webwallpaper64.exe` 里的构建路径 |
| 5b | WebGL2 | 应该可用（Chromium 146 自带 ANGLE，工坊里 three.js 壁纸很多） | 推断 + 本机（间接） | `bin\libGLESv2.dll`；`assets\zcompat\web\*.json` |
| 5c | WebGPU | 很可能可用（Chromium 113 起在 Windows 默认开启，bin 里也有 Dawn 需要的 dxcompiler/dxil），**需要实测** | 推断 | Chrome 官方博客；`bin\dxcompiler.dll`、`bin\dxil.dll` |
| 5d | OffscreenCanvas / Worker | 应该可用（Chromium 标准能力）。**注意：WE 的暂停机制不会暂停 Worker 里的循环** | 推断 + 本机 | `webwallpaper64.exe` 注入的暂停脚本 |
| 6 | 多显示器 | 布局有三种：每屏一张、单张拉伸、单张克隆。每块屏各有自己的 web 缓存目录。WE 没有「当前是哪块屏」的 API。localStorage 和 BroadcastChannel 跨屏都不可靠 | 本机 + 社区（开发者）+ 推断 | `ui_en-us.json:170-175`；Steam 帖 3430074255282395729 |
| 7 | FPS 与暂停 | WE 把用户的 FPS 设置通过 `applyGeneralProperties.fps` 传进来，限帧要自己做（官方）。暂停时 WE 注入的脚本会冻结主线程的 rAF、定时器、CSS 动画、音视频和 AudioContext，并调用 setPaused（本机）。本机当前设置：FPS 30；其他程序最大化或全屏时暂停；用电池时照常运行 | 官方 + 本机 | docs `/web/performance/fps.html`；`config.json:244,306-312`；`ww_strings.txt` |
| 8a | 页面 origin | 页面是 file:// 协议，所以跨域请求带的 `Origin` 是 `null` | 社区 + 官方（MDN） | Steam 帖 4891437254536894459；MDN Origin 页面 |
| 8b | localStorage | 不可靠：历史上出现过被清空、多屏只有一个实例能写、所有本地壁纸共用一个存储空间等问题 | 社区（开发者） | Steam 帖 3430074255282395729、3315110799621226720 |
| 8c | 访问 127.0.0.1:4317 | 本机 SSE 服务会**拒绝**：它只接受 Origin 为空或 `http://{127.0.0.1\|localhost\|[::1]}:4317`，而且不返回 CORS 头 | 本机 + 推断 | `CC可视化\server\server.mjs:120-125,170,204` |
| 9 | 本地文件 | 用户通过 file / directory 属性选中的文件，可以用 `file:///` 在 img、video、CSS 里加载。`fetch()` 读 file:// 会失败。读任意路径是否被拦：binary 里有「不在项目目录内则拒绝」的字符串，**具体拦哪些请求没能确认** | 官方 + 社区 + 本机 | docs properties；Steam 帖 4891437254536894459；`ww_strings.txt` |
| 10 | 替代方案 | Lively：用 WebView2，自带硬件信息和正在播放 API，键盘可以开启。Rainmeter：部件是真正的桌面级窗口，支持滚轮和悬停，适合做可点的 HUD 部件 | 官方（各自文档） | Lively wiki 和更新日志；Rainmeter 文档 |
| 11 | 额外限制 | 壁纸在桌面图标下面，盖不到任务栏和窗口。DPI 缩放下坐标有历史问题。web 壁纸视频只支持 webm/ogg/ogv。双显卡下 GPU 偏好只给其中一个 exe 设了 | 本机 + 官方 + 社区 | 见下文第 11 条 |

---

## 1. 音频（wallpaperRegisterAudioListener）

**官方文档**（/web/audio/visualizer.html）：
- 数组固定长度 128。0–63 是左声道，64–127 是右声道。每个声道内低下标代表低频，往后频率递增。
- 数值一般在 0.00–1.00，少数情况会远大于 1，文档建议用 `Math.min` 截断。
- 回调频率大约每秒 30 次。
- project.json 需要有 `"supportsaudioprocessing": true`。WE 检测到监听器后通常会自动加上，出问题时要手动补。
- 不要在 `window.onload` 里注册，放在 body 末尾。

**本机实证**：
- Monstercat（`E:\Steam\steamapps\workshop\content\431960\1278092907\project.json`）和官方默认项目 Corsair-O-Tron（`E:\Steam\steamapps\common\wallpaper_engine\projects\defaultprojects\corsair_o_tron\project.json:110`）都在 `general` 下写了 `supportsaudioprocessing: true`。
- Corsair-O-Tron 的 `js\main.js:279-282` 把数组前一半当左声道、后一半当右声道，和文档一致。

**音源**：WE 采集的是「Audio recording device」设置对应的设备（本机 `config.json:231`，当前为 `"audioinputdevice" : "default"`）。如果只想让网易云驱动可视化，官方 help 的做法是装 VB-CABLE 虚拟声卡，把网易云的输出指到 CABLE，再把 WE 的录音设备也选成 CABLE（help.wallpaperengine.io/en/audio/limittomusicplayer.html）。

## 2. 媒体集成

**API（官方 + 本机）**：`webwallpaper64.exe` 里能找到下面这些名字，和文档一致。

| 监听器 | 拿到的字段 |
|---|---|
| `wallpaperRegisterMediaStatusListener` | `enabled` |
| `wallpaperRegisterMediaPropertiesListener` | `title`、`subTitle`、`artist`、`albumTitle`、`albumArtist`、`genres`、`contentType` |
| `wallpaperRegisterMediaThumbnailListener` | `thumbnail`（base64 PNG，文档说是低分辨率）、`primaryColor`、`secondaryColor`、`tertiaryColor`、`textColor`、`highContrastColor` |
| `wallpaperRegisterMediaPlaybackListener` | `state` |
| `wallpaperRegisterMediaTimelineListener` | `position`、`duration`（单位秒；文档说不是所有播放器都提供） |

- 播放状态常量（本机注入脚本）：`window.wallpaperMediaIntegration = { PLAYBACK_STOPPED: 0, PLAYBACK_PLAYING: 1, PLAYBACK_PAUSED: 2 }`。
- 文档要求这些监听器立即注册，不能放在 onload 或 setTimeout 里。

**版本**：WE 2.2（2022-10-10）更新里写了为 Scene 和 Web 壁纸加入媒体集成，基于 Windows Global Media Sessions。这是 player.one 转述的官方发布说明；Steam 公告原页的正文没能抓取到。Timeline 监听器从哪个版本开始有：**未找到证据**。

**数据来源确实是 SMTC**：
- 官方 help 和本机设置界面文案（`locale\ui_en-us.json:1019-1020`）都说，只要播放器支持 Windows 媒体浮窗就能用。
- `bin\winrtutil64.exe` 里有 `Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager`（本机代码实证）。

前提条件：Windows 10 及以上，并且打开了「Media integration support」。本机 `config.json:252` 显示 `"mediaintegration" : true`，已经开着。设置里还有一个媒体屏蔽名单，可以排除干扰的应用。

**网易云音乐（本机版本 3.1.40.205461）**：

支持的证据：
- `C:\Program Files\NetEase\CloudMusic\winrt_utils.dll` 里有 `SMTCImpl`、`WinRTUtilsSMTCCreate`、`SystemMediaTransportControlsButton` 等符号，说明客户端带有 SMTC 实现（本机）。
- `C:\Users\User\AppData\Local\NetEase\CloudMusic\webdata\file\configCenter` 里有 `"preload#SMTCEnable":true`，这是服务端下发的功能开关（本机）。
- GitHub 上 2026 年 6 月的两个 issue（Lyricify-App#655、Python-island#149）提到，v3 客户端已原生支持 SMTC，设置里有「开启 SMTC」开关（社区）。

反面的实测结果（本机，2026-09-29 下午 4 点左右）：
- 用 PowerShell 只读查询 SMTC，当时只有 **1 个会话，来源是 Chrome（已暂停）**，没有网易云，尽管 `cloudmusic.exe` 在运行。
- 可能原因：当时网易云没有在播放，或者设置里的 SMTC 开关没开。**这一点没有核实**。

在本机验证的办法：
1. 在网易云里播一首歌，按一下键盘音量键，看 Win11 弹出的媒体浮窗（或快速设置里的媒体面板）有没有显示网易云的曲目。
2. 如果没有，去网易云「设置」里找「开启 SMTC」并打开。
3. 也可以再跑一遍同样的 WinRT 查询，看 `SourceAppUserModelId` 里有没有网易云。

另外要注意：Chrome 也在 SMTC 里注册了会话。有多个会话时 WE 选哪一个，**未找到证据**；可以把 Chrome 加进媒体屏蔽名单。

## 3. 用户属性与回调

**类型**：
- 本机 `ui\dist\scripts\scripts.js` 里，非 scene 项目的类型选项是 `color`、`slider`、`bool`、`combo`、`textinput`、`directory`、`file`、`group`。scene 项目的选项里没有 file 和 directory，但有 `scenetexture` 和 `usershortcut`。
- 官方文档列的是 color、slider、bool、combo、textinput、file、directory。
- 不写 `type`、只写 `text` 的条目可以当纯文字标题用，Monstercat 就是这样（本机）。
- `condition` 字段用来控制属性什么时候显示（官方有「Display Conditions」页，Monstercat 也在用）。

**值的格式（官方）**：
- color 是 `"r g b"`，每个分量 0–1 的浮点数。
- file 给出一个路径，使用时要自己在前面加 `file:///`。编辑器里可以限定只选图片或只选视频（本机 UI）。
- directory 有两种模式：
  - `ondemand`：用 `window.wallpaperRequestRandomFileForProperty()` 按需取一个文件。
  - `fetchall`：通过 `userDirectoryFilesAddedOrChanged` 和 `userDirectoryFilesRemoved` 两个回调推送。本机 `webwallpaper64.exe` 里有 FindFirstChangeNotification，说明它会监听目录变化。

**`window.wallpaperPropertyListener` 的回调**（`webwallpaper64.exe` 里 5 个名字都能找到）：

| 回调 | 说明 |
|---|---|
| `applyUserProperties(props)` | 用户改属性时触发（官方） |
| `applyGeneralProperties(props)` | 里面有 `fps`（官方；官方示例 Corsair-O-Tron `main.js:329-337` 在用）。binary 里这个函数名旁边还有 `language` / `steamlanguage` 两个字符串，所以可能也会传语言，这一点是推断 |
| `setPaused(isPaused)` | 暂停和恢复（本机；Corsair-O-Tron `main.js:402-409` 在用） |
| `userDirectoryFilesAddedOrChanged` / `userDirectoryFilesRemoved` | directory 属性的 fetchall 模式（官方） |

其他全局 API：
- `wallpaperPluginListener.onPluginLoaded(name, version)`：RGB 灯效插件加载时回调，Corsair-O-Tron 用它接 `'cue'`（iCUE）。
- `wallpaperOnVideoEnded`、`wallpaperRequestTakeScreenshotResponse`：binary 里有。
- `wallpaperGetUtilities`：binary 里有，**未找到文档**。

## 4. 输入

**鼠标移动和点击**：
- 工坊有 Interactive 标签，开发者在帖子里讨论过点击坐标和 DPI 的问题，说明点击是会传给壁纸的（社区）。
- `webwallpaper64.exe` 导入了 GetCursorPos、ScreenToClient、MonitorFromWindow（本机，只能间接说明它在跟踪鼠标）。
- 多屏时有个怪现象：点另一块屏的桌面，本屏的 `document` 会收到 mouseenter，而 `document.body` 不会（社区，2018 年的帖子 1471967615869337414）。

**拖动**：2021 年社区说可以按住拖动来滚动内容，说明按下、移动、抬起都能收到（社区）。

**滚轮**：WE 开发者 Tim 在 2021-03-18 说滚动因为技术限制做不到（社区，开发者发言）。之后有没有改，**未找到证据**，需要实测。

**点在图标上、有窗口遮挡、桌面框选时是否传递**：**未找到官方说明**。

**键盘**：
- 普通 web 壁纸出于安全原因不接收键盘（开发者 Tim）。
- 只有「从 URL 打开」的壁纸，而且要先用热键隐藏桌面图标，键盘才会传进去。本机界面文案 `ui_browse_open_url_hotkey_info` 写的就是这个意思。
- Tim 还说，要走 `http://localhost/...` 这种 URL，直接写本地文件路径不行。

## 5. 渲染能力

**CEF / Chromium 版本（本机）**：
- `bin\libcef.dll` 的版本信息是 `146.0.11+g3a0fcf1+chromium-146.0.7680.179`。
- `webwallpaper64.exe` 里的构建路径是 `cef_binary_146.0.11+g3a0fcf1+chromium-146.0.7680.179_windows64_minimal`。

**CEF 启动参数（本机，binary 里连续的一组字符串）**：
- `disable-web-security`、`disable-site-isolation-trials`
- `disable-features` 列表：IsolateOrigins、site-per-process、Autofill、PrivacySandboxAdsAPIs、HardwareMediaKeyHandling、WebContentsOcclusion、CalculateNativeWinOcclusion 等
- `autoplay-policy`（配合 `no-user-gesture-required`）
- `disable-background-timer-throttling`、`disable-backgrounding-occluded-windows`、`disable-renderer-backgrounding`、`disable-background-media-suspend`
- `force-device-scale-factor`、`high-dpi-support`、`disable-gpu-shader-disk-cache`

⚠️ 这些只证明字符串存在于 binary 里，**没有直接看到运行时的命令行**。可以在 web 壁纸运行时执行 `Get-CimInstance Win32_Process -Filter "name='webwallpaper64.exe'" | select CommandLine` 核实。

**WebGL2**：Chromium 146 默认支持，bin 里自带 ANGLE（libEGL / libGLESv2）。`assets\zcompat\web\*.json` 里有针对 three.js `WebGLRenderer` 的兼容补丁，说明 WebGL 壁纸很常见。结论是推断可用，除非显卡被 Chromium 列入黑名单。

**WebGPU**：
- Chrome 113 起在 Windows（D3D12）默认开启（Chrome 官方博客）。
- WE 以前卡在旧 CEF 上：2023-06 开发者说因为还要支持 Win7，暂时没法升到 CEF 114 以上（社区，开发者发言）。现在已经是 146。
- bin 里有 `dxcompiler.dll` 和 `dxil.dll`，这两个是 Dawn 在 D3D12 下编译着色器要用的。
- 结论：**推断可用，需要实测**：`navigator.gpu && (await navigator.gpu.requestAdapter())?.info`。实测时顺便看拿到的是 Intel 还是 NVIDIA 的适配器（见第 11 条）。
- 设置里有「CEF command line」输入框（本机 `config.json:242` 当前为空），可以追加 Chromium 启动参数。

**OffscreenCanvas / Worker**：Chromium 的标准能力，推断可用。⚠️ **本机代码实证**：WE 暂停时注入的脚本只包了 `window.requestAnimationFrame`、`setInterval`、`setTimeout`，另外暂停 CSS 动画、`<video>`/`<audio>` 和 `window.AudioContext`。所以 **Worker 里的 rAF 和定时器不会被 WE 暂停**，要在 `setPaused` 里自己停掉（推断）。

**视频格式**：官方 overview 说 web 壁纸里的视频只支持 `.webm`、`.ogg`、`.ogv`。

**调试（官方）**：在设置 → General 里填「CEF devtools port」（文档建议 8080），然后在浏览器打开 `localhost:8080`。

## 6. 多显示器

- **布局**（本机 `ui_en-us.json:170-175`）：每屏一张（Wallpaper per display）、单张拉伸（Stretch single wallpaper）、单张克隆（Clone single wallpaper）。
- **每屏是独立实例**：
  - 开发者 Biohazard（2022-08-22）说，每块显示器和每个屏保显示器都有各自的 web 缓存目录（社区，开发者发言）。
  - binary 里有 `-cacheId` 参数和 `wpcache` 字符串（本机）。
  - 本机没找到实际的缓存目录，因为现在跑的是视频壁纸，没有 web 壁纸在运行。
- **知道自己在哪块屏**：没有找到 WE 提供的 API（**未找到证据**）。可以用 `screen.width`、`screen.height` 或 `innerWidth` 区分 2560×1600 和 1920×1080，但会受 DPI 缩放参数影响，需要实测（推断）。
- **两屏之间通信**：
  - 缓存目录分开，localStorage 就不共享。2019 年开发者还说过多屏时只有第一个实例能写入 localStorage（社区）。
  - BroadcastChannel 要求同一个浏览器配置和存储分区，这里推断用不了。
  - **建议用本机的 WebSocket / SSE 服务当两屏之间的消息总线。**
- **暂停**：可以选「每屏单独暂停」（本机 UI）。
- **本机当前状态**：`config.json:355-357` 只有 Monitor0 设了壁纸，而且是视频；monitormap 里 DEL4241 排在 location 1。

## 7. 性能与暂停

**FPS**：
- 官方文档说，用户在 WE 里设的 FPS 通过 `applyGeneralProperties` 的 `fps` 传进来，由开发者自己限帧，推荐用 rAF 绘制。
- WE 会不会在 CEF 层面强制限帧：**未找到证据**。
- 不限帧的话，rAF 会按屏幕刷新率跑：内屏 90Hz、外屏 60Hz（推断）。本机全局 FPS 设置是 30（`config.json:244`）。

**暂停规则**（本机界面文案 `ui_en-us.json:777-783, 938-945`）：
- 可以针对这些情况设置：其他程序获得焦点、最大化、全屏、在播放音频；显示器休眠；笔记本用电池；以及按应用自定义的规则。
- 每种情况可选：继续运行、静音、暂停、每屏暂停、停止（释放内存）、每屏停止等。

**本机当前设置**（`config.json:306-312`）：

| 情况 | 动作 |
|---|---|
| 其他程序获得焦点 | 继续运行 |
| 其他程序最大化 | 暂停 |
| 其他程序全屏 | 暂停 |
| 用电池 | 继续运行 |
| 其他程序在播放音频 | 继续运行 |
| 显示器休眠 | 停止 |
| 显存不足时暂停 | 关（`pausevram` = false） |

**暂停机制**（本机代码实证）：
- 暂停时，新的 rAF、interval、timeout 调用会被排队（队列上限 1000），恢复时再执行。
- CSS 动画被暂停，`<video>` 和 `<audio>` 被 pause，AudioContext 被 suspend。
- 同时会调用 `wallpaperPropertyListener.setPaused`。
- 「停止（释放内存）」按字面意思会卸载页面，页面里的状态会丢失（推断）。

**其他**：
- binary 里有 `-halfresolution` 参数，本机 `config.json:326` 当前是 `"resolution": "full"`。
- 启动参数里关掉了遮挡检测和后台节流，所以 WE 不暂停的时候，被窗口挡住的壁纸也会一直渲染（推断）。

## 8. 存储、网络与 Origin

**页面 origin 是 file://**：
- 社区帖 4891437254536894459 里的报错路径就是 `file:///…/projects/myprojects/…`。
- 官方文档要求 file 类属性前面自己加 `file:///`。
- MDN 说明：file 等非 http(s) 协议的页面，Origin 头是 `null`。

**localStorage 不能当可靠存储**：
- 开发者（2022）说同一块屏重开壁纸不应该丢数据。
- 但社区报告过：非作者在 Chromium 缓存重置后数据丢失；所有 file:// 壁纸共用同一份存储；屏保模式会清空。
- 官方文档没有 web 壁纸 localStorage 的说明。SceneScript 有自己的 localStorage（100KB 上限），那是给 scene 壁纸用的，和 web 无关。

**能否请求本机 http 服务**：
- Monstercat 用 XMLHttpRequest 访问外网服务器，说明网络请求是允许的（本机）。
- 访问回环地址 127.0.0.1 的专门证据：**未找到**。
- Chrome 142 起有「本地网络访问」权限提示。官方博客只讲了公网页面访问本地网络的情况，**没有说 file:// 页面怎么处理**，需要实测。

**本机 SSE 服务**（`C:\Users\User\Desktop\前端和交互相关\CC可视化\server\server.mjs`）：
- 第 120–125 行的 `trusted()`：Host 必须是 `127.0.0.1:4317`、`localhost:4317` 或 `[::1]:4317` 之一；Origin 必须为空，或者去掉 `http://` 后匹配这三个之一。
- 第 170 行：不满足就返回 `403 forbidden_origin`。
- 第 204 行起的 `/events` 没有返回 `Access-Control-Allow-Origin`。
- **更正**：放行的不只是 localhost:4317，而是上面三个 host。
- 所以 file:// 壁纸发出的 `Origin: null` 请求会被 403。即使 WE 的 `disable-web-security` 让 Chromium 不发 Origin 或不检查 CORS，这一点也**没有实测过**。

**可选方案（都是推断，需要实测）**：
- **(a)** 壁纸的 index.html 里嵌一个 `<iframe src="http://127.0.0.1:4317/…">`。iframe 里的 EventSource 和服务同源，能通过 `trusted()`。外层 file:// 页面负责接 WE 的音频和媒体回调，再用 postMessage 传给 iframe。服务端目前没有设置禁止被嵌入的响应头。
- **(b)** 用 WE 的「从 URL 打开」直接加载 `http://127.0.0.1:4317/…`。这样同源，也能用键盘。但 URL 壁纸能不能拿到音频、媒体和属性 API：**未找到证据**。
- **(c)** 把 `null` 加进白名单。不建议：任何 file:// 页面或沙箱 iframe 都会因此能访问 POST `/event`。

## 9. 本地文件

- file / directory 属性选中的文件，可以用 `file:///路径` 放进 img、video 或 CSS 的 `url()` 里。官方文档有说明，Monstercat 的 `Settings.js:90,235` 也是这么做的。
- `fetch()` 读 file:// 会报错，提示不支持 file 协议。开发者建议改用 XMLHttpRequest，或者在 CEF 启动参数里加 `--allow-file-access-from-files`（社区，开发者发言）。
- **读任意路径**：binary 里有两条拒绝提示，大意是「路径是符号链接或不是普通文件则拒绝」「路径不在项目目录内则拒绝」（本机）。说明至少有一条请求路径被限制在项目目录内，但**具体拦哪些请求没有确认**。如果需要读任意本地文件，建议交给本机服务去读。

## 10. 替代方案（简短）

**Lively Wallpaper**（v2.2.x，2025-09 发布）：
- 网页壁纸默认用 WebView2 内核，也就是系统里自动更新的 Edge Chromium。原来的 CEF 播放器改成单独下载。
- 自带的 web API：

| API | 内容 | 需要的开关 |
|---|---|---|
| `livelyAudioListener` | 长度 128 的数组 | `--audio` |
| `livelyCurrentTrack` | 标题、歌手、专辑、封面等，列表里没有播放进度 | `--system-nowplaying` |
| `livelySystemInformation` | CPU、GPU、内存、网络 | `--system-information` |
| `livelyWallpaperPlaybackChanged` | 暂停事件 | — |

- 默认只开鼠标，键盘可以在设置里打开。滚轮和拖动的 issue #853 从 2021 年开着至今。
- **适合的情况**：需要硬件监控数据、需要键盘、需要最新 Chromium 特性或 H.264 视频、不想依赖 Steam。

**Rainmeter**：
- 皮肤是真正的桌面级窗口，支持点击、双击、悬停、四向滚轮和侧键等各种鼠标动作（官方文档）。
- 正在播放用 NowPlaying 度量，或者社区的 Media Player 插件走 SMTC（论坛）。
- **适合的情况**：要做能点、能滚、能启动程序的 HUD 部件和系统监控。不适合做 GPU 重的全屏画面。

**Wallpaper Engine 的优势**：内置音频频谱，媒体集成信息最全（有进度和封面取色），暂停规则成熟，属性界面现成，有工坊分发。

## 11. 其他相关限制和能力

- **层级**：壁纸在桌面图标下面，盖不到任务栏和其他窗口（推断）。设置里有「桌面图标透明度」和「隐藏桌面图标」热键（本机 `ui_en-us.json:851,866`）。如果想要浮在窗口上面的 HUD，需要另开程序，比如 Rainmeter 或 Electron 悬浮窗。
- **DPI 缩放**：开发者早年承认 Chromium 的 DPI 处理会导致点击坐标偏移（社区）。现在 `webwallpaper64.exe` 声明了按显示器感知 DPI，也带了 `force-device-scale-factor` 参数（本机）。内屏如果是 150% 缩放，要实测 `devicePixelRatio`、`innerWidth` 和鼠标坐标是否对得上。
- **媒体键**：`HardwareMediaKeyHandling` 被关掉了，所以壁纸自己播放的音频不会抢媒体键，也不会在 SMTC 里注册（推断）。音视频可以不经用户点击直接自动播放（本机参数）。
- **双显卡**：官方 help 建议混合显卡笔记本让 WE 使用独显。本机注册表 `HKCU\Software\Microsoft\DirectX\UserGpuPreferences` **只给 `…\distribution\wallpaper64.exe` 设了 GpuPreference=2（高性能）**，根目录的 `wallpaper64.exe` 和 `bin\webwallpaper64.exe` 都没有设置。web 壁纸很可能跑在 Iris Xe 上（推断）。另外内屏（2560×1600@90Hz）是 Iris Xe 驱动的，如果改用独显渲染，画面要在两块显卡之间拷贝。
- **截图**：WE 生成截图时会用 `getDisplayMedia` 抓取页面（本机）。
- **屏保模式**：有 `isScreensaver` 标志。社区报告屏保模式下 localStorage 会被清空。

---

### 本机待实测清单

需要先在 WE 设置里填上 CEF devtools 端口，再挂一个测试用的 web 壁纸：

1. 在 DevTools 里执行 `navigator.gpu?.requestAdapter()`，确认 WebGPU 是否可用、用的是哪块显卡。同时看 `devicePixelRatio`、`screen.width`、`innerWidth`。
2. 测滚轮和 wheel 事件；测点在桌面图标上、有窗口遮挡时能不能收到点击。
3. 从 file:// 页面 `new EventSource('http://127.0.0.1:4317/events')`，在服务端记录收到的 Origin 头，确认是不是 `null`。
4. 用 `Get-CimInstance` 查 `webwallpaper64.exe` 的命令行，确认那组 CEF 参数确实生效。
5. 网易云播放时查一下 SMTC 会话，或者看音量浮窗里有没有网易云。

---

### 来源

**官方**
- https://docs.wallpaperengine.io/en/web/audio/visualizer.html
- https://docs.wallpaperengine.io/en/web/audio/media.html
- https://docs.wallpaperengine.io/en/web/customization/properties.html
- https://docs.wallpaperengine.io/en/web/performance/fps.html
- https://docs.wallpaperengine.io/en/web/debug/debug.html
- https://docs.wallpaperengine.io/en/web/overview.html
- https://docs.wallpaperengine.io/en/web/first/gettingstarted.html
- https://help.wallpaperengine.io/en/audio/mediaintegration.html
- https://help.wallpaperengine.io/en/audio/limittomusicplayer.html
- https://help.wallpaperengine.io/en/performance/dwm.html（取自搜索摘要，未单独抓取原页）
- https://developer.chrome.com/blog/webgpu-release
- https://developer.chrome.com/blog/local-network-access
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin
- https://github.com/rocksdanister/lively/wiki/Web-Guide-V-:-System-Data
- https://github.com/rocksdanister/lively/wiki/Web-Guide-IV-:-Interaction
- https://www.rocksdanister.com/lively/changelog/
- https://docs.rainmeter.net/manual/mouse-actions/

**社区**
- WE 2.2 媒体集成：https://www.player.one/wallpaper-engine-update-22-album-cover-integration-fluid-simulation-and-bug-151250
- WE 2.2 Steam 公告：https://steamcommunity.com/games/431960/announcements/detail/3275829772736032226
- Steam 论坛帖（均在 https://steamcommunity.com/app/431960/discussions/ 下）：
  - 滚轮：2/3096760955425773632/
  - 多屏 mouseenter：1/1471967615869337414/
  - DPI 点击：2/143387886726178434/
  - 键盘：1/3035978213221471274/
  - localStorage（2022）：2/3430074255282395729/
  - localStorage（2018–19）：1/3315110799621226720/
  - fetch 读 file://：1/4891437254536894459/
  - CEF 升级与 WebGPU：2/3809529155534548092/
- 网易云 SMTC：https://github.com/WXRIW/Lyricify-App/issues/655 、https://github.com/Python-island/Python-island/issues/149
- Lively 滚轮问题：https://github.com/rocksdanister/lively/issues/853
- Rainmeter 插件：https://forum.rainmeter.net/viewtopic.php?t=39164 、https://docs.rainmeter.net/manual/measures/nowplaying/

**本机**
- `E:\Steam\steamapps\common\wallpaper_engine\` 下：`version.json`、`config.json`、`bin\libcef.dll`、`bin\webwallpaper64.exe`、`bin\winrtutil64.exe`、`bin\dxcompiler.dll`、`locale\ui_en-us.json`、`ui\dist\scripts\scripts.js`、`projects\defaultprojects\corsair_o_tron\`、`assets\zcompat\web\`
- `E:\Steam\steamapps\workshop\content\431960\1278092907\`、`E:\Steam\steamapps\workshop\content\431960\1762456600\`
- `C:\Program Files\NetEase\CloudMusic\winrt_utils.dll`
- `C:\Users\User\AppData\Local\NetEase\CloudMusic\webdata\file\configCenter`
- `C:\Users\User\Desktop\前端和交互相关\CC可视化\server\server.mjs`
- 注册表 `HKCU\Software\Microsoft\DirectX\UserGpuPreferences`