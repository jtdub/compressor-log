"""Serializers of the orgs app."""

import re
import uuid
from zoneinfo import available_timezones

from rest_framework import serializers

from orgs.models import Membership, Org, Role

CURRENCY_PATTERN = re.compile(r"[A-Za-z]{3}")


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
