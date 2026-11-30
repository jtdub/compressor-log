import base64
import re
from typing import Any
from urllib.parse import unquote

import pytest
from allauth.account.models import EmailAddress
from django.contrib.auth import get_user_model
from django.core import mail
from django.http import HttpRequest
from django.test import Client
from django.urls import path
from pytest_django.fixtures import Settings
from rest_framework.response import Response
from rest_framework.views import APIView

pytestmark = pytest.mark.django_db

BASE = "/api/auth/browser/v1/"
PASSWORD = "Sturdy-pass-4821"
NEW_PASSWORD = "Another-pass-7305"
User = get_user_model()


class ProtectedView(APIView):
    def get(self, request: HttpRequest) -> Response:
        return Response({"ok": True})


urlpatterns = [path("protected/", ProtectedView.as_view())]


@pytest.fixture(autouse=True)
def open_account_api(settings: Settings) -> None:
    settings.SAAS_MODE = True
    settings.ACCOUNT_RATE_LIMITS = False


def post(client: Client, route: str, **body: str) -> Any:
    return client.post(BASE + route, data=body, content_type="application/json")


def pending_flows(response: Any) -> list[str]:
    flows = response.json()["data"]["flows"]
    return [flow["id"] for flow in flows if flow.get("is_pending")]


def key_from_mail(marker: str) -> str:
    found = re.search(re.escape(marker) + r"(\S+)", str(mail.outbox[-1].body))
    assert found
    return unquote(found.group(1))


def make_verified_user(email: str = "owner@example.com") -> Any:
    user = User.objects.create_user(email, PASSWORD)
    EmailAddress.objects.create(user=user, email=email, verified=True, primary=True)
    return user


def test_sign_up_is_closed_when_saas_mode_is_false(
    client: Client, settings: Settings
) -> None:
    settings.SAAS_MODE = False
    response = post(client, "auth/signup", email="a@example.com", password=PASSWORD)
    assert response.status_code == 403


def test_sign_up_returns_the_pending_verify_email_flow_and_one_message(
    client: Client,
) -> None:
    response = post(client, "auth/signup", email="a@example.com", password=PASSWORD)
    assert response.status_code == 401
    assert pending_flows(response) == ["verify_email"]
    assert len(mail.outbox) == 1


def test_verification_message_links_to_the_web_app_with_the_prefix(
    client: Client, settings: Settings
) -> None:
    post(client, "auth/signup", email="a@example.com", password=PASSWORD)
    message = mail.outbox[0]
    assert settings.FRONTEND_URL + "/verify-email/" in message.body
    assert message.subject.startswith("[compressor-log]")
    assert "Hello from" not in message.body


def test_login_before_verification_returns_the_pending_flow(client: Client) -> None:
    post(client, "auth/signup", email="a@example.com", password=PASSWORD)
    response = post(client, "auth/login", email="a@example.com", password=PASSWORD)
    assert response.status_code == 401
    assert pending_flows(response) == ["verify_email"]


def test_verified_user_logs_in_with_an_upper_case_address(client: Client) -> None:
    post(client, "auth/signup", email="a@example.com", password=PASSWORD)
    key = key_from_mail("/verify-email/")
    assert post(client, "auth/email/verify", key=key).status_code in (200, 401)
    login = post(client, "auth/login", email="A@EXAMPLE.COM", password=PASSWORD)
    assert login.status_code == 200
    session = client.get(BASE + "auth/session")
    assert session.json()["data"]["user"]["email"] == "a@example.com"


def test_logout_ends_the_session_and_a_wrong_password_returns_400(
    client: Client,
) -> None:
    make_verified_user()
    wrong = post(client, "auth/login", email="owner@example.com", password="nope")
    assert wrong.status_code == 400
    login = post(client, "auth/login", email="owner@example.com", password=PASSWORD)
    assert login.status_code == 200
    assert client.get(BASE + "auth/session").status_code == 200
    assert client.delete(BASE + "auth/session").status_code == 401
    assert client.get(BASE + "auth/session").status_code == 401


def test_password_reset_sets_the_new_password_only(client: Client) -> None:
    make_verified_user()
    request = post(client, "auth/password/request", email="owner@example.com")
    assert request.status_code == 200
    assert "/reset-password/" in mail.outbox[0].body
    key = key_from_mail("/reset-password/")
    reset = post(client, "auth/password/reset", key=key, password=NEW_PASSWORD)
    assert reset.status_code in (200, 401)
    old = post(client, "auth/login", email="owner@example.com", password=PASSWORD)
    new = post(client, "auth/login", email="owner@example.com", password=NEW_PASSWORD)
    assert (old.status_code, new.status_code) == (400, 200)


def test_sign_up_with_a_verified_address_looks_like_a_new_sign_up(
    client: Client,
) -> None:
    make_verified_user("a@example.com")
    response = post(client, "auth/signup", email="a@example.com", password=PASSWORD)
    assert response.status_code == 401
    assert User.objects.filter(email="a@example.com").count() == 1
    assert len(mail.outbox) == 1
    assert "already exists" in mail.outbox[0].body


def test_unknown_address_gets_no_email_while_sign_up_is_closed(
    client: Client, settings: Settings
) -> None:
    settings.SAAS_MODE = False
    response = post(client, "auth/password/request", email="nobody@example.com")
    assert response.status_code == 200
    assert mail.outbox == []


def test_unknown_address_gets_the_sign_up_email_while_sign_up_is_open(
    client: Client,
) -> None:
    post(client, "auth/password/request", email="nobody@example.com")
    assert len(mail.outbox) == 1


def test_weak_password_at_sign_up_returns_400(client: Client) -> None:
    response = post(client, "auth/signup", email="a@example.com", password="12345678")
    assert response.status_code == 400


def test_superuser_login_returns_the_pending_flow_and_sends_one_message(
    client: Client,
) -> None:
    User.objects.create_superuser("root@example.com", PASSWORD)
    response = post(client, "auth/login", email="root@example.com", password=PASSWORD)
    assert response.status_code == 401
    assert pending_flows(response) == ["verify_email"]
    assert len(mail.outbox) == 1


def test_post_without_a_csrf_token_returns_403() -> None:
    client = Client(enforce_csrf_checks=True)
    response = post(client, "auth/signup", email="a@example.com", password=PASSWORD)
    assert response.status_code == 403


@pytest.mark.urls("tests.test_account_api")
def test_http_basic_header_does_not_log_in(client: Client) -> None:
    make_verified_user()
    credentials = base64.b64encode(f"owner@example.com:{PASSWORD}".encode())
    response = client.get("/protected/", HTTP_AUTHORIZATION=b"Basic " + credentials)
    assert response.status_code == 403


@pytest.mark.parametrize(
    "route", ["account/email", "account/password/change", "account/phone"]
)
@pytest.mark.parametrize("method", ["get", "post"])
def test_account_change_endpoints_return_404(
    client: Client, route: str, method: str
) -> None:
    user = make_verified_user()
    client.force_login(user)
    response = getattr(client, method)(BASE + route)
    assert response.status_code == 404
    user.refresh_from_db()
    assert user.email == "owner@example.com"
