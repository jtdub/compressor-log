import importlib
from typing import Any

import pytest
from django.conf import settings
from django.test import Client
from pytest import MonkeyPatch

import config.settings


def test_default_permission_is_is_authenticated() -> None:
    permissions = settings.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"]
    assert permissions == ["rest_framework.permissions.IsAuthenticated"]


def test_database_has_connect_timeout() -> None:
    database: dict[str, Any] = settings.DATABASES["default"]
    assert database["OPTIONS"]["connect_timeout"] == 5


def test_unknown_host_returns_400(client: Client) -> None:
    assert client.get("/api/v1/health/", HTTP_HOST="evil.test").status_code == 400


@pytest.mark.django_db
def test_allowed_host_from_environment_returns_200(client: Client) -> None:
    assert client.get("/api/v1/health/", HTTP_HOST="localhost").status_code == 200


def test_csrf_trusted_origins_hold_the_web_address() -> None:
    assert settings.FRONTEND_URL in settings.CSRF_TRUSTED_ORIGINS


@pytest.mark.parametrize(
    ("frontend_url", "secure"),
    [("https://app.example", True), (None, False)],
)
def test_cookies_are_secure_only_for_an_https_web_address(
    monkeypatch: MonkeyPatch,
    restore_settings_module: None,
    frontend_url: str | None,
    secure: bool,
) -> None:
    if frontend_url is None:
        monkeypatch.delenv("FRONTEND_URL", raising=False)
    else:
        monkeypatch.setenv("FRONTEND_URL", frontend_url)
    importlib.reload(config.settings)
    assert config.settings.SESSION_COOKIE_SECURE is secure
    assert config.settings.CSRF_COOKIE_SECURE is secure


def test_trailing_slash_of_the_web_address_is_removed(
    monkeypatch: MonkeyPatch, restore_settings_module: None
) -> None:
    monkeypatch.setenv("FRONTEND_URL", "https://app.example/")
    importlib.reload(config.settings)
    assert config.settings.FRONTEND_URL == "https://app.example"
