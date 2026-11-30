from django.urls import include, path
from rest_framework.routers import SimpleRouter

from tests.tenantapp.views import PartViewSet, ReadingViewSet, WidgetViewSet

router = SimpleRouter()
router.register("widgets", WidgetViewSet, basename="widget")
router.register("parts", PartViewSet, basename="part")
router.register("readings", ReadingViewSet, basename="reading")

urlpatterns = [
    path("api/v1/orgs/<uuid:org_id>/", include(router.urls)),
    path("", include("config.urls")),
]
