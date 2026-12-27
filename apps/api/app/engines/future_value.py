"""Net gain from buying a flat and selling it after ten years, used by the FUTURE_VALUE priority.

sale price = fair price estimate x market growth x change in lease value
net gain = (sale price - agent fee - loan still owed)
           - (down payment + stamp duty + loan payments)

The asking price is what the buyer pays, so an overpriced flat starts behind.

The web app shows the same figure (apps/web/src/lib/future-value.ts and
purchase.ts). Keep the lease table and the assumptions below in step with them;
both test suites pin the same sample figures.
"""

from __future__ import annotations

import math

PROJECTION_YEARS = 10
# Average yearly change of HDB's Resale Price Index from the 1996 peak to Q3 2026.
MARKET_GROWTH = 0.024
# Too few flats below this many years have sold to say what they are worth.
MIN_LEASE_YEARS = 40
MAX_LEASE_YEARS = 98
# Priority scale in dollars: breaking even scores 50.
LOWEST_GAIN = -200_000.0
HIGHEST_GAIN = 200_000.0

# Relative value by years of lease left (98 years = 100), one entry per year from
# 40 to 98. Fitted on HDB resale transactions, Jan 2017 to Jul 2026.
LEASE_VALUE = (
    45, 46.2, 47.3, 48.4, 49.6, 50.7, 51.9, 53.1, 54.2, 55.4,
    56.7, 57.9, 59.3, 60.7, 62.1, 63.5, 64.9, 66.2, 67.4, 68.5,
    69.4, 70.2, 70.9, 71.6, 72.3, 72.9, 73.5, 74, 74.6, 75.1,
    75.5, 75.9, 76.3, 76.6, 76.9, 77.2, 77.5, 77.8, 78.2, 78.6,
    79.1, 79.8, 80.6, 81.5, 82.6, 83.7, 84.9, 86.1, 87.4, 88.6,
    89.8, 91, 92.2, 93.5, 94.7, 96, 97.3, 98.6, 100,
)  # fmt: skip


# The purchase behind the net gain: an HDB loan of 75% of the price over 25 years.
LOAN_SHARE = 0.75
LOAN_YEARS = 25
LOAN_RATE = 0.026
AGENT_FEE = 0.02
# Buyer's stamp duty for homes, from IRAS: each band of the price and its rate.
DUTY_BANDS = (
    (180_000, 0.01),
    (180_000, 0.02),
    (640_000, 0.03),
    (500_000, 0.04),
    (1_500_000, 0.05),
    (math.inf, 0.06),
)


def _round(value: float) -> int:
    """Rounds halves up, as the web app does; Python's round() goes to even."""
    return math.floor(value + 0.5)


def _hundreds(value: float) -> int:
    return _round(value / 100) * 100


def lease_value(years: float) -> float:
    return LEASE_VALUE[min(MAX_LEASE_YEARS, _round(years)) - MIN_LEASE_YEARS]


def stamp_duty(price: float) -> float:
    left, duty = price, 0.0
    for band, rate in DUTY_BANDS:
        duty += min(left, band) * rate
        left = max(0.0, left - band)
    return duty


def net_gain(asking_price: float, estimate: float, lease_years: float) -> float:
    """What the buyer makes or loses, in dollars, by selling after ten years in an average market.

    A flat whose lease would fall under 40 years has no projection. It gets the
    lowest gain on the scale rather than no result, because a missing result is
    left out of the total and would favour the shortest leases.
    """
    if lease_years - PROJECTION_YEARS < MIN_LEASE_YEARS:
        return LOWEST_GAIN
    lease_change = lease_value(lease_years - PROJECTION_YEARS) / lease_value(lease_years)
    # Rounded step by step as the web app shows them, so both give the same dollars.
    percent = _round(((1 + MARKET_GROWTH) ** PROJECTION_YEARS * lease_change - 1) * 1000) / 10
    sale = _hundreds(_hundreds(estimate) * (100 + percent) / 100)

    loan = asking_price * LOAN_SHARE
    rate = LOAN_RATE / 12
    monthly = loan * rate / (1 - (1 + rate) ** -(LOAN_YEARS * 12))
    months = PROJECTION_YEARS * 12
    grown = (1 + rate) ** months
    owed = _hundreds(loan * grown - monthly * (grown - 1) / rate)
    put_in = _hundreds(asking_price - loan) + _hundreds(stamp_duty(asking_price)) + _hundreds(monthly * months)
    return sale - _hundreds(sale * AGENT_FEE) - owed - put_in


def gain_score(gain: float) -> float:
    return (gain - LOWEST_GAIN) / (HIGHEST_GAIN - LOWEST_GAIN) * 100
