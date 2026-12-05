# Orahako × Yuzu Jukebox 详细实施方案（方案 B：展示 + 点歌遥控 + 同步听歌）

> 本文档对应插件包 `community.yuzu-jukebox`（`kind: "feature"`，`providerIndependent: true`），完整覆盖架构选型、协议适配、状态托管、音频同步渲染、UI 规范落点、构建打包与验证清单。

---

## 1. 总体架构与边界

```mermaid
flowchart LR
  subgraph YuzuServer["Yuzu Jukebox 服务端"]
    REST["/api/v1/*<br/>rooms / search / lyrics / capabilities"]
    WS["/ws/v1<br/>ping · auth · room · playback · queue · radio"]
    Stream["/stream/v1/{track_ref}?ticket=...<br/>& /api/v1/cover/{track_ref}"]
  end

  subgraph OrahakoPlugin["community.yuzu-jukebox 插件"]
    HttpApi["src/api/http.ts<br/>ctx.http.send (GET)"]
    WsClient["src/protocol/*<br/>YuzuClient + ClockSync + QueueReplica"]
    Audio["src/player/*<br/>AudioRenderer + DriftCorrector + parseLrc"]
    Ctrl["src/controller.ts<br/>ObservableSource&lt;YuzuControllerState&gt;"]
    UI["Pages / Widget / Overlay / Settings"]
  end

  REST -->|"经 Orahako 代理绕过 CORS"| HttpApi
  WS <-->|"实时指令与状态广播"| WsClient
  Stream -->|"HTMLAudioElement & img"| Audio
  HttpApi --> Ctrl
  WsClient --> Ctrl
  Audio <--> Ctrl
  Ctrl -->|"hooks.state + controller actions"| UI
```

### 关键技术决策

1. **CORS 与传输分层**：
   - 实测 `https://jukebox.yuna.welain.com` 未对第三方前端域名返回 `Access-Control-Allow-Origin`，因此所有 REST `GET` 请求统一经 `ctx.http.send` 发出（Web 端走 `/api/proxy`，Capacitor 原生端走 `CapacitorHttp`）。
   - `ctx.http` 仅开放 `GET`/`POST`，且房间控制本身要求实时同步，因此所有写操作（`queue.add`、`queue.remove`、`queue.move`、`queue.clear`、`playback.pause/resume/seek/skip`、`radio.play/stop`）全部走 `/ws/v1`。
2. **协议与播放器内核直迁**：
   - 从 `Youwenqwq/yuzu-jukebox-webui` 精简移植纯 TS 协议层（`types.ts`、`clock.ts`、`queue_protocol.ts`、`client.ts`）和播放器内核（`drift.ts`、`renderer.ts`、`lyrics.ts`），零第三方运行时依赖。
   - **重要兼容性点**：使用 Node 24 原生 `--experimental-strip-types` 跑单测时，源码内避免 TS 参数属性语法（`constructor(private readonly x)`），保持全仓纯擦除兼容。
3. **宿主集成点**：
   - **主页面**：`ctx.ui.registerPage({ id: 'index', route: 'yuzu-jukebox', requiresProvider: false, pullRefresh })` + `ctx.ui.registerNavigation({ group: 'extras' })`。
   - **顶栏动作**：`ctx.slots.inject('shell.header.actions', ...)`，提供房间/服务器快速切换入口。
   - **全局迷你播放条（方案 B 核心）**：`ctx.slots.inject('shell.overlay', ...)`，切出插件页面后仍可控制“本机静音/同听”、切歌、跳转回房，CSS 避让 `--mobile-bottom-nav-height` 与 `--safe-area-inset-bottom`。
   - **首页总览卡片**：`optionalInject: ['overview']`，注册只读 `overview.registerWidget({ region: 'content' })`，点击通过 `ctx.router.push({ pluginId, pageId: 'index' })` 跳转，不依赖教务登录。
   - **插件设置分类**：`ctx.settings.registerCategory({ id: 'yuzu-jukebox' })`，可配置服务器地址、昵称、本机同听开关与默认音量。

---

## 2. 模块清单与职责

