import importlib
from collections.abc import Iterator
from unittest.mock import MagicMock

import pytest
from django.core import mail
from django.core.mail import send_mail
from django.core.mail.backends.smtp import EmailBackend as SmtpBackend
from pytest import MonkeyPatch
from pytest_django.fixtures import Settings

import config.settings
from config import celery_app
from core.email import WorkerEmailBackend
from core.tasks import send_email

LOCMEM = "django.core.mail.backends.locmem.EmailBackend"


@pytest.fixture
def restore_settings_module(monkeypatch: MonkeyPatch) -> Iterator[None]:
    yield
    monkeypatch.undo()
    importlib.reload(config.settings)


def test_send_email_sends_one_message_through_worker_backend(
    settings: Settings,
) -> None:
    settings.WORKER_EMAIL_BACKEND = LOCMEM
    sent = send_email.apply(
        kwargs={
            "subject": "Subject",
            "body": "Body",
            "from_email": "from@example.com",
            "recipients": ["a@example.com", "b@example.com"],
        }
    ).get()
    assert sent == 1
    assert len(mail.outbox) == 1
    message = mail.outbox[0]
    assert message.subject == "Subject"
    assert message.body == "Body"
    assert message.from_email == "from@example.com"
    assert message.to == ["a@example.com", "b@example.com"]


def test_send_messages_queues_one_task_for_each_message(
    monkeypatch: MonkeyPatch,
) -> None:
    delay = MagicMock()
    monkeypatch.setattr(send_email, "delay", delay)
    messages = [
        mail.EmailMessage("S1", "B1", "from@example.com", ["a@example.com"]),
        mail.EmailMessage("S2", "B2", "from@example.com", ["b@example.com"]),
    ]
    assert WorkerEmailBackend().send_messages(messages) == 2
    assert delay.call_count == 2
    delay.assert_any_call(
        subject="S1",
        body="B1",
        from_email="from@example.com",
        recipients=["a@example.com"],
    )
    delay.assert_any_call(
        subject="S2",
        body="B2",
        from_email="from@example.com",
        recipients=["b@example.com"],
    )


def test_send_email_is_a_registered_task() -> None:
    celery_app.loader.import_default_modules()
    assert "core.send_email" in celery_app.tasks


def test_email_settings_read_the_environment(
    monkeypatch: MonkeyPatch, restore_settings_module: None
) -> None:
    monkeypatch.setenv("EMAIL_PORT", "2525")
    monkeypatch.setenv("EMAIL_USE_TLS", "true")
    importlib.reload(config.settings)
    assert config.settings.EMAIL_PORT == 2525
    assert config.settings.EMAIL_USE_TLS is True


def test_send_mail_with_worker_backend_queues_and_opens_no_smtp_connection(
    settings: Settings, monkeypatch: MonkeyPatch
) -> None:
    settings.EMAIL_BACKEND = "core.email.WorkerEmailBackend"
    delay = MagicMock()
    open_connection = MagicMock()
    monkeypatch.setattr(send_email, "delay", delay)
    monkeypatch.setattr(SmtpBackend, "open", open_connection)
    sent = send_mail("Subject", "Body", "from@example.com", ["a@example.com"])
    assert sent == 1
    delay.assert_called_once()
    open_connection.assert_not_called()
