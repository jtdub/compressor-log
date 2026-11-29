import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import IntegrityError
from pytest_django.fixtures import Settings

from accounts.models import User


def test_auth_user_model_is_accounts_user(settings: Settings) -> None:
    assert settings.AUTH_USER_MODEL == "accounts.User"
    assert get_user_model() is User


@pytest.mark.django_db
def test_create_user_saves_to_database() -> None:
    user = User.objects.create_user(
        email="operator@example.com", password="s3cret-pass"
    )
    assert User.objects.get(pk=user.pk).email == "operator@example.com"
    assert user.check_password("s3cret-pass")


@pytest.mark.django_db
def test_create_user_lowercases_and_strips_the_address() -> None:
    user = User.objects.create_user("A@Example.com ", password="s3cret-pass")
    assert User.objects.get(pk=user.pk).email == "a@example.com"


@pytest.mark.django_db
def test_second_user_with_the_same_address_in_another_case_is_refused() -> None:
    User.objects.create_user("a@example.com", password="s3cret-pass")
    with pytest.raises(IntegrityError):
        User.objects.create_user("A@EXAMPLE.COM", password="s3cret-pass")


@pytest.mark.django_db
def test_create_user_with_an_empty_address_raises_value_error() -> None:
    with pytest.raises(ValueError):
        User.objects.create_user("", password="s3cret-pass")


@pytest.mark.django_db
def test_create_superuser_sets_the_staff_and_superuser_flags() -> None:
    user = User.objects.create_superuser("root@example.com", password="s3cret-pass")
    assert user.is_staff
    assert user.is_superuser


def test_user_has_no_username_field_and_logs_in_by_email() -> None:
    field_names = {field.name for field in User._meta.get_fields()}
    assert "username" not in field_names
    assert User.USERNAME_FIELD == "email"


@pytest.mark.django_db
def test_createsuperuser_command_takes_an_email_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DJANGO_SUPERUSER_PASSWORD", "s3cret-pass")
    call_command("createsuperuser", "--noinput", "--email", "root@example.com")
    user = User.objects.get(email="root@example.com")
    assert user.is_superuser
    assert user.check_password("s3cret-pass")
