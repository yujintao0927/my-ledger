import http.client
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from wsgiref.simple_server import make_server, WSGIRequestHandler

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import Application, Store, MAX_SAFE_INTEGER, summarize


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *args):
        pass


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = Path(self.temp.name) / "ledger.sqlite3"
        self.store = Store(self.db)
        self.app = Application(self.store)
        self.server = make_server("127.0.0.1", 0, self.app, handler_class=QuietHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop_server)

    def stop_server(self):
        self.server.shutdown()
        self.thread.join(timeout=5)
        self.server.server_close()

    def request(self, method="GET", path="/api/entries?month=2026-12", body=None, content_type="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=True).encode()
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            connection.request(method, path, body=body, headers={"Content-Type": content_type})
            response = connection.getresponse()
            data = response.read()
            self.assertEqual(response.getheader("Content-Type"), "application/json; charset=utf-8")
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return response.status, json.loads(data)
        finally:
            connection.close()

    def create(self, **changes):
        fields = {"type": "expense", "amountFen": 2550, "occurredOn": "2026-12-07", **changes}
        status, entry = self.request("POST", "/api/entries", fields)
        self.assertEqual(status, 201, entry)
        self.assertEqual(set(entry), {"id", "type", "amountFen", "occurredOn", "note", "createdAt"})
        self.assertRegex(entry["createdAt"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$")
        self.assertTrue(entry["id"])
        return entry

    def summary(self, month="2026-12"):
        status, result = self.request(path="/api/monthly-summary?month=" + month)
        self.assertEqual(status, 200, result)
        return result

    def test_save_read_and_duplicate_posts(self):
        first = self.create(note=" \t午饭 😀\n")
        self.assertEqual(first["note"], "午饭 😀")
        second = self.create()
        self.assertEqual(second["note"], "")
        self.assertNotEqual(first["id"], second["id"])
        status, result = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(result, {"month": "2026-12", "items": [second, first]})

    def test_monthly_totals_daily_and_month_isolation(self):
        self.create(type="income", amountFen=100000, occurredOn="2026-12-01")
        self.create()
        self.create(amountFen=500, occurredOn="2027-01-01")
        result = self.summary()
        self.assertEqual((result["incomeFen"], result["expenseFen"], result["balanceFen"], result["entryCount"]),
                         (100000, 2550, 97450, 2))
        self.assertEqual(len(result["daily"]), 31)
        self.assertEqual(result["daily"][0], {"date": "2026-12-01", "incomeFen": 100000, "expenseFen": 0})
        self.assertEqual(result["daily"][6]["expenseFen"], 2550)
        self.assertEqual(result["daily"][1]["incomeFen"], 0)
        for key in ("incomeFen", "expenseFen"):
            self.assertEqual(sum(day[key] for day in result["daily"]), result[key])
        self.assertEqual(self.summary("2027-01")["balanceFen"], -500)
        self.assertEqual(len(self.request(path="/api/entries?month=2027-01")[1]["items"]), 1)

    def test_empty_months_leap_year_and_calendar_extremes(self):
        for month, days in (("2027-02", 28), ("2024-02", 29), ("1900-02", 28),
                            ("2000-02", 29), ("2026-04", 30), ("0001-01", 31), ("9999-12", 31)):
            with self.subTest(month=month):
                result = self.summary(month)
                self.assertEqual(len(result["daily"]), days)
                self.assertEqual([d["date"] for d in result["daily"]],
                                 [f"{month}-{d:02d}" for d in range(1, days + 1)])
                self.assertEqual((result["incomeFen"], result["expenseFen"], result["entryCount"]), (0, 0, 0))
                self.assertEqual(self.request(path="/api/entries?month=" + month)[1]["items"], [])

    def test_valid_boundaries(self):
        self.create(amountFen=1, occurredOn="0001-01-01", note="😀" * 200)
        self.create(amountFen=999999999, occurredOn="9999-12-31")
        self.create(occurredOn="2000-02-29")
        self.assertEqual(self.summary("9999-12")["expenseFen"], 999999999)
        self.assertEqual(self.summary("0001-01")["expenseFen"], 1)

    def test_invalid_fields_never_write(self):
        cases = []
        for value in (None, True, False, "2550", 0, -1, 1000000000, 1.5, 1.0, [], {}):
            cases.append(("amountFen", value))
        for value in (None, "", "other", 1, [], {}):
            cases.append(("type", value))
        for value in (None, 20261207, "2026-2-01", "2026-02-29", "1900-02-29", "0000-01-01",
                      "10000-01-01", "2026-13-01", "2026-04-31", "2026-01-00",
                      "2026-12-07T00:00:00Z", "２０２６-12-07", " 2026-12-07"):
            cases.append(("occurredOn", value))
        for value in (None, 1, True, [], {}, "😀" * 201, "\ud800"):
            cases.append(("note", value))
        for key, value in cases:
            with self.subTest(field=key, value=repr(value)):
                body = {"type": "expense", "amountFen": 2550, "occurredOn": "2026-12-07", key: value}
                status, result = self.request("POST", "/api/entries", body)
                self.assertEqual(status, 400)
                self.assertEqual(result["error"]["code"], "VALIDATION_ERROR")
                self.assertEqual(result["error"]["field"], key)
        for key in ("type", "amountFen", "occurredOn"):
            body = {"type": "income", "amountFen": 1, "occurredOn": "2026-12-07"}
            del body[key]
            self.assertEqual(self.request("POST", "/api/entries", body)[0], 400)
        for key in ("id", "createdAt", "category"):
            status, result = self.request("POST", "/api/entries", {"type": "income", "amountFen": 1,
                                         "occurredOn": "2026-12-07", key: "client"})
            self.assertEqual((status, result["error"]["field"]), (400, key))
        for raw in (b'null', b'[]', b'1', b'"text"'):
            self.assertEqual(self.request("POST", "/api/entries", raw)[1]["error"]["code"], "VALIDATION_ERROR")
        self.assertEqual(self.request()[1]["items"], [])

    def test_invalid_months_both_endpoints(self):
        for query in ("", "month=", "month=2026-12&month=2026-12", "month=2026-2", "month=0000-01",
                      "month=10000-01", "month=2026-13", "month=2026-00", "month=2026-12-01",
                      "month=+2026-12", "month=2026-12%0A"):
            for path in ("/api/entries?", "/api/monthly-summary?"):
                with self.subTest(query=query, path=path):
                    status, result = self.request(path=path + query)
                    self.assertEqual(status, 400)
                    self.assertEqual(result["error"]["field"], "month")

    def test_protocol_errors(self):
        for raw in (b'', b'{', b'{"amountFen":NaN}', b'{"amountFen":Infinity}', b'\xff'):
            status, result = self.request("POST", "/api/entries", raw)
            self.assertEqual((status, result["error"]["code"]), (400, "INVALID_JSON"))
        status, result = self.request("POST", "/api/entries", b'{}', "text/plain")
        self.assertEqual((status, result["error"]["code"]), (415, "UNSUPPORTED_MEDIA_TYPE"))
        for method, path, code, status in (("GET", "/api/entries/", "NOT_FOUND", 404),
                                          ("POST", "/api/unknown", "NOT_FOUND", 404),
                                          ("PUT", "/api/entries", "METHOD_NOT_ALLOWED", 405),
                                          ("POST", "/api/monthly-summary", "METHOD_NOT_ALLOWED", 405),
                                          ("OPTIONS", "/api/entries", "METHOD_NOT_ALLOWED", 405)):
            result_status, result = self.request(method, path)
            self.assertEqual((result_status, result["error"]["code"]), (status, code))
        self.assertEqual(self.request()[1]["items"], [])

    def test_stable_ordering(self):
        with closing(sqlite3.connect(self.db)) as connection, connection:
            for identity, day, time in (("b", "2026-12-07", "2026-12-07T01:00:00Z"),
                                        ("a", "2026-12-07", "2026-12-07T01:00:00Z"),
                                        ("c", "2026-12-07", "2026-12-07T02:00:00Z"),
                                        ("d", "2026-12-08", "2026-12-07T00:00:00Z")):
                connection.execute("INSERT INTO entries VALUES (?, 'income', 1, ?, '', ?)", (identity, day, time))
        self.assertEqual([e["id"] for e in self.request()[1]["items"]], ["d", "c", "a", "b"])

    def test_storage_failures_are_errors_and_rollback(self):
        with closing(sqlite3.connect(self.db)) as connection, connection:
            connection.execute("""CREATE TRIGGER reject_insert BEFORE INSERT ON entries
                                BEGIN SELECT RAISE(ABORT, 'private SQL path'); END""")
        status, result = self.request("POST", "/api/entries", {"type": "income", "amountFen": 1, "occurredOn": "2026-12-07"})
        self.assertEqual((status, result["error"]["code"]), (500, "STORAGE_ERROR"))
        self.assertNotIn("private", json.dumps(result))
        self.assertEqual(self.request()[1]["items"], [])
        self.db.unlink()
        for path in ("/api/entries?month=2026-12", "/api/monthly-summary?month=2026-12"):
            status, result = self.request(path=path)
            self.assertEqual((status, result["error"]["code"]), (500, "STORAGE_ERROR"))
            self.assertNotIn(self.temp.name, json.dumps(result))
        self.assertFalse(self.db.exists())

    def test_internal_failure_sanitized(self):
        with patch.object(self.store, "entries", side_effect=RuntimeError("secret")):
            status, result = self.request()
        self.assertEqual((status, result["error"]["code"]), (500, "INTERNAL_ERROR"))
        self.assertNotIn("secret", json.dumps(result))

    def test_overflow_exact_boundary_and_http_error(self):
        # Synthetic snapshot avoids millions of rows; persistence validates per-entry limits.
        items = [{"type": "income", "amountFen": MAX_SAFE_INTEGER, "occurredOn": "2026-12-01"}]
        self.assertEqual(summarize("2026-12", items)["incomeFen"], MAX_SAFE_INTEGER)
        items.append({"type": "income", "amountFen": 1, "occurredOn": "2026-12-02"})
        with patch.object(self.store, "entries", return_value=items):
            status, result = self.request(path="/api/monthly-summary?month=2026-12")
        self.assertEqual((status, result["error"]["code"]), (500, "AMOUNT_OVERFLOW"))
        for item in items:
            item["type"] = "expense"
        with patch.object(self.store, "entries", return_value=items):
            self.assertEqual(self.request(path="/api/monthly-summary?month=2026-12")[1]["error"]["code"], "AMOUNT_OVERFLOW")

    def test_payload_limit(self):
        status, result = self.request("POST", "/api/entries", b' ' * (1024 * 1024 + 1))
        self.assertEqual((status, result["error"]["code"]), (400, "VALIDATION_ERROR"))


class RestartTests(unittest.TestCase):
    def test_real_process_restart_retains_saved_entry(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "restart.sqlite3"
            script = Path(__file__).resolve().parents[1] / "server.py"
            saved = None
            for run in range(2):
                process = subprocess.Popen([sys.executable, str(script), "--db", str(db), "--port", "0"],
                                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
                try:
                    line = process.stdout.readline()
                    self.assertTrue(line.startswith("Ledger API: http://127.0.0.1:"), line)
                    port = int(line.strip().rsplit(":", 1)[1])
                    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    try:
                        if run == 0:
                            connection.request("POST", "/api/entries", json.dumps({"type": "income", "amountFen": 123,
                                               "occurredOn": "2024-02-29"}), {"Content-Type": "application/json"})
                            response = connection.getresponse()
                            self.assertEqual(response.status, 201)
                            saved = json.loads(response.read())
                        else:
                            connection.request("GET", "/api/entries?month=2024-02")
                            response = connection.getresponse()
                            self.assertEqual(response.status, 200)
                            self.assertEqual(json.loads(response.read())["items"], [saved])
                    finally:
                        connection.close()
                finally:
                    process.terminate()
                    process.wait(timeout=5)
                    process.stdout.close()


if __name__ == "__main__":
    unittest.main()
