# ZoneSync · 时区随行

让 Chrome 和 Edge 中的普通网页按出口 IP 同步当地时区和首选语言。可以对所有网站生效，也可以只选指定网站或页面。扩展不会修改电脑时钟、系统时区、代理设置或浏览器菜单语言。

[直接加载的文件夹](extension/) · [日本出口示例](docs/japan.png) · [深色模式预览](docs/dark.png)

从 Git 获取项目后，可以直接加载 `extension` 文件夹。需要 ZIP 时，在仓库根目录运行 `python -B tools/package.py`，安装包会生成在 `dist/` 下。Git 保留扩展运行所需的预加载文件，忽略可重新生成的安装包和测试输出。

## 安装

1. 在 Chrome 地址栏输入 `chrome://extensions/`，或在 Edge 输入 `edge://extensions/`。
2. 开启**开发者模式**，点击**加载已解压的扩展程序**。Edge 的按钮也可能显示为**加载解压缩的扩展**。
3. 选择项目里的 `extension` 文件夹。若使用 ZIP，先解压，再选能直接看到 `manifest.json` 的文件夹。请保留这个文件夹，并在使用解压版时保持开发者模式开启，否则重新加载时浏览器可能停用扩展。
4. 把“时区随行”固定到工具栏。第一次查询成功后，弹窗会显示出口 IP 对应的时区、当地时间、UTC 偏移和推断的语言。

**从 v1.0.0 升级**时，保留原来的扩展目录。使用 ZIP 的用户将新版解压到该目录，覆盖同名文件，确保 `manifest.json` 仍在原位置。直接加载本项目 `extension` 的用户无需解压。打开扩展管理页，点击“时区随行”的**重新加载**，再刷新目标网页。原有清单、生效范围、总开关和检测间隔会保留。

