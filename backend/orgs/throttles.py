"""Throttles of the orgs app."""

from rest_framework.throttling import UserRateThrottle


class OrgCreateThrottle(UserRateThrottle):
    """Limit the orgs that one user creates each day."""

    scope = "org_create"


class InviteSendThrottle(UserRateThrottle):
    """Limit the invite emails that one user sends each hour."""

    scope = "invite_send"
