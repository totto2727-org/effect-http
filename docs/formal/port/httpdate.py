"""Canonical IMF-fixdate port, Gregorian UTC, millisecond timestamps."""

from datetime import date
import re

MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
WEEKDAYS = "Mon Tue Wed Thu Fri Sat Sun".split()
PATTERN = re.compile(
    r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun), ([0-9]{2}) ([A-Z][a-z]{2}) ([0-9]{4}) ([0-9]{2}):([0-9]{2}):([0-9]{2}) GMT"
)
EPOCH = date(1970, 1, 1)


def parse_http_date(text):
    m = PATTERN.fullmatch(text)
    if not m:
        return None
    weekday, day, month, year, hour, minute, second = m.groups()
    try:
        d = date(int(year), MONTHS.index(month) + 1, int(day))
    except ValueError:
        return None
    h, m, s = map(int, [hour, minute, second])
    if d.year < 100 or weekday != WEEKDAYS[d.weekday()] or h > 23 or m > 59 or s > 59:
        return None
    return (((d - EPOCH).days * 24 + h) * 3600 + m * 60 + s) * 1000
