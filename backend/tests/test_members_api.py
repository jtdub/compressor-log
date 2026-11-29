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

OWNER_TEXT = "You cannot change or remove the owner. Transfer the ownership first."
OWN_TEXT = (
    "You cannot change or remove your own membership. Use 'Leave this organization'."
)
LEAVE_TEXT = "The owner cannot leave. Transfer the ownership first."


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


@pytest.fixture
def member_of(
    make_user: MakeUser, add_member: AddMember
) -> Callable[[Org, Role, str], Membership]:
    def make(org: Org, role: Role, name: str) -> Membership:
        return add_member(org, make_user(f"{name}@example.com"), role)

    return make


def list_url(org: Org) -> str:
    return reverse("member-list", kwargs={"org_id": org.id})


def detail_url(org: Org, member: Membership) -> str:
    return reverse("member-detail", kwargs={"org_id": org.id, "pk": member.pk})


def leave_url(org: Org) -> str:
    return reverse("org-leave", kwargs={"org_id": org.id})


def owner_of(org: Org) -> Membership:
    return Membership.objects.get(org=org, role=Role.OWNER)


def actor_membership(
    role: Role, org: Org, member_of: Callable[[Org, Role, str], Membership]
) -> Membership:
    if role == Role.OWNER:
        return owner_of(org)
    return member_of(org, role, f"actor-{role}")


def call(endpoint: str, client: APIClient, org: Org, target: Membership) -> Any:
    if endpoint == "list":
        return client.get(list_url(org))
    if endpoint == "patch":
        return client.patch(detail_url(org, target), {"role": "admin"}, format="json")
    if endpoint == "delete":
        return client.delete(detail_url(org, target))
    return client.post(leave_url(org))


MATRIX = [
    ("list", Role.OWNER, 200),
    ("list", Role.ADMIN, 200),
    ("list", Role.OPERATOR, 403),
    ("list", None, 404),
    ("patch", Role.OWNER, 200),
    ("patch", Role.ADMIN, 200),
    ("patch", Role.OPERATOR, 403),
    ("patch", None, 404),
    ("delete", Role.OWNER, 204),
    ("delete", Role.ADMIN, 204),
    ("delete", Role.OPERATOR, 403),
    ("delete", None, 404),
    ("leave", Role.OWNER, 400),
    ("leave", Role.ADMIN, 204),
    ("leave", Role.OPERATOR, 204),
    ("leave", None, 404),
]


