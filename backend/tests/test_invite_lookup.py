import importlib
import re
from collections.abc import Callable
from datetime import timedelta
from typing import Any

import pytest
from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone
from pytest import MonkeyPatch
from pytest_django.fixtures import DjangoCaptureOnCommitCallbacks
from rest_framework.test import APIClient

import config.settings
from accounts.models import User
from orgs.invites import find_open_invite, hash_token
from orgs.models import Invite, Membership, Org, Role

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]
MakeInvite = Callable[..., Invite]

TOKEN = "good-token"
LINK = re.compile(r"/accept-invite/([\w-]+)")
LOOKUP_KEYS = {"org_name", "email", "role", "account_exists"}
NOT_VALID = {"detail": "This invite is not valid."}


@pytest.fixture
def url() -> str:
    return reverse("invite-lookup")


@pytest.fixture
def owner(make_user: MakeUser) -> User:
    return make_user("owner-a@example.com")


@pytest.fixture
def org(make_org: MakeOrg, owner: User) -> Org:
    return make_org("Org A", owner)


@pytest.fixture
def make_invite(org: Org, owner: User) -> MakeInvite:
    def make(**fields: Any) -> Invite:
        row = {
            "org": org,
            "email": "guest@example.com",
            "role": "operator",
            "token_hash": hash_token(TOKEN),
            "invited_by": owner,
            "expires_at": timezone.now() + timedelta(days=1),
        } | fields
        return Invite.objects.create(**row)

    return make


def lookup(client: APIClient, url: str, token: str = TOKEN, **extra: Any) -> Any:
    return client.post(url, {"token": token}, format="json", **extra)


def test_a_good_token_returns_the_org_name_the_address_the_role_and_account_exists(
    url: str, make_invite: MakeInvite
) -> None:
    make_invite()
    response = lookup(APIClient(), url)
    assert response.status_code == 200
    assert response.json() == {
        "org_name": "Org A",
        "email": "guest@example.com",
        "role": "operator",
        "account_exists": False,
    }


def test_account_exists_is_true_when_a_user_has_the_address(
    url: str, make_invite: MakeInvite, make_user: MakeUser
) -> None:
    make_user("guest@example.com")
    make_invite()
    assert lookup(APIClient(), url).json()["account_exists"] is True


def test_the_answer_holds_no_id_token_or_hash(
    url: str, org: Org, make_invite: MakeInvite
) -> None:
    invite = make_invite()
    response = lookup(APIClient(), url)
    assert set(response.json()) == LOOKUP_KEYS
    for secret in (TOKEN, hash_token(TOKEN), str(org.id), str(invite.id)):
        assert secret not in response.content.decode()


def test_a_logged_in_session_with_csrf_checks_on_still_gets_the_answer(
    url: str, make_invite: MakeInvite, make_user: MakeUser
) -> None:
    make_invite()
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(make_user("other@example.com"))
    assert lookup(client, url).status_code == 200


def test_a_get_with_the_token_in_the_query_string_returns_405(
    url: str, make_invite: MakeInvite
) -> None:
    make_invite()
    response = APIClient().get(url, {"token": TOKEN})
    assert response.status_code == 405


@pytest.mark.parametrize(
    "state",
    ["unknown", "expired", "revoked", "used", "inactive-org"],
)
def test_a_token_that_is_not_open_returns_the_same_404(
    url: str, org: Org, make_invite: MakeInvite, state: str
) -> None:
    now = timezone.now()
    cases: dict[str, dict[str, Any]] = {
        "unknown": {"token_hash": hash_token("another-token")},
        "expired": {"expires_at": now - timedelta(seconds=1)},
        "revoked": {"revoked_at": now},
        "used": {"accepted_at": now},
        "inactive-org": {},
    }
    make_invite(**cases[state])
    if state == "inactive-org":
        Org.objects.filter(pk=org.pk).update(is_active=False)
    response = lookup(APIClient(), url)
    assert response.status_code == 404
    assert response.json() == NOT_VALID


def sender_membership_deleted(org: Org, owner: User) -> None:
    Membership.objects.filter(org=org, user=owner).delete()


def sender_is_only_an_operator(org: Org, owner: User) -> None:
    Membership.objects.filter(org=org, user=owner).update(role=Role.OPERATOR)


def sender_user_deleted(org: Org, owner: User) -> None:
    owner.delete()


def sender_is_an_admin_of_another_org(org: Org, owner: User) -> None:
    Membership.objects.filter(org=org, user=owner).update(role=Role.OPERATOR)
    other = Org.objects.create(name="Org B")
    Membership.objects.create(org=other, user=owner, role=Role.OWNER)


