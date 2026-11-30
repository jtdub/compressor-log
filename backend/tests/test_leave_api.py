from collections.abc import Callable

import pytest
from django.urls import reverse
from pytest import MonkeyPatch
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.test import APIClient

from accounts.models import User
from orgs.models import Membership, Org, Role
from orgs.views import LeaveView

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]

LEAVE_TEXT = (
    "The owner cannot leave. Give the ownership to another member with "
    "'Make owner' first."
)

MATRIX = [
    (Role.OPERATOR, 204),
    (Role.ADMIN, 204),
    (Role.OWNER, 400),
    (None, 404),
]


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


def leave_url(org: Org) -> str:
    return reverse("org-leave", kwargs={"org_id": org.id})


def detail_url(org: Org) -> str:
    return reverse("org-detail", kwargs={"org_id": org.id})


def leaver_of(
    role: Role | None,
    org: Org,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
) -> User:
    if role == Role.OWNER:
        return Membership.objects.get(org=org, role=Role.OWNER).user
    user = make_user("leaver@example.com")
    if role is None:
        make_org("Org B", user)
    else:
        add_member(org, user, role)
    return user


@pytest.mark.parametrize(("role", "status_code"), MATRIX)
def test_leave_gives_the_status_of_the_role(
    role: Role | None,
    status_code: int,
    org: Org,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    user = leaver_of(role, org, make_user, make_org, add_member)
    bystander = add_member(org, make_user("bystander@example.com"), Role.OPERATOR)
    response = client_for(user).post(leave_url(org))
    assert response.status_code == status_code
    assert Membership.objects.filter(org=org, user=user).exists() is (
        status_code == 400
    )
    assert Membership.objects.filter(pk=bystander.pk).exists()
    assert Membership.objects.filter(org=org, role=Role.OWNER).exists()


def test_the_owner_gets_the_leave_text_as_detail(
    org: Org, client_for: ClientFor
) -> None:
    owner = Membership.objects.get(org=org, role=Role.OWNER)
    response = client_for(owner.user).post(leave_url(org))
    assert response.json() == {"detail": LEAVE_TEXT}


def test_an_anonymous_request_to_leave_returns_403(org: Org) -> None:
    assert APIClient().post(leave_url(org)).status_code == 403


def test_after_leave_the_user_gets_404_for_the_org(
    org: Org, make_user: MakeUser, add_member: AddMember, client_for: ClientFor
) -> None:
    user = make_user("leaver@example.com")
    add_member(org, user, Role.ADMIN)
    client = client_for(user)
    assert client.post(leave_url(org)).status_code == 204
    assert client.get(detail_url(org)).status_code == 404
    assert client.post(leave_url(org)).status_code == 404
    assert User.objects.filter(pk=user.pk).exists()


def test_leave_removes_the_membership_of_the_org_in_the_url_only(
    org: Org,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    user = make_user("both@example.com")
    add_member(org, user, Role.OPERATOR)
    kept = add_member(other, user, Role.OPERATOR)
    assert client_for(user).post(leave_url(org)).status_code == 204
    assert Membership.objects.filter(pk=kept.pk).exists()
    assert not Membership.objects.filter(org=org, user=user).exists()


def test_a_member_who_becomes_the_owner_before_the_delete_cannot_leave(
    org: Org,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
    monkeypatch: MonkeyPatch,
) -> None:
    owner = Membership.objects.get(org=org, role=Role.OWNER)
    member = add_member(org, make_user("leaver@example.com"), Role.ADMIN)
    original = LeaveView.post

    def post_after_transfer(view: LeaveView, request: Request, org_id: str) -> Response:
        url = reverse("org-transfer-ownership", kwargs={"org_id": org.id})
        client_for(owner.user).post(url, {"member_id": str(member.pk)}, format="json")
        return original(view, request, org_id)

    monkeypatch.setattr(LeaveView, "post", post_after_transfer)
    response = client_for(member.user).post(leave_url(org))
    assert response.status_code == 400
    assert response.json() == {"detail": LEAVE_TEXT}
    assert list(Membership.objects.filter(org=org, role=Role.OWNER)) == [member]
