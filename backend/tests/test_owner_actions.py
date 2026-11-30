import uuid
from collections.abc import Callable
from typing import Any

import pytest
from django.shortcuts import get_object_or_404
from django.urls import reverse
from pytest import MonkeyPatch
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.test import APIClient

from accounts.models import User
from orgs.models import Membership, Org, Role
from orgs.views import TransferOwnershipView
from tests.tenantapp.models import Widget

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]

OWN_TEXT = "The owner already holds the ownership."

MATRIX = [
    (endpoint, role, status_code)
    for endpoint in ("transfer", "deactivate")
    for role, status_code in zip(
        (Role.OWNER, Role.ADMIN, Role.OPERATOR, None),
        (204, 403, 403, 404),
        strict=True,
    )
]


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


@pytest.fixture
def owner(org: Org) -> Membership:
    return Membership.objects.get(org=org, role=Role.OWNER)


@pytest.fixture
def target(org: Org, make_user: MakeUser, add_member: AddMember) -> Membership:
    return add_member(org, make_user("target@example.com"), Role.ADMIN)


def transfer(client: APIClient, org: Org, member_id: object) -> Any:
    url = reverse("org-transfer-ownership", kwargs={"org_id": org.id})
    return client.post(url, {"member_id": str(member_id)}, format="json")


def deactivate(client: APIClient, org: Org) -> Any:
    return client.delete(reverse("org-detail", kwargs={"org_id": org.id}))


def owners_of(org: Org) -> list[Membership]:
    return list(Membership.objects.filter(org=org, role=Role.OWNER))


@pytest.mark.parametrize(("endpoint", "role", "status_code"), MATRIX)
def test_transfer_and_deactivate_give_the_status_of_the_role(
    endpoint: str,
    role: Role | None,
    status_code: int,
    org: Org,
    owner: Membership,
    target: Membership,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    if role == Role.OWNER:
        user = owner.user
    else:
        user = make_user("actor@example.com")
        if role is None:
            make_org("Org B", user)
        else:
            add_member(org, user, role)
    client = client_for(user)
    if endpoint == "transfer":
        response = transfer(client, org, target.pk)
    else:
        response = deactivate(client, org)
    assert response.status_code == status_code
    org.refresh_from_db()
    assert org.is_active is (not (endpoint == "deactivate" and status_code == 204))
    if endpoint == "transfer" and status_code != 204:
        assert [member.pk for member in owners_of(org)] == [owner.pk]


@pytest.mark.parametrize("path", ["transfer", "deactivate"])
def test_an_anonymous_request_returns_403(
    path: str, org: Org, target: Membership
) -> None:
    client = APIClient()
    if path == "transfer":
        assert transfer(client, org, target.pk).status_code == 403
    else:
        assert deactivate(client, org).status_code == 403


@pytest.mark.parametrize("target_role", [Role.ADMIN, Role.OPERATOR])
def test_transfer_makes_the_target_the_owner_and_the_old_owner_an_admin(
    target_role: Role,
    org: Org,
    owner: Membership,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    target = add_member(org, make_user("target@example.com"), target_role)
    assert transfer(client_for(owner.user), org, target.pk).status_code == 204
    owner.refresh_from_db()
    target.refresh_from_db()
    assert (target.role, owner.role) == (Role.OWNER, Role.ADMIN)
    assert [member.pk for member in owners_of(org)] == [target.pk]
    assert transfer(client_for(owner.user), org, owner.pk).status_code == 403


def test_transfer_to_a_membership_of_another_org_returns_404(
    org: Org,
    owner: Membership,
    make_user: MakeUser,
    make_org: MakeOrg,
    client_for: ClientFor,
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    foreign = Membership.objects.get(org=other)
    assert transfer(client_for(owner.user), org, foreign.pk).status_code == 404
    assert transfer(client_for(owner.user), org, uuid.uuid4()).status_code == 404
    foreign.refresh_from_db()
    assert foreign.role == Role.OWNER
    assert [member.pk for member in owners_of(org)] == [owner.pk]


def test_transfer_to_the_owner_returns_400_with_detail(
    org: Org, owner: Membership, client_for: ClientFor
) -> None:
    response = transfer(client_for(owner.user), org, owner.pk)
    assert response.status_code == 400
    assert response.json() == {"detail": OWN_TEXT}
    assert [member.pk for member in owners_of(org)] == [owner.pk]


@pytest.mark.parametrize("body", [{}, {"member_id": "not-a-uuid"}])
def test_transfer_without_a_valid_member_id_returns_400_on_the_field(
    body: dict[str, str], org: Org, owner: Membership, client_for: ClientFor
) -> None:
    url = reverse("org-transfer-ownership", kwargs={"org_id": org.id})
    response = client_for(owner.user).post(url, body, format="json")
    assert response.status_code == 400
    assert list(response.json()) == ["member_id"]


def test_deactivate_keeps_the_rows_and_sets_is_active_to_false(
    org: Org, owner: Membership, target: Membership, client_for: ClientFor
) -> None:
    assert deactivate(client_for(owner.user), org).status_code == 204
    org.refresh_from_db()
    assert org.is_active is False
    assert Org.objects.filter(pk=org.pk).exists()
    assert Membership.objects.filter(org=org).count() == 2


def test_a_deactivated_org_returns_404_and_leaves_the_list(
    org: Org, owner: Membership, target: Membership, client_for: ClientFor
) -> None:
    Widget.objects.create(org=org, name="widget")
    client = client_for(owner.user)
    assert client.get(reverse("org-list")).json()[0]["id"] == str(org.id)
    assert deactivate(client, org).status_code == 204
    assert client.get(reverse("org-list")).json() == []
    for user in (owner.user, target.user):
        for name in ("org-detail", "member-list", "widget-list"):
            url = reverse(name, kwargs={"org_id": org.id})
            assert client_for(user).get(url).status_code == 404


@pytest.mark.parametrize(
    ("rival", "status_code", "owner_stays"),
    [("transfer", 403, False), ("leave", 404, True)],
)
def test_a_change_between_the_check_and_the_save_gives_no_500_and_one_owner(
    rival: str,
    status_code: int,
    owner_stays: bool,
    org: Org,
    owner: Membership,
    target: Membership,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
    monkeypatch: MonkeyPatch,
) -> None:
    other = add_member(org, make_user("other@example.com"), Role.OPERATOR)
    original = TransferOwnershipView.post

    def post_after_rival(
        view: TransferOwnershipView, request: Request, org_id: str
    ) -> Response:
        monkeypatch.setattr(TransferOwnershipView, "post", original)
        transfer(client_for(owner.user), org, other.pk)
        return original(view, request, org_id)

    def load_then_delete(*args: Any, **kwargs: Any) -> Any:
        found = get_object_or_404(*args, **kwargs)
        Membership.objects.filter(pk=found.pk).delete()
        return found

    if rival == "transfer":
        monkeypatch.setattr(TransferOwnershipView, "post", post_after_rival)
    else:
        monkeypatch.setattr("orgs.views.get_object_or_404", load_then_delete)
    response = transfer(client_for(owner.user), org, target.pk)
    assert response.status_code == status_code
    expected = owner if owner_stays else other
    assert list(owners_of(org)) == [expected]
