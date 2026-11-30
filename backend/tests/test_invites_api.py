import json
import re
from collections.abc import Callable
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from django.conf import settings
from django.core import mail
from django.db import IntegrityError
from django.urls import reverse
from django.utils import timezone
from pytest_django.fixtures import DjangoCaptureOnCommitCallbacks
from rest_framework.test import APIClient

from accounts.models import User
from orgs.invites import hash_token
from orgs.models import Invite, Membership, Org, Role

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]
Invites = Callable[..., tuple[Any, list[str]]]

CHANGED_TEXT = "Another invite for this address changed at the same time. Try again."
LINK = re.compile(r"/accept-invite/([\w-]+)")


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


@pytest.fixture
def url(org: Org) -> str:
    return reverse("invite-list", kwargs={"org_id": org.id})


@pytest.fixture
def owner_client(org: Org, client_for: ClientFor) -> APIClient:
    return client_for(Membership.objects.get(org=org, role=Role.OWNER).user)


@pytest.fixture
def send(
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> Invites:
    def post(client: APIClient, url: str, **body: Any) -> tuple[Any, list[str]]:
        payload = {"email": "new@example.com", "role": "operator", **body}
        with django_capture_on_commit_callbacks(execute=True):
            response = client.post(url, payload, format="json")
        return response, [str(message.body) for message in mail.outbox]

    return post


def token_of(body: str) -> str:
    return LINK.search(body).group(1)  # type: ignore[union-attr]


@pytest.fixture
def clients(
    org: Org,
    owner_client: APIClient,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
    client_for: ClientFor,
) -> dict[str, APIClient]:
    outsider = make_user("outsider@example.com")
    make_org("Org B", outsider)
    members = {
        role.value: client_for(add_member(org, make_user(f"{role}@x.com"), role).user)
        for role in (Role.ADMIN, Role.OPERATOR)
    }
    return {
        "owner": owner_client,
        **members,
        "outsider": client_for(outsider),
        "anonymous": APIClient(),
    }


STATUS_OF_ROLE = {
    "owner": (200, 201),
    "admin": (200, 201),
    "operator": (403, 403),
    "outsider": (404, 404),
    "anonymous": (403, 403),
}
MATRIX = [
    (role, method, status_code)
    for role, statuses in STATUS_OF_ROLE.items()
    for method, status_code in zip(("get", "post"), statuses, strict=True)
]


@pytest.mark.parametrize(("role", "method", "status_code"), MATRIX)
def test_each_method_gives_the_status_of_the_role(
    role: str,
    method: str,
    status_code: int,
    url: str,
    clients: dict[str, APIClient],
) -> None:
    body = {"email": "new@example.com", "role": "operator"}
    response = clients[role].generic(
        method.upper(), url, json.dumps(body), "application/json"
    )
    assert response.status_code == status_code
    assert Invite.objects.exists() is (status_code == 201)


def test_hash_token_is_stable_and_the_row_holds_no_raw_token(
    url: str, owner_client: APIClient, send: Invites
) -> None:
    assert hash_token("abc") == hash_token("abc")
    assert re.fullmatch(r"[0-9a-f]{64}", hash_token("abc"))
    response, bodies = send(owner_client, url)
    token = token_of(bodies[0])
    assert len(token) == 43
    invite = Invite.objects.get()
    assert invite.token_hash == hash_token(token)
    stored = [str(getattr(invite, field.name)) for field in Invite._meta.fields]
    assert not any(token in value for value in stored)
    assert token not in response.content.decode()
    assert invite.token_hash not in response.content.decode()
    assert token not in owner_client.get(url).content.decode()


def test_post_creates_one_invite_and_sends_one_message_after_the_commit(
    org: Org,
    url: str,
    owner_client: APIClient,
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    body = {"email": "New@Example.com", "role": "admin"}
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        response = owner_client.post(url, body, format="json")
    assert response.status_code == 201
    assert mail.outbox == []
    assert len(callbacks) == 1
    callbacks[0]()
    invite = Invite.objects.get()
    assert (invite.org, invite.email, invite.role) == (org, "new@example.com", "admin")
    assert invite.invited_by == Membership.objects.get(org=org, role=Role.OWNER).user
    lifetime = invite.expires_at - invite.created_at
    assert abs(lifetime - timedelta(days=7)) < timedelta(seconds=5)
    assert response.json() | {"created_at": 0, "expires_at": 0} == {
        "id": str(invite.id),
        "email": "new@example.com",
        "role": "admin",
        "invited_by_email": "owner-a@example.com",
        "created_at": 0,
        "expires_at": 0,
    }
    (message,) = mail.outbox
    assert message.to == ["new@example.com"]
    assert message.subject == "You have an invite to compressor-log"
    link = f"{settings.FRONTEND_URL}/accept-invite/{token_of(str(message.body))}"
    assert link in message.body
    assert "Org A" in message.body
    assert "owner-a@example.com" in message.body
    assert "7 days" in message.body


def test_the_client_cannot_set_the_sender_or_the_org(
    org: Org, url: str, owner_client: APIClient, make_user: MakeUser, make_org: MakeOrg
) -> None:
    stranger = make_user("owner-b@example.com")
    other = make_org("Org B", stranger)
    forged = {"invited_by": str(stranger.pk), "org": str(other.pk)}
    response = owner_client.post(
        url, {"email": "x@example.com", "role": "admin", **forged}, format="json"
    )
    invite = Invite.objects.get()
    assert response.status_code == 201
    assert invite.org == org
    assert invite.invited_by.email == "owner-a@example.com"  # type: ignore[union-attr]


def test_the_role_owner_and_a_current_member_return_400(
    org: Org,
    url: str,
    owner_client: APIClient,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
) -> None:
    add_member(org, make_user("staff@example.com"), Role.OPERATOR)
    make_org("Org B", make_user("elsewhere@example.com"))
    owner = owner_client.post(url, {"email": "a@example.com", "role": "owner"})
    member = owner_client.post(url, {"email": "Staff@Example.com", "role": "admin"})
    assert (owner.status_code, member.status_code) == (400, 400)
    assert "role" in owner.json()
    unknown = owner_client.post(url, {"email": "b@example.com", "role": "root"})
    assert unknown.status_code == 400
    assert "role" in unknown.json()
    assert "email" in member.json()
    assert not Invite.objects.exists()
    other = {"email": "elsewhere@example.com", "role": "admin"}
    assert owner_client.post(url, other).status_code == 201


@pytest.mark.parametrize("expired", [False, True])
def test_a_second_invite_revokes_the_first_also_when_it_is_expired(
    expired: bool, url: str, owner_client: APIClient, send: Invites
) -> None:
    send(owner_client, url)
    first = Invite.objects.get()
    if expired:
        Invite.objects.update(expires_at=timezone.now() - timedelta(days=1))
    response, bodies = send(owner_client, url, role="admin")
    first.refresh_from_db()
    second = Invite.objects.get(revoked_at=None)
    assert response.status_code == 201
    assert first.revoked_at is not None
    assert (second.pk != first.pk, second.role, len(bodies)) == (True, "admin", 2)


def test_an_integrity_error_from_the_insert_returns_400_with_detail(
    url: str, owner_client: APIClient
) -> None:
    with patch.object(Invite.objects, "create", side_effect=IntegrityError):
        response = owner_client.post(url, {"email": "a@example.com", "role": "admin"})
    assert response.status_code == 400
    assert response.json() == {"detail": CHANGED_TEXT}
    assert not Invite.objects.exists()
    assert mail.outbox == []


def test_the_list_holds_only_the_open_invites_of_this_org(
    org: Org, url: str, owner_client: APIClient, make_user: MakeUser, make_org: MakeOrg
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    now = timezone.now()
    later = now + timedelta(days=7)
    rows: dict[str, dict[str, Any]] = {
        "open": {"expires_at": later},
        "expired": {"expires_at": now - timedelta(days=1)},
        "used": {"expires_at": later, "accepted_at": now},
        "revoked": {"expires_at": later, "revoked_at": now},
    }
    rows["foreign"] = {"expires_at": later, "org": other}
    for name, fields in rows.items():
        row = {"org": org, "role": "admin", "email": f"{name}@example.com", **fields}
        Invite.objects.create(token_hash=name, **row)
    response = owner_client.get(url)
    assert response.status_code == 200
    assert [row["email"] for row in response.json()] == ["open@example.com"]
    assert response.json()[0]["invited_by_email"] is None
    owner_client.post(url, {"email": "foreign@example.com", "role": "admin"})
    assert Invite.objects.get(token_hash="foreign").revoked_at is None


def test_the_31st_post_of_one_user_returns_429_and_another_user_still_passes(
    url: str, clients: dict[str, APIClient]
) -> None:
    owner, admin = clients["owner"], clients["admin"]
    codes = [
        owner.post(url, {"email": f"p{n}@example.com", "role": "admin"}).status_code
        for n in range(31)
    ]
    assert codes == [201] * 30 + [429]
    assert (
        admin.post(url, {"email": "x@example.com", "role": "admin"}).status_code == 201
    )
    assert owner.get(url).status_code == 200
