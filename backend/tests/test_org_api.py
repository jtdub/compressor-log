from collections.abc import Callable
from typing import Any

import pytest
from django.urls import reverse
from rest_framework.test import APIClient

from accounts.models import User
from orgs.models import Membership, Org, Role

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]

LIST_URL = "/api/v1/orgs/"


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


def detail_url(org: Org) -> str:
    return reverse("org-detail", kwargs={"org_id": org.id})


def client_with_role(
    role: Role,
    org: Org,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> APIClient:
    if role == Role.OWNER:
        return client_for(Membership.objects.get(org=org, role=role).user)
    user = make_user(f"{role}@example.com")
    add_member(org, user, role)
    return client_for(user)


def test_list_holds_only_the_active_orgs_of_the_user_with_the_role_of_each(
    make_user: MakeUser, make_org: MakeOrg, add_member: AddMember, client_for: ClientFor
) -> None:
    me = make_user("me@example.com")
    other = make_user("other@example.com")
    make_org("Zulu", me)
    add_member(make_org("Alpha", other), me, Role.OPERATOR)
    make_org("Foreign", other)
    inactive = make_org("Closed", me)
    inactive.is_active = False
    inactive.save()
    response = client_for(me).get(LIST_URL)
    assert response.status_code == 200
    assert [(row["name"], row["role"]) for row in response.json()] == [
        ("Alpha", "operator"),
        ("Zulu", "owner"),
    ]


def test_list_returns_403_for_an_anonymous_request() -> None:
    assert APIClient().get(LIST_URL).status_code == 403


@pytest.mark.parametrize("role", [Role.OPERATOR, Role.ADMIN, Role.OWNER])
def test_detail_returns_the_org_with_the_role_of_the_member(
    role: Role,
    org: Org,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    client = client_with_role(role, org, make_user, add_member, client_for)
    response = client.get(detail_url(org))
    assert response.status_code == 200
    assert response.json() == {
        "id": str(org.id),
        "name": "Org A",
        "currency": "USD",
        "unit_system": "metric",
        "timezone": "UTC",
        "default_location": "",
        "role": role.value,
    }


def test_detail_returns_404_for_a_non_member_and_for_an_inactive_org(
    org: Org, make_user: MakeUser, client_for: ClientFor
) -> None:
    outsider = client_for(make_user("outsider@example.com"))
    assert outsider.get(detail_url(org)).status_code == 404
    owner = client_for(Membership.objects.get(org=org).user)
    Org.objects.filter(pk=org.pk).update(is_active=False)
    assert owner.get(detail_url(org)).status_code == 404


@pytest.mark.parametrize(
    ("role", "status_code"),
    [(Role.OWNER, 200), (Role.ADMIN, 403), (Role.OPERATOR, 403)],
)
def test_patch_needs_the_owner_role(
    role: Role,
    status_code: int,
    org: Org,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    client = client_with_role(role, org, make_user, add_member, client_for)
    response = client.patch(detail_url(org), {"name": "Renamed"}, format="json")
    assert response.status_code == status_code
    org.refresh_from_db()
    assert org.name == ("Renamed" if status_code == 200 else "Org A")


def test_patch_returns_404_for_a_non_member(
    org: Org, make_user: MakeUser, client_for: ClientFor
) -> None:
    client = client_for(make_user("outsider@example.com"))
    response = client.patch(detail_url(org), {"name": "Renamed"}, format="json")
    assert response.status_code == 404
    org.refresh_from_db()
    assert org.name == "Org A"


def test_patch_changes_the_settings_and_keeps_the_role(
    org: Org, client_for: ClientFor
) -> None:
    owner = client_for(Membership.objects.get(org=org).user)
    body = {
        "name": "Renamed",
        "currency": "eur",
        "unit_system": "imperial",
        "timezone": "Europe/Berlin",
        "default_location": "Hall 2",
    }
    response = owner.patch(detail_url(org), body, format="json")
    assert response.status_code == 200
    assert response.json()["role"] == "owner"
    org.refresh_from_db()
    assert (org.name, org.currency, org.unit_system, org.timezone) == (
        "Renamed",
        "EUR",
        "imperial",
        "Europe/Berlin",
    )
    assert org.default_location == "Hall 2"


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("currency", "US1"),
        ("currency", "USDX"),
        ("currency", "ÄÖÜ"),
        ("timezone", "Mars/Base"),
        ("name", "Line\nBreak"),
        ("name", "Tab\there"),
        ("unit_system", "cubits"),
    ],
)
def test_patch_returns_400_on_the_field_for_an_invalid_value(
    field: str, value: str, org: Org, client_for: ClientFor
) -> None:
    owner = client_for(Membership.objects.get(org=org).user)
    response = owner.patch(detail_url(org), {field: value}, format="json")
    assert response.status_code == 400
    assert list(response.json()) == [field]


def test_patch_ignores_id_and_role_in_the_body(org: Org, client_for: ClientFor) -> None:
    owner = client_for(Membership.objects.get(org=org).user)
    body: dict[str, Any] = {"id": "00000000-0000-0000-0000-000000000001", "role": "x"}
    response = owner.patch(detail_url(org), body, format="json")
    assert response.status_code == 200
    assert response.json()["id"] == str(org.id)
    assert response.json()["role"] == "owner"


def test_put_and_post_return_405(org: Org, client_for: ClientFor) -> None:
    owner = client_for(Membership.objects.get(org=org).user)
    body = {"name": "Renamed"}
    assert owner.put(detail_url(org), body, format="json").status_code == 405
    assert owner.post(detail_url(org), body, format="json").status_code == 405
    assert owner.delete(detail_url(org)).status_code == 405
    assert owner.post(LIST_URL, body, format="json").status_code == 405
