"""Synthetic threat-intelligence watchlist for the TraceGuard demo.

Pure, in-memory data + matching logic. No ML, no external feed — every verdict
is explainable and traces back to a named list entry. In production this module
would be backed by a real threat-feed subscription.
"""

from dataclasses import dataclass

# User accounts flagged as compromised by an (imagined) upstream threat feed.
# `acme:mallory` is the Acme Portal demo user marked `compromised`.
COMPROMISED_USERS: set[str] = {
    "acme:mallory",
}

# Resources / applications considered high-value targets. Touching one while
# already suspicious raises the threat contribution.
SENSITIVE_RESOURCES: set[str] = {
    "admin_console",
    "financial_reports",
    "source_code",
    "customer_records",
}

SENSITIVE_APPLICATIONS: set[str] = {
    "acme-portal",
}

COMPROMISED_SCORE = 30
SENSITIVE_HIT_SCORE = 15
MAX_SCORE = 100


@dataclass
class Verdict:
    on_watchlist: bool
    threat_score: int
    reasons: list[str]


def evaluate(user_id: str, user_role: str, application_ids: list[str], resources: list[str]) -> Verdict:
    """Transparent matching: every point added names the list entry that caused it."""
    reasons: list[str] = []
    score = 0
    on_watchlist = False

    if user_id in COMPROMISED_USERS:
        on_watchlist = True
        score += COMPROMISED_SCORE
        reasons.append(f"user account {user_id} flagged compromised in threat feed")

    for res in resources:
        if res in SENSITIVE_RESOURCES:
            score += SENSITIVE_HIT_SCORE
            reasons.append(f"activity touched high-value resource '{res}'")

    for app in application_ids:
        if app in SENSITIVE_APPLICATIONS:
            score += SENSITIVE_HIT_SCORE
            reasons.append(f"activity in monitored application '{app}'")

    return Verdict(on_watchlist=on_watchlist, threat_score=min(score, MAX_SCORE), reasons=reasons)
