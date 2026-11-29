import uuid
from collections.abc import Callable, Iterator

import pytest
from django.urls import URLPattern, URLResolver, get_resolver, reverse
from django.urls.converters import UUIDConverter
from rest_framework.test import APIClient

from accounts.models import User
from orgs.models import Org

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
ClientFor = Callable[[User], APIClient]

METHODS = ("get", "post", "put", "patch", "delete")


def parameters_of(pattern: URLPattern | URLResolver) -> dict[str, object]:
    return {
        name: pattern.pattern.converters.get(name)
        for name in pattern.pattern.regex.groupindex
    }


def walk(
    patterns: list[URLPattern | URLResolver],
    namespaces: tuple[str, ...] = (),
    converters: dict[str, object] | None = None,
) -> Iterator[tuple[str | None, dict[str, object]]]:
    for pattern in patterns:
        found = {**(converters or {}), **parameters_of(pattern)}
        if isinstance(pattern, URLResolver):
            inner = namespaces + ((pattern.namespace,) if pattern.namespace else ())
            yield from walk(pattern.url_patterns, inner, found)
        else:
            name = ":".join((*namespaces, pattern.name)) if pattern.name else None
            yield name, found


def org_routes() -> list[tuple[str | None, dict[str, object]]]:
    return [
        (name, found)
        for name, found in walk(get_resolver().url_patterns)
        if isinstance(found.get("org_id"), UUIDConverter)
    ]


def value_for(converter: object) -> str:
    return str(uuid.uuid4()) if isinstance(converter, UUIDConverter) else "1"


def test_each_org_route_returns_404_or_405_for_a_non_member(
    make_user: MakeUser, make_org: MakeOrg, client_for: ClientFor
) -> None:
    org = make_org("Org A", make_user("owner-a@example.com"))
    client = client_for(make_user("outsider@example.com"))
    routes = org_routes()
    assert routes, "No route holds <uuid:org_id>."
    for name, converters in routes:
        assert name, "A route under <uuid:org_id> has no name."
        kwargs = {key: value_for(value) for key, value in converters.items()}
        kwargs["org_id"] = str(org.id)
        url = reverse(name, kwargs=kwargs)
        for method in METHODS:
            status_code = getattr(client, method)(url, {}, format="json").status_code
            assert status_code in (404, 405), f"{method.upper()} {url}: {status_code}"
