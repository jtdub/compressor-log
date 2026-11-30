"""Tenant layer: views that serve the records of one organization only."""

from typing import Any

from django.db.models import Model
from rest_framework.exceptions import NotFound
from rest_framework.generics import GenericAPIView
from rest_framework.permissions import SAFE_METHODS, BasePermission
from rest_framework.relations import PrimaryKeyRelatedField
from rest_framework.request import Request
from rest_framework.serializers import BaseSerializer
from rest_framework.views import APIView

from orgs.models import Membership, Org, OrgScopedQuerySet, Role


class OrgRolePermission(BasePermission):
    """Allow a request when the user holds the role that the view needs."""

    def has_permission(self, request: Request, view: APIView) -> bool:
        """Return True if the member has the role that the view needs.

        Raises:
            NotFound: If the user is not a member of an active org.
        """
        if not request.user.is_authenticated:
            return False
        membership = (
            Membership.objects.select_related("org")
            .filter(
                org_id=view.kwargs["org_id"],
                org__is_active=True,
                user=request.user,
            )
            .first()
        )
        if membership is None:
            raise NotFound()
        view.membership = membership  # type: ignore[attr-defined]
        required_role = view.get_required_role()  # type: ignore[attr-defined]
        return Role(membership.role).includes(required_role)


class OrgView(APIView):
    """Base view of an endpoint under one organization."""

    permission_classes = (OrgRolePermission,)
    read_role = Role.OPERATOR
    write_role = Role.ADMIN
    membership: Membership

    @property
    def org(self) -> Org:
        """Return the organization in the URL."""
        return self.membership.org

    def get_required_role(self) -> Role:
        """Return the role that the current method needs."""
        if self.request.method in SAFE_METHODS:
            return self.read_role
        return self.write_role


class OrgScopedView[T: Model](OrgView, GenericAPIView[T]):
    """Generic view that reads and writes the rows of one organization."""

    def get_queryset(self) -> OrgScopedQuerySet[T]:
        """Return the rows of the organization.

        Raises:
            TypeError: If the queryset is not an OrgScopedQuerySet.
        """
        queryset = super().get_queryset()
        if not isinstance(queryset, OrgScopedQuerySet):
            raise TypeError(
                f"{type(self).__name__} needs an OrgScopedQuerySet, "
                f"not {type(queryset).__name__}."
            )
        return queryset.for_org(self.org)

    def perform_create(self, serializer: BaseSerializer[Any]) -> None:
        """Save the new row in the organization of the URL."""
        serializer.save(org=self.org)

    def perform_update(self, serializer: BaseSerializer[Any]) -> None:
        """Save the changed row in the organization of the URL."""
        serializer.save(org=self.org)


class OrgScopedRelatedField(PrimaryKeyRelatedField):  # type: ignore[type-arg]
    """Related field that accepts the rows of the organization in the URL only."""

    def get_queryset(self) -> OrgScopedQuerySet[Any]:
        """Return the related rows of the organization.

        Raises:
            TypeError: If the queryset is not an OrgScopedQuerySet.
        """
        queryset = super().get_queryset()
        if not isinstance(queryset, OrgScopedQuerySet):
            raise TypeError(
                f"{type(self).__name__} needs an OrgScopedQuerySet, "
                f"not {type(queryset).__name__}."
            )
        return queryset.for_org(self.context["view"].org)
