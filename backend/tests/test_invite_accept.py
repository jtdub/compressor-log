import re
import threading
from collections.abc import Callable
from datetime import timedelta
from typing import Any

import pytest
from allauth.account.models import EmailAddress
from django.core import mail
from django.db import IntegrityError, connection
from django.urls import reverse
from django.utils import timezone
from pytest import MonkeyPatch
from pytest_django.fixtures import DjangoCaptureOnCommitCallbacks
from rest_framework.test import APIClient

from accounts.models import User
from orgs.invites import find_open_invite, hash_token
from orgs.models import Invite, Membership, Org, Role

pytestmark = pytest.mark.django_db

MakeUser = Callable[[str], User]
MakeOrg = Callable[[str, User], Org]
AddMember = Callable[[Org, User, Role], Membership]
ClientFor = Callable[[User], APIClient]
Closed = Callable[[Org, User, Invite], None]

TOKEN = "good-token"
GUEST = "guest@example.com"
STRONG = "a-long-strong-pass-phrase-9"
BASE = "/api/auth/browser/v1/"
LINK = re.compile(r"/accept-invite/([\w-]+)")


@pytest.fixture
def url() -> str:
    return reverse("invite-accept")


@pytest.fixture
def owner(make_user: MakeUser) -> User:
    return make_user("owner-a@example.com")


@pytest.fixture
def org(make_org: MakeOrg, owner: User) -> Org:
    return make_org("Org A", owner)


@pytest.fixture
def invite(org: Org, owner: User) -> Invite:
    return Invite.objects.create(
        org=org,
        email=GUEST,
        role=Role.OPERATOR,
        token_hash=hash_token(TOKEN),
        invited_by=owner,
        expires_at=timezone.now() + timedelta(days=1),
    )


def accept(client: APIClient, url: str, **body: Any) -> Any:
    return client.post(url, {"token": TOKEN} | body, format="json")


def session_email(client: APIClient) -> str | None:
    response = client.get(BASE + "auth/session")
    return (
        response.json()["data"]["user"]["email"]
        if response.status_code == 200
        else None
    )


def membership_count(org: Org) -> int:
    return Membership.objects.filter(org=org).count()


def test_a_new_person_gets_an_account_a_verified_address_a_membership_and_a_login(
    url: str, org: Org, invite: Invite
) -> None:
    client = APIClient()
    names = {"first_name": "Ana", "last_name": "Lee"}
    response = accept(client, url, password=STRONG, **names)
    assert response.status_code == 200
    assert response.json() == {"org_id": str(org.id), "role": "operator"}
    user = User.objects.get(email=GUEST)
    assert (user.first_name, user.last_name) == ("Ana", "Lee")
    assert user.check_password(STRONG)
    address = EmailAddress.objects.get(user=user)
    assert (address.email, address.verified, address.primary) == (GUEST, True, True)
    assert Membership.objects.get(org=org, user=user).role == Role.OPERATOR
    invite.refresh_from_db()
    assert invite.accepted_at is not None
    assert session_email(client) == GUEST


@pytest.mark.parametrize("body", [{}, {"password": ""}, {"password": "123"}])
def test_a_missing_or_weak_password_returns_400_on_password_and_makes_no_user(
    url: str, org: Org, invite: Invite, body: dict[str, str]
) -> None:
    response = accept(APIClient(), url, **body)
    assert response.status_code == 400
    assert "password" in response.json()
    assert not User.objects.filter(email=GUEST).exists()
    assert membership_count(org) == 1
    invite.refresh_from_db()
    assert invite.accepted_at is None


def test_an_address_with_an_account_and_no_login_returns_403_login_required(
    url: str, org: Org, invite: Invite, make_user: MakeUser
) -> None:
    make_user(GUEST)
    response = accept(APIClient(), url, password=STRONG)
    assert response.status_code == 403
    assert response.json()["code"] == "login_required"
    assert response.json()["detail"]
    assert membership_count(org) == 1


