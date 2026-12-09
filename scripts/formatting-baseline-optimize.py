"""Pack the formatting baseline from successful GitHub Actions receipts.

Download formatting-part-* artifacts from each complete Check into its own
directory. Then run, for example:

    uv run --with ortools --python 3.12 scripts/formatting-baseline-optimize.py \
      --runners 14 run-a run-b run-c > proposed-matrix.json

Compare its longest lane with Check's runner waits before replacing the matrix.
"""

import argparse
from itertools import combinations
import json
from pathlib import Path
import sys

from ortools.sat.python import cp_model


def read_times(directory):
    durations = {}
    for path in sorted(directory.rglob("host-completion.json")):
        receipt = json.loads(path.read_text())
        part = receipt["part"]
        elapsed = receipt["elapsedSeconds"]
        if receipt["exitCode"] != 0 or part in durations or elapsed <= 0:
            raise ValueError(f"Expected one successful receipt per partition in {directory}: {path}")
        durations[part] = round(elapsed)
    return durations


def lane_seconds(lane, scenarios):
    return max(sum(durations[part] for part in lane) for durations in scenarios)


def solve(parts, scenarios, runners):
    # A runner executes two lanes in parallel. Each lane has at most two
    # partitions in series. Unpaired partitions take one lane each.
    pair_count = len(parts) - runners * 2
    pair_seconds = {pair: lane_seconds(pair, scenarios) for pair in combinations(parts, 2)}
    single_limit = max(lane_seconds((part,), scenarios) for part in parts)
    limits = sorted({single_limit, *(seconds for seconds in pair_seconds.values() if seconds >= single_limit)})

    def choose_pairs(limit):
        model = cp_model.CpModel()
        choices = {pair: model.new_bool_var(" + ".join(pair))
                   for pair, seconds in pair_seconds.items() if seconds <= limit}
        for part in parts:
            model.add_at_most_one(choice for pair, choice in choices.items() if part in pair)
        model.add(sum(choices.values()) == pair_count)
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = 5
        solver.parameters.num_workers = 1
        status = solver.solve(model)
        if status == cp_model.INFEASIBLE:
            return None
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            raise RuntimeError(f"CP-SAT could not evaluate {limit}s: {solver.status_name(status)}")
        return [pair for pair, choice in choices.items() if solver.boolean_value(choice)]

    # Feasibility is monotonic. Find the smallest limit for which the solver
    # can cover the partitions with the requested number of runners.
    low, high = 0, len(limits) - 1
    while low < high:
        middle = (low + high) // 2
        if choose_pairs(limits[middle]) is None:
            low = middle + 1
        else:
            high = middle
    lanes = choose_pairs(limits[low])
    if lanes is None:
        raise ValueError("No complete assignment for this runner count")
    paired = {part for lane in lanes for part in lane}
    lanes.extend((part,) for part in parts if part not in paired)
    return sorted(lanes, key=lambda lane: (-lane_seconds(lane, scenarios), lane))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runners", type=int, required=True)
    parser.add_argument("runs", type=Path, nargs="+")
    args = parser.parse_args()
    scenarios = [read_times(directory) for directory in args.runs]
    parts = sorted(scenarios[0])
    for directory, durations in zip(args.runs, scenarios):
        if set(durations) != set(parts):
            parser.error(f"{directory} does not have the same partitions as {args.runs[0]}")
    if not 2 * args.runners <= len(parts) <= 4 * args.runners or args.runners < 1:
        parser.error("The runner count must allow two lanes per runner and at most two partitions per lane")
    lanes = solve(parts, scenarios, args.runners)
    groups = []
    for first, second in zip(lanes[::2], lanes[1::2]):
        groups.append(dict(id=first[0], companion=second[0],
                           followup=first[1] if len(first) == 2 else "",
                           companionFollowup=second[1] if len(second) == 2 else ""))
    print(f"{args.runners} runners, {len(parts)} partitions, longest modeled lane "
          f"{lane_seconds(lanes[0], scenarios)}s", file=sys.stderr)
    print(json.dumps(groups, indent=2))


if __name__ == "__main__":
    main()