适用于桌面版 Chrome 和基于 Chromium 的 Edge，建议使用 120 或更新版本。两种浏览器分别安装，设置各自保存在本地。可参考 [Chrome 官方安装说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world) 和 [Edge 官方安装说明](https://learn.microsoft.com/microsoft-edge/extensions/getting-started/extension-sideloading)。

> 默认启用自动查询，适用范围为所有普通网站。启用期间，查询服务会看到本次请求的公网 IP。下方列出了所用服务和本地保存的数据。

## 语言跟随 IP

v1.1.0 新增**语言跟随 IP**，安装和升级后默认开启。它与时区共用同一份网站清单和同一次 IP 查询。只想同步时区时，关闭弹窗中“语言跟随 IP”右侧的开关即可。

| 出口地区示例 | 网页首选语言 |
| --- | --- |
| 日本、韩国 | 日语 `ja-JP`、韩语 `ko-KR` |
| 美国、英国、新加坡 | 英语 `en-US`、`en-GB`、`en-SG` |
| 中国大陆、香港、台湾 | 中文 `zh-CN`、`zh-HK`、`zh-TW` |
| 加拿大 | 魁北克省用法语 `fr-CA`，其他地区默认英语 `en-CA` |

以日本出口为例，网页会读到 `navigator.language` 为 `ja-JP`，`navigator.languages` 为 `["ja-JP", "ja"]`，请求的 `Accept-Language` 为 `ja-JP,ja;q=0.9`。默认日期和数字格式也会随语言调整。网页明确指定的语言和时区保持不变。语言变化时，扩展会通知已打开的网页，相关接口见 [MDN 的语言偏好说明](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/languages)。

IP 只能提供大致地区。多语言地区使用预设的常用语言，无法判断个人偏好。查询返回有效时区但缺少可识别的国家或地区代码时，网页沿用浏览器原有语言。扩展不会翻译页面，网站也可能优先使用账号、网址或 Cookie 中的语言设置。切换出口后，请点击**立即同步**，等弹窗出现新的语言代码，再刷新目标页。

## 只对指定网页启用

打开目标网页，点击扩展图标，选**仅指定网站**。清单之外的网页沿用原来的时区和语言。清单为空时会暂停后台检测，添加第一条规则后恢复。

- **整个网站**可点首页的**添加网站**。例如在 `www.example.com/shop` 上添加后，`www.example.com` 的所有路径都会生效，其他子域名保持原样。
- **单个页面**请打开**管理清单**，点击**仅添加此页面**。如果已有整站或通配规则包含此页面，先移除那条较宽的规则。
- **手动添加**可在**管理清单**中输入以下格式，每次添加一条。点击规则右边的 × 即可删除。
- 选回**所有网站**会保留清单。关闭顶部**跟随 IP**开关会暂停检测，清除已缓存的 IP、时区和语言，同时保留网站规则与检测间隔。

| 输入示例 | 生效范围 |
| --- | --- |
| `example.com` | 仅该域名的所有路径，不包含 `www.example.com` |
| `*.example.com` | 主域名及其任意层级的子域名 |
| `https://example.com/order/42` | 仅该 HTTPS 页面，`/order/420` 不匹配 |
| `example.com/work/*` | 该域名下所有以 `/work/` 开头的路径 |
| `http://localhost:8080/*` | 仅本机 HTTP 的 8080 端口 |

未写协议时同时匹配 HTTP 和 HTTPS，未写端口时匹配所有端口。仅填域名与在域名后写 `/` 含义不同，`example.com/` 只匹配首页。路径区分大小写，路径通配符 `*` 只能放在末尾。忽略并且不保存 `?` 查询参数和 `#` 片段，因此无法用它们区分两个页面。多条规则满足任意一条即可生效。

以下两张图使用本地模拟的纽约出口和示例域名。

<img src="docs/main.png" width="340" alt="时区随行弹窗"> <img src="docs/sites.png" width="340" alt="指定网站和页面清单">

## 同步和验证

浏览器启动、启用扩展或网络恢复时会尝试查询。默认每 5 分钟检测一次，可选 2、5、15、30 或 60 分钟。休眠及浏览器后台调度会推迟定时检测。切换代理、VPN 或网络后可以点击**立即同步**。

- 使用浏览器内置的 IANA 时区规则计算夏令时和非整小时偏移。`Date.now()`、UTC 时间戳和网页显式指定的时区保持原有含义。
- 时区、语言或清单变化时会通知已打开的页面，不会自动刷新、关闭页面或提交表单。若网站缓存了旧时间或旧的日期格式化器，请手动刷新该页。
- 两个服务都不可用时，扩展显示提醒，继续沿用上次成功的时区和语言。首次查询就失败时使用浏览器原有设置。下一次定时检测或手动同步成功后自动恢复。
- 在目标网页上按 F12，打开控制台，分别查看 `Intl.DateTimeFormat().resolvedOptions()`、`navigator.languages` 和 `new Date().toString()`。在清单外的网页上重复检查以作对照。若出口地区与本机设置一致，两边结果相同是正常的。

## 权限与隐私

- 查询时优先使用 [ipwho.is](https://ipwhois.io/documentation)，失败后尝试 [ipapi.co](https://ipapi.co/api/)。两个服务都通过 HTTPS 从请求自身推断出口 IP。请求不携带浏览器 Cookie、来源页网址、网站清单或页面内容。扩展没有统计、广告和远程执行代码。
- 扩展在本地把查询结果中的 `country_code` 和 `region_code` 转换成语言标签，无需新增查询服务。它会保存开关、检测间隔、规则、最近的时区和语言标签、提供方、检测时间和错误状态。完整 IP 仅保存在当前浏览器会话，默认遮挡，点击眼睛图标可查看。不会保存 IP 变化历史或原始定位响应。
- 授予普通 HTTP 和 HTTPS 网站的访问权限用于在本机匹配网址、添加当前网站、查询 IP 并应用设置。`scripting` 用于预先加载时区与语言并更新已打开的标签页，`alarms` 用于定时检测，`storage` 用于保存设置和结果。
- 新增的 `declarativeNetRequestWithHostAccess` 权限用于让浏览器按规则设置 `Accept-Language` 请求头。扩展不改写 Cookie、身份验证信息或响应内容。有关权限和规则的说明见 [Chrome 请求规则文档](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)。
- `webRequest` 仅用于接收普通网页主文档的[响应到达通知](https://developer.chrome.com/docs/extensions/reference/api/webRequest#event-onHeadersReceived)，以便尽早为该标签页的子请求切换语言。代码只读取标签页编号、框架编号、目标地址和状态码，不读取请求体、响应体或头部内容，不拦截请求，也不记录浏览历史。
- 仅指定网站模式控制时区和语言在哪些页面生效。只要启用且清单非空，后台仍会定期检测，以便下次打开目标页时使用缓存的结果。普通页面中的规则检查脚本不会把清单或 IP 传给网页。

## 生效边界

- 嵌入页面跟随地址栏中的主页面。在指定模式下，嵌入页面可能要等到读取主页面规则后才更新。安装后首次取得结果前、遇到暂未收录的新时区名称时，最早运行的脚本可能先看到原有设置。
- 主页面请求直接匹配目标网址，页面发出的子请求按标签页匹配。在快速切换页面或单页应用切换路径时，浏览器更新标签页规则需要短暂时间，个别子请求可能沿用切换前的语言。
- 扩展处理网页主环境中的 `Date`、`Intl`、`navigator.language`、`navigator.languages` 和受支持的 `Temporal.Now` 等常用接口。浏览器内部页、扩展商店、其他扩展、Web Worker 和 Service Worker 的脚本环境不在覆盖范围内。网站按账号设置或服务器时间展示的内容也可能保持不变。
- IP 定位是近似结果。分流代理、按域名选择线路、不同 IPv4/IPv6 出口都可能让查询服务和目标网站看到不同 IP。扩展使用查询服务看到的出口，无法自动推断每个目标网站的独立线路。
- 如果弹窗显示未启用，请检查总开关、网站清单和浏览器为该扩展设置的网站访问权限。直接在浏览器中卸载或停用扩展后，请刷新已打开的网页以恢复原生脚本环境。

## 开发与复测

本版的 22 项单元测试覆盖时区、语言推断、网页规则、请求头规则清理和偏好恢复。浏览器测试使用 Chrome 158、Edge 159 和 Chromium 143。语言测试在本机 HTTP 服务器上核对请求头，IP 查询使用模拟响应。Chrome 和 Edge 还测试了关闭弹窗后的两分钟自动更新、重载后的离线缓存和从 v1.0.0 升级时的设置迁移。

扩展目录可以直接加载，无需构建或安装运行时依赖。`tools/zones.txt` 只提供 IANA 名称索引，偏移和夏令时规则来自浏览器。`extension/locales.js` 管理语言映射。`tools/generate-zones.mjs` 把时区名和语言标签拆成行和列，方便在 [Chrome 动态内容脚本](https://developer.chrome.com/docs/extensions/reference/api/scripting) 的 `document_start` 阶段通过本地文件同步传递设置。异步通道处理实时变更和未收录的名称。

| 命令 | 作用 |
| --- | --- |
| `node --test` | 在 Node.js 18+ 上运行离线单元测试 |
| `node tools/generate-zones.mjs` | 修改时区名称或语言映射后重新生成预加载文件 |
| `python -B tools/package.py` | 用 Python 3.9+ 标准库生成 ZIP，检查 CRC、清单、图标尺寸及逐文件内容 |
| `node tests/browser.mjs chrome msedge` | 在独立无头浏览器配置中验证界面、网页日期、网站规则、首次脚本和异常恢复 |
| `node tests/language-browser.mjs chrome msedge` | 用本机 HTTP 服务验证网页语言、实际请求头、多个标签页与清单范围 |
| `node tests/automatic.mjs chrome msedge` | 保持弹窗关闭，实际等待一次 2 分钟定时检测 |
| `node tests/reload.mjs chrome msedge` | 在临时配置内重载扩展，验证规则、定时器和离线缓存恢复 |

浏览器测试需在项目中安装 `playwright-core`，或让环境变量 `PLAYWRIGHT_CORE` 指向已安装的包目录。以上测试使用本地模拟页面与 IP 数据，并禁用测试配置的外部域名解析。真实服务的网络可用性需要在使用环境中验证。

若要直接测试 ZIP，将它解压到 `.test-output/v1.1.0/`，设置环境变量 `TEST_PACKAGED=1` 后运行浏览器测试。若要模拟升级，另将旧版解压到 `.test-output/v1.0.0/`，设置 `TEST_UPGRADE=1` 后运行 `tests/reload.mjs`。两者都要保证 `manifest.json` 位于相应版本目录的第一层。升级测试只在临时副本上覆盖文件。
