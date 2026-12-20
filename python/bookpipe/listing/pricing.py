"""Printing costs, minimum prices and royalties. Prices are in USD."""

from __future__ import annotations

import math

KDP_PAPERBACK_FIXED = 1.00
KDP_PAPERBACK_PAGE = 0.012
KDP_PAPERBACK_FLAT = 2.30
KDP_PAPERBACK_FLAT_MAX = 110

KDP_HARDCOVER_FIXED = 5.65
KDP_HARDCOVER_PAGE = 0.012
KDP_HARDCOVER_FLAT = 6.80
KDP_HARDCOVER_FLAT_MAX = 108

D2D_PAPERBACK_FIXED = 1.34
D2D_PAPERBACK_PAGE = 0.0147

KDP_ROYALTY = 0.60
KDP_ROYALTY_LOW = 0.50
KDP_ROYALTY_THRESHOLD = 9.99

D2D_PRINT_ROYALTY = 0.45

EBOOK_70_MIN = 2.99
EBOOK_70_MAX = 12.99
EBOOK_DELIVERY_PER_MB = 0.15


def printing_cost(platform: str, edition: str, pages: int) -> float:
    if platform == "d2d":
        if edition != "paperback":
            raise ValueError("Draft2Digital does not offer hardcover")
        return round(D2D_PAPERBACK_FIXED + D2D_PAPERBACK_PAGE * pages, 2)
    if edition == "paperback":
        if pages <= KDP_PAPERBACK_FLAT_MAX:
            return KDP_PAPERBACK_FLAT
        return round(KDP_PAPERBACK_FIXED + KDP_PAPERBACK_PAGE * pages, 2)
    if edition == "hardcover":
        if pages <= KDP_HARDCOVER_FLAT_MAX:
            return KDP_HARDCOVER_FLAT
        return round(KDP_HARDCOVER_FIXED + KDP_HARDCOVER_PAGE * pages, 2)
    raise ValueError(f"unknown edition: {edition}")


def _round_up_cents(value: float) -> float:
    return math.ceil(value * 100) / 100


def minimum_price(platform: str, edition: str, pages: int) -> float:
    cost = printing_cost(platform, edition, pages)
    if platform == "d2d":
        return _round_up_cents(cost / D2D_PRINT_ROYALTY)
    low = cost / KDP_ROYALTY_LOW
    if low <= KDP_ROYALTY_THRESHOLD - 0.01:
        return _round_up_cents(low)
    return _round_up_cents(cost / KDP_ROYALTY)


def royalty(platform: str, edition: str, pages: int, price: float) -> float:
    cost = printing_cost(platform, edition, pages)
    if platform == "d2d":
        rate = D2D_PRINT_ROYALTY
    else:
        rate = KDP_ROYALTY if price >= KDP_ROYALTY_THRESHOLD else KDP_ROYALTY_LOW
    return round(price * rate - cost, 2)


def suggested_price(platform: str, edition: str, pages: int, preferred: float | None = None) -> float:
    floor = minimum_price(platform, edition, pages)
    if preferred is not None and preferred >= floor:
        return round(preferred, 2)
    if platform == "kdp" and floor < KDP_ROYALTY_THRESHOLD:
        floor = KDP_ROYALTY_THRESHOLD
    return round(math.ceil(floor) - 0.01, 2)


def ebook_royalty(platform: str, price: float, file_mb: float) -> float:
    if platform != "kdp":
        return 0.0
    if EBOOK_70_MIN <= price <= EBOOK_70_MAX:
        delivery = max(0.01, file_mb * EBOOK_DELIVERY_PER_MB)
        return round(0.70 * (price - delivery), 2)
    return round(0.35 * price, 2)


def report(
    platform: str,
    edition: str,
    pages: int,
    price: float | None = None,
    preferred: float | None = None,
) -> dict:
    cost = printing_cost(platform, edition, pages)
    floor = minimum_price(platform, edition, pages)
    price = suggested_price(platform, edition, pages, preferred) if price is None else price
    return {
        "platform": platform,
        "edition": edition,
        "pages": pages,
        "printing_cost": cost,
        "minimum_price": floor,
        "suggested_price": price,
        "royalty": royalty(platform, edition, pages, price),
    }
