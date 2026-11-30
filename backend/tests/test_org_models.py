import uuid

import pytest
from django.db import IntegrityError, transaction
from django.test import Client
from django.urls import reverse

from accounts.models import User
from orgs.models import Membership, Org, Role, UnitSystem


@pytest.fixture
def org() -> Org:
    return Org.objects.create(name="Acme Compression")


@pytest.fixture
def user() -> User:
    return User.objects.create_user("operator@example.com", password="s3cret-pass")


@pytest.mark.parametrize("held", list(Role))
@pytest.mark.parametrize("needed", list(Role))
def test_role_includes_follows_the_rank(held: Role, needed: Role) -> None:
    assert held.includes(needed) is (held.level >= needed.level)


def test_role_levels_rank_operator_below_admin_below_owner() -> None:
    assert [Role.OPERATOR.level, Role.ADMIN.level, Role.OWNER.level] == [1, 2, 3]


@pytest.mark.django_db
def test_org_defaults(org: Org) -> None:
    assert isinstance(org.id, uuid.UUID)
    assert org.currency == "USD"
    assert org.unit_system == UnitSystem.METRIC
    assert org.timezone == "UTC"
    assert org.default_location == ""
    assert org.is_active is True
    assert org.created_at is not None


@pytest.mark.django_db
def test_membership_has_a_uuid_key(org: Org, user: User) -> None:
    membership = Membership.objects.create(org=org, user=user, role=Role.OPERATOR)
    assert isinstance(membership.id, uuid.UUID)


@pytest.mark.django_db
def test_second_membership_of_one_user_in_one_org_is_refused(
    org: Org, user: User
) -> None:
    Membership.objects.create(org=org, user=user, role=Role.OPERATOR)
    with pytest.raises(IntegrityError), transaction.atomic():
        Membership.objects.create(org=org, user=user, role=Role.ADMIN)


@pytest.mark.django_db
def test_second_owner_in_one_org_is_refused_and_two_admins_are_allowed(
    org: Org,
) -> None:
    people = [User.objects.create_user(f"p{n}@example.com") for n in range(3)]
    Membership.objects.create(org=org, user=people[0], role=Role.OWNER)
    with pytest.raises(IntegrityError), transaction.atomic():
        Membership.objects.create(org=org, user=people[1], role=Role.OWNER)
    Membership.objects.create(org=org, user=people[1], role=Role.ADMIN)
    Membership.objects.create(org=org, user=people[2], role=Role.ADMIN)
    assert org.memberships.filter(role=Role.ADMIN).count() == 2


@pytest.mark.django_db
def test_one_user_has_memberships_in_two_orgs(org: Org, user: User) -> None:
    other = Org.objects.create(name="Other Compression")
    Membership.objects.create(org=org, user=user, role=Role.OWNER)
    Membership.objects.create(org=other, user=user, role=Role.OWNER)
    assert user.memberships.count() == 2


@pytest.mark.django_db
def test_superuser_makes_an_org_and_its_owner_on_the_add_page(user: User) -> None:
    superuser = User.objects.create_superuser(
        "root@example.com", password="s3cret-pass"
    )
    client = Client()
    client.force_login(superuser)
    response = client.post(
        reverse("admin:orgs_org_add"),
        {
            "name": "Acme Compression",
            "currency": "USD",
            "unit_system": "metric",
            "timezone": "UTC",
            "default_location": "",
            "is_active": "on",
            "memberships-TOTAL_FORMS": "1",
            "memberships-INITIAL_FORMS": "0",
            "memberships-MIN_NUM_FORMS": "0",
            "memberships-MAX_NUM_FORMS": "1000",
            "memberships-0-user": str(user.pk),
            "memberships-0-role": "owner",
        },
    )
    assert response.status_code == 302
    membership = Membership.objects.get(org__name="Acme Compression")
    assert membership.user == user
    assert membership.role == Role.OWNER


