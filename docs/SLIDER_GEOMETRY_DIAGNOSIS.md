# 音量/进度滑动条错位：诊断与修复方案

> 现象：本插件（`community.yuzu-jukebox`）在 HyperOS (MIUIX) 外壳下的滑动条，圆点挂在胶囊外面、填充明显短于主题自己的滑动条；同一页面/同一主题里另一处滑动条却正常。
>
> 范围：本仓库 `src/pages/fullscreen-player.tsx`、`src/pages/index.tsx`、`src/settings.tsx` 使用的宿主 `Slider`；对照 `orahako-theme-miuix`（皮肤 `packages/miuix-core/src/primitives-skin.ts`、组件 `plugins/shell-miuix/src/components/miuix-slider.tsx`）与宿主 `orahako`（`packages/core/ui-primitives/src/slider.tsx`）。
>
> 状态：**已实施（插件自发布比例）**。皮肤（`orahako-theme-miuix/packages/miuix-core/src/primitives-skin.ts`：轨道厚 26px、thumb 盒子同厚 + 12px 圆点、range 两端按比例补圆头）与上游变量发布（`orahako/packages/core/ui-primitives/src/slider.tsx`）保留；本仓库改为自己发布比例（`src/slider-ratios.ts` + `src/slider.tsx`，四处滑动条全部改用该包装），不再依赖外壳观察器。实测见第五节。

## 一、结论

错位不是本仓库的代码问题，也不是宿主 Radix 的 bug，而是**主题插件内部存在同一视觉的两套实现**，其中给宿主控件套皮的那一套不等价：

| | 主题自带 `MiuixSlider`（正确） | 主题皮肤覆盖宿主 `Slider`（错位） |
|---|---|---|
| 源码 | `orahako-theme-miuix/plugins/shell-miuix/src/components/miuix-slider.tsx` | `orahako-theme-miuix/packages/miuix-core/src/primitives-skin.ts` |
| 结构 | 原生 `input[type=range]` + `div.miuix-slider-track/fill/dot` | 宿主 `SliderPrimitive.Root/Track/Range/Thumb`（Radix） |
| 定位来源 | React 算 `ratio` → CSS 变量 `--miuix-slider-ratio` | 完全交给 Radix：`left: calc(p% + offset px)` |
| 圆点行程 | `13px → W-13px` | `h → W-h`，`h` = thumb 渲染宽度的一半 |
| 胶囊填充 | `width: calc(26px + (100% - 26px) * r)`，恒比圆点中心多 13px | Radix 写的 `width: p%`（单 thumb 时实际是 `left: 0%; right: (100-p)%`），边缘落在 Radix 算出的圆点中心 |

两套模型**只在 `r = 0.5` 时碰巧重合**，两端各差约 6px，低值处胶囊差 26px。

96px 轨道（正是本插件 `fullscreen-player.tsx:69` 的 `<div className="w-24">` 音量条）实测：

| 值 | 填充右缘：Radix 皮肤 | 圆点中心：Radix 皮肤 | 填充右缘：Miuix 公式 | 圆点中心：Miuix 公式 |
|---|---|---|---|---|
| 0 | 0 | 7 | 26 | 13 |
| 20 | 19.69 | 23.4 | 40 | 27 |
| 50 | 48 | 48 | 61 | 48 |
| 72 | 68.77 | 66.04 | 76.4 | 63.4 |
| 95 | 90.49 | 84.9 | 92.5 | 79.5 |

## 二、Radix 的模型（皮肤默默继承的东西）

- `@radix-ui/react-slider`（经 `radix-ui@1.8.1` → `1.6.1`）把每个 thumb 包进 `<span style="position:absolute; left: calc(p% + offsetpx); transform: var(--radix-slider-thumb-transform)">`，根节点设 `--radix-slider-thumb-transform: translateX(-50%)`（`dist/index.mjs:515-522`）。
- `offset = getThumbInBoundsOffset(width, p) = halfWidth - linearScale([0,50],[0,halfWidth])(p)`，`linearScale` 不钳制（`dist/index.mjs:662-667`、`682-688`）。
- 净效果：圆点中心 = `h + (W-2h)·r`，即 **Radix 自己就已经按半个 thumb 内缩**。把 thumb 做成轨道高（26px），`h = 13`，公式变成 `13 + (W-26)r` —— 和 `MiuixSlider` 的行程逐像素相同。

