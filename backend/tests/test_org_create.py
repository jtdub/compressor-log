from collections.abc import Callable
from unittest.mock import patch

import pytest
from allauth.account.models import EmailAddress
from django.conf import settings
from pytest import MonkeyPatch
from rest_framework.test import APIClient

from accounts.models import User
from orgs.models import Membership, Org, Role

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
ClientFor = Callable[[User], APIClient]

LIST_URL = "/api/v1/orgs/"
HOSTED_ONLY_TEXT = "You can create an organization only on the hosted service."
VERIFY_TEXT = "Verify your email address before you create an organization."
BODY = {"name": "Plant One"}


@pytest.fixture(autouse=True)
def saas_mode(monkeypatch: MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "SAAS_MODE", True)


def test_post_creates_the_org_and_the_creator_is_its_only_owner(
    make_user: MakeUser, client_for: ClientFor
) -> None:
    user = make_user("creator@example.com")
    response = client_for(user).post(LIST_URL, BODY, format="json")
    assert response.status_code == 201
    assert response.json()["role"] == "owner"
    assert response.json()["name"] == "Plant One"
    org = Org.objects.get(id=response.json()["id"])
    memberships = list(Membership.objects.filter(org=org))
    assert [(m.user, m.role) for m in memberships] == [(user, Role.OWNER)]


def test_post_returns_403_when_saas_mode_is_off(
    make_user: MakeUser, client_for: ClientFor, monkeypatch: MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "SAAS_MODE", False)
    client = client_for(make_user("a@example.com"))
    response = client.post(LIST_URL, BODY, format="json")
    assert response.status_code == 403
    assert response.json() == {"detail": HOSTED_ONLY_TEXT}
    assert not Org.objects.exists()


def test_post_returns_403_without_a_verified_address(
    make_user: MakeUser, client_for: ClientFor
) -> None:
    make_user("verified@example.com")
    unverified = User.objects.create_user("u@example.com", password="s3cret-pass")
    EmailAddress.objects.create(user=unverified, email="u@example.com", verified=False)
    bare = User.objects.create_user("b@example.com", password="s3cret-pass")
    for user in (unverified, bare):
        response = client_for(user).post(LIST_URL, BODY, format="json")
        assert response.status_code == 403
        assert response.json() == {"detail": VERIFY_TEXT}
    assert not Org.objects.exists()


def test_post_gives_the_hosted_service_text_when_both_causes_hold(
    client_for: ClientFor, monkeypatch: MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "SAAS_MODE", False)
    unverified = User.objects.create_user("u@example.com", password="s3cret-pass")
    response = client_for(unverified).post(LIST_URL, BODY, format="json")
    assert response.json() == {"detail": HOSTED_ONLY_TEXT}


def test_anonymous_post_returns_403() -> None:
    response = APIClient().post(LIST_URL, BODY, format="json")
    assert response.status_code == 403
    assert not Org.objects.exists()


def test_the_sixth_post_of_a_user_returns_429_and_another_user_still_creates(
    make_user: MakeUser, client_for: ClientFor
) -> None:
    first = client_for(make_user("first@example.com"))
    second = client_for(make_user("second@example.com"))
    codes = [first.post(LIST_URL, BODY, format="json").status_code for _ in range(6)]
    assert codes == [201, 201, 201, 201, 201, 429]
    assert second.post(LIST_URL, BODY, format="json").status_code == 201
    assert Org.objects.count() == 6


def test_get_of_the_list_is_not_limited(
    make_user: MakeUser, client_for: ClientFor
) -> None:
    client = client_for(make_user("reader@example.com"))
    assert client.post(LIST_URL, BODY, format="json").status_code == 201
    codes = [client.get(LIST_URL).status_code for _ in range(10)]
    assert codes == [200] * 10


def test_post_keeps_the_name_check_of_the_serializer(
    make_user: MakeUser, client_for: ClientFor
) -> None:
    client = client_for(make_user("name@example.com"))
    response = client.post(LIST_URL, {"name": "Line\nBreak"}, format="json")
    assert response.status_code == 400
    assert "name" in response.json()
    assert not Org.objects.exists()


def test_no_org_remains_when_the_owner_membership_fails(
    make_user: MakeUser, client_for: ClientFor
) -> None:
    client = client_for(make_user("atomic@example.com"))
    client.raise_request_exception = False
    with patch.object(Membership.objects, "create", side_effect=RuntimeError("boom")):
        response = client.post(LIST_URL, BODY, format="json")
    assert response.status_code == 500
    assert not Org.objects.exists()
