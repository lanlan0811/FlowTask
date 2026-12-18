# Edge TTS 代码接入完整教程
Edge TTS 是微软 Edge 浏览器内置的在线语音合成接口，无需 API Key，免费可用，分两种主流接入方案：**Python 封装库（最简单）**、**原生 HTTP 请求（任意语言通用）**

## 一、Python 快速接入（推荐，edge-tts 库）
### 1. 安装依赖
```bash
pip install edge-tts
# 如需同步保存音频文件，配套工具
pip install edge-tts-play
```

### 2. 基础示例：文字转音频保存本地
```python
import edge_tts

# 配置参数
TEXT = "你好，这是微软Edge语音合成"
VOICE = "zh-CN-YunyangNeural"  # 中文男声，可换女声zh-CN-XiaoxiaoNeural
OUTPUT_FILE = "output.mp3"

async def tts():
    communicate = edge_tts.Communicate(TEXT, VOICE)
    await communicate.save_sync(OUTPUT_FILE)

# 执行
import asyncio
asyncio.run(tts())
```

### 3. 流式实时返回音频（不存文件，直播/语音对话场景）
```python
import edge_tts
import io

TEXT = "流式语音合成，边生成边读取"
VOICE = "zh-CN-XiaoxiaoNeural"

async def stream_tts():
    communicate = edge_tts.Communicate(TEXT, VOICE)
    audio_stream = io.BytesIO()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio_stream.write(chunk["data"])
    audio_stream.seek(0)
    # audio_stream 是mp3二进制流，可直接播放/传输

asyncio.run(stream_tts())
```

### 4. 调整语速、语调
```python
# rate 语速 ±50%，volume 音量 ±50%，pitch 语调
communicate = edge_tts.Communicate(
    text=TEXT,
    voice=VOICE,
    rate="+20%",    # 加快20%，负数减速
    volume="-10%",
    pitch="+5Hz"
)
```

### 5. 查看所有可用语音
```python
import asyncio
import edge_tts

async def list_voices():
    voices = await edge_tts.list_voices()
    for v in voices:
        print(f"{v['ShortName']} | {v['Locale']} | {v['Gender']}")

asyncio.run(list_voices())
```

## 二、原生 HTTP 调用（Java/JS/C#/Go 等所有语言通用）
edge-tts 底层是 WebSocket + HTTP 协议，核心逻辑：
1. 请求获取授权 token（自动刷新）
2. WebSocket 连接语音合成服务
3. 发送 SSML 文本，接收二进制 mp3 流

### 核心 SSML 模板（通用）
```xml
<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN">
    <voice name="zh-CN-XiaoxiaoNeural">
        这里是要朗读的文字
    </voice>
</speak>
```

### Node.js 原生 HTTP/WebSocket 极简示例
```javascript
const WebSocket = require('ws');
const axios = require('axios');
const fs = require('fs');

// 1. 获取token
async function getToken() {
    const res = await axios.get("https://edge.microsoft.com/extract/captcha/challenge");
    return res.data.token;
}

async function tts() {
    const token = await getToken();
    const ws = new WebSocket(`wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${token}`);
    
    ws.on('open', () => {
        // 发送配置头
        const config = JSON.stringify({
            context: {
                synthesis: {
                    audio: { outputFormat: "audio-24khz-48kbitrate-mono-mp3" }
                }
            }
        });
        ws.send(`X-Timestamp:${Date.now()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n${config}`);
        
        // 发送SSML文本
        const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><voice name="zh-CN-XiaoxiaoNeural">Hello Edge TTS</voice></speak>`;
        const msg = `X-Timestamp:${Date.now()}\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n${ssml}`;
        ws.send(msg);
    });

    let audioBuffer = Buffer.alloc(0);
    ws.on('message', (data) => {
        const str = data.toString();
        if (str.includes("audio")) {
            const audioData = data.slice(str.indexOf('\r\n\r\n') + 4);
            audioBuffer = Buffer.concat([audioBuffer, audioData]);
        }
        if (str.includes("Path:turn.end")) {
            fs.writeFileSync("output.mp3", audioBuffer);
            ws.close();
        }
    });
}
tts();
```

## 三、C# .NET 接入示例
### NuGet 包
```
Install-Package EdgeTTS.Net
```
```csharp
using EdgeTTS.Net;

var tts = new EdgeTTSClient();
var audio = await tts.SpeakAsync("C#调用Edge语音", "zh-CN-YunyangNeural");
File.WriteAllBytes("voice.mp3", audio);
```

## 四、常见问题
1. **报错连接失败**
   Edge TTS 依赖海外微软域名，国内环境需代理；Python 可配置环境变量 `HTTP_PROXY=http://127.0.0.1:7890`
2. **语音失效**
   更换 ShortName，部分语音区域限制，优先 `zh-CN-XiaoxiaoNeural` / `zh-CN-YunyangNeural`
3. **长文本截断**
   自动分段，超过500字符建议手动切割分批合成
4. **商用限制**
   Edge TTS 是浏览器配套免费服务，不建议大规模商用，商用推荐 Azure TTS

## 五、常用中文语音列表
- 女声：`zh-CN-XiaoxiaoNeural` 晓晓（温柔）、`zh-CN-YaoyaoNeural` 瑶瑶
- 男声：`zh-CN-YunyangNeural` 云扬、`zh-CN-YunxiNeural` 云希
