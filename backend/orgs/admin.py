"""Admin registration of the orgs app."""

from django.contrib import admin

from orgs.models import Membership, Org


class MembershipInline(admin.TabularInline):  # type: ignore[type-arg]
    """Members of an organization, edited on the page of the organization."""

    model = Membership
    extra = 1


@admin.register(Org)
class OrgAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    """Admin page of the organization. It lists the members inline."""

    list_display = ("name", "is_active", "created_at")
    search_fields = ("name",)
    inlines = [MembershipInline]
