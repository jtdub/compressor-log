import uuid
from collections.abc import Callable

import pytest
from django.db.models import QuerySet
from django.urls import reverse
from drf_spectacular.generators import SchemaGenerator
from rest_framework.generics import ListAPIView
from rest_framework.test import APIClient, APIRequestFactory, force_authenticate

from accounts.models import User
from orgs.models import Org
from orgs.tenancy import OrgScopedView
from tests.tenantapp.models import Widget
from tests.tenantapp.views import WidgetSerializer

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
ClientFor = Callable[[User], APIClient]


class PlainQuerysetView(OrgScopedView[Widget], ListAPIView[Widget]):
    queryset = QuerySet(model=Widget)
    serializer_class = WidgetSerializer


class ScopedQuerysetView(OrgScopedView[Widget], ListAPIView[Widget]):
    queryset = Widget.objects.all()
    serializer_class = WidgetSerializer


@pytest.fixture
def owner_a(make_user: MakeUser) -> User:
    return make_user("owner-a@example.com")


@pytest.fixture
def owner_b(make_user: MakeUser) -> User:
    return make_user("owner-b@example.com")


@pytest.fixture
def org_a(make_org: MakeOrg, owner_a: User) -> Org:
    return make_org("Org A", owner_a)


@pytest.fixture
def org_b(make_org: MakeOrg, owner_b: User) -> Org:
    return make_org("Org B", owner_b)


@pytest.fixture
def widget_a(org_a: Org) -> Widget:
    return Widget.objects.create(org=org_a, name="widget of A")


@pytest.fixture
def widget_b(org_b: Org) -> Widget:
    return Widget.objects.create(org=org_b, name="widget of B")


def list_url(org_id: uuid.UUID) -> str:
    return reverse("widget-list", kwargs={"org_id": org_id})


def detail_url(org_id: uuid.UUID, widget: Widget) -> str:
    return reverse("widget-detail", kwargs={"org_id": org_id, "pk": widget.pk})


def test_for_org_returns_only_the_rows_of_that_org(
    org_a: Org, org_b: Org, widget_a: Widget, widget_b: Widget
) -> None:
    assert list(Widget.objects.for_org(org_a)) == [widget_a]
    assert list(Widget.objects.for_org(org_b)) == [widget_b]


@pytest.mark.parametrize(
    ("method", "detail"),
    [
        ("get", False),
        ("post", False),
        ("get", True),
        ("patch", True),
        ("put", True),
        ("delete", True),
    ],
)
def test_member_of_a_gets_404_for_the_widgets_of_b(
    method: str,
    detail: bool,
    owner_a: User,
    org_a: Org,
    org_b: Org,
    widget_b: Widget,
    client_for: ClientFor,
) -> None:
    url = detail_url(org_b.id, widget_b) if detail else list_url(org_b.id)
    response = getattr(client_for(owner_a), method)(
        url, {"name": "changed"}, format="json"
    )
    assert response.status_code == 404
    widget_b.refresh_from_db()
    assert widget_b.name == "widget of B"
    assert Widget.objects.filter(org=org_b).count() == 1


def test_member_of_a_cannot_read_a_widget_of_b_through_the_url_of_a(
    owner_a: User, org_a: Org, widget_b: Widget, client_for: ClientFor
) -> None:
    response = client_for(owner_a).get(detail_url(org_a.id, widget_b))
    assert response.status_code == 404


def test_list_shows_only_the_widgets_of_the_org_in_the_url(
    owner_a: User, org_a: Org, widget_a: Widget, widget_b: Widget, client_for: ClientFor
) -> None:
    response = client_for(owner_a).get(list_url(org_a.id))
    assert [row["id"] for row in response.json()] == [widget_a.id]


def test_post_with_the_org_of_b_in_the_body_creates_the_row_in_a(
    owner_a: User, org_a: Org, org_b: Org, client_for: ClientFor
) -> None:
    response = client_for(owner_a).post(
        list_url(org_a.id), {"name": "new", "org": str(org_b.id)}, format="json"
    )
    assert response.status_code == 201
    assert Widget.objects.get(name="new").org == org_a


@pytest.mark.parametrize("method", ["patch", "put"])
def test_update_with_the_org_of_b_in_the_body_keeps_the_row_in_a(
    method: str,
    owner_a: User,
    org_a: Org,
    org_b: Org,
    widget_a: Widget,
    client_for: ClientFor,
) -> None:
    response = getattr(client_for(owner_a), method)(
        detail_url(org_a.id, widget_a),
        {"name": "moved", "org": str(org_b.id)},
        format="json",
    )
    assert response.status_code == 200
    widget_a.refresh_from_db()
    assert widget_a.org == org_a
    assert not Widget.objects.filter(org=org_b).exists()


def test_missing_org_id_returns_404(owner_a: User, client_for: ClientFor) -> None:
    response = client_for(owner_a).get(list_url(uuid.uuid4()))
    assert response.status_code == 404


def test_anonymous_request_returns_403(org_a: Org) -> None:
    response = APIClient().get(list_url(org_a.id))
    assert response.status_code == 403


def test_inactive_org_returns_404_for_its_member(
    owner_a: User, org_a: Org, widget_a: Widget, client_for: ClientFor
) -> None:
    Org.objects.filter(pk=org_a.pk).update(is_active=False)
    response = client_for(owner_a).get(list_url(org_a.id))
    assert response.status_code == 404


def test_view_with_a_plain_queryset_raises_type_error(
    owner_a: User, org_a: Org
) -> None:
    request = APIRequestFactory().get("/")
    force_authenticate(request, user=owner_a)
    assert ScopedQuerysetView.as_view()(request, org_id=org_a.id).status_code == 200
    with pytest.raises(TypeError):
        PlainQuerysetView.as_view()(request, org_id=org_a.id)


def widget_paths(urlconf: str) -> list[str]:
    schema = SchemaGenerator(urlconf=urlconf).get_schema(request=None, public=True)
    return [path for path in schema["paths"] if "widgets" in path]


def test_schema_of_the_production_urls_has_no_widget_path() -> None:
    assert widget_paths("tests.tenantapp.urls")
    assert not widget_paths("config.urls")
