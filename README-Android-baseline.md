# awen Android

**2.0.0 起为通用 AI 聊天客户端**：awenapi 中转站已停止运营，App 不再有账号、余额、充值和计费分组。用户自己添加「API 接入」（名称 + 协议 + 接口地址 + API Key + 模型列表），可添加多个，在输入框上方的模型按钮里随时切换；每段对话记住自己用的接入。

- 协议：OpenAI 兼容（`{base}/chat/completions`、`/models`、`/images/*`，绝大多数服务商与中转站）；Claude 原生（`{base}/v1/messages`，原生层把 SSE 翻译成 OpenAI 流式格式，网页层只认一种）。Gemini 走 Google 官方 OpenAI 兼容地址。
- 预置：OpenAI / Claude / Gemini / DeepSeek / 通义千问 / Kimi / 智谱 / 硅基流动 / 火山方舟 / OpenRouter / xAI。
- 「测试连接并获取模型」调 `/models`；OpenAI 兼容地址漏写 `/v1` 返回 404 时自动补一次。仅支持 https。
- API Key 与会话都在 Android Keystore 加密的 vault（`providers`、`history_local`）；网页层只拿到打码提示。1.x 按账号保存的 `history_<id>` 首次启动自动合并进 `history_local`，旧文件不删。
- 画图：选一个 OpenAI 兼容接入 + 画图模型名。应用内更新仍读 `https://awenapi.com.cn/download/version.json`（域名停掉后检查更新会失败，不影响使用）。

以下为 1.x 时期的说明，账号/登录相关部分已不适用。

awenapi 的 Android 聊天客户端，版本 0.3.4。默认且唯一服务地址为 https://awenapi.com.cn 。

## 已实现

- 网站账号密码登录（用户名或邮箱）、验证器双重验证、登录自动续期、退出登录。
- App 内找回密码：输入绑定邮箱发送重置邮件，粘贴邮件里的链接并直接设置新密码（8～20 位）。站点本身只会生成随机密码，App 在后台依次调用确认重置、用随机密码登录、`/api/verify`（scope `account.password.change`）和 `PUT /api/user/self` 改成用户设置的密码；任一步失败则显示随机临时密码，账号不会被锁住。开启两步验证的账号同样退回临时密码。
- 从账号读取可用聊天模型，界面不显示计费分组。首页和新建对话默认 gpt-6.1-sol；无权限时提示选择其他模型，不自动替换。排除已知图片生成、语音、向量模型。
- 多轮流式回答、思考内容折叠、停止、重新回答、Markdown、表格、复制代码、系统朗读。
- 首轮回答后，根据对话内容额外调用一次当前模型，总结顶部会话主题。用户手动改名后不再覆盖；生成失败保留首条消息标题。
- Android 系统相机、相册/文件选择器；图片压缩、文字 PDF、DOCX、文本文件提取。
- 本机会话搜索、重命名、删除、深浅色外观、账户余额及网站充值入口。
- 按住说话、松手自动发送、上滑取消。录音在按住期间连续收集，停顿不会结束；松手后使用内置 SenseVoice（sherpa-onnx）模型离线转文字，自带标点，支持中英混说，只有文字随聊天请求发送。
- 附件面板标题为“添加附件”；回答上方仅显示模型名称。顶部与底部适配 Android 系统安全区。

## 运行

需要 Node.js 22、JDK 21、Android SDK 36。打开 Android Studio 的 `android/` 目录，或执行：

```sh
npm ci
npm test
npm run build
npx cap sync android
cd android
./gradlew :app:assembleDebug
```

生成的调试 APK 在 `android/app/build/outputs/apk/debug/app-debug.apk`。`android/local.properties` 填写本机 SDK 路径，不纳入源码包。

正式构建使用环境变量 `AWEN_KEYSTORE`（绝对路径）和 `AWEN_STORE_PASSWORD`，别名 `awen`，随后执行 `./gradlew :app:assembleRelease`。缺少签名环境变量时 release 为未签名产物。

本次交付使用独立发布签名。该签名和口令仅保存在本项目上一级的 `awen-signing/` 私密目录，未放进源码或 APK。请备份该目录；以后覆盖安装更新必须使用相同签名和更高版本号。

浏览器预览：`npm run dev`，打开 `http://127.0.0.1:5173/?demo=1`。演示使用明确标注的模拟响应，不发送真实模型请求；演示会话只保存在内存。正式 App 禁用此演示入口，所有调用经过 Android 原生网络层。

## 接口

- `POST /api/user/login`、`POST /api/user/login/verify`
- `POST /api/user/auth/refresh`、`POST /api/user/auth/logout`
- `GET /api/reset_password`、`POST /api/user/reset`、`POST /api/verify`、`PUT /api/user/self`（找回密码）
- `GET /api/user/self`、`GET /api/user/models`、`GET /api/user/self/groups`
- `POST /pg/chat/completions`

用户登录凭证与 API Key 是不同的凭证。App 使用网站自己的账号聊天接口，不创建或内置 API Key，不需要管理中心密钥。若服务端关闭账号聊天权限，请在平台修正权限或接口适配；不要把管理员密钥嵌入 App。

## 数据处理

密码仅用于 HTTPS 登录，不持久化。访问令牌、续期 Cookie、按账号隔离的会话由 Android Keystore 的 AES-GCM 密钥加密，保存在应用的 no-backup 私有目录。访问令牌不会返回 Web 界面。主题、消息和已发送附件通过 awenapi 处理，平台再按模型转发给上游。相机图片重编码为 JPEG 后发送，以移除原始 EXIF 信息。