@pytest.mark.parametrize(("endpoint", "role", "status_code"), MATRIX)
def test_each_endpoint_gives_the_status_of_the_role(
    endpoint: str,
    role: Role | None,
    status_code: int,
    org: Org,
    make_user: MakeUser,
    make_org: MakeOrg,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    target = member_of(org, Role.OPERATOR, "target")
    if role is None:
        outsider = make_user("outsider@example.com")
        make_org("Org B", outsider)
        client = client_for(outsider)
    else:
        client = client_for(actor_membership(role, org, member_of).user)
    assert call(endpoint, client, org, target).status_code == status_code


@pytest.mark.parametrize("endpoint", ["list", "patch", "delete", "leave"])
def test_each_endpoint_returns_403_for_an_anonymous_request(
    endpoint: str, org: Org, member_of: Callable[[Org, Role, str], Membership]
) -> None:
    target = member_of(org, Role.OPERATOR, "target")
    assert call(endpoint, APIClient(), org, target).status_code == 403


def test_a_refused_request_changes_nothing(
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    target = member_of(org, Role.ADMIN, "target")
    operator = client_for(member_of(org, Role.OPERATOR, "operator").user)
    assert (
        operator.patch(
            detail_url(org, target), {"role": "operator"}, format="json"
        ).status_code
        == 403
    )
    assert operator.delete(detail_url(org, target)).status_code == 403
    target.refresh_from_db()
    assert target.role == Role.ADMIN


def test_list_holds_the_fields_of_each_member_by_email(
    org: Org,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    zed = make_user("zed@example.com")
    zed.first_name, zed.last_name = "Zed", "Last"
    zed.save()
    zed_member = add_member(org, zed, Role.OPERATOR)
    add_member(org, make_user("amy@example.com"), Role.ADMIN)
    response = client_for(owner_of(org).user).get(list_url(org))
    assert response.status_code == 200
    rows = response.json()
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
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    member_of(other, Role.OPERATOR, "only-in-b")
    admin = make_user("both@example.com")
    add_member(org, admin, Role.ADMIN)
    add_member(other, admin, Role.ADMIN)
    emails = [row["email"] for row in client_for(admin).get(list_url(org)).json()]
    assert sorted(emails) == ["both@example.com", "owner-a@example.com"]


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_a_member_of_another_org_through_the_url_of_this_org_returns_404(
    method: str,
    org: Org,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    foreign = member_of(other, Role.OPERATOR, "only-in-b")
    admin = make_user("both@example.com")
    add_member(org, admin, Role.ADMIN)
    add_member(other, admin, Role.ADMIN)
    client = client_for(admin)
    if method == "patch":
        response = client.patch(
            detail_url(org, foreign), {"role": "admin"}, format="json"
        )
    else:
        response = client.delete(detail_url(org, foreign))
    assert response.status_code == 404
    foreign.refresh_from_db()
    assert foreign.role == Role.OPERATOR


@pytest.mark.parametrize("actor_role", [Role.OWNER, Role.ADMIN])
def test_an_owner_and_an_admin_change_a_role_from_admin_to_operator_and_back(
    actor_role: Role,
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    client = client_for(actor_membership(actor_role, org, member_of).user)
    target = member_of(org, Role.ADMIN, "target")
    for new_role in (Role.OPERATOR, Role.ADMIN):
        response = client.patch(
            detail_url(org, target), {"role": new_role.value}, format="json"
        )
        assert response.status_code == 200
        assert response.json()["role"] == new_role.value
        assert response.json()["email"] == "target@example.com"
        target.refresh_from_db()
        assert target.role == new_role


def test_patch_ignores_every_field_but_the_role(
    org: Org,
    make_user: MakeUser,
    make_org: MakeOrg,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    outsider = make_user("outsider@example.com")
    target = member_of(org, Role.OPERATOR, "target")
    body = {
        "role": "admin",
        "org": str(other.pk),
        "user": str(outsider.pk),
        "email": "changed@example.com",
        "id": "00000000-0000-0000-0000-000000000001",
    }
    response = client_for(owner_of(org).user).patch(
        detail_url(org, target), body, format="json"
    )
    assert response.status_code == 200
    assert response.json()["id"] == str(target.pk)
    changed = Membership.objects.get(pk=target.pk)
    assert (changed.org_id, changed.user.email, changed.role) == (
        org.pk,
        "target@example.com",
        Role.ADMIN,
    )


def test_put_and_post_to_a_member_return_405(
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    target = member_of(org, Role.OPERATOR, "target")
    owner = client_for(owner_of(org).user)
    body = {"role": "admin"}
    assert owner.put(detail_url(org, target), body, format="json").status_code == 405
    assert owner.post(detail_url(org, target), body, format="json").status_code == 405


@pytest.mark.parametrize("actor_role", [Role.OWNER, Role.ADMIN])
def test_a_role_change_to_owner_returns_400_on_the_field_role(
    actor_role: Role,
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    client = client_for(actor_membership(actor_role, org, member_of).user)
    target = member_of(org, Role.OPERATOR, "target")
    response = client.patch(detail_url(org, target), {"role": "owner"}, format="json")
    assert response.status_code == 400
    assert list(response.json()) == ["role"]
    target.refresh_from_db()
    assert target.role == Role.OPERATOR
    assert Membership.objects.filter(org=org, role=Role.OWNER).count() == 1


def test_a_role_that_does_not_exist_returns_400_on_the_field_role(
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    target = member_of(org, Role.OPERATOR, "target")
    response = client_for(owner_of(org).user).patch(
        detail_url(org, target), {"role": "boss"}, format="json"
    )
    assert response.status_code == 400
    assert list(response.json()) == ["role"]


def test_a_change_of_the_owner_by_an_admin_returns_400_with_detail(
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    admin = client_for(member_of(org, Role.ADMIN, "admin").user)
    owner = owner_of(org)
    response = admin.patch(detail_url(org, owner), {"role": "admin"}, format="json")
    assert response.status_code == 400
    assert response.json() == {"detail": OWNER_TEXT}
    owner.refresh_from_db()
    assert owner.role == Role.OWNER


def test_a_removal_of_the_owner_by_an_admin_returns_400_with_detail(
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    admin = client_for(member_of(org, Role.ADMIN, "admin").user)
    owner = owner_of(org)
    response = admin.delete(detail_url(org, owner))
    assert response.status_code == 400
    assert response.json() == {"detail": OWNER_TEXT}
    assert Membership.objects.filter(pk=owner.pk).exists()


def test_the_owner_cannot_change_or_remove_their_own_membership(
    org: Org, client_for: ClientFor
) -> None:
    owner = owner_of(org)
    client = client_for(owner.user)
    patched = client.patch(detail_url(org, owner), {"role": "admin"}, format="json")
    deleted = client.delete(detail_url(org, owner))
    assert (patched.status_code, patched.json()) == (400, {"detail": OWNER_TEXT})
    assert (deleted.status_code, deleted.json()) == (400, {"detail": OWNER_TEXT})
    owner.refresh_from_db()
    assert owner.role == Role.OWNER


def test_an_admin_cannot_change_their_own_membership(
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    own = member_of(org, Role.ADMIN, "admin")
    response = client_for(own.user).patch(
        detail_url(org, own), {"role": "operator"}, format="json"
    )
    assert response.status_code == 400
    assert response.json() == {"detail": OWN_TEXT}
    own.refresh_from_db()
    assert own.role == Role.ADMIN


def test_an_admin_cannot_remove_their_own_membership(
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    own = member_of(org, Role.ADMIN, "admin")
    response = client_for(own.user).delete(detail_url(org, own))
    assert response.status_code == 400
    assert response.json() == {"detail": OWN_TEXT}
    assert Membership.objects.filter(pk=own.pk).exists()


@pytest.mark.parametrize("actor_role", [Role.OWNER, Role.ADMIN])
@pytest.mark.parametrize("target_role", [Role.ADMIN, Role.OPERATOR])
def test_an_owner_and_an_admin_remove_an_admin_and_an_operator(
    actor_role: Role,
    target_role: Role,
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    client = client_for(actor_membership(actor_role, org, member_of).user)
    target = member_of(org, target_role, "target")
    bystander = member_of(org, Role.OPERATOR, "bystander")
    response = client.delete(detail_url(org, target))
    assert response.status_code == 204
    assert not Membership.objects.filter(pk=target.pk).exists()
    assert Membership.objects.filter(pk=bystander.pk).exists()
    assert User.objects.filter(pk=target.user_id).exists()


@pytest.mark.parametrize("role", [Role.OPERATOR, Role.ADMIN])
def test_an_operator_and_an_admin_leave_the_org(
    role: Role,
    org: Org,
    member_of: Callable[[Org, Role, str], Membership],
    client_for: ClientFor,
) -> None:
    leaver = member_of(org, role, "leaver")
    bystander = member_of(org, Role.OPERATOR, "bystander")
    response = client_for(leaver.user).post(leave_url(org))
    assert response.status_code == 204
    assert not Membership.objects.filter(pk=leaver.pk).exists()
    assert Membership.objects.filter(pk=bystander.pk).exists()
    assert Membership.objects.filter(org=org, role=Role.OWNER).exists()


def test_the_owner_cannot_leave_the_org(org: Org, client_for: ClientFor) -> None:
    owner = owner_of(org)
    response = client_for(owner.user).post(leave_url(org))
    assert response.status_code == 400
    assert response.json() == {"detail": LEAVE_TEXT}
    assert Membership.objects.filter(pk=owner.pk).exists()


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
