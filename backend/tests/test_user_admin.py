import pytest
from django.test import Client
from django.urls import reverse

from accounts.models import User


@pytest.fixture
def admin_client_for_user() -> Client:
    superuser = User.objects.create_superuser(
        "root@example.com", password="s3cret-pass"
    )
    client = Client()
    client.force_login(superuser)
    return client


@pytest.mark.django_db
def test_user_change_list_returns_200_for_a_superuser(
    admin_client_for_user: Client,
) -> None:
    response = admin_client_for_user.get(reverse("admin:accounts_user_changelist"))
    assert response.status_code == 200
    assert b"root@example.com" in response.content


@pytest.mark.django_db
def test_user_add_page_returns_200_for_a_superuser(
    admin_client_for_user: Client,
) -> None:
    response = admin_client_for_user.get(reverse("admin:accounts_user_add"))
    assert response.status_code == 200


@pytest.mark.django_db
def test_user_add_form_refuses_an_address_that_differs_only_in_case(
    admin_client_for_user: Client,
) -> None:
    User.objects.create_user("new@example.com", password="s3cret-pass")
    response = admin_client_for_user.post(
        reverse("admin:accounts_user_add"),
        {
            "email": "NEW@example.com",
            "usable_password": "true",
            "password1": "an-Unusual-pass-91",
            "password2": "an-Unusual-pass-91",
        },
    )
    assert response.status_code == 200
    assert response.context["adminform"].form.errors["email"]
    assert User.objects.filter(email__iexact="new@example.com").count() == 1
