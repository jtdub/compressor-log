"""Admin registration of the orgs app."""

from django.contrib import admin
from django.core.exceptions import ValidationError
from django.forms import BaseInlineFormSet

from orgs.models import Membership, Org, Role


class MembershipFormSet(BaseInlineFormSet):  # type: ignore[type-arg]
    """Inline formset that permits one Owner for each organization."""

    def save_existing_objects(self, commit: bool = True) -> list[Membership]:
        """Save the rows that lose the Owner role before the row that gets it."""
        saved_order = self.forms
        initial_count = self.initial_form_count()
        initial = sorted(
            saved_order[:initial_count],
            key=lambda form: form.cleaned_data.get("role") == Role.OWNER,
        )
        self.forms = initial + saved_order[initial_count:]
        try:
            return super().save_existing_objects(commit)
        finally:
            self.forms = saved_order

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


class MembershipInline(admin.TabularInline):  # type: ignore[type-arg]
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
