from collections.abc import Callable
from typing import Any

import pytest
from django.urls import reverse
from pytest import MonkeyPatch
from rest_framework.test import APIClient

from accounts.models import User
from orgs.models import Membership, Org, Role
from orgs.views import MemberDetailView

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]
MemberOf = Callable[[Org, Role, str], Membership]

OWNER_TEXT = (
    "You cannot change or remove the owner. "
    "To give the ownership to another member, the owner uses 'Make owner'."
)
ROLE_TEXT = "You cannot set the role to owner here. Use 'Make owner'."
OWN_TEXT = (
    "You cannot change or remove your own membership. Use 'Leave this organization'."
)


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


@pytest.fixture
def member_of(make_user: MakeUser, add_member: AddMember) -> MemberOf:
    return lambda org, role, name: add_member(
        org, make_user(f"{name}@example.com"), role
    )


@pytest.fixture
def target(org: Org, member_of: MemberOf) -> Membership:
    return member_of(org, Role.OPERATOR, "target")


@pytest.fixture
def both_admin(
    make_user: MakeUser, make_org: MakeOrg, add_member: AddMember, org: Org
) -> tuple[User, Org]:
    other = make_org("Org B", make_user("owner-b@example.com"))
    user = make_user("both@example.com")
    add_member(org, user, Role.ADMIN)
    add_member(other, user, Role.ADMIN)
    return user, other


def list_url(org: Org) -> str:
    return reverse("member-list", kwargs={"org_id": org.id})


def detail_url(org: Org, member: Membership) -> str:
    return reverse("member-detail", kwargs={"org_id": org.id, "pk": member.pk})


def owner_of(org: Org) -> Membership:
    return Membership.objects.get(org=org, role=Role.OWNER)


def actor_of(role: Role, org: Org, member_of: MemberOf) -> User:
    if role == Role.OWNER:
        return owner_of(org).user
    return member_of(org, role, f"actor-{role}").user


def call(endpoint: str, client: APIClient, org: Org, target: Membership) -> Any:
    url = detail_url(org, target)
    return {
        "list": lambda: client.get(list_url(org)),
        "get": lambda: client.get(url),
        "patch": lambda: client.patch(url, {"role": "admin"}, format="json"),
        "delete": lambda: client.delete(url),
    }[endpoint]()


def change(client: APIClient, org: Org, member: Membership, role: str) -> Any:
    return client.patch(detail_url(org, member), {"role": role}, format="json")


MATRIX = [
    (endpoint, role, status_code)
    for endpoint, statuses in {
        "list": (200, 200, 403, 404),
        "get": (200, 200, 403, 404),
        "patch": (200, 200, 403, 404),
        "delete": (204, 204, 403, 404),
    }.items()
    for role, status_code in zip(
        (Role.OWNER, Role.ADMIN, Role.OPERATOR, None), statuses, strict=True
    )
]


@pytest.mark.parametrize(("endpoint", "role", "status_code"), MATRIX)
def test_each_endpoint_gives_the_status_of_the_role(
    endpoint: str,
    role: Role | None,
    status_code: int,
    org: Org,
    target: Membership,
    make_user: MakeUser,
    make_org: MakeOrg,
    member_of: MemberOf,
    client_for: ClientFor,
) -> None:
    if role is None:
        user = make_user("outsider@example.com")
        make_org("Org B", user)
    else:
        user = actor_of(role, org, member_of)
    assert call(endpoint, client_for(user), org, target).status_code == status_code


@pytest.mark.parametrize("endpoint", ["list", "get", "patch", "delete"])
def test_each_endpoint_returns_403_for_an_anonymous_request(
    endpoint: str, org: Org, target: Membership
) -> None:
    assert call(endpoint, APIClient(), org, target).status_code == 403


def test_a_refused_request_changes_nothing(
    org: Org, member_of: MemberOf, client_for: ClientFor
) -> None:
    admin = member_of(org, Role.ADMIN, "target")
    operator = client_for(member_of(org, Role.OPERATOR, "operator").user)
    assert change(operator, org, admin, "operator").status_code == 403
    assert operator.delete(detail_url(org, admin)).status_code == 403
    admin.refresh_from_db()
    assert admin.role == Role.ADMIN


