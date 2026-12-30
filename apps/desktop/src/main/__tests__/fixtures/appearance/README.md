# MP4 测试素材说明

`sample.mp4` 由 FFmpeg 的 `testsrc2` 合成画面编码为 H.264，规格为 320×180、15 fps、1 秒，用于真实解码、封面生成与导入验收。素材不含第三方影像或音频，按 CC0 1.0 随测试使用。

`audio-only.mp4`、`long.mp4`、`large-edge.mp4` 与 `high-fps.mp4` 同样由 FFmpeg 合成，分别用于验证无视频轨、超过 120 秒、超过 3840 像素和超过 60 fps 的拒绝路径。

`external-reference.mp4` 与 `encrypted.mp4` 是 `sample.mp4` 的受控变体：前者把自包含数据引用改为外部引用，后者把视频采样条目类型改为加密视频 `encv`，仅用于验证容器安全拒绝规则。

生成命令示例：

```powershell
ffmpeg -f lavfi -i "testsrc2=size=320x180:rate=15" -t 1 -c:v libx264 -pix_fmt yuv420p -movflags +faststart -an sample.mp4
```
