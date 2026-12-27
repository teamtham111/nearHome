"""Block identity, measurement extraction and benchmark comparison rules.

All block data here is synthetic test input; none of it is a real ranking.
"""

from __future__ import annotations

import math

import pytest

from app.engines.location_benchmarks.comparison import Cohort, badness, compare
from app.engines.location_benchmarks.measurements import MEASUREMENTS_BY_KEY, extract_measurements
from app.tests.routing_helpers import _encode_polyline
from app.utils.hdb_block_identity import block_key_from_address, block_key_from_parts, streets_equivalent


def _cohort(values: list[float | None], *, lower_is_better: bool, statuses: list[str] | None = None, reference=None):
    statuses = statuses or ["measured"] * len(values)
    bad = [badness(v, s, lower_is_better) for v, s in zip(values, statuses, strict=True)]
    return bad, Cohort.build([b for b in bad if b is not None], reference or len(values))


# Block identity ---------------------------------------------------------------


def test_block_number_alone_is_not_the_identity() -> None:
    assert block_key_from_parts("1", "BEACH RD") != block_key_from_parts("1", "JLN BT MERAH")


def test_hdb_abbreviations_and_portal_spellings_share_one_block_key() -> None:
    hdb = block_key_from_parts("291", "BT BATOK EAST AVE 6")
    portal = block_key_from_address("Blk 291 Bukit Batok East Avenue 6, Singapore 650291")
    assert hdb == portal == "291|BUKIT BATOK EAST AVENUE 6"
    assert block_key_from_parts("58", "C'WEALTH DR") == block_key_from_address("58 Commonwealth Drive")
    assert block_key_from_parts("123A", "BEDOK NTH ST 3") == block_key_from_address("123A Bedok North Street 3")


def test_street_equivalence_requires_same_token_count_and_abbreviation_order() -> None:
    assert streets_equivalent("TELOK BLANGAH HTS", "TELOK BLANGAH HEIGHTS")
    assert not streets_equivalent("ANG MO KIO AVENUE 3", "ANG MO KIO AVENUE 10")
    assert not streets_equivalent("JURONG WEST STREET 91", "JURONG EAST STREET 91")


# Comparison maths ---------------------------------------------------------------


def test_better_than_counts_strictly_worse_blocks_for_lower_is_better() -> None:
    bad, cohort = _cohort([5.0, 10.0, 15.0, 20.0, 25.0], lower_is_better=True)
    result = compare(bad[1], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0)
    # Subject 10 min excluded; 15, 20, 25 are strictly worse out of 4 others.
    assert result.group_size == 4
    assert result.strictly_worse == 3
    assert result.better_than_pct == 75


def test_direction_is_reversed_for_higher_is_better() -> None:
    bad, cohort = _cohort([1.0, 2.0, 3.0, 4.0, 5.0], lower_is_better=False)
    result = compare(bad[3], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0)
    assert result.strictly_worse == 3  # 1, 2, 3 corridors are worse than 4
    assert result.better_than_pct == 75


def test_ties_are_not_counted_as_worse_and_share_one_result() -> None:
    bad, cohort = _cohort([3.0, 3.0, 3.0, 1.0], lower_is_better=False)
    results = [compare(bad[i], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0) for i in range(3)]
    assert {r.better_than_pct for r in results} == {33}
    assert all(r.strictly_worse == 1 and r.tied == 2 for r in results)


def test_bottom_result_is_zero_and_100_needs_every_other_block_strictly_worse() -> None:
    bad, cohort = _cohort([1.0, 2.0, 3.0], lower_is_better=True)
    assert compare(bad[2], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0).better_than_pct == 0
    assert compare(bad[0], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0).better_than_pct == 100
    tied_best, tied_cohort = _cohort([1.0, 1.0, 3.0], lower_is_better=True)
    assert (
        compare(tied_best[0], tied_cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0).better_than_pct
        == 50
    )


def test_percentages_are_floored_never_rounded_up() -> None:
    bad, cohort = _cohort([0.0] + [float(i) for i in range(1, 8)], lower_is_better=True)
    # 6 of 7 others are strictly worse: 85.7% shown as 85%.
    assert compare(bad[1], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0).better_than_pct == 85


