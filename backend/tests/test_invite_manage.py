import re
from collections.abc import Callable
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from django.contrib import admin
from django.core import mail
from django.http import HttpRequest
from django.urls import reverse
from django.utils import timezone
from pytest_django.fixtures import DjangoCaptureOnCommitCallbacks
from rest_framework.test import APIClient

from accounts.models import User
from orgs.admin import InviteAdmin
from orgs.invites import hash_token
from orgs.models import Invite, Membership, Org, Role
from orgs.views import InviteDetailView, InviteResendView

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]
MakeInvite = Callable[..., Invite]

LINK = re.compile(r"/accept-invite/([\w-]+)")
OLD_TOKEN = "old-token"
ACTIONS = ("revoke", "resend")


@pytest.fixture
def org(make_org: MakeOrg, make_user: MakeUser) -> Org:
    return make_org("Org A", make_user("owner-a@example.com"))


@pytest.fixture
def make_invite(org: Org) -> MakeInvite:
    def make(target: Org | None = None, **fields: Any) -> Invite:
        row = {
            "org": target or org,
            "email": "guest@example.com",
            "role": "admin",
            "token_hash": hash_token(OLD_TOKEN),
            "expires_at": timezone.now() + timedelta(hours=1),
        } | fields
        return Invite.objects.create(**row)

    return make


@pytest.fixture
def invite(make_invite: MakeInvite) -> Invite:
    return make_invite()


@pytest.fixture
def clients(
    org: Org,
    make_user: MakeUser,
    make_org: MakeOrg,
    add_member: AddMember,
    client_for: ClientFor,
) -> dict[str, APIClient]:
    outsider = make_user("outsider@example.com")
    make_org("Org B", outsider)
    roles = {
        role.value: client_for(add_member(org, make_user(f"{role}@x.com"), role).user)
        for role in (Role.ADMIN, Role.OPERATOR)
    }
    owner = Membership.objects.get(org=org, role=Role.OWNER).user
    return {
        "owner": client_for(owner),
        **roles,
        "outsider": client_for(outsider),
        "anonymous": APIClient(),
    }


def call(client: APIClient, action: str, org_id: object, invite_id: object) -> Any:
    kwargs = {"org_id": org_id, "pk": invite_id}
    if action == "revoke":
        return client.delete(reverse("invite-detail", kwargs=kwargs))
    return client.post(reverse("invite-resend", kwargs=kwargs))


def run(
    capture: DjangoCaptureOnCommitCallbacks,
    client: APIClient,
    action: str,
    org_id: object,
    invite_id: object,
) -> Any:
    with capture(execute=True):
        return call(client, action, org_id, invite_id)


STATUS_OF_ROLE = {
    "owner": 204,
    "admin": 204,
    "operator": 403,
    "outsider": 404,
    "anonymous": 403,
}


