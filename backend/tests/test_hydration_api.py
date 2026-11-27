AUTH = {"Remote-User": "editor"}

from fastapi.testclient import TestClient

BREAD_CONTENT = """---
title: Test Loaf
tags:
  - bread
---

Mix @bread flour{500%g} with @water{350%g} and @salt{10%g}.
"""

NON_BREAD_CONTENT = """---
title: Chili
---

Add @beans{2}.
"""


def test_hydration_on_detail_and_apply(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_BASE_URL", "http://testserver")
    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("DEV_BYPASS_AUTH", "false")

    from app.config import get_settings
    from app.main import app

    get_settings.cache_clear()

    with TestClient(app) as client:

        created = client.post(
            "/api/recipes",
            headers=AUTH,
            json={"content": BREAD_CONTENT, "slug": "test-loaf"},
        )
        assert created.status_code == 200
        hydration = created.json()["hydration"]
        assert hydration is not None
        assert hydration["percent"] == 70.0
        assert hydration["adjustable"] is True
        assert hydration["flour_g"] == 500
        assert hydration["liquid_g"] == 350

        detail = client.get("/api/recipes/test-loaf")
        assert detail.status_code == 200
        assert detail.json()["hydration"]["percent"] == 70.0

        updated = client.post(
            "/api/recipes/test-loaf/hydration", headers=AUTH, json={"percent": 80}
        )
        assert updated.status_code == 200
        body = updated.json()
        assert abs(body["hydration"]["percent"] - 80.0) < 0.5
        assert "@salt{10%g}" in body["content"]
        assert abs(body["hydration"]["liquid_g"] / body["hydration"]["flour_g"] - 0.8) < 0.01

        chili = client.post(
            "/api/recipes",
            headers=AUTH,
            json={"content": NON_BREAD_CONTENT, "slug": "chili"},
        )
        assert chili.status_code == 200
        assert chili.json()["hydration"] is None

        reject = client.post(
            "/api/recipes/chili/hydration", headers=AUTH, json={"percent": 70}
        )
        assert reject.status_code == 400
