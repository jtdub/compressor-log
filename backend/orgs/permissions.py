"""Permissions of the orgs app."""

from allauth.account.models import EmailAddress
from django.conf import settings
from rest_framework.permissions import SAFE_METHODS, BasePermission
from rest_framework.request import Request
from rest_framework.views import APIView


class CanCreateOrg(BasePermission):
    """Allow a read. Allow a create only for a verified user on the hosted service."""

    def has_permission(self, request: Request, view: APIView) -> bool:
        """Return True if the request may reach the view."""
        if request.method in SAFE_METHODS:
            return True
        if not settings.SAAS_MODE:
            return False
        verified = EmailAddress.objects.filter(user=request.user.pk, verified=True)
        return bool(verified.exists())
