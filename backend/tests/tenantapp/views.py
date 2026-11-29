from rest_framework import serializers, viewsets

from orgs.models import Role
from orgs.tenancy import OrgScopedRelatedField, OrgScopedView
from tests.tenantapp.models import Part, Widget


class WidgetSerializer(serializers.ModelSerializer[Widget]):
    class Meta:
        model = Widget
        fields = ["id", "name", "org"]
        extra_kwargs = {"org": {"required": False}}


class WidgetViewSet(OrgScopedView[Widget], viewsets.ModelViewSet[Widget]):
    queryset = Widget.objects.all()
    serializer_class = WidgetSerializer


class PartSerializer(serializers.ModelSerializer[Part]):
    widget = OrgScopedRelatedField(queryset=Widget.objects.all())

    class Meta:
        model = Part
        fields = ["id", "name", "widget"]


class PartViewSet(OrgScopedView[Part], viewsets.ModelViewSet[Part]):
    queryset = Part.objects.all()
    serializer_class = PartSerializer


class ReadingViewSet(OrgScopedView[Widget], viewsets.ModelViewSet[Widget]):
    queryset = Widget.objects.all()
    serializer_class = WidgetSerializer
    write_role = Role.OPERATOR