@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize(("role", "status_code"), STATUS_OF_ROLE.items())
def test_each_action_gives_the_status_of_the_role(
    action: str,
    role: str,
    status_code: int,
    org: Org,
    invite: Invite,
    clients: dict[str, APIClient],
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    response = run(
        django_capture_on_commit_callbacks, clients[role], action, org.id, invite.id
    )
    invite.refresh_from_db()
    changed = {
        "revoke": invite.revoked_at is not None,
        "resend": invite.token_hash != hash_token(OLD_TOKEN),
    }[action]
    assert response.status_code == status_code
    assert changed is (status_code == 204)
    assert len(mail.outbox) == (1 if action == "resend" and changed else 0)


@pytest.mark.parametrize("action", ACTIONS)
def test_an_invite_id_of_org_b_returns_404_through_the_url_of_org_a(
    action: str,
    org: Org,
    make_invite: MakeInvite,
    make_user: MakeUser,
    make_org: MakeOrg,
    clients: dict[str, APIClient],
) -> None:
    other = make_org("Org B", make_user("owner-b@example.com"))
    foreign = make_invite(other)
    response = call(clients["owner"], action, org.id, foreign.id)
    foreign.refresh_from_db()
    assert response.status_code == 404
    assert foreign.revoked_at is None
    assert foreign.token_hash == hash_token(OLD_TOKEN)
    assert mail.outbox == []


def test_revoke_sets_revoked_at_and_keeps_the_row(
    org: Org, invite: Invite, clients: dict[str, APIClient]
) -> None:
    response = call(clients["admin"], "revoke", org.id, invite.id)
    invite.refresh_from_db()
    assert response.status_code == 204
    assert invite.revoked_at is not None
    assert invite.accepted_at is None
    assert not Invite.objects.open().exists()
    listing = clients["owner"].get(reverse("invite-list", kwargs={"org_id": org.id}))
    assert listing.json() == []


def test_resend_replaces_the_token_and_sends_the_new_link_after_the_commit(
    org: Org,
    invite: Invite,
    clients: dict[str, APIClient],
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    old_hash, old_expiry = invite.token_hash, invite.expires_at
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        response = call(clients["owner"], "resend", org.id, invite.id)
    assert response.status_code == 204
    assert mail.outbox == []
    callbacks[0]()
    invite.refresh_from_db()
    (message,) = mail.outbox
    token = LINK.search(str(message.body)).group(1)  # type: ignore[union-attr]
    stored = [str(getattr(invite, field.name)) for field in Invite._meta.fields]
    assert message.to == ["guest@example.com"]
    assert (invite.token_hash, len(token)) == (hash_token(token), 43)
    assert invite.token_hash != old_hash
    assert not any(token in value for value in stored)
    assert token not in response.content.decode()
    assert not Invite.objects.filter(token_hash=old_hash).exists()
    assert abs(invite.expires_at - timezone.now() - timedelta(days=7)) < timedelta(
        seconds=5
    )
    assert invite.expires_at > old_expiry
    assert invite.revoked_at is None


def test_resend_makes_the_user_who_sends_again_the_sender(
    org: Org,
    make_invite: MakeInvite,
    clients: dict[str, APIClient],
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    first = Membership.objects.get(org=org, role=Role.OWNER).user
    sent = make_invite(invited_by=first)
    run(django_capture_on_commit_callbacks, clients["admin"], "resend", org.id, sent.id)
    sent.refresh_from_db()
    assert sent.invited_by is not None
    assert sent.invited_by.email == "admin@x.com"
    assert "admin@x.com" in str(mail.outbox[0].body)


@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize("state", ["revoked", "used", "expired"])
def test_an_invite_that_is_not_open_returns_404(
    action: str,
    state: str,
    org: Org,
    make_invite: MakeInvite,
    clients: dict[str, APIClient],
) -> None:
    now = timezone.now()
    fields = {
        "revoked": {"revoked_at": now},
        "used": {"accepted_at": now},
        "expired": {"expires_at": now - timedelta(days=1)},
    }[state]
    closed = make_invite(**fields)
    before = (closed.token_hash, closed.expires_at, closed.revoked_at)
    response = call(clients["owner"], action, org.id, closed.id)
    closed.refresh_from_db()
    assert response.status_code == 404
    assert (closed.token_hash, closed.expires_at, closed.revoked_at) == before
    assert mail.outbox == []


@pytest.mark.parametrize(
    ("action", "view"), [("revoke", InviteDetailView), ("resend", InviteResendView)]
)
def test_an_action_on_an_invite_that_a_race_revoked_returns_404(
    action: str, view: type, org: Org, invite: Invite, clients: dict[str, APIClient]
) -> None:
    stale = Invite.objects.get(pk=invite.pk)
    revoked_at = timezone.now()
    Invite.objects.filter(pk=invite.pk).update(revoked_at=revoked_at)
    with patch.object(view, "get_object", return_value=stale):
        response = call(clients["owner"], action, org.id, invite.id)
    row = Invite.objects.get()
    assert response.status_code == 404
    assert (row.token_hash, row.revoked_at) == (hash_token(OLD_TOKEN), revoked_at)
    assert mail.outbox == []


def test_two_resends_of_one_invite_both_return_204_and_the_last_link_works(
    org: Org,
    invite: Invite,
    clients: dict[str, APIClient],
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    stale = Invite.objects.get(pk=invite.pk)
    with patch.object(InviteResendView, "get_object", return_value=stale):
        codes = [
            run(
                django_capture_on_commit_callbacks,
                clients["owner"],
                "resend",
                org.id,
                invite.id,
            ).status_code
            for _ in range(2)
        ]
    last_token = LINK.search(str(mail.outbox[-1].body)).group(1)  # type: ignore[union-attr]
    assert codes == [204, 204]
    assert Invite.objects.get().token_hash == hash_token(last_token)


def test_send_and_resend_share_the_limit_of_30_each_hour(
    org: Org, invite: Invite, clients: dict[str, APIClient]
) -> None:
    owner = clients["owner"]
    listing = reverse("invite-list", kwargs={"org_id": org.id})
    sent = [
        owner.post(listing, {"email": f"p{n}@example.com", "role": "admin"})
        for n in range(10)
    ]
    resent = [call(owner, "resend", org.id, invite.id) for _ in range(21)]
    codes = [response.status_code for response in sent + resent]
    assert codes == [201] * 10 + [204] * 20 + [429]


def test_the_admin_page_cannot_add_an_invite() -> None:
    request = HttpRequest()
    request.user = User.objects.create_superuser("root@example.com", "s3cret-pass")
    assert InviteAdmin(Invite, admin.site).has_add_permission(request) is False
