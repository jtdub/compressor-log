"""Email backend that hands each message to the Celery worker."""

from collections.abc import Sequence

from django.core.mail import EmailMessage
from django.core.mail.backends.base import BaseEmailBackend

from core.tasks import send_email


class WorkerEmailBackend(BaseEmailBackend):
    """Queue each message as a Celery task.

    The backend sends the subject, the plain text body, the sender, and the `to`
    addresses only. It ignores `cc`, `bcc`, `reply_to`, attachments, HTML parts,
    and `fail_silently`.
    """

    def send_messages(self, email_messages: Sequence[EmailMessage]) -> int:
        """Queue each message and return the number of queued messages."""
        for message in email_messages:
            send_email.delay(
                subject=str(message.subject),
                body=str(message.body),
                from_email=message.from_email,
                recipients=list(message.to),
            )
        return len(email_messages)
