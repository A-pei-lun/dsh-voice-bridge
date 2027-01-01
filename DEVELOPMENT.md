# DSH VoiceBridge · 声桥 v0.4 开发说明

## 云端识别

- 仅当前输入栏显式选用。浏览器的 `src/cloud.js` 复用本地采集器，以两帧（160 ms）为一组有序发送 PCM；保留静音、限长和单次在途请求，停止时冲刷尾帧。`src/cloud-settings.js` 只保存非敏感偏好，密钥由 Host 上的 `credentials` 管理。
- `cloud.js` 注册仅 DSH owner 可访问的同源路由。地域与服务地址为固定映射，按插件、地域隔离凭据；配置、检查和选用不建立云连接。`cloud-asr.js` 负责[千问实时 ASR 协议](https://platform.qianwenai.com/docs/api-reference/speech-recognition/qwen-audio-asr-streaming/websocket-api)。握手成功后发 `run-task`，等 `task-started` 再发 PCM，直至 `finish-task` 后收到 `task-finished` 才交给草稿。只回传安全错误，不向浏览器返回密钥或供应商原始报错。
- `tests/cloud*.test.js` 使用内存凭据库和模拟 WebSocket，覆盖逐句预览纠正、音频有序性、短按、早停、超时边界、并发隔离、异常与取消。不使用用户凭据，也不验证真实服务端的额度、延迟和识别效果。

## 本地转写

- DSH Web 本机部署，Windows x64，使用 Python、NumPy、Vulkan 和 Qwen3-ASR 1.7B GGUF。两个本地模式共用同一份权重；切换前先释放旧进程。不自动降级到更小模型或外部服务。
- 浏览器按 16 kHz 单声道 PCM16 采集，每帧 80 ms。极速约每 0.72 秒尝试一次预览；游戏模式从 1.28 秒开始、后续约 2.56 秒。忙时合并新增样本，不并行推理。按停顿或 20 秒分段，单次录音上限 120 秒。
- 本机扩展在 [transcribe.cpp fcdf11ce](https://github.com/handy-computer/transcribe.cpp/tree/fcdf11ce393741db1bf7a84c9d3b6d74c6684866) 上增加 `qvoice_stream_feed`、`qvoice_stream_reset` 和 `qvoice_stream_stats`。参考[上游流式实现](https://github.com/QwenLM/Qwen3-ASR/blob/main/qwen_asr/inference/qwen3_asr.py)及[已闭合窗口复用](https://github.com/antirez/qwen-asr#streaming-mode---stream)。复用已完成的卷积块和编码窗口，未完成的尾段会重算，文字解码仍处理整段假设。预览允许修订，停止时对原 PCM 定稿。详见[重建说明](native-source/README.md)。

## 原声直传

`src/voice-note.js` 只共用录音前端，停止后向当前会话草稿添加 WAV。DSH 0.4 默认将文件引用转成文字，因此 `direct.js` 在 `llm/stream` 中记录当前用户消息的块位置，校验会话、附件 ID、长度和有效期，按请求通过 `AsyncLocalStorage` 关联至 PiAiAdapter，在 SDK 的 `onPayload` 里替换为原生音频。只有本插件签发的录音会走这条路径。不会从聊天文字、普通文件名或工具输出加载音频，不替换全局网络层。

- [Responses](https://developers.openai.com/api/docs/guides/audio-understanding)：`{type:'input_audio', audio_url:'data:audio/wav;base64,…'}`。
- [Chat Completions](https://developers.openai.com/api/docs/guides/audio-chat-completions)：`{type:'input_audio', input_audio:{format:'wav', data:'…'}}`。
- Google Generative AI：`inlineData`。是否接收取决于实际服务。`probe.audioField` 不代表上游通过验证。使用 SIWC 订阅权益时，注意[官方限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations#responses-api-requirements)。

适配层使用 `adapters`、`streamWithSnapshot`、`current()` 等非公开实现。验证基线为 DSH `0.4.0-alpha.1`，升级后需要复测。DSH 的文件占位预算不包含上游额外的音频用量。

## 测试

1. 用 Node.js 24 运行 `node build.mjs` 和 `node --test tests/*.test.js`。若相对项目根目录的 `../../source/packages/llm/llm-pi-ai` 包含已构建的 DSH 和依赖，测试会通过真实 SDK 和模拟 HTTP 检查序列化结果，不使用真实密钥或中转。
2. 可选推理对照：设置 `VOICEBRIDGE_MODEL` 为 GGUF 绝对路径，`VOICEBRIDGE_REFERENCE_DLL` 为匹配基线的原版推理 DLL，`VOICEBRIDGE_FIXTURES` 为自备合成样音目录。目录中需有 `tech0.wav` 与 `tech1.wav`（合计至少 12 秒）、`tech2.wav`（至少 3 秒），均为 16 kHz 单声道 PCM16。运行 `python -B tests/inference.py`。原始样音不随仓库分发。
3. `node tests/browser-test.mjs` 只生成用于专项验证的脚本，输出含样音数据，勿提交。只在单独的空白测试会话中使用合成音频，不操作真实麦克风。真实模型请求需单独确认费用与音频外发范围。
