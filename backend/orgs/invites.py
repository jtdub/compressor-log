"""Invite tokens, creation, and email."""

import hashlib
import secrets
from datetime import timedelta

from allauth.account.models import EmailAddress
from django.conf import settings
from django.contrib.auth import login
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef
from django.http import Http404
from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.request import Request
from rest_framework.serializers import ValidationError

from accounts.models import User
from orgs.exceptions import RuleError
from orgs.models import Invite, Membership, Org, Role

INVITE_LIFETIME = timedelta(days=7)

INVITE_NOT_VALID_TEXT = "This invite is not valid."

WRONG_ACCOUNT = {
    "detail": "You are logged in with a different email address. "
    "Log out, then open the invite link again.",
    "code": "wrong_account",
}
LOGIN_REQUIRED = {
    "detail": "An account with this email address exists. Log in first.",
    "code": "login_required",
}

CHANGED_TEXT = "Another invite for this address changed at the same time. Try again."


def new_token() -> str:
    """Return a new secret token for a link."""
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Return the SHA-256 hex text of the token. The database holds only this."""
    return hashlib.sha256(token.encode()).hexdigest()


def create_invite(org: Org, email: str, role: str, invited_by: User) -> Invite:
    """Replace the open invites of the address and queue the email after the commit.

    Raises:
        RuleError: If another request changed the invites of the address.
    """
    token = new_token()
    now = timezone.now()
    try:
        with transaction.atomic():
            Invite.objects.for_org(org).filter(
                email=email, accepted_at__isnull=True, revoked_at__isnull=True
            ).update(revoked_at=now)
            invite = Invite.objects.create(
                org=org,
                email=email,
                role=role,
                token_hash=hash_token(token),
                invited_by=invited_by,
                expires_at=now + INVITE_LIFETIME,
            )
            transaction.on_commit(lambda: send_invite_email(invite, token))
    except IntegrityError as error:
        raise RuleError(CHANGED_TEXT) from error
    return invite


def send_invite_email(invite: Invite, token: str) -> None:
    """Send the invite link to the address of the invite."""
    context = {
        "org_name": invite.org.name,
        "role": Role(invite.role).label,
        "sender": invite.invited_by.email if invite.invited_by else None,
        "days": INVITE_LIFETIME.days,
        "link": f"{settings.FRONTEND_URL}/accept-invite/{token}",
    }
    subject = render_to_string("orgs/email/invite_subject.txt", context)
    message = render_to_string("orgs/email/invite_message.txt", context)
    send_mail(subject.strip(), message, None, [invite.email])


def resend_invite(invite: Invite, sender: User) -> None:
    """Give an open invite a new token, expiry, and sender, and queue the email.

    Raises:
        Http404: If another request closed the invite first.
    """
    token = new_token()
    with transaction.atomic():
        changed = (
            Invite.objects.open()
            .filter(pk=invite.pk, org_id=invite.org_id)
            .update(
                token_hash=hash_token(token),
                expires_at=timezone.now() + INVITE_LIFETIME,
                invited_by=sender,
            )
        )
        if not changed:
            raise Http404
        invite.invited_by = sender
        transaction.on_commit(lambda: send_invite_email(invite, token))


def find_open_invite(token: str) -> Invite | None:
    """Return the open invite for the token, or None when the link does not work.

    The invite works only while its org is active and its sender is an Owner or
    an Admin of that org.
    """
    sender_may_invite = Membership.objects.filter(
        org_id=OuterRef("org_id"),
        user_id=OuterRef("invited_by_id"),
        role__in=(Role.OWNER, Role.ADMIN),
    )
    return (
        Invite.objects.open()
        .filter(token_hash=hash_token(token), org__is_active=True)
        .filter(Exists(sender_may_invite))
        .select_related("org")
        .first()
    )


def create_invited_user(invite: Invite, data: dict[str, str]) -> User:
    """Create the user for the invited address, with a verified primary address.

    Raises:
        ValidationError: If the password is missing or too weak.
    """
    password = data.get("password")
    if not password:
        raise ValidationError({"password": ["This field is required."]})
    names = {
        "first_name": data.get("first_name", ""),
        "last_name": data.get("last_name", ""),
    }
    try:
        validate_password(password, User(email=invite.email, **names))
    except DjangoValidationError as error:
        raise ValidationError({"password": list(error.messages)}) from error
    user = User.objects.create_user(invite.email, password, **names)
    EmailAddress.objects.create(
        user=user, email=user.email, verified=True, primary=True
    )
    return user


def accept_invite(request: Request, invite: Invite, data: dict[str, str]) -> Membership:
    """Make the person a member of the org of the invite and close the invite.

    A person who has no account gets one, and a login. A person who is logged in
    must hold the invited address.

    Raises:
        NotFound: If another request closed the invite first.
        PermissionDenied: If the login and the address do not fit.
        RuleError: If another request made the same user.
    """
    try:
        with transaction.atomic():
            Invite.objects.select_for_update(of=("self",)).filter(pk=invite.pk).first()
            locked = find_open_invite(data["token"])
            if locked is None:
                raise NotFound(INVITE_NOT_VALID_TEXT)
            user = request.user
            if user.is_authenticated:
                if user.email != locked.email:
                    raise PermissionDenied(WRONG_ACCOUNT)
            elif User.objects.filter(email__iexact=locked.email).exists():
                raise PermissionDenied(LOGIN_REQUIRED)
            else:
                user = create_invited_user(locked, data)
                login(
                    request,
                    user,
                    backend="django.contrib.auth.backends.ModelBackend",
                )
            membership, _ = Membership.objects.get_or_create(
                org=locked.org, user=user, defaults={"role": locked.role}
            )
            Invite.objects.filter(pk=locked.pk).update(accepted_at=timezone.now())
            return membership
    except IntegrityError as error:
        raise RuleError(CHANGED_TEXT) from error