@pytest.mark.parametrize(
    "change",
    [
        sender_membership_deleted,
        sender_is_only_an_operator,
        sender_user_deleted,
        sender_is_an_admin_of_another_org,
    ],
)
def test_a_sender_who_lost_the_role_gives_404(
    url: str,
    org: Org,
    owner: User,
    make_invite: MakeInvite,
    change: Callable[[Org, User], None],
) -> None:
    make_invite()
    change(org, owner)
    response = lookup(APIClient(), url)
    assert response.status_code == 404
    assert response.json() == NOT_VALID


def test_an_invite_with_no_sender_gives_404(url: str, make_invite: MakeInvite) -> None:
    make_invite(invited_by=None)
    assert lookup(APIClient(), url).status_code == 404


@pytest.mark.parametrize("role", [Role.OWNER, Role.ADMIN])
def test_a_sender_who_is_an_owner_or_an_admin_gives_200(
    url: str,
    org: Org,
    owner: User,
    make_invite: MakeInvite,
    make_user: MakeUser,
    add_member: AddMember,
    role: Role,
) -> None:
    sender = owner
    if role is Role.ADMIN:
        sender = make_user("admin@example.com")
        add_member(org, sender, Role.ADMIN)
    make_invite(invited_by=sender)
    assert lookup(APIClient(), url).status_code == 200


def test_a_sender_who_became_the_owner_gives_200(
    url: str,
    org: Org,
    owner: User,
    make_invite: MakeInvite,
    make_user: MakeUser,
    add_member: AddMember,
) -> None:
    sender = make_user("sender@example.com")
    add_member(org, sender, Role.OPERATOR)
    make_invite(invited_by=sender)
    assert lookup(APIClient(), url).status_code == 404
    Membership.objects.filter(org=org, user=owner).update(role=Role.ADMIN)
    Membership.objects.filter(org=org, user=sender).update(role=Role.OWNER)
    assert lookup(APIClient(), url).status_code == 200


def test_a_resent_invite_whose_first_sender_left_gives_200_after_an_admin_sends_again(
    url: str,
    org: Org,
    owner: User,
    make_invite: MakeInvite,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    invite = make_invite()
    admin = add_member(org, make_user("admin@example.com"), Role.ADMIN).user
    Membership.objects.filter(org=org, user=owner).update(role=Role.OPERATOR)
    assert lookup(APIClient(), url).status_code == 404
    resend_url = reverse("invite-resend", kwargs={"org_id": org.id, "pk": invite.id})
    with django_capture_on_commit_callbacks(execute=True):
        assert client_for(admin).post(resend_url).status_code == 204
    new_token = LINK.search(str(mail.outbox[0].body)).group(1)  # type: ignore[union-attr]
    assert lookup(APIClient(), url).status_code == 404
    assert lookup(APIClient(), url, new_token).status_code == 200


def test_find_open_invite_looks_up_the_hash_and_never_the_raw_token(
    make_invite: MakeInvite,
) -> None:
    invite = make_invite()
    with CaptureQueriesContext(connection) as queries:
        found = find_open_invite(TOKEN)
    assert found == invite
    sql = " ".join(query["sql"] for query in queries)
    assert hash_token(TOKEN) in sql
    assert TOKEN not in sql.replace(hash_token(TOKEN), "")


def test_the_21st_lookup_in_one_minute_returns_429(url: str) -> None:
    client = APIClient()
    codes = [lookup(client, url, f"t{n}").status_code for n in range(21)]
    assert codes == [404] * 20 + [429]
    other = lookup(client, url, "t", REMOTE_ADDR="10.0.0.9")
    assert other.status_code == 404


def test_a_changed_x_forwarded_for_does_not_reset_the_count(url: str) -> None:
    client = APIClient()
    codes = [
        lookup(client, url, f"t{n}", HTTP_X_FORWARDED_FOR=f"10.1.1.{n}").status_code
        for n in range(21)
    ]
    assert codes == [404] * 20 + [429]


def proxy_settings() -> tuple[object, object]:
    return (
        config.settings.REST_FRAMEWORK["NUM_PROXIES"],
        config.settings.ALLAUTH_TRUSTED_PROXY_COUNT,
    )


def test_num_proxies_from_the_environment_sets_both_proxy_settings(
    monkeypatch: MonkeyPatch, restore_settings_module: None
) -> None:
    assert proxy_settings() == (0, 0)
    monkeypatch.setenv("NUM_PROXIES", "2")
    importlib.reload(config.settings)
    assert proxy_settings() == (2, 2)
