"""Serializers of the orgs app."""

import re
import uuid
from zoneinfo import available_timezones

from rest_framework import serializers

from orgs.models import Invite, Membership, Org, Role

CURRENCY_PATTERN = re.compile(r"[A-Za-z]{3}")

INVITE_ROLES = (Role.ADMIN.value, Role.OPERATOR.value)


class OrgSerializer(serializers.ModelSerializer[Org]):
    """Org with the role of the user who sends the request."""

    role = serializers.ChoiceField(choices=Role.choices, read_only=True)

    class Meta:
        model = Org
        fields = (
            "id",
            "name",
            "currency",
            "unit_system",
            "timezone",
            "default_location",
            "role",
        )

    def validate_name(self, value: str) -> str:
        """Reject a name with a control character."""
        if not value.isprintable():
            raise serializers.ValidationError(
                "The name must not hold a control character."
            )
        return value

    def validate_currency(self, value: str) -> str:
        """Accept three ASCII letters and return them in upper case."""
        if not CURRENCY_PATTERN.fullmatch(value):
            raise serializers.ValidationError("Use a currency code of three letters.")
        return value.upper()

    def validate_timezone(self, value: str) -> str:
        """Accept the name of a time zone only."""
        if value not in available_timezones():
            raise serializers.ValidationError("Use the name of a time zone.")
        return value


class MemberSerializer(serializers.ModelSerializer[Membership]):
    """Member of an org. Only the role can change."""

    email = serializers.EmailField(source="user.email", read_only=True)
    first_name = serializers.CharField(source="user.first_name", read_only=True)
    last_name = serializers.CharField(source="user.last_name", read_only=True)

    class Meta:
        model = Membership
        fields = (
            "id",
            "email",
            "first_name",
            "last_name",
            "role",
            "created_at",
        )
        read_only_fields = ("id", "created_at")

    def validate_role(self, value: str) -> str:
        """Reject the role owner. The ownership moves by 'Make owner' only."""
        if value == Role.OWNER:
            raise serializers.ValidationError(
                "You cannot set the role to owner here. Use 'Make owner'."
            )
        return value


class TransferSerializer(serializers.Serializer[dict[str, uuid.UUID]]):
    """Membership that receives the ownership."""

    member_id = serializers.UUIDField()


class InviteSerializer(serializers.ModelSerializer[Invite]):
    """Invite of an org. The client sets the email and the role only."""

    role = serializers.CharField(max_length=8, help_text="Use admin or operator.")
    invited_by_email = serializers.EmailField(
        source="invited_by.email", read_only=True, allow_null=True
    )

    class Meta:
        model = Invite
        fields = (
            "id",
            "email",
            "role",
            "invited_by_email",
            "created_at",
            "expires_at",
        )
        read_only_fields = ("id", "created_at", "expires_at")

    def validate_role(self, value: str) -> str:
        """Accept the role admin or operator only."""
        if value not in INVITE_ROLES:
            raise serializers.ValidationError("Use admin or operator.")
        return value

    def validate_email(self, value: str) -> str:
        """Return the address in lower case. Reject the address of a member."""
        email = value.strip().lower()
        org = self.context["view"].org
        if Membership.objects.for_org(org).filter(user__email__iexact=email).exists():
            raise serializers.ValidationError(
                "This address belongs to a member of the organization."
            )
        return email


class InviteLookupSerializer(serializers.Serializer[dict[str, str]]):
    """Token of an invite link."""

    token = serializers.CharField(max_length=200)


class InviteLookupResultSerializer(serializers.Serializer[dict[str, object]]):
    """What a person sees about an open invite before the person accepts it."""

    org_name = serializers.CharField(read_only=True)
    email = serializers.EmailField(read_only=True)
    role = serializers.CharField(read_only=True)
    account_exists = serializers.BooleanField(read_only=True)


class InviteAcceptSerializer(serializers.Serializer[dict[str, str]]):
    """Token of an invite link, with the sign-up fields of a new person."""

    token = serializers.CharField(max_length=200)
    password = serializers.CharField(
        required=False, write_only=True, trim_whitespace=False
    )
    first_name = serializers.CharField(required=False, allow_blank=True, max_length=150)
    last_name = serializers.CharField(required=False, allow_blank=True, max_length=150)


class InviteAcceptResultSerializer(serializers.Serializer[dict[str, object]]):
    """The org that the person joined and the role of the person in it."""

    org_id = serializers.UUIDField(read_only=True)
    role = serializers.CharField(read_only=True)


class InviteDeniedSerializer(serializers.Serializer[dict[str, str]]):
    """Refusal of an accept, with a code that the web app can read."""

    detail = serializers.CharField(read_only=True)
    code = serializers.ChoiceField(
        choices=["wrong_account", "login_required"], read_only=True
    )
