from config.settings import *  # noqa: F403

INSTALLED_APPS = [*INSTALLED_APPS, "tests.tenantapp"]  # noqa: F405
ROOT_URLCONF = "tests.tenantapp.urls"
ACCOUNT_RATE_LIMITS = False
