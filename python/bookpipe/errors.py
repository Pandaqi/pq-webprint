"""Small error types shared by all modules."""

from __future__ import annotations


class BookpipeError(Exception):
    """A user-facing failure with a clear message."""


class ConfigError(BookpipeError):
    """The config file is missing, malformed or invalid."""


class BuildError(BookpipeError):
    """A build stage could not finish."""


class StoreError(BookpipeError):
    """A store form could not be filled or checked."""


class LoginRequired(StoreError):
    """The store session is signed out. Stop and wait for a login."""


class WeeklyLimit(StoreError):
    """KDP's weekly title limit blocked the step. Stop at once and run again later."""