def test_subject_exclusion_only_applies_to_members() -> None:
    bad, cohort = _cohort([1.0, 2.0, 3.0, 4.0], lower_is_better=True)
    member = compare(bad[0], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0)
    outsider = compare(
        badness(1.0, "measured", True), cohort, subject_in_cohort=False, min_group_size=1, min_coverage=0
    )
    assert member.group_size == 3 and member.better_than_pct == 100
    assert outsider.group_size == 4 and outsider.better_than_pct == 75
    assert outsider.tied == 1


def test_missing_measurements_never_join_the_group_or_score_as_zero() -> None:
    bad, cohort = _cohort(
        [10.0, None, 30.0, 40.0], lower_is_better=True, statuses=["measured", "unavailable", "measured", "measured"]
    )
    assert cohort.valid_count == 3
    assert cohort.coverage == 0.75
    missing = compare(bad[1], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0)
    assert missing.status == "unavailable" and missing.better_than_pct is None


def test_genuine_no_access_ranks_below_every_measured_value() -> None:
    bad, cohort = _cohort([None, 50.0, 5.0], lower_is_better=True, statuses=["worst", "measured", "measured"])
    assert bad[0] == math.inf
    assert compare(bad[0], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0).better_than_pct == 0
    assert compare(bad[1], cohort, subject_in_cohort=True, min_group_size=1, min_coverage=0).better_than_pct == 50


def test_small_groups_and_low_coverage_are_suppressed() -> None:
    bad, cohort = _cohort([1.0, 2.0, 3.0], lower_is_better=True)
    small = compare(bad[0], cohort, subject_in_cohort=True, min_group_size=30)
    assert small.status == "suppressed" and small.better_than_pct is None and small.group_size == 2
    bad, sparse = _cohort([float(i) for i in range(40)], lower_is_better=True, reference=100)
    low = compare(bad[0], sparse, subject_in_cohort=True, min_group_size=30, min_coverage=0.5)
    assert low.status == "suppressed" and "40%" in (low.reason or "")


def test_cohort_json_round_trip_preserves_worst_results() -> None:
    bad, cohort = _cohort([None, 2.0, 1.0], lower_is_better=True, statuses=["worst", "measured", "measured"])
    restored = Cohort.from_json(cohort.to_json())
    assert restored == cohort


# Measurement extraction ---------------------------------------------------------


def _component(name: str, status: str = "calculated", score: float | None = 50.0, value: dict | None = None) -> dict:
    return {"name": name, "status": status, "score": score, "value": value}


def test_access_extraction_distinguishes_no_path_from_failure() -> None:
    no_path = {"components": [_component("access", value={"selected_access_path": None})]}
    failed = {"components": [_component("access", status="provider_error", score=None)]}
    measured = {"components": [_component("access", value={"selected_access_path": {"generalised_access_cost": 7.5}})]}
    assert extract_measurements("public_transport", no_path)["pt_access_cost_minutes"]["status"] == "worst"
    assert extract_measurements("public_transport", failed)["pt_access_cost_minutes"]["status"] == "unavailable"
    assert extract_measurements("public_transport", measured)["pt_access_cost_minutes"]["value"] == 7.5


def test_bus_reach_uses_existing_corridor_counts_and_keeps_not_assessed_unavailable() -> None:
    payload = {
        "components": [
            _component("bus_coverage", value={"direct_corridors": 6, "one_transfer_new_corridors": 9}),
            _component(
                "mrt_reach",
                value={"zero_transfer_30": 10, "one_transfer_30_incremental": 20, "multi_transfer_30_incremental": 3},
            ),
        ]
    }
    measured = extract_measurements("public_transport", payload)
    assert measured["pt_direct_bus_corridors"]["value"] == 6
    assert measured["pt_one_transfer_bus_corridors"]["value"] == 9
    assert measured["pt_mrt_stations_within_30_min"]["value"] == 33
    not_assessed = {"components": [_component("bus_coverage", status="not_assessed", score=None)]}
    assert extract_measurements("public_transport", not_assessed)["pt_direct_bus_corridors"]["status"] == "unavailable"


def test_every_ranked_measurement_declares_a_direction() -> None:
    for definition in MEASUREMENTS_BY_KEY.values():
        assert definition.direction in ("lower", "higher")
        assert definition.comparison_phrase == "Better than"
    assert MEASUREMENTS_BY_KEY["pt_access_cost_minutes"].lower_is_better
    assert not MEASUREMENTS_BY_KEY["pt_direct_bus_corridors"].lower_is_better


