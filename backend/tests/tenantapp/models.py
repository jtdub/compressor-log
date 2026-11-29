from django.db import models

from orgs.models import OrgScopedModel


class Widget(OrgScopedModel):
    name = models.CharField(max_length=100)
