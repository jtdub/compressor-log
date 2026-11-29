"""Errors of the orgs app."""

from rest_framework import status
from rest_framework.exceptions import APIException


class RuleError(APIException):
    """Business rule that refuses a request. The body is a plain `detail` text."""

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "The request breaks a rule."
    default_code = "rule"