@pytest.mark.django_db
def test_org_add_page_refuses_two_owner_rows_with_a_form_error(user: User) -> None:
    superuser = User.objects.create_superuser(
        "root@example.com", password="s3cret-pass"
    )
    second = User.objects.create_user("second@example.com")
    client = Client()
    client.force_login(superuser)
    response = client.post(
        reverse("admin:orgs_org_add"),
        {
            "name": "Acme Compression",
            "currency": "USD",
            "unit_system": "metric",
            "timezone": "UTC",
            "default_location": "",
            "is_active": "on",
            "memberships-TOTAL_FORMS": "2",
            "memberships-INITIAL_FORMS": "0",
            "memberships-MIN_NUM_FORMS": "0",
            "memberships-MAX_NUM_FORMS": "1000",
            "memberships-0-user": str(user.pk),
            "memberships-0-role": "owner",
            "memberships-1-user": str(second.pk),
            "memberships-1-role": "owner",
        },
    )
    assert response.status_code == 200
    assert not Org.objects.exists()
    assert "An organization can have only one owner." in response.content.decode()


@pytest.mark.parametrize("old_owner_first", [True, False])
@pytest.mark.django_db
def test_org_change_page_moves_the_owner_role_in_either_row_order(
    org: Org, user: User, old_owner_first: bool
) -> None:
    superuser = User.objects.create_superuser(
        "root@example.com", password="s3cret-pass"
    )
    other = User.objects.create_user("other@example.com")
    old_owner = Membership.objects.create(org=org, user=user, role=Role.OWNER)
    new_owner = Membership.objects.create(org=org, user=other, role=Role.ADMIN)
    rows = [(old_owner, "admin"), (new_owner, "owner")]
    if not old_owner_first:
        rows.reverse()
    data = {
        "name": org.name,
        "currency": "USD",
        "unit_system": "metric",
        "timezone": "UTC",
        "default_location": "",
        "is_active": "on",
        "memberships-TOTAL_FORMS": "2",
        "memberships-INITIAL_FORMS": "2",
        "memberships-MIN_NUM_FORMS": "0",
        "memberships-MAX_NUM_FORMS": "1000",
    }
    for index, (membership, role) in enumerate(rows):
        data[f"memberships-{index}-id"] = str(membership.pk)
        data[f"memberships-{index}-org"] = str(org.pk)
        data[f"memberships-{index}-user"] = str(membership.user_id)
        data[f"memberships-{index}-role"] = role
    client = Client()
    client.force_login(superuser)
    response = client.post(reverse("admin:orgs_org_change", args=[org.pk]), data)
    assert response.status_code == 302
    old_owner.refresh_from_db()
    new_owner.refresh_from_db()
    assert (old_owner.role, new_owner.role) == (Role.ADMIN, Role.OWNER)


@pytest.mark.parametrize("old_owner_first", [True, False])
@pytest.mark.django_db
def test_org_change_page_deletes_the_owner_and_promotes_an_admin_in_either_row_order(
    org: Org, user: User, old_owner_first: bool
) -> None:
    superuser = User.objects.create_superuser(
        "root@example.com", password="s3cret-pass"
    )
    other = User.objects.create_user("other@example.com")
    old_owner = Membership.objects.create(org=org, user=user, role=Role.OWNER)
    new_owner = Membership.objects.create(org=org, user=other, role=Role.ADMIN)
    rows = [(old_owner, "owner", True), (new_owner, "owner", False)]
    if not old_owner_first:
        rows.reverse()
    data = {
        "name": org.name,
        "currency": "USD",
        "unit_system": "metric",
        "timezone": "UTC",
        "default_location": "",
        "is_active": "on",
        "memberships-TOTAL_FORMS": "2",
        "memberships-INITIAL_FORMS": "2",
        "memberships-MIN_NUM_FORMS": "0",
        "memberships-MAX_NUM_FORMS": "1000",
    }
    for index, (membership, role, delete) in enumerate(rows):
        data[f"memberships-{index}-id"] = str(membership.pk)
        data[f"memberships-{index}-org"] = str(org.pk)
        data[f"memberships-{index}-user"] = str(membership.user_id)
        data[f"memberships-{index}-role"] = role
        if delete:
            data[f"memberships-{index}-DELETE"] = "on"
    client = Client()
    client.force_login(superuser)
    response = client.post(reverse("admin:orgs_org_change", args=[org.pk]), data)
    assert response.status_code == 302
    assert list(org.memberships.values_list("user", "role")) == [(other.pk, Role.OWNER)]


@pytest.mark.django_db
def test_org_add_page_labels_the_user_and_role_of_a_member_row() -> None:
    superuser = User.objects.create_superuser(
        "root@example.com", password="s3cret-pass"
    )
    client = Client()
    client.force_login(superuser)
    html = client.get(reverse("admin:orgs_org_add")).content.decode()
    assert 'for="id_memberships-0-user"' in html
    assert 'for="id_memberships-0-role"' in html