def test_town_legend_parses_hdb_metadata() -> None:
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[4]))
    from data_pipeline.ingest_hdb_blocks import parse_town_legend

    legend = parse_town_legend(
        "Legend: AMK - ANG MO KIO BB - BUKIT BATOK BD - BEDOK BH - BISHAN BM - BUKIT MERAH BP - BUKIT PANJANG "
        "BT - BUKIT TIMAH CCK - CHOA CHU KANG CL - CLEMENTI CT - CENTRAL AREA GL - GEYLANG HG - HOUGANG "
        "JE - JURONG EAST JW - JURONG WEST KWN - KALLANG/WHAMPOA MP - MARINE PARADE PG - PUNGGOL PRC - PASIR RIS "
        "QT - QUEENSTOWN SB - SEMBAWANG SGN - SERANGOON SK - SENGKANG TAP - TAMPINES TG - TENGAH TP - TOA PAYOH "
        "WL - WOODLANDS YS - YISHUN"
    )
    assert legend["KWN"] == "KALLANG/WHAMPOA"
    assert legend["YS"] == "YISHUN"
    assert len(legend) == 27


@pytest.mark.parametrize("value", [None, "x", True])
def test_non_numeric_values_are_unavailable(value: object) -> None:
    payload = {"components": [_component("access", value={"selected_access_path": {"generalised_access_cost": value}})]}
    assert extract_measurements("public_transport", payload)["pt_access_cost_minutes"]["status"] == "unavailable"


def test_saint_street_names_are_not_read_as_street() -> None:
    hdb = block_key_from_parts("10", "ST. GEORGE'S RD")
    assert hdb == block_key_from_address("Blk 10 St George's Road") == "10|SAINT GEORGES ROAD"
    assert block_key_from_parts("5", "TAMPINES ST 81") == "5|TAMPINES STREET 81"


class TestGenuineNothingRanksLast:
    def test_marker_on_bus_coverage_is_zero_not_unavailable(self) -> None:
        marker = {"direct_corridors": 0, "one_transfer_new_corridors": 0, "genuine_none": True}
        payload = {"components": [_component("bus_coverage", status="not_assessed", score=None, value=marker)]}
        measured = extract_measurements("public_transport", payload)
        assert measured["pt_direct_bus_corridors"]["status"] == "measured"
        assert measured["pt_direct_bus_corridors"]["value"] == 0.0
        assert measured["pt_one_transfer_bus_corridors"]["value"] == 0.0

    def test_marker_on_mrt_reach_is_zero_stations(self) -> None:
        payload = {
            "components": [
                _component("mrt_reach", status="not_assessed", score=None, value={"genuine_none": True})
            ]
        }
        result = extract_measurements("public_transport", payload)["pt_mrt_stations_within_30_min"]
        assert (result["status"], result["value"]) == ("measured", 0.0)

    def test_failed_or_unmarked_not_assessed_stays_unavailable(self) -> None:
        payload = {
            "components": [
                _component("bus_coverage", status="not_assessed", score=None, value=None),
                _component("mrt_reach", status="not_assessed", score=None, value=None),
            ]
        }
        measured = extract_measurements("public_transport", payload)
        assert measured["pt_direct_bus_corridors"]["status"] == "unavailable"
        assert measured["pt_mrt_stations_within_30_min"]["status"] == "unavailable"

    def test_major_road_without_validated_entry_stays_unavailable(self) -> None:
        payload = {"components": [_component("major_road_access", status="not_assessed", score=None, value=None)]}
        assert extract_measurements("driving_baseline", payload)["drive_major_road_baseline_minutes"]["status"] == (
            "unavailable"
        )

    def test_bus_coverage_marks_genuine_nothing(self) -> None:
        from app.engines.public_transport.bus_coverage import compute_bus_coverage

        result = compute_bus_coverage([])
        if result.value is not None:  # reference data loaded in this environment
            assert result.value["genuine_none"] is True
            assert result.status.value == "not_assessed"


def _bus(stop: str, corridor: str, cost: float, minutes: float) -> dict:
    return {
        "path_type": "walk_to_bus",
        "bus_stop_code": stop,
        "corridor_id": corridor,
        "generalised_access_cost": cost,
        "total_expected_minutes": minutes,
    }


def _rail(station: str, lines: list[str], cost: float, minutes: float) -> dict:
    return {
        "access_mode": "direct_walk",
        "physical_station_id": station,
        "direct_lines": lines,
        "generalised_access_cost": cost,
        "total_expected_minutes": minutes,
    }


