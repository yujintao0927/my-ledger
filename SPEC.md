# 前后端接口约定（第一版）

本文件定义未来实现的接口，不表示接口已经存在。功能范围见 PLAN.md，施工限制见 AGENTS.md。

## 通用约定

- 前缀：`/api`。网页与本地后端优先同源；端口与技术栈在开发前确定。
- 请求和响应使用 UTF-8 JSON，带 JSON 正文时使用 `Content-Type: application/json`。
- 字段统一使用 camelCase。第一版不提供登录或身份字段，仅允许本机使用。
- 所有接口字段以本文件为准，不依赖框架的默认错误格式。
- 接口路径不带末尾斜杠。当前三个接口之外不增加业务端点。

## 数据字段

一笔记录 Entry：

| 字段 | 类型 | 含义与规则 |
| --- | --- | --- |
| id | string | 后端生成的唯一、非空标识；前端当作不透明字符串 |
| type | string | 只允许 `income`（收入）或 `expense`（支出） |
| amountFen | integer | 正整数，单位分，范围 1～999999999（最多 9999999.99 元） |
| occurredOn | string | 账目日期，严格为 `YYYY-MM-DD`，年份 0001～9999 且必须是有效公历日期 |
| note | string | 备注；去除首尾空白后最多 200 个 Unicode 码点，空备注返回空字符串 |
| createdAt | string | 后端生成的 RFC 3339 UTC 时间，例如 `2026-12-07T02:30:00Z` |

日期与金额口径：

- `month` 严格为 `YYYY-MM`，年份范围与 occurredOn 一致，月份为 01～12。
- 统计按 occurredOn 所在的自然月和日期计算，不按 createdAt，也不将账目日期做时区转换。
- 界面上的“今天”和默认月份来自运行网页的电脑本地日期。
- 界面输入元，例如 `25.50`，转成 `amountFen: 2550`；最多两位小数，超出时拒绝，不偷偷四舍五入。
- 前端转换和后端汇总均使用精确整数运算，不用浮点乘法直接处理金额。展示固定两位小数。
- 汇总值也必须是 JSON 安全整数（绝对值不超过 9007199254740991）；计算中不得溢出，超出返回 500 `AMOUNT_OVERFLOW`，不返回失真数字。

## 1. 保存一笔记录

`POST /api/entries`

请求正文：

```json
{
  "type": "expense",
  "amountFen": 2550,
  "occurredOn": "2026-12-07",
  "note": "午饭"
}
```

- type、amountFen、occurredOn 必填；note 可省略，默认空字符串。
- 不接受 null、不匹配的类型或未约定字段；客户端不能指定 id、createdAt。
- 金额字符串、非整数数值、0、负数或超出范围的金额均无效。
- 校验失败不写入；只有持久化成功才返回成功。

成功：HTTP `201`，正文为完整 Entry：

```json
{
  "id": "entry_001",
  "type": "expense",
  "amountFen": 2550,
  "occurredOn": "2026-12-07",
  "note": "午饭",
  "createdAt": "2026-12-07T02:30:00Z"
}
```

第一版没有幂等键：重复 POST 会产生不同记录。前端保存期间禁用按钮；超时后不自动重试，提示先检查明细。

## 2. 读取某月明细

`GET /api/entries?month=2026-12`

month 必填，仅允许出现一次。成功：HTTP `200`。

```json
{
  "month": "2026-12",
  "items": [
    {
      "id": "entry_001",
      "type": "expense",
      "amountFen": 2550,
      "occurredOn": "2026-12-07",
      "note": "午饭",
      "createdAt": "2026-12-07T02:30:00Z"
    }
  ]
}
```

- 按 occurredOn 降序，再按 createdAt 降序，同值时按 id 字符串升序，保持顺序稳定。
- 无记录时 items 为 `[]`。
- 第一版返回所选月份全部明细，不分页、不截断；以后有性能需求时再明确分页契约。

## 3. 读取月统计与柱状图数据

`GET /api/monthly-summary?month=2026-12`

month 必填，仅允许出现一次。成功：HTTP `200`。响应字段如下：

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| month | string | 查询月份 |
| incomeFen | integer | 月收入总额，单位分，非负 |
| expenseFen | integer | 月支出总额，单位分，非负 |
| balanceFen | integer | incomeFen 减 expenseFen，可为负 |
| entryCount | integer | 当月记录笔数，非负 |
| daily | array | 该月全部日期的日统计，按日期升序 |
| daily[].date | string | `YYYY-MM-DD`，每个日期恰好出现一次 |
| daily[].incomeFen | integer | 当日收入，单位分，非负 |
| daily[].expenseFen | integer | 当日支出，单位分，非负 |

完整的空月份示例（2027 年 2 月共 28 天）：

```json
{
  "month": "2027-02",
  "incomeFen": 0,
  "expenseFen": 0,
  "balanceFen": 0,
  "entryCount": 0,
  "daily": [
    { "date": "2027-02-01", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-02", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-03", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-04", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-05", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-06", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-07", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-08", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-09", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-10", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-11", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-12", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-13", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-14", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-15", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-16", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-17", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-18", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-19", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-20", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-21", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-22", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-23", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-24", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-25", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-26", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-27", "incomeFen": 0, "expenseFen": 0 },
    { "date": "2027-02-28", "incomeFen": 0, "expenseFen": 0 }
  ]
}
```

- daily 长度必须与该月天数相同，包括零金额日期；按实际公历处理闰年。
- daily 的收入之和等于月收入，支出之和等于月支出。月合计与 daily 必须来自同一数据快照。
- 柱状图直接使用 daily，单位从分转换成元；不另设图表接口。
- 前端切换月份时，忽略已过期的旧月份响应；保存成功后重新读取明细和统计。两个查询不是跨请求的同一快照，第一版以单人单页面操作为使用前提。

## 错误格式

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "请填写有效的记账日期",
    "field": "occurredOn"
  }
}
```

| HTTP 状态 | code | 何时使用 |
| --- | --- | --- |
| 400 | INVALID_JSON | 正文不是合法 JSON |
| 400 | VALIDATION_ERROR | 字段缺失、未知字段、字段类型或值不合法、month 缺失或重复 |
| 404 | NOT_FOUND | API 路径不存在 |
| 405 | METHOD_NOT_ALLOWED | 对已有 API 路径使用不支持的方法 |
| 415 | UNSUPPORTED_MEDIA_TYPE | POST 正文不是 application/json |
| 500 | STORAGE_ERROR | 本地数据读取或写入失败 |
| 500 | AMOUNT_OVERFLOW | 汇总金额超过安全整数范围 |
| 500 | INTERNAL_ERROR | 其他内部错误 |

message 为可向用户展示的中文说明，前端逻辑依赖 code，不依赖 message 的具体文字。field 仅在可定位到某字段时返回，否则省略。响应不得包含文件绝对路径、SQL、堆栈或凭据。网络中断没有 HTTP 响应，由前端单独提示。

## 契约验收

实现时验证新增成功与失败、金额边界、严格日期与月份、空月与闰年、跨月隔离、明细排序、月日汇总一致及服务重启后的持久化。示例标识和时间仅作格式说明，不能在实现中硬编码。