| 文件 | 职责 |
|---|---|
| [`manifest.json`](../manifest.json) | 声明 `id: "community.yuzu-jukebox"`、`apiVersion: 1`、`hosts: ["jukebox.yuna.welain.com"]`、`inject` 与 `optionalInject: ["overview"]` |
| [`src/config.ts`](../src/config.ts) | 服务器 URL 规范化（`normalizeHttpBase` / `toWsUrl`）、相对流/封面地址拼接、毫秒时长格式化 |
| [`src/store.ts`](../src/store.ts) | `defineStore`（`secure` 模式持久化 `serverUrl`、`nickname`、`sessionToken`、`lastRoomId`、`listenEnabled`、`volume`、`muted`） |
| [`src/i18n.ts`](../src/i18n.ts) | `defineDictionary` 中英文双语词典 |
| [`src/protocol/types.ts`](../src/protocol/types.ts) | Yuzu v1 协议数据结构、`Envelope`、`YuzuError` |
| [`src/protocol/clock.ts`](../src/protocol/clock.ts) | 5 轮 `ping`/`pong` 选最小 RTT 校准时钟偏差，每 60s 自动重校准 |
| [`src/protocol/queue_protocol.ts`](../src/protocol/queue_protocol.ts) | `QueueReplica` 分块快照重组、`revision` 连续性校验与 `patch` 应用 |
| [`src/protocol/client.ts`](../src/protocol/client.ts) | WebSocket 连接状态机、15s 心跳、指数退避重连、`ref` 请求-响应匹配 |
| [`src/player/drift.ts`](../src/player/drift.ts) | `shouldBePositionMs` 计算与 `DriftCorrector`（基线偏置学习 + `>150ms` 纠偏） |
| [`src/player/renderer.ts`](../src/player/renderer.ts) | `AudioRenderer` 驱动 `HTMLAudioElement`、处理 `start_lead_ms` 负窗口与浏览器自动播放限制恢复 |
| [`src/player/lyrics.ts`](../src/player/lyrics.ts) | LRC/双语翻译解析与二分查找当前高亮行 |
| [`src/api/http.ts`](../src/api/http.ts) | 封装 `/api/v1/rooms`、`/capabilities`、`/search`、`/providers`、`/lyrics`、`/radio/catalog` |
| [`src/controller.ts`](../src/controller.ts) | 聚合 WS/HTTP/AudioRenderer，向 UI 暴露只读 `ObservableSource<YuzuControllerState>` |
| [`src/pages/index.tsx`](../src/pages/index.tsx) | 主页面（Now Playing、实时进度、队列、搜歌点歌、歌词、听众/电台、房间切换弹窗） |
| [`src/overlay.tsx`](../src/overlay.tsx) | `shell.overlay` 全局迷你浮条 |
| [`src/widget.tsx`](../src/widget.tsx) | `overview` 首页总览只读卡片 |
| [`src/settings.tsx`](../src/settings.tsx) | `settings` 插件配置页 |
| [`src/index.tsx`](../src/index.tsx) | `definePlugin` 入口，统一绑定 `ctx.effect` 生命周期 |

---

## 3. 核心交互流程

### 3.1 入房与同步起播流程

1. 用户在主页面或设置页点击连接（默认 `https://jukebox.yuna.welain.com`，昵称默认为 `Orahako Listener`）。
2. `YuzuController.connectAndJoin()` 建立 `/ws/v1` 连接，执行 `ClockSync.sync(5)` 校时。
3. 优先使用已保存的 `sessionToken` 做 WS `auth`；若失效或首次登录，使用 `nickname` 执行 Guest `auth` 并回写 `sessionToken`。
4. 调用 `room.join`，收到 `room.joined` 后并行拉取 `GET /api/v1/rooms/{id}/capabilities`、`/providers`、`/radio/catalog`；`controller`/`radio` 按钮严格按服务端返回的权限渲染。
5. 若开启「本机同听」（`listenEnabled`），`AudioRenderer` 根据 `playback.current.stream_url` 拉流并由 `DriftCorrector` 按 `ClockSync.serverNow()` 持续对齐；若触发浏览器自动播放拦截，浮条与主页面会提示一键恢复播放。

### 3.2 版本与发布约定

- **本地侧载**：运行 `npm run pack` 生成 `artifacts/community.yuzu-jukebox-0.1.0.zip`，在 Orahako App 的「我的 → 插件 → 安装 ZIP」中导入测试。
- **自定义服务器提醒**：若后续允许用户在界面中自由输入非 `jukebox.yuna.welain.com` 的自建域名，注意 Orahako 的 `ctx.http` 代理在 Web 端会校验 `manifest.hosts` 声明，需按目标实例补充 `hosts` 或引导使用原生 App / 同源代理。
- **二期扩展方向**：如需要账号身份而非 Guest 昵称，可追加 OIDC PKCE 登录流程对接 `/api/v1/auth/oidc`。

---

## 4. 验证命令

```bash
npm install
npm run check   # 依次执行 tsc --noEmit、node --test 单元测试、orahako pack 打包
```