症状 → 成因：

| 看到的样子 | 判据 | 含义 |
|---|---|---|
| 圆点左缘正好压在填充右缘 | `offset = 0`，即 `left: p%` 裸定位、wrapper 的 `translateX(-50%)` 未生效 | 旧版 Radix 产物 / 陈旧 bundle。**干净构建复现不出来** |
| 圆点居中但跨在胶囊圆头上，低值时圆点半悬在灰色区 | 两套模型不一致（上表） | 当前皮肤的真实行为，与 Radix 版本无关 |

截图里那种"整个挂在胶囊外"属第一行；本仓库/主题/宿主三者都不产生它，因此运行环境跑的是旧产物——这一条是**推断**，需要产物构建时间才能坐实。

## 三、已排除（不要重复排查）

- 宿主 CSS（`dist/_next/static/chunks/0rz43r886p2b3.css`）、主题两份 CSS、插件 `dist/tailwind.css` 都没有任何规则能去掉 wrapper 的 transform。
- 主题插件产物里 **0 处 Radix 代码**（`artifacts/community.shell.miuix-1.0.0.zip` 的 `dist/index.js` 只有 5 处外部 `"@orahako/ui-primitives"` import），不存在"插件打包了旧 Radix"。
- 主题产物里的皮肤与当前源码逐字一致（thumb 14px、无几何覆盖）→ 不是旧构建残留。
- 外壳内容容器没有 transform/zoom/contain：`.miuix-page-outlet` 只有 `display:flex; padding`（`chrome-styles.ts:178-185`）；`transform-origin: left top` 属于 `.miuix-topbar-large`，无关。

## 四、修复方案（皮肤 + 外壳；上游只增加变量发布）

### 1. 圆点居中：thumb 做成轨道高

```css
/* packages/miuix-core/src/primitives-skin.ts，替换现有 [data-slot="slider-thumb"] 块 */
[data-slot="slider-thumb"] {
  width: 26px;   /* = 轨道高，Radix 的 h 随之变成 13 */
  height: 26px;
  background-color: transparent;
  box-shadow: none !important;
}
[data-slot="slider-thumb"]::before {
  content: "";
  position: absolute; top: 50%; left: 50%;
  width: 12px; height: 12px; border-radius: 9999px;
  background-color: var(--m-color-slider-key-point-foreground);
  transform: translate(-50%, -50%);
}
```

这一步不依赖任何上游改动：Radix 的 `halfWidth - halfWidth/50*p` 自动变成 `13 - 26r`，圆点行程 = `13 + (W-26)r`。

### 2. 胶囊填充：给 range 补圆头

Radix 用 `left/right` 百分比定位 range，**`padding-right` 无效**（盒子被 `right` 卡住，而不是 `width`）。必须用伪元素延长：

```css
/* 单 thumb：range 左缘恒为 0，只需右端补 26px 的圆头 */
[data-slot="slider-range"][data-orientation="horizontal"]::after {
  content: "";
  position: absolute; top: 0; bottom: 0; left: 100%;
  width: calc(26px * (1 - var(--slider-ratio-to, 1)));
  border-radius: 9999px;
  background-color: inherit;
}
/* 多 thumb（区间滑动条）：range 左缘 = 首 thumb 的百分比，左端要补 26px·from */
[data-slot="slider-range"][data-orientation="horizontal"]::before {
  content: "";
  position: absolute; top: 0; bottom: 0; right: 100%;
  width: calc(26px * var(--slider-ratio-from, 0));
  border-radius: 9999px;
  background-color: inherit;
}
```

`--slider-ratio-to` 缺省 1、`--slider-ratio-from` 缺省 0 → 两个伪元素宽度均为 0 → 退回宿主原本几何，对没做第 3/4 步的宿主无害。垂直方向同构（`::after` 用 `bottom: 100%` + `height`，`::before` 用 `top: 100%` + `height`）。

