"""Views of the orgs app."""

from typing import cast

from django.db import transaction
from django.db.models import F, QuerySet
from rest_framework.generics import (
    ListAPIView,
    ListCreateAPIView,
    RetrieveUpdateAPIView,
    RetrieveUpdateDestroyAPIView,
)
from rest_framework.permissions import IsAuthenticated
from rest_framework.serializers import BaseSerializer
from rest_framework.throttling import BaseThrottle

from accounts.models import User
from orgs.exceptions import RuleError
from orgs.models import Membership, Org, Role
from orgs.permissions import CanCreateOrg
from orgs.serializers import MemberSerializer, OrgSerializer
from orgs.tenancy import OrgScopedView, OrgView
from orgs.throttles import OrgCreateThrottle

OWNER_TARGET_TEXT = (
    "You cannot change or remove the owner. Transfer the ownership first."
)
OWN_MEMBERSHIP_TEXT = (
    "You cannot change or remove your own membership. Use 'Leave this organization'."
)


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


class MemberListView(OrgScopedView[Membership], ListAPIView[Membership]):
    """List the members of an org by email, for an Admin or an Owner."""

    serializer_class = MemberSerializer
    read_role = Role.ADMIN
    pagination_class = None
    queryset = Membership.objects.select_related("user").order_by("user__email")


class MemberDetailView(
    OrgScopedView[Membership], RetrieveUpdateDestroyAPIView[Membership]
):
    """Read a member, change the role of a member, or remove a member."""

    serializer_class = MemberSerializer
    read_role = Role.ADMIN
    http_method_names = ("get", "patch", "delete", "head", "options")
    queryset = Membership.objects.select_related("user")

    def get_object(self) -> Membership:
        """Return the member in the URL.

        Raises:
            RuleError: If a change or a removal targets the Owner or the user.
        """
        member = super().get_object()
        if self.request.method in ("PATCH", "DELETE"):
            if member.role == Role.OWNER:
                raise RuleError(OWNER_TARGET_TEXT)
            if member.pk == self.membership.pk:
                raise RuleError(OWN_MEMBERSHIP_TEXT)
        return member

    def perform_update(self, serializer: BaseSerializer[Membership]) -> None:
        """Save the role unless the member is the Owner in the database."""
        member = cast(Membership, serializer.instance)
        role = serializer.validated_data.get("role", member.role)
        changed = self.writable_rows(member).update(role=role)
        if not changed:
            raise RuleError(OWNER_TARGET_TEXT)
        member.role = role

    def perform_destroy(self, instance: Membership) -> None:
        """Delete the member unless the member is the Owner in the database."""
        deleted, _ = self.writable_rows(instance).delete()
        if not deleted:
            raise RuleError(OWNER_TARGET_TEXT)

    def writable_rows(self, member: Membership) -> QuerySet[Membership]:
        """Return the row of the member if its stored role is not Owner."""
        return (
            Membership.objects.for_org(self.org)
            .filter(pk=member.pk)
            .exclude(role=Role.OWNER)
        )
