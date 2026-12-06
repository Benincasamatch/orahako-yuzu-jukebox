# 上游 `Youwenqwq/orahako` PR 草稿与配套 Issue 模板

> 本文档包含两个可直接拆分为独立提交的 **PR 草稿**（改动边界清晰、向后兼容、可直接落地），以及对应的 **Feature Issue 模板**，方便按需提交至 `https://github.com/Youwenqwq/orahako`。
>
> **提交记录**：
> - PR #1 已提交：https://github.com/Youwenqwq/orahako/pull/35 （分支 `Benincasamatch:feat/http-rest-methods`）
> - PR #2 已提交：https://github.com/Youwenqwq/orahako/pull/36 （分支 `Benincasamatch:fix/overview-provider-independent-and-icon`）

---

## PR #1 草稿（核心推荐）：扩展 `ctx.http` 支持完整 REST 方法并修复代理/原生中止缺陷

### PR Title

```text
feat(http): support PUT/PATCH/DELETE/HEAD methods, proxy CORS Authorization header, and Capacitor AbortSignal
```

### PR Description（可直接复制提交）

```markdown
## 背景与动机

在开发第三方 `providerIndependent` 插件（如 `community.yuzu-jukebox`）对接现代 REST API 时，服务端普遍使用 `PUT`、`PATCH`、`DELETE`、`HEAD` 方法以及 `Authorization: Bearer <token>` 请求头。

目前 `ctx.http`（`PluginHttpService`）存在以下限制：

1. **HTTP 方法仅限于 `"GET" | "POST"`**：`HttpRequest.method`、`NetworkActivityEntry`、`NetworkActivityRecord`、`NetworkActivitySink.beginRequest` 与 Web 代理 `preflightResponse` 均硬编码仅允许 `GET`/`POST`，导致插件不得不绕过 `ctx.http` 直接调用浏览器 `fetch()`；而许多自建服务端默认关闭 CORS，造成 Web 端请求失败，也无法纳入 Orahako 的网络活动追踪与 `http/request` 管线。
2. **Web 代理 CORS 预检缺少 `Authorization` 头**：`website/edge-functions/api/proxy.js` 虽然在转发阶段已透传 `Authorization`，但 `OPTIONS` 预检响应的 `Access-Control-Allow-Headers` 漏掉了 `Authorization`，跨域场景下带 Bearer Token 的请求会在预检阶段被浏览器拦截。
3. **重定向规则未区分 `HEAD`**：`followRedirects` 在 `303` 响应时无条件将方法改写为 `GET`（按 RFC 9110，`HEAD` 应保持为 `HEAD`）。
4. **Capacitor 端运行中的请求不响应 `AbortSignal`**：`capacitorHttpSend` 仅在调用 `CapacitorHttp.request` 之前检查一次 `req.signal?.aborted`，请求发出后触发 abort 不会立即 reject，导致取消搜索/轮询时调用方需一直等到超时。

## 改动摘要

### 1. `@orahako/sdk`（HTTP 类型与重定向语义）
- **`packages/core/sdk/src/http.ts`**
  - 新增并导出 `export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD"`。
  - 将 `HttpRequest.method`、`NetworkActivityEntry.method`、`NetworkActivityRecord.method` 与 `NetworkActivitySink.beginRequest` 的方法类型从 `"GET" | "POST"` 放宽为 `HttpMethod`。
- **`packages/core/sdk/src/cookie.ts`**
  - 在 `followRedirects` 中将 `303` 重写条件调整为：
    ```ts
    if (
      (response.status === 303 && currentMethod !== "GET" && currentMethod !== "HEAD") ||
      ((response.status === 301 || response.status === 302) && currentMethod === "POST")
    ) {
      currentMethod = "GET"
      currentBody = undefined
      currentHeaders = stripBodyHeaders(currentHeaders)
    }
    ```
    确保 `HEAD` 在 `303` 重定向时维持 `HEAD`，同时 `PUT`/`PATCH`/`DELETE` 在 `303` 时正确降级为 `GET` 并剥离请求体与 `Content-Type`/`Content-Length`。

### 2. `@orahako/runtime-http`（活动记录与传输层）
- **`packages/runtime/http/src/activity.ts`**
  - `HttpActivityRecorder.beginRequest(url: string, method: HttpMethod)` 与相关内部签名改用 `HttpMethod`。
- **`packages/runtime/http/src/transport.ts`**
  - `proxyHttpSend`：当 `req.method === "GET" || req.method === "HEAD"` 时强制不传 `body`，避免浏览器 `fetch()` 抛出 `TypeError`。
  - `capacitorHttpSend`：
    - 同样在 `GET`/`HEAD` 时不附带 `data`。
    - 通过监听 `req.signal` 的 `abort` 事件与 `CapacitorHttp.request(options)` 竞争（并在请求完成后清理监听器），使运行中取消能立即抛出标准 `DOMException("The operation was aborted.", "AbortError")`。

