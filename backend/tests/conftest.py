import importlib
from collections.abc import Callable, Iterator

import pytest
from allauth.account.models import EmailAddress
from django.core.cache import cache
from pytest import MonkeyPatch
from rest_framework.test import APIClient

import config.settings
from accounts.models import User
from orgs.models import Membership, Org, Role


@pytest.fixture(autouse=True)
def clear_cache() -> Iterator[None]:
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def restore_settings_module(monkeypatch: MonkeyPatch) -> Iterator[None]:
    yield
    monkeypatch.undo()
    importlib.reload(config.settings)


@pytest.fixture
def make_user() -> Callable[[str], User]:
    def make(email: str) -> User:
        user = User.objects.create_user(email, password="s3cret-pass")
        EmailAddress.objects.create(user=user, email=email, verified=True, primary=True)
        return user

    return make


@pytest.fixture
def make_org() -> Callable[[str, User], Org]:
    def make(name: str, owner: User) -> Org:
        org = Org.objects.create(name=name)
        Membership.objects.create(org=org, user=owner, role=Role.OWNER)
        return org

    return make


@pytest.fixture
def add_member() -> Callable[[Org, User, Role], Membership]:
    def add(org: Org, user: User, role: Role) -> Membership:
        return Membership.objects.create(org=org, user=user, role=role)

    return add


@pytest.fixture
def client_for() -> Callable[[User], APIClient]:
    def client(user: User) -> APIClient:
        api_client = APIClient()
        api_client.force_authenticate(user=user)
        return api_client

    return client
