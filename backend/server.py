"""Local-only ledger API. No third-party dependencies."""
import argparse
import calendar
from contextlib import closing
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import sqlite3
import uuid
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server

MAX_SAFE_INTEGER = 9007199254740991
DEFAULT_DB = Path(__file__).resolve().parent / "data" / "ledger.sqlite3"


class ApiError(Exception):
    def __init__(self, status, code, message, field=None):
        self.status = status
        self.error = {"code": code, "message": message}
        if field is not None:
            self.error["field"] = field


def invalid(field=None):
    raise ApiError(400, "VALIDATION_ERROR", "请填写有效的记账数据", field)


def validate_entry(body):
    if not isinstance(body, dict):
        invalid()
    allowed = {"type", "amountFen", "occurredOn", "note"}
    for key in body:
        if key not in allowed:
            invalid(key)
    for key in ("type", "amountFen", "occurredOn"):
        if key not in body:
            invalid(key)
    if body["type"] not in ("income", "expense"):
        invalid("type")
    amount = body["amountFen"]
    if type(amount) is not int or not 1 <= amount <= 999999999:
        invalid("amountFen")
    occurred = body["occurredOn"]
    if not isinstance(occurred, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", occurred):
        invalid("occurredOn")
    try:
        date.fromisoformat(occurred)
    except ValueError:
        invalid("occurredOn")
    note = body.get("note", "")
    if not isinstance(note, str):
        invalid("note")
    note = note.strip()
    if len(note) > 200 or any(0xD800 <= ord(char) <= 0xDFFF for char in note):
        invalid("note")
    return {"type": body["type"], "amountFen": amount, "occurredOn": occurred, "note": note}


def validate_month(query):
    values = parse_qs(query, keep_blank_values=True).get("month", [])
    if len(values) != 1 or not re.fullmatch(r"[0-9]{4}-[0-9]{2}", values[0]):
        invalid("month")
    month = values[0]
    try:
        date.fromisoformat(month + "-01")
    except ValueError:
        invalid("month")
    return month


def summarize(month, items):
    year, number = map(int, month.split("-"))
    daily = [{"date": f"{month}-{day:02d}", "incomeFen": 0, "expenseFen": 0}
             for day in range(1, calendar.monthrange(year, number)[1] + 1)]
    income = expense = 0
    for item in items:
        key = "incomeFen" if item["type"] == "income" else "expenseFen"
        daily[int(item["occurredOn"][-2:]) - 1][key] += item["amountFen"]
        if key == "incomeFen":
            income += item["amountFen"]
        else:
            expense += item["amountFen"]
    if max(income, expense, abs(income - expense), len(items)) > MAX_SAFE_INTEGER:
        raise ApiError(500, "AMOUNT_OVERFLOW", "汇总金额超出可安全显示的范围")
    return {"month": month, "incomeFen": income, "expenseFen": expense,
            "balanceFen": income - expense, "entryCount": len(items), "daily": daily}


class Store:
    def __init__(self, path):
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as connection, connection:
            connection.execute("""CREATE TABLE IF NOT EXISTS entries (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
                amountFen INTEGER NOT NULL CHECK(typeof(amountFen) = 'integer'
                    AND amountFen BETWEEN 1 AND 999999999),
                occurredOn TEXT NOT NULL,
                note TEXT NOT NULL,
                createdAt TEXT NOT NULL
            )""")
            connection.execute("CREATE INDEX IF NOT EXISTS entries_date ON entries(occurredOn)")

    def connect(self):
        # Do not silently replace a missing database during a running session.
        connection = sqlite3.connect(self.path.as_uri() + "?mode=rw", uri=True, timeout=1)
        connection.row_factory = sqlite3.Row
        return connection

    def save(self, fields):
        entry = {"id": str(uuid.uuid4()), **fields,
                 "createdAt": datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")}
        with closing(self.connect()) as connection, connection:
            connection.execute("""INSERT INTO entries
                (id, type, amountFen, occurredOn, note, createdAt) VALUES (?, ?, ?, ?, ?, ?)""",
                tuple(entry[key] for key in ("id", "type", "amountFen", "occurredOn", "note", "createdAt")))
        return entry

    def entries(self, month):
        with closing(self.connect()) as connection:
            return [dict(row) for row in connection.execute("""SELECT * FROM entries
                WHERE occurredOn >= ? AND occurredOn <= ?
                ORDER BY occurredOn DESC, createdAt DESC, id ASC""", (month + "-01", month + "-31"))]


def reject_constant(value):
    raise ValueError("Invalid JSON constant")


class Application:
    def __init__(self, store):
        self.store = store

    def dispatch(self, env):
        path, method = env["PATH_INFO"], env["REQUEST_METHOD"]
        methods = {"/api/entries": ("GET", "POST"), "/api/monthly-summary": ("GET",)}
        if path not in methods:
            raise ApiError(404, "NOT_FOUND", "接口不存在")
        if method not in methods[path]:
            raise ApiError(405, "METHOD_NOT_ALLOWED", "接口不支持此请求方法")
        if method == "POST":
            if env.get("CONTENT_TYPE", "").split(";", 1)[0].strip().lower() != "application/json":
                raise ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "请使用 application/json 提交数据")
            if env.get("HTTP_TRANSFER_ENCODING"):
                invalid()
            try:
                size = int(env.get("CONTENT_LENGTH") or "0")
                if size < 0:
                    invalid()
                if size > 1024 * 1024:
                    # Drain without buffering so Windows can deliver the error response.
                    remaining = size
                    while remaining:
                        chunk = env["wsgi.input"].read(min(remaining, 65536))
                        if not chunk:
                            break
                        remaining -= len(chunk)
                    invalid()
                body = json.loads(env["wsgi.input"].read(size).decode("utf-8"), parse_constant=reject_constant)
            except (ValueError, UnicodeError, RecursionError):
                raise ApiError(400, "INVALID_JSON", "请求正文不是有效的 JSON") from None
            return 201, self.store.save(validate_entry(body))
        month = validate_month(env.get("QUERY_STRING", ""))
        items = self.store.entries(month)
        return 200, ({"month": month, "items": items} if path == "/api/entries" else summarize(month, items))

    def __call__(self, env, start_response):
        try:
            status, payload = self.dispatch(env)
        except ApiError as error:
            status, payload = error.status, {"error": error.error}
        except (sqlite3.Error, OSError):
            status, payload = 500, {"error": {"code": "STORAGE_ERROR", "message": "本地账目读写失败，请稍后重试"}}
        except Exception:
            status, payload = 500, {"error": {"code": "INTERNAL_ERROR", "message": "服务内部错误，请稍后重试"}}
        reasons = {200: "OK", 201: "Created", 400: "Bad Request", 404: "Not Found",
                   405: "Method Not Allowed", 415: "Unsupported Media Type", 500: "Internal Server Error"}
        body = json.dumps(payload, ensure_ascii=True, allow_nan=False).encode("utf-8")
        headers = [("Content-Type", "application/json; charset=utf-8"),
                   ("Content-Length", str(len(body))), ("Cache-Control", "no-store")]
        if status == 405:
            headers.append(("Allow", "GET, POST" if env["PATH_INFO"] == "/api/entries" else "GET"))
        start_response(f"{status} {reasons[status]}", headers)
        return [body]


def main():
    parser = argparse.ArgumentParser(description="Local ledger API")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    app = Application(Store(args.db))
    with make_server("127.0.0.1", args.port, app) as server:
        print(f"Ledger API: http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
