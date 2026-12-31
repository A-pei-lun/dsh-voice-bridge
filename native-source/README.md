# v0.3 Windows 原生推理扩展

`overlay/` 是本次备份的改动文件，不是完整的上游源码。它包含 Qwen3-ASR 增量推理的两个改动文件、C 接口头、Windows 构建脚本、CMake 配置和 GGML 校验清单。已构建的 DLL 和许可证保存在仓库根目录的 `native/` 中。使用现成插件不需要执行以下步骤。

## 重新构建（可选）

1. 取 [transcribe.cpp 固定源码](https://github.com/handy-computer/transcribe.cpp/tree/fcdf11ce393741db1bf7a84c9d3b6d74c6684866)，在干净目录检出 `fcdf11ce393741db1bf7a84c9d3b6d74c6684866`，不要直接覆盖有改动的工作目录。
2. 将 `overlay/` 内的文件按相对路径覆盖到这份源码的根目录。
3. 在该源码根目录使用 PowerShell 7 运行 `pwsh -NoProfile -File .\build-win64.ps1 -Bootstrap -GgmlDir '<插件目录>\native'`。首次构建会下载并验证指定版本的编译工具；本地已有工具时去掉 `-Bootstrap`。
4. 新的动态库在 `build-local/bin/transcribe.dll`。确认插件已释放本地模型，再决定是否替换。`SHA256SUMS` 记录的是 v0.3 发版时 `native/` 下 DLL 的哈希，不保证不同环境重新编译后逐字节相同。

本地维护原生实现时需同步 `overlay/`，不要打包整个上游仓库、构建缓存、录音样例或模型权重。上游许可见 [LICENSE](../native/LICENSE) 和[第三方声明](../native/THIRD-PARTY-LICENSES.md)。
