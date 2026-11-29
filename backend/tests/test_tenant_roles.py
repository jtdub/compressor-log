from collections.abc import Callable
from typing import Any

import pytest
from django.db.models import QuerySet
from django.urls import reverse
from rest_framework.response import Response
from rest_framework.test import APIClient

from accounts.models import User
from orgs.models import Membership, Org, Role
from orgs.tenancy import OrgScopedRelatedField
from tests.tenantapp.models import Part, Widget

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]

READ = ("get_list", "get_detail")
WRITE = ("post", "patch", "put", "delete")
STATUS_OF_WRITE = {"post": 201, "patch": 200, "put": 200, "delete": 204}
WRITE_ROLES = (Role.ADMIN, Role.OWNER)
ALL_ROLES = (Role.OPERATOR, Role.ADMIN, Role.OWNER)


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


@pytest.fixture
def widget(org: Org) -> Widget:
    return Widget.objects.create(org=org, name="widget")


def member_client(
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


def call(
    client: APIClient, basename: str, action: str, org: Org, widget: Widget
) -> Response:
    list_url = reverse(f"{basename}-list", kwargs={"org_id": org.id})
    detail_url = reverse(
        f"{basename}-detail", kwargs={"org_id": org.id, "pk": widget.pk}
    )
    body = {"name": "changed"}
    match action:
        case "get_list":
            return client.get(list_url)
        case "get_detail":
            return client.get(detail_url)
        case "post":
            return client.post(list_url, body, format="json")
        case "patch":
            return client.patch(detail_url, body, format="json")
        case "put":
            return client.put(detail_url, body, format="json")
        case _:
            return client.delete(detail_url)


def assert_row_unchanged(org: Org, widget: Widget) -> None:
    widget.refresh_from_db()
    assert widget.name == "widget"
    assert Widget.objects.filter(org=org).count() == 1


@pytest.mark.parametrize("action", READ)
@pytest.mark.parametrize("role", ALL_ROLES)
def test_every_role_reads_managed_data(
    role: Role,
    action: str,
    org: Org,
    widget: Widget,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    client = member_client(role, org, make_user, add_member, client_for)
    assert call(client, "widget", action, org, widget).status_code == 200


@pytest.mark.parametrize("action", WRITE)
def test_operator_cannot_write_managed_data(
    action: str,
    org: Org,
    widget: Widget,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    client = member_client(Role.OPERATOR, org, make_user, add_member, client_for)
    assert call(client, "widget", action, org, widget).status_code == 403
    assert_row_unchanged(org, widget)


@pytest.mark.parametrize("action", WRITE)
@pytest.mark.parametrize("role", WRITE_ROLES)
def test_admin_and_owner_write_managed_data(
    role: Role,
    action: str,
    org: Org,
    widget: Widget,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    client = member_client(role, org, make_user, add_member, client_for)
    response = call(client, "widget", action, org, widget)
    assert response.status_code == STATUS_OF_WRITE[action]


@pytest.mark.parametrize("action", READ + WRITE)
@pytest.mark.parametrize("basename", ["widget", "reading"])
def test_non_member_gets_404(
    basename: str,
    action: str,
    org: Org,
    widget: Widget,
    make_user: MakeUser,
    client_for: ClientFor,
) -> None:
    client = client_for(make_user("outsider@example.com"))
    assert call(client, basename, action, org, widget).status_code == 404
    assert_row_unchanged(org, widget)


@pytest.mark.parametrize("action", READ)
@pytest.mark.parametrize("role", ALL_ROLES)
def test_every_role_reads_operational_data(
    role: Role,
    action: str,
    org: Org,
    widget: Widget,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    client = member_client(role, org, make_user, add_member, client_for)
    assert call(client, "reading", action, org, widget).status_code == 200


@pytest.mark.parametrize("action", WRITE)
@pytest.mark.parametrize("role", ALL_ROLES)
def test_every_role_writes_operational_data(
    role: Role,
    action: str,
    org: Org,
    widget: Widget,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
) -> None:
    client = member_client(role, org, make_user, add_member, client_for)
    response = call(client, "reading", action, org, widget)
    assert response.status_code == STATUS_OF_WRITE[action]


@pytest.fixture
def owner_a(make_user: MakeUser) -> User:
    return make_user("owner-a@example.com")


@pytest.fixture
def org_a(make_org: MakeOrg, owner_a: User) -> Org:
    return make_org("Org A", owner_a)


@pytest.fixture
def org_b(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org B", make_user("owner-b@example.com"))


def post_part(
    client: APIClient, org: Org, widget: Widget
) -> tuple[int, dict[str, Any]]:
    url = reverse("part-list", kwargs={"org_id": org.id})
    response = client.post(url, {"name": "part", "widget": widget.pk}, format="json")
    return response.status_code, response.json()


def test_part_with_a_widget_of_b_returns_400_and_creates_no_row(
    owner_a: User, org_a: Org, org_b: Org, client_for: ClientFor
) -> None:
    widget_b = Widget.objects.create(org=org_b, name="widget of B")
    status_code, body = post_part(client_for(owner_a), org_a, widget_b)
    assert status_code == 400
    assert "widget" in body
    assert Part.objects.count() == 0


def test_part_with_a_widget_of_a_returns_201_in_org_a(
    owner_a: User, org_a: Org, client_for: ClientFor
) -> None:
    widget_a = Widget.objects.create(org=org_a, name="widget of A")
    status_code, _ = post_part(client_for(owner_a), org_a, widget_a)
    assert status_code == 201
    assert Part.objects.get().org == org_a


def test_field_with_a_plain_queryset_raises_type_error() -> None:
    field = OrgScopedRelatedField(queryset=QuerySet(model=Widget))
    with pytest.raises(TypeError):
        field.get_queryset()


@pytest.mark.parametrize("method", ["patch", "put"])
def test_update_part_with_a_widget_of_b_returns_400_and_keeps_the_widget(
    method: str, owner_a: User, org_a: Org, org_b: Org, client_for: ClientFor
) -> None:
    widget_a = Widget.objects.create(org=org_a, name="widget of A")
    widget_b = Widget.objects.create(org=org_b, name="widget of B")
    part = Part.objects.create(org=org_a, name="part", widget=widget_a)
    url = reverse("part-detail", kwargs={"org_id": org_a.id, "pk": part.pk})
    body = {"name": "part", "widget": widget_b.pk}
    response = getattr(client_for(owner_a), method)(url, body, format="json")
    assert response.status_code == 400
    part.refresh_from_db()
    assert part.widget_id == widget_a.pk
    assert Part.objects.count() == 1
