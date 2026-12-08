# StarTide 外观插件

Windows 1.0.28 起，侧栏「插件市场 → 外观插件」可以安装和切换外观。当前内置「StarTide · 星潮开场」包含可选的原创极光开场和淡入工作台，固定品牌片头已删除，默认停用，启用后生效。配置里可换聊天壁纸、开场图片、视频或 HTML / JavaScript 动画，以及背景大字、模糊、透明度与声音。按 Esc 或点「跳过」可直接进入工作台。

## 安装方式

- 「安装外观包」：选择 `.sttheme` 或 `.zip` 文件。
- 「从 npm、GitHub 或本地目录安装 → 选择目录」：选择包含配置文件的目录。
- 输入框：填写 npm 包名、GitHub 仓库根地址或本地绝对目录。npm / GitHub 包根目录需要同时包含 `package.json` 和 `startide-plugin.json`；可选官方 npm 源或中国大陆镜像源。

安装外观包后自动启用，重启仍保留。使用「配置 → 预览完整开场」可立即观看；以后启动软件时播放。将开关关闭可恢复普通界面；卸载只删除 StarTide 管理目录里的副本，保留原始素材包。

## 最小目录与配置

```text
my-appearance/
  startide-plugin.json
  assets/
    wallpaper.png
    intro.webm
```

`startide-plugin.json`：

```json
{
  "format": "startide.appearance/v1",
  "id": "my-workspace.aurora",
  "name": "我的星潮工作台",
  "version": "1.0.0",
  "author": "作者名称",
  "description": "自定义开场与聊天壁纸。",
  "background": "assets/wallpaper.png",
  "intro": "assets/intro.webm",
  "settings": {
    "strength": 45,
    "blur": 0,
    "panelOpacity": 88,
    "watermark": "StarTide",
    "watermarkOpacity": 12,
    "introEnabled": true,
    "introDuration": 5,
    "sound": false
  }
}
```

`background` 省略或设为 `"aurora"` 使用内置极光背景；`intro` 省略使用原创极光开场。`id` 为 2～80 个小写字母、数字、点、短横线或下划线，第一位为字母或数字；不能使用内置 ID `startide-aurora`。重新安装相同 ID 会替换该外观包。

将目录内容压缩为 ZIP，然后可改扩展名为 `.sttheme`。压缩包需要恰好一份配置，配置和素材也可以共同放在一层父目录中。不能将网页 URL、绝对路径、`..` 路径或脚本文件用作素材。

如果发布到 npm，可使用以下 `package.json`；不需要可执行入口或安装脚本：

```json
{
  "name": "startide-appearance-my-workspace",
  "version": "1.0.0",
  "files": ["startide-plugin.json", "assets"]
}
```

## 参数与限制

| 参数 | 含义 | 范围 / 默认 |
| --- | --- | --- |
| strength | 壁纸显示强度 | 5～100 / 45 |
| blur | 背景模糊像素 | 0～30 / 0 |
| panelOpacity | 侧边栏不透明度 | 20～100 / 94 |
| watermark | 可选的右下角背景大字，留空隐藏 | 最多 80 字符 / 留空 |
| watermarkOpacity | 背景文字不透明度 | 0～50 / 8 |
| introEnabled | 启动时播放开场 | true |
| introDuration | 开场最长播放时间（秒） | 1～600 / 5；视频结束可提前进入工作台；超过 60 秒不显示进度条 |
| sound | 开场视频声音 | false；可在开场时切换静音 |
| introGlass | HTML 开场背后透出磨砂工作台（网页需透明背景） | false |
| introControls | 显示宿主的跳过 / 静音按钮和进度条；动画自带跳过时可设为 false，Esc 仍然有效 | true |

支持 PNG、JPEG、WebP、GIF、AVIF、MP4 和 WebM。视频编码还需被内置 Chromium 支持；推荐 WebM VP8/VP9 或 MP4 H.264。聊天背景视频静音循环；开场视频可配置声音。无法播放素材时回退到内置极光。

单个素材最大 256 MiB，包中引用的素材合计最大 512 MiB，ZIP 本身最大 512 MiB、最多 300 项；配置最大 64 KiB，最多安装 30 个第三方外观。这里的大小限制只适用于外观素材，聊天附件限制另计。

外观配置和素材副本保存在 `%APPDATA%\StarTide` 的受管目录，升级保留。导入不会移动原图，也不会修改源文件、工作区或桌面的权限。

## 与工具插件的关系

本格式声明外观配置和网页资源，HTML / JavaScript / CSS 在隔离的网页区域中运行；不执行 npm 安装脚本或 Node.js 后台服务。现有 MCP 文件、搜索等工具插件仍从「添加插件」安装，由模型调用。DeepSeek Harness 专用插件依赖它的宿主 UI API，需要作者适配为 StarTide 格式才能安装；任意 DSH 插件不能直接通用。

StarTide 的开场和极光动画为本项目实现。请使用自己制作或有权使用的图片、视频和声音。

## 1.0.29：HTML / JavaScript 动画与声音

1.0.29 已取消固定的 1.4 秒品牌片头；开启开场时直接播放配置的图片、视频或 HTML 页面，关闭开场就直接进入工作台。

`background` 和 `intro` 可以指向包内 `.html` / `.htm`。HTML 可以使用内联脚本，或通过 `assets` 声明包内 JavaScript、CSS、字体、图片、音频、Wasm、GLTF / GLB 等资源。HTTPS 资源也可以加载，跨域访问仍需资源服务器允许。单独选择 HTML 文件时请使用自包含页面；多文件网页请安装整个外观包或目录。

```json
{
  "format": "startide.appearance/v1",
  "id": "my-html-animation",
  "name": "我的网页开场",
  "intro": "intro.html",
  "background": "background.html",
  "assets": ["main.js", "style.css", "assets/music.mp3"],
  "settings": {"introEnabled": true, "introDuration": 15, "sound": false}
}
```

网页动画位于只开放脚本的隔离 iframe 中，没有 Node.js、本机 IPC、聊天内容或 API Key。它不是 DSH 服务端 / UI 宿主；依赖 DSH API 的插件仍需适配，但纯网页动画不需要录制成 WebM。

开场音频默认静音，开启后支持 HTML audio / video 与 Web Audio；开场右下角也可切换。聊天背景里的网页音频始终静音。HTML 可读取 `window.startideAppearance.muted` 并监听 `startide:audio-change`；动画主动结束时调用 `window.startideAppearance.finish()`。不调用时按设置的最长播放时间结束，也可按 Esc 或点跳过。

## 1.0.31：揭幕遮罩、1 秒渐显与全屏

开场结束后，工作台从黑色遮罩渐显约 1 秒。HTML 开场可在揭幕开始的那一帧调用 `window.startideAppearance.reveal()`，宿主此刻才显示黑色遮罩（平时 `display:none`）；动画完全结束后调用 `finish()`，宿主开始 1 秒渐显。未调用 `reveal()` 时，结束后开场画面先淡出到黑色，再渐显工作台。

宿主的「跳过」或 Esc 会向 HTML 开场派发可取消的 `startide:skip` 事件；网页调用 `event.preventDefault()` 表示自己收尾（例如播放揭幕），2.5 秒内未结束由宿主结束。未处理该事件时直接结束。开场页加载后获得键盘焦点，Enter / 空格可直接交给网页。

新安装默认窗口模式，F11 在全屏和窗口之间切换，下次启动沿用最后的状态；可在「我的 → 启动时全屏」打开。
