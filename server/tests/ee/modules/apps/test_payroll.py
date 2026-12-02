"""Payslips: contributions on gross up to each scheme's ceiling, with the higher-wage rule, and nothing guessed."""
from decimal import Decimal

from ee.modules.apps.payroll import payslip
from ee.modules.organizations.country_packs import merged


def test_singapore_cpf_stops_at_the_wage_ceiling():
    out = payslip(Decimal("10000"), merged("SG")["payroll"])
    assert out["employee_contributions"] == Decimal("1600.00")  # 20% of S$8,000
    assert out["employer_contributions"] == Decimal("1360.00")  # 17% of S$8,000


def test_malaysia_epf_employer_rate_drops_above_rm5000():
    low = payslip(Decimal("4000"), merged("MY")["payroll"])
    high = payslip(Decimal("6000"), merged("MY")["payroll"])
    assert low["employer_contributions"] == Decimal("520.00") + Decimal("8.00")   # 13% EPF + 0.2% EIS
    assert high["employer_contributions"] == Decimal("720.00") + Decimal("12.00")  # 12% EPF + 0.2% EIS


def test_a_scheme_without_rates_is_named_not_guessed():
    out = payslip(Decimal("5000000"), merged("ID")["payroll"])
    assert out["employee_contributions"] == 0 and "Not worked out" in out["breakdown"]


def test_payroll_template_parses():
    from ee.modules.apps.spec import TEMPLATES, parse

    parse(dict(TEMPLATES["payroll"]))
