"""URL routes of the orgs app."""

from django.urls import path

from orgs import views

urlpatterns = [
    path("orgs/", views.OrgListCreateView.as_view(), name="org-list"),
    path("orgs/<uuid:org_id>/", views.OrgDetailView.as_view(), name="org-detail"),
    path(
        "orgs/<uuid:org_id>/members/",
        views.MemberListView.as_view(),
        name="member-list",
    ),
    path(
        "orgs/<uuid:org_id>/members/<uuid:pk>/",
        views.MemberDetailView.as_view(),
        name="member-detail",
    ),
    path(
        "orgs/<uuid:org_id>/invites/",
        views.InviteListCreateView.as_view(),
        name="invite-list",
    ),
    path(
        "orgs/<uuid:org_id>/invites/<uuid:pk>/",
        views.InviteDetailView.as_view(),
        name="invite-detail",
    ),
    path(
        "orgs/<uuid:org_id>/invites/<uuid:pk>/resend/",
        views.InviteResendView.as_view(),
        name="invite-resend",
    ),
    path(
        "invites/lookup/",
        views.InviteLookupView.as_view(),
        name="invite-lookup",
    ),
    path(
        "invites/accept/",
        views.InviteAcceptView.as_view(),
        name="invite-accept",
    ),
    path("orgs/<uuid:org_id>/leave/", views.LeaveView.as_view(), name="org-leave"),
    path(
        "orgs/<uuid:org_id>/transfer-ownership/",
        views.TransferOwnershipView.as_view(),
        name="org-transfer-ownership",
    ),
]