### 3. Web Edge Proxy
- **`website/edge-functions/api/proxy.js`**
  - 更新 `preflightResponse`：
    - `Access-Control-Allow-Methods`: `'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS'`
    - `Access-Control-Allow-Headers`: 增加 `Authorization`
  - （上游转发逻辑第 287–294 行已支持任意 `request.method` 且已处理 `HEAD` 无 body，无需额外改动。）

## 具体代码参考（关键片段）

```ts
// packages/core/sdk/src/http.ts
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD"
```

```ts
// packages/runtime/http/src/transport.ts（capacitorHttpSend 中增加运行中 abort 监听）
function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    return Promise.reject(new DOMException("The operation was aborted.", "AbortError"))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException("The operation was aborted.", "AbortError"))
    }
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      }
    )
  })
}
```

```js
// website/edge-functions/api/proxy.js (preflightResponse)
'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
'Access-Control-Allow-Headers':
  'Authorization, Content-Type, X-Requested-With, X-Proxy-Cookie, X-Proxy-Ua, X-Proxy-Referer, X-Proxy-Origin, X-Proxy-Target, X-Proxy-Manual-Redirect, X-Activation',
```

## 兼容性与影响评估

- **完全向后兼容**：`HttpMethod` 是 `"GET" | "POST"` 的超集，既有插件代码无需修改。
- **安全性不变**：Web 代理的 `ALLOWED_HOSTS`、`ALLOWED_ORIGINS`、非默认端口校验与 `SKIP_REQUEST_HEADERS` 均保持原样；跨域重定向仍经由 `stripCrossOriginHeaders` 自动剥离 `Authorization`。

## 测试计划

- [ ] 单元测试（`packages/core/sdk`）：
  - `followRedirects` 对 `PUT`/`PATCH`/`DELETE` 遇到 `303` 降级为 `GET` 并剥离 body/headers；遇到 `307`/`308` 保留原方法与 body；`HEAD` 遇到 `303` 保持 `HEAD`。
- [ ] 单元测试（`packages/runtime/http`）：
  - `executeTransportHop` 覆盖 `PUT`/`PATCH`/`DELETE`/`HEAD` 在 Web Proxy 与 Capacitor 两条路径的参数透传，且 `HEAD` 不带 body。
  - `capacitorHttpSend` 在请求进行中触发 `AbortController.abort()` 时立即 reject `AbortError` 且移除事件监听。
  - `HttpActivityRecorder.beginRequest` 正确记录新 HTTP 方法。
- [ ] Edge Proxy 单元测试 / 手动验证：
  - `OPTIONS` 预检返回包含 `PUT, PATCH, DELETE, HEAD` 与 `Authorization`。
- [ ] 全仓 `typecheck` / `test` / `build` 通过。
```

---

## PR #2 草稿（可独立提交的快速修复）：修复 `overview` 对 `providerIndependent` 卡片的支持与缺 `icon` 崩溃

### PR Title

```text
fix(overview): respect providerIndependent widgets and guard missing icon in layout editor
```

### PR Description（可直接复制提交）

```markdown
## 问题描述

在为 Orahako 编写 `providerIndependent: true` 的第三方插件并注册 `overview` 首页卡片时，发现两个宿主侧问题：

1. **教务源白名单误隐藏 `providerIndependent` 卡片**
   - `packages/plugins/overview/src/page.tsx` 中的 `isWidgetSupportedByProvider` 直接调用 `supportsPlugin(provider?.supportedPlugins, widget.pluginId)`，未考虑注册插件的 `manifest.providerIndependent === true`。
   - 一旦当前教务 provider 配置了 `supportedPlugins` 白名单，所有第三方独立工具卡片都会被错误过滤。
2. **布局编辑器对缺少 `icon` 的 widget 未做防御，导致直接崩溃**
   - `packages/plugins/overview/src/editor.tsx`（第 170、227、455 行）无条件渲染 `<Icon className="size-4" />`。
   - 由于 `@orahako/academic-sdk` 未纳入 `PLATFORM_MODULES`，第三方外部插件只能自声明 `OverviewService` 类型，一旦未传 `icon` 字段，打开首页布局编辑器就会触发 React 运行时异常。

## 改动摘要

1. **`packages/plugins/overview/src/page.tsx`**
   - 在 `isWidgetSupportedByProvider` 中接入插件清单（或 widget 贡献上的 `providerIndependent` 标志）：当对应插件声明 `providerIndependent: true` 且 widget 未声明教务 `slice`/`capability` 依赖时，跳过 `provider?.supportedPlugins` 过滤。