@pytest.mark.parametrize("account_exists", [True, False])
def test_a_login_with_another_address_returns_403_wrong_account_and_keeps_the_session(
    url: str,
    org: Org,
    invite: Invite,
    make_user: MakeUser,
    account_exists: bool,
) -> None:
    if account_exists:
        make_user(GUEST)
    client = APIClient()
    client.force_login(make_user("other@example.com"))
    users_before = User.objects.count()
    response = accept(client, url)
    assert response.status_code == 403
    assert response.json()["code"] == "wrong_account"
    assert response.json()["detail"]
    assert session_email(client) == "other@example.com"
    assert User.objects.count() == users_before
    assert membership_count(org) == 1
    invite.refresh_from_db()
    assert invite.accepted_at is None


def test_a_login_with_the_invited_address_makes_the_membership(
    url: str, org: Org, invite: Invite, make_user: MakeUser
) -> None:
    client = APIClient()
    client.force_login(make_user(GUEST))
    response = accept(client, url)
    assert response.status_code == 200
    assert response.json() == {"org_id": str(org.id), "role": "operator"}
    assert Membership.objects.get(org=org, user__email=GUEST).role == Role.OPERATOR
    invite.refresh_from_db()
    assert invite.accepted_at is not None


def test_an_existing_membership_keeps_its_role(
    url: str, org: Org, invite: Invite, make_user: MakeUser, add_member: AddMember
) -> None:
    member = add_member(org, make_user(GUEST), Role.ADMIN)
    client = APIClient()
    client.force_login(member.user)
    response = accept(client, url)
    assert response.status_code == 200
    assert response.json()["role"] == "admin"
    assert membership_count(org) == 2


def test_the_client_cannot_choose_the_address_the_org_or_the_role(
    url: str, org: Org, invite: Invite, make_org: MakeOrg, make_user: MakeUser
) -> None:
    other_org = make_org("Org B", make_user("owner-b@example.com"))
    response = accept(
        APIClient(),
        url,
        password=STRONG,
        email="owner-b@example.com",
        org_id=str(other_org.id),
        role="owner",
    )
    assert response.status_code == 200
    assert response.json() == {"org_id": str(org.id), "role": "operator"}
    assert Membership.objects.get(user__email=GUEST).org == org
    assert membership_count(other_org) == 1


def invite_expired(org: Org, owner: User, invite: Invite) -> None:
    Invite.objects.filter(pk=invite.pk).update(
        expires_at=timezone.now() - timedelta(seconds=1)
    )


def invite_revoked(org: Org, owner: User, invite: Invite) -> None:
    Invite.objects.filter(pk=invite.pk).update(revoked_at=timezone.now())


def invite_used(org: Org, owner: User, invite: Invite) -> None:
    Invite.objects.filter(pk=invite.pk).update(accepted_at=timezone.now())


def org_inactive(org: Org, owner: User, invite: Invite) -> None:
    Org.objects.filter(pk=org.pk).update(is_active=False)


def sender_left(org: Org, owner: User, invite: Invite) -> None:
    Membership.objects.filter(org=org, user=owner).delete()


def sender_is_an_operator(org: Org, owner: User, invite: Invite) -> None:
    Membership.objects.filter(org=org, user=owner).update(role=Role.OPERATOR)


def no_sender(org: Org, owner: User, invite: Invite) -> None:
    Invite.objects.filter(pk=invite.pk).update(invited_by=None)


@pytest.mark.parametrize(
    "close",
    [
        invite_expired,
        invite_revoked,
        invite_used,
        org_inactive,
        sender_left,
        sender_is_an_operator,
        no_sender,
    ],
)
def test_a_closed_invite_returns_404_and_makes_no_user_and_no_membership(
    url: str, org: Org, owner: User, invite: Invite, close: Closed
) -> None:
    close(org, owner, invite)
    response = accept(APIClient(), url, password=STRONG)
    assert response.status_code == 404
    assert response.json() == {"detail": "This invite is not valid."}
    assert not User.objects.filter(email=GUEST).exists()
    assert not Membership.objects.filter(org=org, user__email=GUEST).exists()


def test_a_second_accept_of_the_same_token_returns_404(
    url: str, invite: Invite
) -> None:
    client = APIClient()
    assert accept(client, url, password=STRONG).status_code == 200
    assert accept(client, url, password=STRONG).status_code == 404


def test_an_unknown_token_returns_404(url: str, invite: Invite) -> None:
    response = APIClient().post(url, {"token": "other", "password": STRONG})
    assert response.status_code == 404