### 3. 比例值的来源之一：外壳镜像 `aria-valuenow`（已实现，仅兜底其他插件）

插件读不到宿主组件的 props，但宿主 thumb 带 `aria-valuenow/min/max`。实现在 `orahako-theme-miuix/plugins/shell-miuix/src/slider-ratio.ts`，由 `miuix-shell.tsx` 的一个 `useEffect` 启动：

- `syncSliderRatios(root)`：读首/末 thumb 的 `aria-*`，写 `--slider-ratio-from/-to`；单 thumb 时 from 恒为 0（与 Radix 的 range 起点一致）。
- `observeSliderRatios(container)`：先同步一次现有滑块，再用 `MutationObserver{subtree, childList, attributes, attributeFilter:["aria-valuenow"]}` 覆盖后挂载的节点与拖动/键盘改值。
- 不覆盖宿主自己发布的值：模块用 `WeakSet` 记住自己写过的根，未写过的根若已有 `--slider-ratio-to` 则跳过（宿主新版会自己写，镜像随即让位）。

### 4. 插件自发布比例（已落地，本仓库的最终方案）

本仓库不再等宿主或外壳：`src/slider.tsx` 包装宿主 `Slider`，用 `src/slider-ratios.ts` 的 `sliderRatios(values, min, max)` 算出两个比例写进 `style`（调用方 `style` 仍可覆盖）。`fullscreen-player.tsx`、`pages/index.tsx`（进度条、房间音量、控制台音量）、`settings.tsx` 四处滑动条全部改用它，因此在 0.3.2 宿主 + 只装主题（无外壳观察器）时同样正确。

### 5. 上游暴露比例（已落地，作为第二道保险）

宿主 `orahako/packages/core/ui-primitives/src/slider.tsx` 在 `SliderPrimitive.Root` 的 `style` 上直接给变量（`{...ratios, ...style}`，调用方传入的 style 仍可覆盖）：

```ts
const span = max - min
const clampRatio = (value: number) => (span > 0 ? Math.min(1, Math.max(0, (value - min) / span)) : 0)
const ratios = {
  // 与 Radix 的 range 起点一致：单 thumb 为 0，多 thumb 为首 thumb 的比例
  "--slider-ratio-from": _values.length > 1 ? clampRatio(_values[0] ?? min) : 0,
  "--slider-ratio-to": clampRatio(_values[_values.length - 1] ?? min),
} as React.CSSProperties
```

语义与 Radix 内部一致：`to` = 末 thumb 的比例（range 右缘 = `to·W`），`from` = range 左缘的比例（单 thumb 为 0，多 thumb 为首 thumb 比例）。这样皮肤只需两行 calc，不需要知道 thumb 数量。

宿主发布后，第 3 步的镜像自动让位（`WeakSet` 判定），两条路得到同一结果（实测两模式逐点相同）；第 4 步的内联 style 又会覆盖宿主值，值相同，无冲突。

## 五、验证方法

独立复现环境（不含宿主构建、不装插件）：`E:/items/nether/projects/orahako/_slider-repro/`

```bash
cd E:/items/nether/projects/orahako/_slider-repro
# esbuild 从 entry 所在目录解析依赖，需要能看见宿主的 node_modules：
powershell -NoProfile -Command "New-Item -ItemType Junction -Path 'node_modules' -Target 'E:\items\nether\projects\orahako\orahako\node_modules'"
E:/items/nether/projects/orahako/orahako/node_modules/.pnpm/@esbuild+win32-x64@0.28.2/node_modules/@esbuild/win32-x64/esbuild.exe \
  entry.tsx --bundle --outfile=out.js --jsx=automatic
python -m http.server 8811 --bind 127.0.0.1
# http://127.0.0.1:8811/index.html
```

