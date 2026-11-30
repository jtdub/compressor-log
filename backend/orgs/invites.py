"""Invite tokens, creation, and email."""

import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef
from django.http import Http404
from django.template.loader import render_to_string
from django.utils import timezone

from accounts.models import User
from orgs.exceptions import RuleError
from orgs.models import Invite, Membership, Org, Role

INVITE_LIFETIME = timedelta(days=7)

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
