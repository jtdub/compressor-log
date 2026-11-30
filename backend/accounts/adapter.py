"""Account adapter of allauth."""

from typing import Any

from allauth.account.adapter import DefaultAccountAdapter
from django.conf import settings
from django.http import HttpRequest


class AccountAdapter(DefaultAccountAdapter):  # type: ignore[misc]
    """Open sign-up only in SaaS mode."""

    def is_open_for_signup(self, request: HttpRequest) -> bool:
        """Return True when SAAS_MODE is on."""
        return bool(settings.SAAS_MODE)

    def send_mail(
        self, template_prefix: str, email: str, context: dict[str, Any]
    ) -> None:
        """Send the email, but no unknown-account email while sign-up is closed."""
        if template_prefix == "account/email/unknown_account" and not (
            settings.SAAS_MODE
        ):
            return
        super().send_mail(template_prefix, email, context)