- `entry.tsx` 内联了宿主 `Slider` 的真实 class 字符串，并在宿主 CSS 之后注入 `buildMiuixTokensCss({scope:"theme"}) + buildMiuixPrimitivesSkinCss({scope:"theme"})`。
- 两套模式各渲染一遍：`published`（内联第 4 步的变量，等价新版宿主）与 `mirrored`（不写变量，页面 `useEffect` 里跑 `observeSliderRatios()`，等价旧版宿主 + 外壳镜像）。
- 判据（用 `getBoundingClientRect` 量 `[data-slot="slider-track"]`、`[data-slot="slider-range"]`（含其 `::after` 宽度）、`[data-slot="slider-thumb"]`）：
  - `dotCx = 13 + (W-26)·r`
  - `fillRight = 26 + (W-26)·r`（±2px，1px 轨道边框）
  - 矩阵：宽度 96 / 384 × 值 0 / 20 / 50 / 72 / 95。
- 实测（W=96，`published` 与 `mirrored` 两模式数值**完全相同**）：

| 值 | dotCx 实测/公式 | fillRight 实测/公式 |
|---|---|---|
| 0 | 13 / 13 | 26.67 / 26 |
| 20 | 27 / 27 | 40.4 / 40 |
| 50 | 48 / 48 | 61 / 61 |
| 72 | 63.4 / 63.4 | 76.1 / 76.4 |
| 95 | 79.5 / 79.5 | 91.9 / 92.5 |

  圆点逐点相等；填充右缘误差 ≤0.7px，全部来自轨道那 1px 描边（range 的包含块是描边内的 94.67px，而 thumb 行程按 96px 算）。`fillRight - dotCx` 在 12.4–13.7 之间（描边带来的 1.33·r 线性偏差），视觉上不可分辨。
- 复现页缩放：`w-96`（24rem）实测 535.3px，说明该浏览器根字号约 22.3px；公式与实测在同一坐标系内比较，结论不受影响。
- 注意：Playwright MCP 的截图只能写到 `C:/Users/Benincasamatch/.playwright-mcp/` 下（其 allowed roots）。

## 六、与本仓库的关系

- 受影响位置：`src/pages/fullscreen-player.tsx:69`（`w-24` 音量条）、`src/pages/index.tsx:483,558,1126`、`src/settings.tsx:133` —— 全部是宿主 `Slider`。
- 本仓库**已改动**：新增 `src/slider-ratios.ts`（纯函数，可测）、`src/slider.tsx`（包装宿主 `Slider`，发布 `--slider-ratio-from/-to`），并替换 4 处调用（`src/pages/index.tsx`、`src/pages/fullscreen-player.tsx`、`src/settings.tsx`）；测试 `tests/slider-ratios.test.ts`。仍复用宿主的触控/键盘/无障碍实现，`data-slot` 契约不变。
- 依赖关系：填充胶囊由**皮肤**画（1.0.2 起），比例由**插件**发布；只装 1.0.1 皮肤（无圆头）时比例无用，此时滑动条退回 1.0.1 的旧观感。
- 回归：`pnpm test`、`pnpm typecheck`，并在装有 HyperOS (MIUIX) 外壳的环境里目视音量条两端与中段（0/50/100）。主题侧对应测试：`packages/miuix-core/tests/primitives-skin.test.ts`（几何）与 `plugins/shell-miuix/tests/slider-ratio.test.ts`（镜像）。

## 七、核心证据表

