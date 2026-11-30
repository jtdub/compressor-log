"""Models of the orgs app: the organization and the role of a user in it."""

import uuid

from django.conf import settings
from django.db import models


class Role(models.TextChoices):
    """Role of a user in an organization."""

    OWNER = "owner", "Owner"
    ADMIN = "admin", "Admin"
    OPERATOR = "operator", "Operator"

    @property
    def level(self) -> int:
        """Return the rank of the role: Operator 1, Admin 2, Owner 3."""
        return _ROLE_LEVELS[self.value]

    def includes(self, other: "Role") -> bool:
        """Return True if this role has the rank of the other role or higher."""
        return self.level >= other.level


_ROLE_LEVELS = {Role.OPERATOR.value: 1, Role.ADMIN.value: 2, Role.OWNER.value: 3}


class UnitSystem(models.TextChoices):
    """System of units that an organization shows."""

    METRIC = "metric", "Metric"
    IMPERIAL = "imperial", "Imperial"


class Org(models.Model):
    """An organization that owns tenant data."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=200)
    currency = models.CharField(max_length=3, default="USD")
    unit_system = models.CharField(
        max_length=8, choices=UnitSystem.choices, default=UnitSystem.METRIC
    )
    timezone = models.CharField(max_length=64, default="UTC")
    default_location = models.CharField(max_length=200, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        """Return the name of the organization."""
        return self.name


class Membership(models.Model):
    """The role of one user in one organization."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    org = models.ForeignKey(Org, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="memberships",
    )
    role = models.CharField(max_length=8, choices=Role.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["org", "user"], name="one_membership"),
            models.UniqueConstraint(
                fields=["org"],
                condition=models.Q(role="owner"),
                name="one_owner",
            ),
        ]

    def __str__(self) -> str:
        """Return the user, the role, and the organization."""
        return f"{self.user} ({self.role}) in {self.org}"
