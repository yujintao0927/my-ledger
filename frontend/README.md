# 日常账本前端

本次仅实现 frontend/，按根目录 SPEC.md 使用同源 API，不提供业务后端或本地账目存储。

## 运行

使用 Node.js 22 或更高版本，无需安装依赖。在仓库根目录运行：

```powershell
node frontend/dev-server.mjs
```

打开 http://127.0.0.1:5173 。未连接后端时显示明确的读取失败状态，不生成演示账目。

接入后端时，先确认后端实际监听地址，再设置 LEDGER_API_ORIGIN 为其本机 HTTP 源地址，重新运行上述命令。前端预览服务将 /api/ 原样转发到该地址，避免跨域；不猜测后端端口。FRONTEND_PORT 可修改预览端口。服务仅监听 127.0.0.1。

正式集成可由后端或同源静态服务托管 index.html、styles.css、app.js、domain.mjs，无需运行预览服务。前端没有持久化数据文件，实际保存由后端负责。

## 接口与行为

- POST /api/entries：仅发送 type、amountFen、occurredOn、note，要求 HTTP 201 及完整 Entry。
- GET /api/entries?month=YYYY-MM：展示全量明细并保留后端排序。
- GET /api/monthly-summary?month=YYYY-MM：展示收入、支出、净结余、笔数和 daily 全月柱状图。
- 金额字符串以 BigInt 精确转换为整数分，拒绝超限和超过两位小数；展示固定两位小数。
- 日期使用电脑本地今天，按 occurredOn 归属，不转换时区；支持 0001–9999 年与公历闰年。
- 备注 trim 后按 Unicode 码点计数，最多 200。
- 保存期间禁用表单；失败保留输入。网络中断、超时和不确定响应不自动重试，提示先检查明细。
- 保存成功清空金额、备注并保留类型、日期；刷新当前月份，跨月保存提示目标月份且不切换。
- 月份切换取消旧请求并以请求序号屏蔽过期结果；读取失败不展示伪造的零统计。
- 图表使用 API daily，不从明细重算。每日两根柱、图例、完整日期、金额纵轴、键盘焦点和逐日读数；窄屏可横向滚动。

## 验证

```powershell
node --test frontend/domain.test.mjs
node --check frontend/app.js
node --check frontend/dev-server.mjs
```

浏览器验证可使用隔离的模拟响应，覆盖空月、收支、月份切换、保存、失败和窄屏。模拟数据仅用于测试，不写入真实账本。实际后端持久化和重启验证需在后端完成后联调。


## 浏览器回归检查

browser-smoke.js 是仅供验证的脚本，不被页面加载，也不由预览服务托管。使用 Orca 的本地预览标签，在未配置 LEDGER_API_ORIGIN 的预览服务中先重新加载页面，然后执行：

```powershell
orca eval --page <预览标签的 browserPageId> --expression (Get-Content -Raw -Encoding UTF8 frontend/browser-smoke.js) --json
```

脚本仅在当前标签拦截 fetch，使用内存数据检查 13 项行为，不发送真实记账请求。检查完成后重新加载页面即可恢复真实接口，测试数据随之消失。

本次验证：8 项 Node 测试、13 项浏览器模拟接口检查通过；已检查 1280px 桌面与 390px 窄屏截图，窄屏整页宽度与视口一致，图表可单独横向滚动。未执行真实后端联调及重启持久化测试，本工作区当前没有 backend/ 实现。
