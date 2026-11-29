"""Celery tasks of the core app."""

from celery import shared_task
from django.conf import settings
from django.core.mail import EmailMessage, get_connection


@shared_task(name="core.ping")
def ping() -> str:
    """Return the text "pong"."""
    return "pong"


@shared_task(name="core.send_email")
def send_email(subject: str, body: str, from_email: str, recipients: list[str]) -> int:
    """Send one plain text message through `WORKER_EMAIL_BACKEND`.

    The task has no retry. It returns the number of messages that the backend sent.
    """
    connection = get_connection(backend=settings.WORKER_EMAIL_BACKEND)
    message = EmailMessage(
        subject=subject,
        body=body,
        from_email=from_email,
        to=recipients,
        connection=connection,
    )
    return message.send()