def _access(selected: dict | None, evidence: list[dict], status: str = "calculated") -> dict:
    comp = _component("access", status=status, value={"selected_access_path": selected})
    comp["evidence"] = evidence
    return {"components": [comp]}


class TestNextNearestRoad:
    USUAL = [(1.35, 103.85), (1.36, 103.85)]
    # Leaves the usual drive 80% of the way along it, and 30% of the way along it.
    MOSTLY_SAME = [(1.35, 103.85), (1.358, 103.85), (1.358, 103.86)]
    DIFFERENT = [(1.35, 103.85), (1.353, 103.85), (1.353, 103.86), (1.36, 103.86)]

    @staticmethod
    def _measured(evidence: list[dict], **summary: int) -> dict:
        value = {
            "measurement": "baseline_estimated_driving_time",
            "provider": "ONEMAP_ROUTING",
            "traffic_aware": False,
            "baseline_duration_minutes": 2.0,
            "rejection_summary": summary,
        }
        payload = {"components": [{**_component("major_road_access", value=value), "evidence": evidence}]}
        return extract_measurements("driving_baseline", payload)["drive_next_road_extra_minutes"]

    @staticmethod
    def _entry(road: str, minutes: float, path: list[tuple[float, float]], **more: object) -> dict:
        return {
            "sla_major_road_name": road,
            "baseline_driving_duration_minutes": minutes,
            "encoded_polyline": _encode_polyline(path),
            **more,
        }

    def _usual(self) -> dict:
        return self._entry("PIE", 2.0, self.USUAL, selected=True)

    def test_skips_drives_that_mostly_use_the_usual_way(self) -> None:
        entries = [
            self._usual(),
            self._entry("CTE", 3.0, self.DIFFERENT, rejected=True),
            self._entry("BRADDELL ROAD", 3.5, self.MOSTLY_SAME),
            self._entry("LORNIE ROAD", 7.0, self.DIFFERENT),
            self._entry("THOMSON ROAD", 5.0, self.DIFFERENT),
        ]
        result = self._measured(entries)
        assert (result["status"], result["value"]) == ("measured", 3.0)

    def test_another_path_to_the_same_road_counts(self) -> None:
        result = self._measured([self._usual(), self._entry("PIE", 4.0, self.DIFFERENT)])
        assert (result["status"], result["value"]) == ("measured", 2.0)

    def test_no_backup_is_worst(self) -> None:
        assert self._measured([self._usual()])["status"] == "worst"
        assert self._measured([self._usual(), self._entry("CTE", 3.0, self.MOSTLY_SAME)])["status"] == "worst"

    def test_a_failed_request_leaves_it_unknown(self) -> None:
        assert self._measured([self._usual()], retryable_failed_requests=1)["status"] == "unavailable"

    def test_needs_the_saved_path_of_the_usual_drive(self) -> None:
        usual = {**self._usual(), "encoded_polyline": None}
        assert self._measured([usual, self._entry("CTE", 3.0, self.DIFFERENT)])["status"] == "unavailable"


