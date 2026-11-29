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
