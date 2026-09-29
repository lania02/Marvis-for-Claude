# M0 实测结果

- 状态：**等待 WE 内实测**。探针与日志服务已就绪；浏览器基线已测。
- 探针：`wallpaper/probe/`
- 日志服务：`npm run probe:server`，默认监听 127.0.0.1:47831

## 你需要做的（约 10 分钟）

1. **启动日志服务**。在 `Claude_idea/wallpaper` 下运行：
   ```
   npm run probe:server
   ```
   或者让我在后台启动。
2. **把探针导入 WE**。在 Wallpaper Engine 里点「打开壁纸 → 从文件打开」，选中 `Claude_idea/wallpaper/probe/index.html`。
3. **两块屏都换上探针**，放 1 分钟。期间做以下操作：
   - 在桌面空白处点击、移动鼠标、按住拖一下、滚一下滚轮。
   - 在一个窗口上方移动鼠标，确认壁纸是否收到。
   - 单击空白处取消图标选中。
4. **测音频**：播放 `probe/assets/calibration-tones.wav`（约 33 秒的阶梯正弦音），用来标定 128 个频率 bin。
5. **测网易云**：用网易云播一首歌，按一下音量键，看 Win11 的媒体浮窗里有没有网易云。
   - 有没有，都告诉我。
   - 没有的话，打开网易云「设置 → SMTC」后再试一次。
   - 再用 Windows 自带的媒体播放器播一首做对照。
6. **可选**：在 Windows「设置 → 系统 → 显示 → 图形」里，把 `E:\Steam\steamapps\common\wallpaper_engine\bin\webwallpaper64.exe` 设为「高性能」，重开探针，再测一次 GPU 负载。

做完后告诉我，我读 `probe/logs/*.jsonl`，填写下表。

## 结果表

| # | 项 | 浏览器基线（内置浏览器，Iris Xe） | WE 内实测 | 结论 / 回退 |
|---|---|---|---|---|
| 1 | GPU 适配器 | ANGLE Intel Iris Xe (D3D11) | | |
| 2 | `EXT_color_buffer_float`（RGBA16F 渲染目标） | 可用 | | 不可用 → LUT 用 RGBA8 + 对数编码 |
| 3 | `EXT_disjoint_timer_query_webgl2` | 可用 | | 不可用 → 看任务管理器的 3D 占用 |
| 4 | MAX_SAMPLES | 8 | | |
| 5 | WebGPU | 内置浏览器无 | | 不依赖 |
| 6 | DPR / 屏幕尺寸 / 角色判定 | — | | |
| 7 | ES module（file://） | — | | 已按不可用设计（单文件 IIFE） |
| 8 | fetch / XHR 读相对 JSON | — | | 已按不可用设计（资产内嵌） |
| 9 | @font-face 相对路径 | — | | 不可用 → base64 内嵌 |
| 10 | 相对路径图片进 texImage2D | — | | 不可用 → 程序化或 data URI |
| 11 | data URI 图片进 texImage2D | 成功 | | |
| 12 | localStorage 跨重启 | — | | 已按不可靠设计 |
| 13 | BroadcastChannel 跨实例 | — | | 预期不通 → 墙钟 + 种子 |
| 14 | 两实例是否共享属性值 | — | | 决定「止」的双屏开关 |
| 15 | 鼠标：click / move / down-up / wheel / dblclick | — | | |
| 16 | 光标在其他窗口上方时是否收到 move | — | | |
| 17 | 单击取消选中是否传入 | — | | |
| 18 | 键盘 | — | | 预期无 |
| 19 | 音频 128 bin 的频率标定 | — | | 写入 `audio/features.ts` |
| 20 | 媒体 5 个监听器（网易云 / Media Player） | — | | L0–L3 降级 |
| 21 | setPaused、fps 属性 | — | | |
| 22 | getBattery | — | | 不可用 → 属性切省电档 |
| 23 | 请求本地服务时的 Origin 头 | 日志服务冒烟：`null` | | 决定 `/wall/pulse` 的放行值 |
| 24 | GPU 负载（fbm6，2560×1600 等效） | — | | 校准预算 |
| 25 | rAF 频率（90 / 60 Hz，遮挡时） | — | | |
