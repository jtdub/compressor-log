"""Views of the orgs app."""

from typing import cast

from django.db import transaction
from django.db.models import F, QuerySet
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.generics import (
    DestroyAPIView,
    GenericAPIView,
    ListAPIView,
    ListCreateAPIView,
    RetrieveUpdateDestroyAPIView,
)
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.serializers import BaseSerializer
from rest_framework.throttling import BaseThrottle, ScopedRateThrottle
from rest_framework.views import APIView

from accounts.models import User
from orgs.exceptions import RuleError
from orgs.invites import (
    INVITE_NOT_VALID_TEXT,
    accept_invite,
    create_invite,
    find_open_invite,
    resend_invite,
)
from orgs.models import Invite, Membership, Org, Role
from orgs.permissions import CanCreateOrg
from orgs.serializers import (
    InviteAcceptResultSerializer,
    InviteAcceptSerializer,
    InviteDeniedSerializer,
    InviteLookupResultSerializer,
    InviteLookupSerializer,
    InviteSerializer,
    MemberSerializer,
    OrgSerializer,
    TransferSerializer,
)
from orgs.tenancy import OrgScopedView, OrgView
from orgs.throttles import InviteSendThrottle, OrgCreateThrottle

OWNER_TARGET_TEXT = (
    "You cannot change or remove the owner. "
    "To give the ownership to another member, the owner uses 'Make owner'."
)
OWN_MEMBERSHIP_TEXT = (
    "You cannot change or remove your own membership. Use 'Leave this organization'."
)
OWNER_LEAVE_TEXT = (
    "The owner cannot leave. "
    "Give the ownership to another member with 'Make owner' first."
)
OWNER_TRANSFER_TEXT = "The owner already holds the ownership."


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


class OrgDetailView(OrgView, RetrieveUpdateDestroyAPIView[Org]):
    """Read an org, change it, or deactivate it, as its Owner."""

    serializer_class = OrgSerializer
    write_role = Role.OWNER
    http_method_names = ("get", "patch", "delete", "head", "options")

    def get_object(self) -> Org:
        """Return the org in the URL with the role of the user."""
        org = self.org
        org.role = self.membership.role  # type: ignore[attr-defined]
        return org

    def perform_destroy(self, instance: Org) -> None:
        """Set the org inactive. The rows stay in the database."""
        instance.is_active = False
        instance.save(update_fields=["is_active"])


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


class InviteListCreateView(OrgScopedView[Invite], ListCreateAPIView[Invite]):
    """List the open invites of an org, or send an invite, as an Admin or Owner."""

    serializer_class = InviteSerializer
    read_role = Role.ADMIN
    pagination_class = None
    queryset = Invite.objects.open().select_related("invited_by").order_by("email")

    def get_throttles(self) -> list[BaseThrottle]:
        """Return the send limit for a POST and no limit for a read."""
        if self.request.method == "POST":
            return [InviteSendThrottle()]
        return []

    def perform_create(self, serializer: BaseSerializer[Invite]) -> None:
        """Replace the open invites of the address and queue the email."""
        data = serializer.validated_data
        serializer.instance = create_invite(
            org=self.org,
            email=data["email"],
            role=data["role"],
            invited_by=cast(User, self.request.user),
        )


class InviteDetailView(OrgScopedView[Invite], DestroyAPIView[Invite]):
    """Revoke an open invite as an Admin or Owner."""

    serializer_class = InviteSerializer
    queryset = Invite.objects.open()

    def perform_destroy(self, instance: Invite) -> None:
        """Set `revoked_at` unless another request closed the invite first."""
        changed = (
            self.get_queryset().filter(pk=instance.pk).update(revoked_at=timezone.now())
        )
        if not changed:
            raise Http404