def test_list_holds_the_fields_of_each_member_by_email(
    org: Org, make_user: MakeUser, add_member: AddMember, client_for: ClientFor
) -> None:
    zed = make_user("zed@example.com")
    zed.first_name, zed.last_name = "Zed", "Last"
    zed.save()
    zed_member = add_member(org, zed, Role.OPERATOR)
    add_member(org, make_user("amy@example.com"), Role.ADMIN)
    response = client_for(owner_of(org).user).get(list_url(org))
    rows = response.json()
    assert response.status_code == 200
    assert [row["email"] for row in rows] == [
        "amy@example.com",
        "owner-a@example.com",
        "zed@example.com",
    ]
    assert rows[2] == {
        "id": str(zed_member.pk),
        "email": "zed@example.com",
        "first_name": "Zed",
        "last_name": "Last",
        "role": "operator",
        "created_at": rows[2]["created_at"],
    }
    assert rows[2]["created_at"]


def test_list_holds_no_member_of_another_org(
    org: Org,
    both_admin: tuple[User, Org],
    member_of: MemberOf,
    client_for: ClientFor,
) -> None:
    user, other = both_admin
    member_of(other, Role.OPERATOR, "only-in-b")
    emails = [row["email"] for row in client_for(user).get(list_url(org)).json()]
    assert sorted(emails) == ["both@example.com", "owner-a@example.com"]


@pytest.mark.parametrize("method", ["get", "patch", "delete"])
def test_a_member_of_another_org_through_the_url_of_this_org_returns_404(
    method: str,
    org: Org,
    both_admin: tuple[User, Org],
    member_of: MemberOf,
    client_for: ClientFor,
) -> None:
    user, other = both_admin
    foreign = member_of(other, Role.OPERATOR, "only-in-b")
    response = call(method, client_for(user), org, foreign)
    assert response.status_code == 404
    foreign.refresh_from_db()
    assert foreign.role == Role.OPERATOR


@pytest.mark.parametrize("actor_role", [Role.OWNER, Role.ADMIN])
def test_an_owner_and_an_admin_change_a_role_from_admin_to_operator_and_back(
    actor_role: Role, org: Org, member_of: MemberOf, client_for: ClientFor
) -> None:
    client = client_for(actor_of(actor_role, org, member_of))
    member = member_of(org, Role.ADMIN, "target")
    for new_role in (Role.OPERATOR, Role.ADMIN):
        response = change(client, org, member, new_role.value)
        assert response.status_code == 200
        assert response.json()["role"] == new_role.value
        assert response.json()["email"] == "target@example.com"
        member.refresh_from_db()
        assert member.role == new_role


