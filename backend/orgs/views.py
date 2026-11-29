"""Views of the orgs app."""

from django.db.models import F, QuerySet
from rest_framework.generics import ListAPIView, RetrieveUpdateAPIView
from rest_framework.permissions import IsAuthenticated

from orgs.models import Org, Role
from orgs.serializers import OrgSerializer
from orgs.tenancy import OrgView


class OrgListView(ListAPIView[Org]):
    """List the active orgs of the user with the role of the user in each."""

    serializer_class = OrgSerializer
    permission_classes = (IsAuthenticated,)
    pagination_class = None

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
