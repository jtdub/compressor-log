from rest_framework import serializers, viewsets

from orgs.tenancy import OrgScopedView
from tests.tenantapp.models import Widget


class WidgetSerializer(serializers.ModelSerializer[Widget]):
    class Meta:
        model = Widget
        fields = ["id", "name", "org"]
        extra_kwargs = {"org": {"required": False}}


class WidgetViewSet(OrgScopedView[Widget], viewsets.ModelViewSet[Widget]):
    queryset = Widget.objects.all()
    serializer_class = WidgetSerializer
