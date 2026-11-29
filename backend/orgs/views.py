"""Views of the orgs app."""

from typing import cast

from django.db import transaction
from django.db.models import F, QuerySet
from rest_framework.generics import ListCreateAPIView, RetrieveUpdateAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.serializers import BaseSerializer
from rest_framework.throttling import BaseThrottle

from accounts.models import User
from orgs.models import Membership, Org, Role
from orgs.permissions import CanCreateOrg
from orgs.serializers import OrgSerializer
from orgs.tenancy import OrgView
from orgs.throttles import OrgCreateThrottle


class OrgListCreateView(ListCreateAPIView[Org]):
    """List the active orgs of the user, or create an org as its Owner."""

    serializer_class = OrgSerializer
    permission_classes = (IsAuthenticated, CanCreateOrg)
    pagination_class = None

    def get_throttles(self) -> list[BaseThrottle]:
        """Return the create limit for a POST and no limit for a read."""
        if self.request.method == "POST":
            return [OrgCreateThrottle()]
        return []

    def perform_create(self, serializer: BaseSerializer[Org]) -> None:
        """Save the org and the Owner membership of the user in one transaction."""
        creator = cast(User, self.request.user)
        with transaction.atomic():
            org = serializer.save()
            Membership.objects.create(org=org, user=creator, role=Role.OWNER)
        org.role = Role.OWNER  # type: ignore[attr-defined]

    def get_queryset(self) -> QuerySet[Org]:
        """Return the active orgs of the user, by name."""
        return (
            Org.objects.filter(memberships__user=self.request.user.pk, is_active=True)
            .annotate(role=F("memberships__role"))
            .order_by("name")
        )


class OrgDetailView(OrgView, RetrieveUpdateAPIView[Org]):
    """Read an org, or change it as its Owner."""

    serializer_class = OrgSerializer
    write_role = Role.OWNER
    http_method_names = ("get", "patch", "head", "options")

    def get_object(self) -> Org:
        """Return the org in the URL with the role of the user."""
        org = self.org
        org.role = self.membership.role  # type: ignore[attr-defined]
        return org
