"""Projected gain on the fair price estimate, used by the FUTURE_VALUE priority.

future value = fair price estimate x market growth x change in lease value
gain = future value / fair price estimate - 1

The estimate cancels out, so the gain depends only on the market and the lease.
The asking price is left out on purpose: the FAIR_PRICE priority covers it.

The web app shows the same projection (apps/web/src/lib/future-value.ts). Keep
the lease table and the assumptions below in step with it; both test suites pin
the same sample figures.
"""

from __future__ import annotations

import math

PROJECTION_YEARS = 10
# Average yearly change of HDB's Resale Price Index from the 1996 peak to Q3 2026.
MARKET_GROWTH = 0.024
# Too few flats below this many years have sold to say what they are worth.
MIN_LEASE_YEARS = 40
MAX_LEASE_YEARS = 98
# Priority scale: no gain scores 0 and a 20% gain scores 100. With the assumptions
# above, every lease gives a gain between about 0.6% and 21%.
LOWEST_GAIN = 0.0
HIGHEST_GAIN = 0.20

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


def lease_value(years: float) -> float:
    # Rounds halves up, as the web app does; Python's round() goes to even.
    whole_years = min(MAX_LEASE_YEARS, math.floor(years + 0.5))
    return LEASE_VALUE[whole_years - MIN_LEASE_YEARS]


def projected_gain(lease_years: float) -> float:
    """Gain on the fair price estimate after ten years in an average market, as a fraction.

    A flat whose lease would fall under 40 years has no projection. It gets the
    lowest gain on the scale rather than no result, because a missing result is
    left out of the total and would favour the shortest leases.
    """
    if lease_years - PROJECTION_YEARS < MIN_LEASE_YEARS:
        return LOWEST_GAIN
    lease_change = lease_value(lease_years - PROJECTION_YEARS) / lease_value(lease_years)
    return (1 + MARKET_GROWTH) ** PROJECTION_YEARS * lease_change - 1


def gain_score(gain: float) -> float:
    return (gain - LOWEST_GAIN) / (HIGHEST_GAIN - LOWEST_GAIN) * 100
