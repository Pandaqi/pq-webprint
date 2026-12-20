"""Language labels, KDP language values and marketplaces for store forms.

The built-in table covers English and Dutch. A project can add or change a
language under `stores.locales` in bookpipe.project.json, and one book can
override values under `languages.<lang>.store.locale` in its config.
"""

from __future__ import annotations

from ..config.defaults import deep_merge

DEFAULT_LOCALES = {
    "en": {
        "label": "English",
        "kdp": "english",
        "marketplace": "US",
        "currency": "USD",
    },
    "nl": {
        "label": "Dutch",
        "kdp": "dutch",
        "marketplace": "NL",
        "currency": "EUR",
    },
}

FIELDS = ("label", "kdp", "marketplace", "currency")


def _clean(value) -> str:
    return str(value or "").strip()


def locale_for(loaded, lang: str) -> dict[str, str]:
    """Return the store form values for one language code."""
    store = (((loaded.data.get("languages") or {}).get(lang) or {}).get("store") or {})
    project_locales = ((loaded.project.get("stores") or {}).get("locales")) or {}
    base = dict(DEFAULT_LOCALES.get(lang) or {
        "label": lang,
        "kdp": lang.lower(),
        "marketplace": "",
        "currency": "USD",
    })
    if isinstance(project_locales.get(lang), dict):
        base = deep_merge(base, project_locales[lang])
    if isinstance(store.get("locale"), dict):
        base = deep_merge(base, store["locale"])
    result = {key: _clean(base.get(key)) for key in FIELDS}
    if not result["label"]:
        result["label"] = lang
    if not result["kdp"]:
        result["kdp"] = lang.lower()
    if not result["currency"]:
        result["currency"] = "USD"
    return result
