"""Parser tests use explicitly simulated serial text, not hardware readings."""

from app.parser import ScanReportParser, parse_report

SIMULATED_REPORT = """----------------------
Baseline ADC: 120
Strongest ADC: 590
Strongest voltage: 2.884 V
Estimated direction: 90 degrees
Detection status: SIGNAL DETECTED
----------------------
"""

SIMULATED_MONITORING_REPORT = """----------------------
Baseline ADC: 200
Strongest ADC: 212
Strongest voltage: 1.037 V
Estimated direction: 45 degrees
Detection status: MONITORING
----------------------
"""


def test_parse_complete_simulated_report() -> None:
    result = parse_report(SIMULATED_REPORT)
    assert result == {
        "type": "measurement",
        "scan_id": 1,
        "baseline": 120,
        "signal": 590,
        "voltage": 2.884,
        "angle": 90,
        "detected": True,
        "status": "SIGNAL_DETECTED",
    }


def test_parse_monitoring_report_sets_detected_false() -> None:
    result = parse_report(SIMULATED_MONITORING_REPORT, scan_id=7)
    assert result is not None
    assert result["scan_id"] == 7
    assert result["detected"] is False
    assert result["status"] == "MONITORING"
    assert result["voltage"] == 1.037


def test_incremental_parser_ignores_startup_and_incomplete_reports() -> None:
    parser = ScanReportParser()
    assert parser.feed_line("Baseline ADC: 120") is None
    assert parser.feed_line("System initialized!") is None
    assert parser.feed_line("----------------------") is None
    assert parser.feed_line("Baseline ADC: 120") is None
    assert parser.feed_line("Strongest ADC: 590") is None
    assert parser.feed_line("Detection status: SIGNAL DETECTED") is None
    assert parser.feed_line("----------------------") is None


def test_incremental_parser_emits_only_at_second_separator() -> None:
    parser = ScanReportParser()
    for line in SIMULATED_REPORT.splitlines()[:-1]:
        assert parser.feed_line(line) is None
    result = parser.feed_line("----------------------")
    assert result is not None
    assert result["scan_id"] == 1
    assert result["signal"] == 590


def test_invalid_report_is_discarded() -> None:
    parser = ScanReportParser()
    parser.feed_line("----------------------")
    parser.feed_line("Baseline ADC: not-a-number")
    parser.feed_line("----------------------")
    assert parser.feed_line("----------------------") is None