2. **`packages/plugins/overview/src/editor.tsx`**
   - 对 `widget.icon` 提供安全兜底（例如默认图标 `LayoutGrid` 或 `widget.icon ? <Icon ... /> : <LayoutGrid ... />`），避免任意第三方 widget 导致整个布局编辑器白屏。
3. **（可选延伸）**
   - 讨论是否将 `OverviewWidgetSpec` 与常用 `shell.*` slot 契约（如 `shell.overlay`、`shell.header.actions`、`shell.sidebar.footer`）提取/镜像到 `@orahako/sdk`，避免外部插件重复手写 `declare module`。

## 测试计划

- [ ] 新增单测：provider 存在 `supportedPlugins: ["builtin.schedule"]` 时，`providerIndependent: true` 的外部 widget 仍通过 `isWidgetSupportedByProvider`。
- [ ] 新增单测：`widget.icon` 为 `undefined` 时，布局编辑器正常渲染默认图标而不抛出异常。
```

---

## 附录：建议同步提交的 4 个 Feature Issue 提纲

以下事项涉及较大范围的架构或 Android 原生改动，建议先开 Issue 与维护者对齐设计，再决定是否提 PR：

### Issue A：`feat(native): add native.media-playback@1 capability for background audio and MediaSession`
- **场景**：音频/听歌类插件（如 `community.yuzu-jukebox`）在 Android 切后台或锁屏后，WebView `<audio>` 会受省电/Doze 限制被暂停或杀进程，且 `navigator.mediaSession` 无法提供稳定的 Android `MediaStyle` 锁屏通知与音频焦点管理。
- **建议能力**：沿用现有 `NativeCompanion` + `manifest.nativeCapabilities` 机制新增 `native.media-playback@1`：
  - 声明并按需启停 `FOREGROUND_SERVICE_MEDIA_PLAYBACK`；
  - 暴露原生 `MediaSession` 元数据更新（标题、歌手、封面、进度、播放状态）与操作回调事件（`play`/`pause`/`next`/`previous`/`seek`）；
  - 透传 `AudioFocus` 丢失/恢复与 `ACTION_AUDIO_BECOMING_NOISY`（拔耳机）事件。

### Issue B：`feat(auth,deep-link): expose external browser (Custom Tabs) and plugin deep-link callback API`
- **场景**：第三方插件接入 OIDC/OAuth2 时，由于宿主无 `@capacitor/browser` / `openUrl` 且 Android Deep Link 写死 4 个教务 host、`parseDeepLinkRoute` 明确拒绝 query/fragment，导致无法完成标准 Authorization Code + PKCE 回调，只能退回并非所有 IdP 都开启的 Device Flow；同时也不支持房间链接直达。
- **建议能力**：
  - `ctx.native.openExternalUrl(url)`（Android 走 Chrome Custom Tabs，Web 走 `window.open`）；
  - 允许插件注册 deep-link 回调（如 `orahako://plugin/<pluginId>/...`）并透传 path/query 参数（同时校验来源与注册归属）。

### Issue C：`feat(shell,native): coordinate shell.overlay bottom inset and expose immersive system bars API`
- **场景**：
  1. `shell.overlay` 渲染在 `<main>` 外部，宿主仅维护 `--mobile-bottom-nav-height`，未提供 `--shell-overlay-height` 或底部避让协调，导致全局迷你播放条遮挡其他页面底部内容，桌面端也未避让侧边栏。
  2. 全屏播放器需要隐藏移动端系统状态栏/导航栏（`WindowInsetsControllerCompat.hide(systemBars())`），以及希望 `PageSpec.fullscreen` 在不破坏返回栈（不强制 `root: true`）的前提下允许隐藏壳层顶栏/侧栏。

### Issue D：`feat(store,storage): expose persistence error hooks / partialize in defineStore and namespace storage.mediaFs`
- **场景**：
  1. `defineStore`（`packages/core/sdk/src/store.ts:127-131,191-193`）静默吞掉存储读写异常，导致依赖 `secure` 存储的插件无法在加密/落盘失败时提醒用户；同时缺少 `partialize` 或写入防抖，高频状态更新会反复触发 Android `KeyStore` 加密与同步 `SharedPreferences.commit()`。
  2. `ctx.storage.mediaFs`（`packages/runtime/storage/src/index.ts:87-93`）未按 `pluginId` 做目录前缀隔离，存在多插件文件覆盖风险。
  3. 明确暴露 `secure` 存储真实安全级别（原生硬件加密 vs Web 降级明文 `localStorage` vs 内存降级），方便插件向用户准确提示。
