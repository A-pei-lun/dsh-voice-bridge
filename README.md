# DSH VoiceBridge · 声桥

**v0.4 · Windows x64 · DeepSeek Harness Web 社区插件**

在同一个麦克风菜单里，选择把语音转成草稿文字，或让当前对话模型直接听录音。

| 模式 | 处理方式 | 停止后 |
| --- | --- | --- |
| 极速 | 独显本地转写，实时预览 | 插入文字 |
| 游戏 | 核显本地转写，为游戏保留独显 | 插入文字 |
| 云端识别 | 使用自己的千问 API Key，录音过程中实时上传至千问 | 插入文字 |
| 原声直传 | 跳过转写，保留停顿、语气和环境声 | 添加 WAV 附件 |

## 配置云端识别

1. 麦克风旁打开「云端识别 → 配置」，选择北京或新加坡，输入[千问 AI 平台](https://platform.qianwenai.com/home/api-keys)对应地域的 API Key。它独立于对话模型和中转账号。
2. 选择识别语言和润色等级，点「保存并选用」。默认自动识别、关闭润色。编程口述可以选择中文 + 英语。润色可能改写口述内容，发送前请核对。
3. 点云朵开始。**录音时即上传**至该地域的 [Qwen-Audio-4-ASR-Streaming](https://www.qianwenai.com/models/qwen-audio-4-asr-streaming) 服务，可能计费。预览可能修订。停止后只把文字插入草稿，不发送聊天、不添加 WAV。Esc 仅停止后续上传，无法撤回已上传的片段。不会自动切换服务或转给本地模型。

密钥按地域存入本机 DSH 凭据库，可在云端设置替换或移除；默认本地凭据库并非加密保险箱，请保护系统账户权限。浏览器仅记住地域、语言及润色偏好，不持久化密钥。保存不连接千问、不验证额度。云端只在当前输入栏手动启用；切换会话或刷新后请重新选用。云端录音不附带屏幕、草稿、对话或工具内容。支持的 [WebSocket 协议](https://platform.qianwenai.com/docs/api-reference/speech-recognition/qwen-audio-asr-streaming/websocket-api) 需运行环境支持带认证请求头的 WebSocket（开发环境 Node.js 24）。

## 使用与隐私

从对话输入框麦克风旁的菜单手动选一种语音输入方式。点图标开始，点停止放入草稿，不自动发送。录音中按 Esc 取消。单次最多两分钟。首次默认极速，浏览器记住除云端识别以外的模式选择。

- **极速**（RTX 4070）和**游戏**（Intel 核显）：用同一份 Qwen3-ASR 1.7B 在本机转写。边说边预览，长句按停顿分段，停止后插入文字。只写文字，不把录音放入会话。输入框变动时会先让你确认。可提前加载或卸载，切换会先释放旧进程，空闲五分钟后自动释放。
- **原声直传**：不运行千问，不转写。停止后 WAV 在本机 DSH 中按附件存储，显示「含原声」。可再输入文字或移除附件；改选极速或游戏不会自动移除它。点击发送才以原生音频内容交给当时所选模型及其中转，可能计费。录音不会自动改发到其他通道，也不会在失败时转写。

直传需要通道和模型均接受音频；能选择该项只表示本机能构造请求，不是上游能力保证。实测 SIWC 订阅共享通道拒绝 `input_audio`。同一轮的工具调用或重试可能再次携带原声，新一轮不会重新附带已处理的录音。草稿仅在原会话、插件本次运行期间有效，最长 24 小时；重载或停用插件前请移除未发录音。移除草稿不保证已存储的本地附件被物理删除。

音频格式按接口选择，不按站点区分。[Responses](https://developers.openai.com/api/docs/guides/audio-understanding) 使用 `audio_url` 内嵌 WAV，不生成公网链接；[Chat Completions](https://developers.openai.com/api/docs/guides/audio-chat-completions) 使用 `input_audio.data`。本次核对时，官方 Responses 音频理解指南列出的支持模型为 GPT-6.3 Astra。更新插件后请重新录制，不要重试更新前的语音附件。

仅面向本机 Windows 的 DSH Web。停用本插件会恢复原语音按钮，不改动官方语音设置。

## 安装

1. 从 [v0.4 发行页](https://github.com/A-pei-lun/dsh-voice-bridge/releases/tag/v0.4) 下载 `dsh-voice-bridge-v0.4-win-x64.zip`，解压到固定目录。只需要本地转写和原声直传的旧版本可从 [v0.3 发行页](https://github.com/A-pei-lun/dsh-voice-bridge/releases/tag/v0.3) 获取。开发环境为 Windows x64、DSH `0.4.1-alpha.1`。若已有早期本地版本，请勿同时启用两个版本。
2. 只使用原声直传或云端识别时，可保留两个空路径。使用本地模式时，请先在 `cordis.patch.yml` 填入 `python`（已安装 NumPy 的 Python 解释器）和 `model`（`Qwen3-ASR-1.7B-Q8_0.gguf`）的绝对路径，保留单引号。不要提交个人路径。仓库包含对应的 Windows DLL，不包含权重或录音。
3. 在 DSH 的「插件 → 添加插件」选择本地目录，定位到直接包含 `package.json` 和 `cordis.patch.yml` 的文件夹。安装后不要移动或删除该目录，DSH 会链接到这里。打开会话确认可选「极速」「游戏」「云端识别」「原声直传」。不要把任何密钥写到本仓库。

**硬件限制：** 本地转写依赖 Vulkan。`worker.py` 按设备描述精确匹配 RTX 4070 Laptop GPU 和 Intel Raptor Lake-S 核显，并非自动适配所有显卡。使用其他设备需要调整 `DEVICES` 及对应的界面说明；匹配失败不会自动切换 GPU 或改走云端。此限制不影响原声直传或云端识别。

## 构建与验证

发行包只带运行文件和许可证，已包含构建好的 `client.js`。如需修改或重建，请下载对应版本的 **Source code** 或检出 Git 标签。修改 `src/` 后执行 `node build.mjs`，再运行 `node --test tests/*.test.js`。依赖 DSH 源码的集成用例在未找到对应源码时会跳过。原生重建见 [native-source](native-source/README.md)，更多验证信息见 [开发说明](DEVELOPMENT.md)。

本项目不是 DeepSeek 官方产品。原生扩展基于 [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp)，保留[上游许可证](native/LICENSE)、[第三方声明](native/THIRD-PARTY-LICENSES.md)和 [LLVM 许可](native/LICENSE.llvm.txt)。模型权重须自行获取并遵守对应许可。

## English

Cloud ASR is opt-in. Select your region and enter your own Qwen API key in Cloud settings. VoiceBridge streams audio to Qwen while you record, not when you send. Charges may apply. Stop inserts text only. Cancelling cannot recall audio already sent. Keys stay in the host's credential store and are never returned to the browser.

Fast (NVIDIA) and Game (Intel) use the same local 1.7B model. Direct audio skips transcription and stages a WAV on the local DSH host. Send shares the recording with the selected model and its relay; charges may apply. Both must support audio. SIWC subscription sharing rejects audio input. A change of mode does not remove staged audio. Stop adds to the draft, Escape cancels recording. No automatic fallback.
