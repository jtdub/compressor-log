"""Throttles of the orgs app."""

from rest_framework.throttling import UserRateThrottle


class OrgCreateThrottle(UserRateThrottle):
    """Limit the orgs that one user creates each day."""

    scope = "org_create"
