from django.db import models

from orgs.models import OrgScopedModel


class Widget(OrgScopedModel):
    name = models.CharField(max_length=100)


class Part(OrgScopedModel):
    name = models.CharField(max_length=100)
    widget = models.ForeignKey(Widget, on_delete=models.CASCADE)
