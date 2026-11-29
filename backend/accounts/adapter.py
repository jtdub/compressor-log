"""Account adapter of allauth."""

from allauth.account.adapter import DefaultAccountAdapter
from django.conf import settings
from django.http import HttpRequest


class AccountAdapter(DefaultAccountAdapter):  # type: ignore[misc]
    """Open sign-up only in SaaS mode."""

    def is_open_for_signup(self, request: HttpRequest) -> bool:
        """Return True when SAAS_MODE is on."""
        return bool(settings.SAAS_MODE)