class InviteResendView(OrgScopedView[Invite], GenericAPIView[Invite]):
    """Send an open invite again with a new token."""

    serializer_class = InviteSerializer
    queryset = Invite.objects.open().select_related("org", "invited_by")

    def get_throttles(self) -> list[BaseThrottle]:
        """Return the send limit for a POST and no limit for another method."""
        if self.request.method == "POST":
            return [InviteSendThrottle()]
        return []

    @extend_schema(request=None, responses={204: None})
    def post(self, request: Request, org_id: str, pk: str) -> Response:
        """Replace the token and expiry, and send the email again."""
        resend_invite(self.get_object(), cast(User, request.user))
        return Response(status=status.HTTP_204_NO_CONTENT)


class InviteLookupView(APIView):
    """Show the org, address, and role of an open invite to a person with the token."""

    authentication_classes = ()
    permission_classes = (AllowAny,)
    throttle_classes = (ScopedRateThrottle,)
    throttle_scope = "invite_lookup"

    @extend_schema(
        request=InviteLookupSerializer, responses={200: InviteLookupResultSerializer}
    )
    def post(self, request: Request) -> Response:
        """Return the invite details, or 404 with one text for every closed invite."""
        serializer = InviteLookupSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        invite = find_open_invite(serializer.validated_data["token"])
        if invite is None:
            raise NotFound(INVITE_NOT_VALID_TEXT)
        result = {
            "org_name": invite.org.name,
            "email": invite.email,
            "role": invite.role,
            "account_exists": User.objects.filter(email__iexact=invite.email).exists(),
        }
        return Response(InviteLookupResultSerializer(result).data)


@method_decorator(csrf_protect, name="dispatch")
class InviteAcceptView(APIView):
    """Accept an invite with its token. A new person also sets a password."""

    permission_classes = (AllowAny,)
    throttle_classes = (ScopedRateThrottle,)
    throttle_scope = "invite_accept"

    @extend_schema(
        request=InviteAcceptSerializer,
        responses={200: InviteAcceptResultSerializer, 403: InviteDeniedSerializer},
    )
    def post(self, request: Request) -> Response:
        """Make the membership and return the org id and the role."""
        serializer = InviteAcceptSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        invite = find_open_invite(data["token"])
        if invite is None:
            raise NotFound(INVITE_NOT_VALID_TEXT)
        membership = accept_invite(request, invite, data)
        result = {"org_id": membership.org_id, "role": membership.role}
        return Response(InviteAcceptResultSerializer(result).data)


class LeaveView(OrgView):
    """Remove the membership of the user in the org."""

    write_role = Role.OPERATOR

    @extend_schema(request=None, responses={204: None})
    def post(self, request: Request, org_id: str) -> Response:
        """Remove the membership of the user. The Owner cannot leave."""
        if self.membership.role == Role.OWNER:
            raise RuleError(OWNER_LEAVE_TEXT)
        deleted, _ = (
            Membership.objects.filter(pk=self.membership.pk)
            .exclude(role=Role.OWNER)
            .delete()
        )
        if not deleted:
            raise RuleError(OWNER_LEAVE_TEXT)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TransferOwnershipView(OrgView):
    """Give the ownership to another member. The old Owner becomes an Admin."""

    write_role = Role.OWNER

    @extend_schema(request=TransferSerializer, responses={204: None})
    def post(self, request: Request, org_id: str) -> Response:
        """Make the target the Owner and the old Owner an Admin."""
        serializer = TransferSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        target = get_object_or_404(
            Membership.objects.for_org(self.org),
            pk=serializer.validated_data["member_id"],
        )
        if target.pk == self.membership.pk:
            raise RuleError(OWNER_TRANSFER_TEXT)
        with transaction.atomic():
            demoted = Membership.objects.filter(
                pk=self.membership.pk, role=Role.OWNER
            ).update(role=Role.ADMIN)
            if not demoted:
                raise PermissionDenied()
            promoted = Membership.objects.filter(pk=target.pk).update(role=Role.OWNER)
            if not promoted:
                raise NotFound()
        return Response(status=status.HTTP_204_NO_CONTENT)
