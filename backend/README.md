# 本地记账后端

本次只实现 backend/，根目录规划文档是原始规划；本次用户指令授权后端实现，接口仍以 ../SPEC.md 为准。

采用 Python 3.10+ 标准库（WSGI、sqlite3、unittest），无第三方依赖。金额使用整数分，汇总使用 Python 精确整数并检查 JSON 安全整数上限。SQLite 事务提交后才返回新增成功；日月统计由一次 SELECT 的结果计算。

在仓库根目录运行：

```powershell
python backend/server.py
# 自定义文件与端口（相对路径相对于当前工作目录）
python backend/server.py --db backend/data/ledger.sqlite3 --port 8765
# 自动化测试
python -m unittest discover -s backend/tests -v
```

固定监听 127.0.0.1，默认端口 8765，默认数据文件为 backend/data/ledger.sqlite3（相对于 server.py，切换工作目录不会改变默认账本）。退出用 Ctrl+C。首次启动创建目录和表，后续启动保留数据。真实数据目录及 SQLite 附属文件已忽略；不提供加密、自动备份或迁移工具。

接口：POST /api/entries、GET /api/entries?month=YYYY-MM、GET /api/monthly-summary?month=YYYY-MM。采用 SPEC.md 的成功与错误结构，不新增端点。请求正文必须是 UTF-8 application/json，金额必须为 JSON 整数，拒绝浮点形式、布尔值、未知字段；备注按 Unicode 码点计数。正文大小上限 1 MiB，超出返回 400 VALIDATION_ERROR；不支持传输分块请求。

本次不托管前端、不设置跨域许可。后续前端应通过同源代理访问上述端口；前端集成尚未验证。重复 POST 会产生不同记录，请勿在超时后自动重试。

测试通过回环地址临时端口访问真实 WSGI 服务，全部数据库位于临时目录。覆盖契约校验、日月汇总、排序、隔离、存储失败、溢出和独立进程重启持久化，不访问默认账本。
