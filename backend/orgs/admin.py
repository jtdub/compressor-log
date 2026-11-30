"""Admin registration of the orgs app."""

from typing import Any

from django.contrib import admin
from django.core.exceptions import ValidationError
from django.forms import BaseInlineFormSet
from django.http import HttpRequest

from orgs.models import Invite, Membership, Org, Role


class MembershipFormSet(BaseInlineFormSet):  # type: ignore[type-arg]
    """Inline formset that permits one Owner for each organization."""

    @property
    def initial_forms(self) -> list[Any]:
        """Return the existing rows with the rows that get the Owner role last."""
        rows = super().initial_forms
        return sorted(rows, key=self._gets_owner_role)

    @staticmethod
    def _gets_owner_role(form: Any) -> bool:
        cleaned_data = getattr(form, "cleaned_data", {})
        return bool(
            cleaned_data.get("role") == Role.OWNER and not cleaned_data.get("DELETE")
        )

    def clean(self) -> None:
        """Refuse more than one Owner row."""
        super().clean()
        owners = [
            form
            for form in self.forms
            if form.cleaned_data
            and not form.cleaned_data.get("DELETE")
            and form.cleaned_data.get("role") == Role.OWNER
        ]
        if len(owners) > 1:
            raise ValidationError("An organization can have only one owner.")


class MembershipInline(admin.StackedInline):  # type: ignore[type-arg]
    """Members of an organization, edited on the page of the organization."""

    model = Membership
    formset = MembershipFormSet
    extra = 1


@admin.register(Org)
class OrgAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    """Admin page of the organization. It lists the members inline."""

    list_display = ("name", "is_active", "created_at")
    search_fields = ("name",)
    inlines = [MembershipInline]


@admin.register(Invite)
class InviteAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    """Admin page of the invite. It never shows the token hash."""

    list_display = ("email", "org", "role", "expires_at", "accepted_at", "revoked_at")
    search_fields = ("email",)
    exclude = ("token_hash",)

    def has_add_permission(self, request: HttpRequest) -> bool:
        """Refuse a new invite. An invite needs a token that only the API makes."""
        return False