class TestBackupEntryTime:
    def test_picks_cheapest_path_with_different_stop_and_corridor(self) -> None:
        chosen = _bus("A", "c1", 5.0, 4.0)
        paths = [
            chosen,
            _bus("A", "c2", 6.0, 5.0),  # same stop
            _bus("B", "c1", 7.0, 6.0),  # same corridor
            _bus("B", "c2", 9.0, 8.0),
            _rail("Bishan", ["NSL"], 12.0, 10.0),
        ]
        result = extract_measurements("public_transport", _access(chosen, paths))["pt_backup_entry_cost_minutes"]
        assert (result["status"], result["value"], result["display_value"]) == ("measured", 9.0, 8.0)

    def test_the_same_bus_at_another_stop_is_not_a_backup(self) -> None:
        def with_buses(stop: str, cost: float, field: str, *buses: str) -> dict:
            path = _bus(stop, f"CORRIDOR:TRUNK:{stop}", cost, cost)
            return {**path, field: [{"service": bus, "direction": 1} for bus in buses]}

        chosen = with_buses("53241", 5.0, "services", "54", "410")
        every_bus_there = {
            "path_type": "walk_to_bus_stop",
            "bus_stop_code": "53241",
            "services": [{"service": bus, "direction": 1} for bus in ("54", "410", "156")],
        }
        paths = [
            every_bus_there,
            chosen,
            with_buses("54539", 5.5, "services", "156"),
            with_buses("54531", 6.0, "services", "54", "13"),
            with_buses("54009", 7.0, "feeder_services", "410"),
            with_buses("54321", 9.0, "services", "13"),
        ]
        result = extract_measurements("public_transport", _access(chosen, paths))["pt_backup_entry_cost_minutes"]
        assert (result["status"], result["value"]) == ("measured", 9.0)

    def test_a_bus_the_usual_trip_only_changes_to_can_be_a_backup(self) -> None:
        here = [{"service": "156", "direction": 1}]
        later = {**_bus("53241", "c1", 20.0, 20.0), "feeder_services": [*here, {"service": "163", "direction": 1}]}
        chosen = {**_bus("53241", "c1", 5.0, 5.0), "services": here}
        backup = {**_bus("54531", "c2", 7.0, 6.0), "services": [{"service": "163", "direction": 1}]}
        result = extract_measurements("public_transport", _access(chosen, [chosen, later, backup]))
        assert result["pt_backup_entry_cost_minutes"]["value"] == 7.0
        # The usual trip itself can be the one that changes bus.
        stop = {"path_type": "walk_to_bus_stop", "bus_stop_code": "53241", "services": here}
        result = extract_measurements("public_transport", _access(later, [stop, later, backup]))
        assert result["pt_backup_entry_cost_minutes"]["value"] == 7.0

    def test_rail_line_independence(self) -> None:
        chosen = _rail("Bishan", ["NSL", "CCL"], 6.0, 5.0)
        paths = [chosen, _rail("Marymount", ["CCL"], 7.0, 6.0), _rail("Toa Payoh", ["NSL"], 8.0, 7.0)]
        result = extract_measurements("public_transport", _access(chosen, paths))["pt_backup_entry_cost_minutes"]
        assert result["status"] == "worst"

    def test_no_independent_path_is_worst_and_failure_is_unavailable(self) -> None:
        chosen = _bus("A", "c1", 5.0, 4.0)
        only = extract_measurements("public_transport", _access(chosen, [chosen]))["pt_backup_entry_cost_minutes"]
        assert only["status"] == "worst"
        failed = extract_measurements("public_transport", _access(chosen, [chosen], status="provider_error"))
        assert failed["pt_backup_entry_cost_minutes"]["status"] == "unavailable"

    def test_access_cost_carries_real_minutes_for_display(self) -> None:
        chosen = _bus("A", "c1", 5.0, 4.0)
        result = extract_measurements("public_transport", _access(chosen, [chosen]))["pt_access_cost_minutes"]
        assert (result["value"], result["display_value"]) == (5.0, 4.0)


def _feeder(stop: str, corridor: str, station: str, lines: list[str], cost: float, minutes: float) -> dict:
    return {
        "access_mode": "feeder_bus",
        "bus_stop_code": stop,
        "corridor_id": corridor,
        "physical_station_id": station,
        "direct_lines": lines,
        "generalised_access_cost": cost,
        "total_expected_minutes": minutes,
    }


class TestBackupSharesRailLines:
    def test_feeder_to_another_station_on_the_same_line_is_not_independent(self) -> None:
        chosen = _rail("Tanah Merah", ["EWL"], 5.0, 4.0)
        paths = [chosen, _feeder("S1", "c1", "Simei", ["EWL"], 8.0, 7.0)]
        result = extract_measurements("public_transport", _access(chosen, paths))["pt_backup_entry_cost_minutes"]
        assert result["status"] == "worst"

    def test_feeder_on_another_corridor_to_another_line_is_independent(self) -> None:
        chosen = _feeder("S0", "cA", "Tanah Merah", ["EWL"], 5.0, 4.0)
        same_line = _feeder("S1", "cB", "Simei", ["EWL"], 6.0, 5.0)
        other_line = _feeder("S2", "cB", "Bishan", ["NSL"], 9.0, 8.0)
        result = extract_measurements("public_transport", _access(chosen, [chosen, same_line, other_line]))[
            "pt_backup_entry_cost_minutes"
        ]
        assert (result["status"], result["value"]) == ("measured", 9.0)

    def test_feeder_sharing_the_same_corridor_is_not_independent(self) -> None:
        chosen = _feeder("S0", "cA", "Tanah Merah", ["EWL"], 5.0, 4.0)
        same_corridor = _feeder("S1", "cA", "Bishan", ["NSL"], 7.0, 6.0)
        result = extract_measurements("public_transport", _access(chosen, [chosen, same_corridor]))
        assert result["pt_backup_entry_cost_minutes"]["status"] == "worst"
