"""URL routes of the orgs app."""

from django.urls import path

from orgs import views

urlpatterns = [
    path("orgs/", views.OrgListView.as_view(), name="org-list"),
    path("orgs/<uuid:org_id>/", views.OrgDetailView.as_view(), name="org-detail"),
]
