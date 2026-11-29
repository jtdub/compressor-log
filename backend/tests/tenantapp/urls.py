from django.urls import include, path
from rest_framework.routers import SimpleRouter

from tests.tenantapp.views import WidgetViewSet

router = SimpleRouter()
router.register("widgets", WidgetViewSet, basename="widget")

urlpatterns = [
    path("api/v1/orgs/<uuid:org_id>/", include(router.urls)),
    path("", include("config.urls")),
]