def test_a_resent_invite_whose_first_sender_left_is_accepted_with_the_new_token(
    url: str,
    org: Org,
    owner: User,
    invite: Invite,
    make_user: MakeUser,
    add_member: AddMember,
    client_for: ClientFor,
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    admin = add_member(org, make_user("admin@example.com"), Role.ADMIN).user
    Membership.objects.filter(org=org, user=owner).update(role=Role.OPERATOR)
    resend = reverse("invite-resend", kwargs={"org_id": org.id, "pk": invite.id})
    with django_capture_on_commit_callbacks(execute=True):
        assert client_for(admin).post(resend).status_code == 204
    new_token = LINK.search(str(mail.outbox[0].body)).group(1)  # type: ignore[union-attr]
    client = APIClient()
    assert accept(client, url, password=STRONG).status_code == 404
    response = client.post(url, {"token": new_token, "password": STRONG})
    assert response.status_code == 200


@pytest.mark.django_db(transaction=True)
def test_two_accepts_at_the_same_time_make_one_membership_and_one_404(
    url: str, org: Org, invite: Invite, make_user: MakeUser, monkeypatch: MonkeyPatch
) -> None:
    guest = make_user(GUEST)
    barrier = threading.Barrier(2, timeout=10)

    def find_then_wait(token: str) -> Invite | None:
        found = find_open_invite(token)
        barrier.wait()
        return found

    monkeypatch.setattr("orgs.views.find_open_invite", find_then_wait)
    codes: list[int] = []

    def send() -> None:
        try:
            client = APIClient()
            client.force_login(guest)
            codes.append(accept(client, url).status_code)
        finally:
            connection.close()

    threads = [threading.Thread(target=send) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(codes) == [200, 404]
    assert Membership.objects.filter(org=org, user=guest).count() == 1


def test_an_integrity_error_on_the_user_insert_returns_400_try_again(
    url: str, org: Org, invite: Invite, monkeypatch: MonkeyPatch
) -> None:
    def fail(*args: Any, **kwargs: Any) -> User:
        raise IntegrityError

    monkeypatch.setattr(User.objects, "create_user", fail)
    response = accept(APIClient(), url, password=STRONG)
    assert response.status_code == 400
    assert "Try again" in response.json()["detail"]
    assert membership_count(org) == 1
    invite.refresh_from_db()
    assert invite.accepted_at is None


def test_an_accept_with_no_csrf_token_returns_403_and_changes_nothing(
    url: str, org: Org, invite: Invite
) -> None:
    client = APIClient(enforce_csrf_checks=True)
    response = accept(client, url, password=STRONG)
    assert response.status_code == 403
    assert not User.objects.filter(email=GUEST).exists()
    assert membership_count(org) == 1


def test_an_accept_with_the_csrf_token_returns_200(url: str, invite: Invite) -> None:
    client = APIClient(enforce_csrf_checks=True)
    client.get(BASE + "config")
    client.credentials(HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value)
    response = accept(client, url, password=STRONG)
    assert response.status_code == 200


def test_the_full_flow_from_the_invite_email_to_the_org_detail(
    org: Org,
    owner: User,
    client_for: ClientFor,
    django_capture_on_commit_callbacks: DjangoCaptureOnCommitCallbacks,
) -> None:
    send = reverse("invite-list", kwargs={"org_id": org.id})
    with django_capture_on_commit_callbacks(execute=True):
        body = {"email": GUEST, "role": "admin"}
        assert client_for(owner).post(send, body).status_code == 201
    token = LINK.search(str(mail.outbox[0].body)).group(1)  # type: ignore[union-attr]
    client = APIClient()
    url = reverse("invite-accept")
    assert client.post(url, {"token": token, "password": STRONG}).status_code == 200
    detail = client.get(reverse("org-detail", kwargs={"org_id": org.id}))
    assert detail.status_code == 200
    assert detail.json()["role"] == "admin"


def test_the_11th_accept_in_one_minute_returns_429(url: str) -> None:
    client = APIClient()
    codes = [
        client.post(url, {"token": f"t{n}", "password": STRONG}).status_code
        for n in range(11)
    ]
    assert codes == [404] * 10 + [429]