App 未接入广告、统计或额外云存储。外部链接由系统浏览器窗口打开；Markdown 不执行原始 HTML，不自动加载远程图片。卸载 App 会删除本机会话，尚无跨设备会话同步。语音录入使用 AudioRecord 连续采集 PCM，音频仅在进程内存中暂存，不保存录音文件、不上传录音；松手后离线识别文字，随后自动发给当前聊天模型。内置中文模型首次在 App 私有 no-backup 目录解包，占用约 65 MiB，之后复用。单次录入最长 5 分钟；到时停止收音，但仍等待松手再发送。中文小模型的专有名词、方言、英语和噪声环境识别效果可能有限。系统朗读仍使用手机 TTS 服务。

## 边界

- ARM / ARM64 手机，Android 7.0 及以上；建议保持 Android System WebView / Chrome 更新。
- 每条消息最多 4 个附件，单文件 15 MB；PDF 最多 100 页，单文档提取文字最多 8 万字符。扫描 PDF 暂无 OCR，请改发图片。
- 图片问答需要所选模型支持视觉。文件发送提取文字，保留原文件名；不上传原始 PDF/DOCX 文件及文档内图片。
- 上下文最多保留最近 40 条可发送消息；模型自身的上下文窗口限制仍然适用。
- 初版不包含实时语音通话、联网搜索、图片生成、云端会话同步、应用商店上架及自动更新。
- 登录若启用 Turnstile 或必须使用 Passkey，需要服务端进一步适配。当前站点为密码登录，支持 TOTP。
- 模型调用、重新生成与自动主题生成均按平台计费。自动主题是额外的小请求。

## 验证

`npm test`：13 项测试，覆盖流式数据、附件请求、模型选择、按住/松手与识别结果先后顺序、恰好发送一次、取消及草稿合并。

Android 15 ARM64 模拟器：18 项测试，包含 10 项认证/数据测试与 8 项语音测试。认证覆盖冷启动恢复、强制续期、刷新后余额与分组变化、失效凭证清理、账号隔离、历史加密；使用无 WebView 的 debug 测试宿主，避免界面启动调用干扰。语音包括持续音频中静音段不停止采集，以及真实内置 Vosk 模型识别两段中文合成音频（中间插入四秒静音）。未访问用户麦克风或生产账号。

```sh
cd android
./gradlew :app:connectedDebugAndroidTest :app:lintDebug
```

使用精确的 `:app:` 任务，避免运行第三方插件模板测试。浏览器演示验证按住松手后自动发送、已有草稿合并与上滑取消。真实设备麦克风、方言及实际覆盖安装后的服务端登录状态仍需用户验收。

## 0.3.0 登录恢复

冷启动读取原加密会话和续期 Cookie，主动续期一次，再按顺序拉取当前账号、有效分组、该分组模型和余额换算设置。回到前台、打开个人页和聊天完成后刷新。刷新失败显示“待刷新”及重试入口；确认登录失效后回到登录页，保留本机会话文件。签名、包名及加密密钥别名与旧版一致。

## 离线识别资源

`android/app/src/main/assets/speech-cn-0.22` 为 Vosk 官方 `vosk-model-small-cn-0.22`，Apache-2.0 许可。下载来源及压缩包 SHA-256 记录于 `design/speech-model.json`。Gradle 使用 Maven Central 的 `com.alphacephei:vosk-android:0.3.75` 和其 JNA 依赖。源码包包括模型资源，重建时无需另行下载模型。

## 0.3.1 启动修复

线上 refresh 接口在无 Origin 时返回 HTTP 403 / AUTH_ORIGIN_FORBIDDEN。原生认证请求现发送固定 Origin: https://awenapi.com.cn，保持服务器来源校验。续期调用总超时限制为 20 秒。HTTP 拒绝保留状态码及经过过滤的 AUTH 错误码，不再将所有错误显示成断网。临时失败保留加密会话，401 仍清除失效凭证并保留历史。

认证测试服务器已补上与线上相同的 Origin 要求；冷启动测试覆盖持久化 Cookie、续期、余额和模型加载，另覆盖 403 提示及恢复。线上仅做不带登录凭证的请求验证，未使用用户生产账号进行完整登录测试。

## 0.3.2 模型列表校验

账号模型接口返回的名称不再直接作为最终列表。原生层在每次同步时取账号模型名称与 /api/pricing 当前模型的交集，并校验 enable_groups 包含当前请求分组，去重后供界面选择。平台列表失败时显示加载失败，不回退到未核对的账号目录。没有按 Claude 品牌硬编码排除；以后平台真实开放且账号可用时会正常显示。

新增测试覆盖账号目录含未开放 Claude、仅其他分组开放、平台开放但账号无权限、重复名称、空平台目录、目录查询失败及恢复。默认 gpt-6.1-sol 与不显示分组的行为保留。

## 0.3.3 充值入口

“充值与账单”地址由不存在的 /topup 修正为网站钱包路由 /wallet。已核对线上站点兼容路由将旧入口 /console/topup 映射到 /wallet；钱包地址返回 HTTP 200。手机浏览器登录状态与原生 App 独立，必要时需要在网页登录。未进行充值、下单或付款操作。

## 0.3.4 界面与动效

登录页改为卡片式表单并加入背景光晕、图标输入框、密码显隐；找回密码为三步流程（发送邮件 → 粘贴链接并设新密码 → 完成），步骤之间左右滑动切换。「我的」改为从右侧滑入的独立页面：渐变账户卡（余额与充值）、本机对话/消息/当前模型统计、分组设置列表、可展开的隐私说明。弹层、抽屉、确认框和提示条都有进入与退出动画；消息与首页卡片依次浮现。系统开启「减少动态效果」时动画关闭。样式集中在 `src/ui.css`。