def test_patch_ignores_every_field_but_the_role(
    org: Org,
    target: Membership,
    make_user: MakeUser,
    make_org: MakeOrg,
    client_for: ClientFor,
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    body = {
        "role": "admin",
        "org": str(other.pk),
        "user": str(make_user("outsider@example.com").pk),
        "email": "changed@example.com",
        "id": "00000000-0000-0000-0000-000000000001",
    }
    client = client_for(owner_of(org).user)
    response = client.patch(detail_url(org, target), body, format="json")
    assert response.status_code == 200
    assert response.json()["id"] == str(target.pk)
    changed = Membership.objects.get(pk=target.pk)
    assert (changed.org_id, changed.user.email, changed.role) == (
        org.pk,
        "target@example.com",
        Role.ADMIN,
    )


def test_put_and_post_to_a_member_return_405(
    org: Org, target: Membership, client_for: ClientFor
) -> None:
    owner = client_for(owner_of(org).user)
    body = {"role": "admin"}
    assert owner.put(detail_url(org, target), body, format="json").status_code == 405
    assert owner.post(detail_url(org, target), body, format="json").status_code == 405


@pytest.mark.parametrize("actor_role", [Role.OWNER, Role.ADMIN])
def test_a_role_change_to_owner_returns_400_on_the_field_role(
    actor_role: Role,
    org: Org,
    target: Membership,
    member_of: MemberOf,
    client_for: ClientFor,
) -> None:
    client = client_for(actor_of(actor_role, org, member_of))
    response = change(client, org, target, "owner")
    assert response.status_code == 400
    assert response.json() == {"role": [ROLE_TEXT]}
    target.refresh_from_db()
    assert target.role == Role.OPERATOR
    assert Membership.objects.filter(org=org, role=Role.OWNER).count() == 1


def test_a_role_that_does_not_exist_returns_400_on_the_field_role(
    org: Org, target: Membership, client_for: ClientFor
) -> None:
    response = change(client_for(owner_of(org).user), org, target, "boss")
    assert response.status_code == 400
    assert list(response.json()) == ["role"]


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_a_change_or_removal_of_the_owner_by_an_admin_returns_400_with_detail(
    method: str, org: Org, member_of: MemberOf, client_for: ClientFor
) -> None:
    admin = client_for(member_of(org, Role.ADMIN, "admin").user)
    owner = owner_of(org)
    response = call(method, admin, org, owner)
    assert response.status_code == 400
    assert response.json() == {"detail": OWNER_TEXT}
    owner.refresh_from_db()
    assert owner.role == Role.OWNER


def test_the_owner_cannot_change_or_remove_their_own_membership(
    org: Org, client_for: ClientFor
) -> None:
    owner = owner_of(org)
    client = client_for(owner.user)
    for response in (
        change(client, org, owner, "admin"),
        client.delete(detail_url(org, owner)),
    ):
        assert (response.status_code, response.json()) == (400, {"detail": OWNER_TEXT})
    owner.refresh_from_db()
    assert owner.role == Role.OWNER


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_an_admin_cannot_change_or_remove_their_own_membership(
    method: str, org: Org, member_of: MemberOf, client_for: ClientFor
) -> None:
    own = member_of(org, Role.ADMIN, "admin")
    response = call(method, client_for(own.user), org, own)
    assert response.status_code == 400
    assert response.json() == {"detail": OWN_TEXT}
    own.refresh_from_db()
    assert own.role == Role.ADMIN


@pytest.mark.parametrize("actor_role", [Role.OWNER, Role.ADMIN])
@pytest.mark.parametrize("target_role", [Role.ADMIN, Role.OPERATOR])
def test_an_owner_and_an_admin_remove_an_admin_and_an_operator(
    actor_role: Role,
    target_role: Role,
    org: Org,
    member_of: MemberOf,
    client_for: ClientFor,
) -> None:
    client = client_for(actor_of(actor_role, org, member_of))
    member = member_of(org, target_role, "target")
    bystander = member_of(org, Role.OPERATOR, "bystander")
    assert client.delete(detail_url(org, member)).status_code == 204
    assert not Membership.objects.filter(pk=member.pk).exists()
    assert Membership.objects.filter(pk=bystander.pk).exists()
    assert User.objects.filter(pk=member.user_id).exists()


def test_a_get_of_the_owner_or_of_the_own_membership_returns_200(
    org: Org, member_of: MemberOf, client_for: ClientFor
) -> None:
    admin = member_of(org, Role.ADMIN, "admin")
    owner = owner_of(org)
    as_admin = client_for(admin.user)
    as_owner = client_for(owner.user)
    for client, member in ((as_admin, owner), (as_admin, admin), (as_owner, owner)):
        response = call("get", client, org, member)
        assert response.status_code == 200
        assert response.json()["id"] == str(member.pk)


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_a_target_who_becomes_the_owner_before_the_write_stays_the_only_owner(
    method: str,
    org: Org,
    target: Membership,
    member_of: MemberOf,
    client_for: ClientFor,
    monkeypatch: MonkeyPatch,
) -> None:
    admin = client_for(member_of(org, Role.ADMIN, "admin").user)
    load = MemberDetailView.get_object

    def load_then_transfer(view: MemberDetailView) -> Membership:
        member = load(view)
        Membership.objects.filter(org=org, role=Role.OWNER).update(role=Role.ADMIN)
        Membership.objects.filter(pk=member.pk).update(role=Role.OWNER)
        return member

    monkeypatch.setattr(MemberDetailView, "get_object", load_then_transfer)
    response = call(method, admin, org, target)
    assert response.status_code == 400
    assert response.json() == {"detail": OWNER_TEXT}
    target.refresh_from_db()
    assert target.role == Role.OWNER
    assert Membership.objects.filter(org=org, role=Role.OWNER).count() == 1
