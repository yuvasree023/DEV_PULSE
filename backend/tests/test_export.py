from datetime import datetime, timezone
from types import SimpleNamespace

from app.routers.activity import build_export


def test_export_contains_sessions_and_no_secrets():
    user = SimpleNamespace(id=1, name="A", email="a@example.com", password_hash="secret", github_token="tok")
    t = datetime(2026, 1, 1, tzinfo=timezone.utc)
    s = SimpleNamespace(project="p", language="python", editor="vscode", started_at=t, ended_at=t, duration_seconds=60, label=None)
    out = build_export(user, [s])
    assert out["account"] == {"id": 1, "name": "A", "email": "a@example.com"}
    assert out["coding_sessions"][0]["duration_seconds"] == 60
    assert "secret" not in str(out) and "tok" not in str(out)
