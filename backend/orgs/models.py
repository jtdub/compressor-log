"""Models of the orgs app: the organization and the role of a user in it."""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Model, QuerySet
from django.db.models.functions import Now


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


class OrgScopedQuerySet[T: Model](QuerySet[T]):
    """Queryset that can narrow its rows to one organization."""

    def for_org(self, org: "Org") -> "OrgScopedQuerySet[T]":
        """Return only the rows of the organization."""
        return self.filter(org=org)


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


class OrgScopedModel(models.Model):
    """Abstract base of each model that belongs to one organization."""

    org = models.ForeignKey(Org, on_delete=models.CASCADE, related_name="+")

    objects = OrgScopedQuerySet.as_manager()

    class Meta:
        abstract = True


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

    objects = OrgScopedQuerySet.as_manager()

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


class InviteQuerySet(OrgScopedQuerySet["Invite"]):
    """Queryset of invites with a filter for the open ones."""

    def open(self) -> "InviteQuerySet":
        """Return the invites that are not used, not revoked, and not expired."""
        return self.filter(
            accepted_at__isnull=True, revoked_at__isnull=True, expires_at__gt=Now()
        )


class Invite(models.Model):
    """An invite that lets one email address join an organization."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    org = models.ForeignKey(Org, on_delete=models.CASCADE, related_name="invites")
    email = models.EmailField()
    role = models.CharField(max_length=8, choices=Role.choices)
    token_hash = models.CharField(max_length=64, unique=True)
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    objects = InviteQuerySet.as_manager()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["org", "email"],
                condition=models.Q(accepted_at__isnull=True, revoked_at__isnull=True),
                name="one_open_invite",
            )
        ]

    def __str__(self) -> str:
        """Return the address and the organization."""
        return f"{self.email} to {self.org}"
