"""App configuration of the orgs app."""

from django.apps import AppConfig


class OrgsConfig(AppConfig):
    """Configure the orgs app."""

    default_auto_field = "django.db.models.BigAutoField"
    name = "orgs"
