"""Permissions of the orgs app."""

from allauth.account.models import EmailAddress
from django.conf import settings
from rest_framework.permissions import SAFE_METHODS, BasePermission
from rest_framework.request import Request
from rest_framework.views import APIView

HOSTED_ONLY_TEXT = "You can create an organization only on the hosted service."
VERIFY_TEXT = "Verify your email address before you create an organization."


class CanCreateOrg(BasePermission):
    """Allow a read. Allow a create only for a verified user on the hosted service.

    A refusal sets `message` to the text of its cause.
    When both causes apply, the hosted-service text comes first.
    """

    def has_permission(self, request: Request, view: APIView) -> bool:
        """Return True if the request may reach the view."""
        if request.method in SAFE_METHODS:
            return True
        if not settings.SAAS_MODE:
            self.message = HOSTED_ONLY_TEXT
            return False
        verified = EmailAddress.objects.filter(user=request.user.pk, verified=True)
        if not verified.exists():
            self.message = VERIFY_TEXT
            return False
        return True