| 论点 | 证据 | 状态 |
|---|---|---|
| 出问题的滑动条是宿主 Radix `Slider`，非主题自带组件 | `src/pages/fullscreen-player.tsx:69` 使用 `Slider`（来自 `@orahako/ui-primitives`），容器 `w-24` = 96px，与截图尺度一致 | 已证 |
| 主题插件只对宿主控件套皮，不带 Radix | 插件产物 `dist/index.js` 中 `radix*` 命中 0；`"@orahako/ui-primitives"` 5 处外部 import | 已证 |
| 皮肤与主题自带组件是两套不等价实现 | `primitives-skin.ts` 的 `[data-slot="slider-*"]` 与 `miuix-slider.tsx` + `.miuix-slider-*`（`chrome-styles.ts:811-890`）对照 | 已证 |
| 两套模型仅 r=0.5 重合，两端差约 6px | 96px 轨道实测表（本文第一节） | 已证 |
| Radix 已按半个 thumb 内缩 | `@radix-ui/react-slider@1.6.1` `dist/index.mjs:515-522,662-667,682-688` | 已证 |
| 截图那种"圆点全在胶囊外"= wrapper transform 未生效 | 干净构建复现中 `wrapTransform` 恒为 `matrix(1,0,0,1,-7,0)`；三方 CSS 均无剥离规则 | 部分（机制已证，运行环境未证） |
| 插件内方案可做到与自带组件逐像素一致 | 独立复现实测 dotCx 逐点相等、fillRight 误差 ≤0.9px | 已证（方案已验证，未落地） |
| 修复不得不动上游 | 第 1、2 步与上游无关；第 3 步用 DOM 镜像替代 | 已证 |
| 修复落地后圆点逐点等于 Miuix 公式 | `_slider-repro` 实测 W=96：13/27/48/63.4/79.5，两模式相同 | 已证（已落地） |
| 旧版宿主（无变量）也能正确 | `mirrored` 模式（只靠 `observeSliderRatios`）数值与 `published` 完全相同 | 已证 |
| 插件自发布比例即可修正（不依赖外壳） | `_slider-repro` 三模式实测 W=96：`broken`（无变量）fillEnd 0.7/19.6/48/68.8/90.6，`plugin`（用本仓库 `sliderRatios`）26.7/40.4/61/76.1/91.9，dot 两种模式均逐点等于 13+(W-26)p | 已证（已落地） |

## 八、后期修正（2026-12-08，主题 1.0.5）

第五至七节记录的"按比例补圆头"（`[data-slot="slider-range"]::before/::after` + `--slider-ratio-from/-to`）在真机上仍会露出**两个圆头相接的缺口**：range 的圆角半径（轨道内框 24.4px 的一半 12.2）小于圆头的 13，两者在胶囊上下边缘的 1–2px 处互相让开，看上去像"两个蓝色圆筒套在一起"。

1.0.5 改成不依赖任何比例的画法：**圆点自己就是胶囊的端帽**。

- `primitives-skin.ts`：range 只圆起点一端（横向 `border-radius: 9999px 0 0 9999px`，纵向 `0 0 9999px 9999px`），末端保持方角；thumb 盒子（=轨道厚度 26px）涂 `--m-slider-fill`（默认 `var(--m-color-primary)`），方角端点被这枚 26px 圆盘整个盖住，union 即为一枚完整胶囊。
- Radix 已把圆点中心内缩半个 thumb 盒，所以"端点 = 圆点中心"本就等于 Miuix 的"端点 = 中心 + 13px"，无需知道当前值；`_slider-repro` 实测（W=96，内框 94）：0/20/50/72/95 → 胶囊右缘 46/81/81…= 中心 +13，逐点成立，误差 ≤0.8px（仍来自那 1px 描边）。
- 多圆点（range slider）由首、末两个圆盘各补一端（选择器 `> span:nth-of-type(2)` 与 `> span:last-of-type`）。
- 因为不再读 `--slider-ratio-*`，外壳侧的 DOM 镜像 `plugins/shell-miuix/src/slider-ratio.ts` 与其测试已删除；宿主 0.3.5 的变量发布与本仓库 `src/slider-ratios.ts` 保留，用于兼容 1.0.4 及更早的皮肤（那些版本只认比例，认不出圆盘）。
- 同版修正：数字框（宿主 `Input`）在卡片上"看不见"——皮肤把 `[data-slot="input"]` 的填充换成 `surface-container-highest`（#303034），并用重复属性选择器 `[data-slot="input"][data-slot="input"]` 提高特异性，保证无论宿主管用类 `.bg-card` 与本样式表谁先谁后都能压过；插件内联 style 仍可覆盖。
- 回归：`pnpm test`、`pnpm typecheck`（主题 7 文件 144 例全绿），`_slider-repro` 目视 0/20/50/72/95 + 纵向，截图见 `C:/Users/Benincasamatch/repro-v2.png`。
