#!/usr/bin/env python3
"""Load simulated SNMP and LLDP data for 30 switches and 30 servers into VictoriaMetrics.

Each run replaces the previous simulated data (job="snmp-sim") with one sample
per minute, ending at the current minute by default. Uses only the standard library.
"""

import argparse
import itertools
import json
import random
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

JOB = "snmp-sim"
MODEL = "DCS-7050SDX4-48D8"
DESCR = f"Arista Networks {MODEL} (simulated)"
PORTS = 48
SERVERS = 30
SERVER_MODEL = "C2650"
SERVER_DESCR = f"Dell {SERVER_MODEL} (simulated)"
# Servers use the last ports of a switch, starting from this one.
FIRST_SERVER_PORT = 46
CORES = 3
LEAVES_PER_CORE = 3
TORS_PER_LEAF = 2
CABLES_PER_LEAF_LINK = 2
CABLES_PER_TOR_LINK = 1
CABLES_PER_CORE_LINK = 4
SPEED_MBPS = 100_000
TOR_SPEED_MBPS = 10_000  # also for servers
# For a 100G cable. Slower cables carry proportionally less.
MIN_GBPS, MAX_GBPS, MAX_STEP_GBPS = 10.0, 40.0, 6.0
INTERVAL = 60
# Keeps memory use low when loading a long history.
SERIES_PER_REQUEST = 200
# Errors and discards only happen in a few short periods.
PROBLEM_WINDOW = 24 * 60
PROBLEM_PERIODS = 5
PERIOD_MINUTES = (5, 15)
CABLES_PER_PERIOD = (1, 5)
# Every affected cable has the first one, and sometimes others.
PROBLEM_COUNTERS = ["ifInErrors", "ifOutErrors", "ifInDiscards", "ifOutDiscards"]
MIN_PROBLEMS_PER_SECOND, MAX_PROBLEMS_PER_SECOND = 5, 1213


def build_links():
    """Return (upstream, downstream, cables). Leaves are numbered across all cores."""
    links = []
    for core in range(1, CORES + 1):
        first = (core - 1) * LEAVES_PER_CORE + 1
        leaves = range(first, first + LEAVES_PER_CORE)
        links += [(f"sf-core{core}", f"sf-leaf{n}", CABLES_PER_LEAF_LINK) for n in leaves]
        links += [
            (f"sf-leaf{n}", f"sf-tor{n}{m}", CABLES_PER_TOR_LINK)
            for n in leaves
            for m in range(1, TORS_PER_LEAF + 1)
        ]
    # Every core connects to every other core.
    links += [
        (f"sf-core{a}", f"sf-core{b}", CABLES_PER_CORE_LINK)
        for a in range(1, CORES + 1)
        for b in range(a + 1, CORES + 1)
    ]
    return links


# Order matters: ports are assigned from 1 upwards.
LINKS = build_links()
SWITCHES = list(dict.fromkeys(name for link in LINKS for name in link[:2]))


def role(device):
    return device.removeprefix("sf-").rstrip("0123456789")


def build_server_links():
    """Return (switch, server). Servers go around the ToR and leaf switches in turn."""
    switches = [s for r in ("tor", "leaf") for s in SWITCHES if role(s) == r]
    return [(switches[i % len(switches)], f"sf-server{i + 1:02}") for i in range(SERVERS)]


SERVER_LINKS = build_server_links()
DEVICES = SWITCHES + [server for _, server in SERVER_LINKS]


def is_server(device):
    return role(device) == "server"


def model(device):
    return SERVER_MODEL if is_server(device) else MODEL


def descr(device):
    return SERVER_DESCR if is_server(device) else DESCR


def port_name(device, port):
    return f"eth{port - 1}" if is_server(device) else f"Ethernet{port}"


def build_neighbors():
    """Return {(device, port): (neighbor, neighbor_port)} for both cable ends."""
    next_port = dict.fromkeys(SWITCHES, 1)
    neighbors = {}
    for a, b, cables in LINKS:
        for _ in range(cables):
            end_a, end_b = (a, next_port[a]), (b, next_port[b])
            neighbors[end_a], neighbors[end_b] = end_b, end_a
            next_port[a] += 1
            next_port[b] += 1
    next_port = dict.fromkeys(SWITCHES, FIRST_SERVER_PORT)
    for switch, server in SERVER_LINKS:
        end_a, end_b = (switch, next_port[switch]), (server, 1)
        neighbors[end_a], neighbors[end_b] = end_b, end_a
        next_port[switch] += 1
    return neighbors


def cable_speed(device, remote):
    """Return the Mb/s of a port. Cables to a ToR switch or a server are slower."""
    is_slow = remote and {"tor", "server"} & {role(device), role(remote[0])}
    return TOR_SPEED_MBPS if is_slow else SPEED_MBPS


def octet_counter(rng, minutes, speed_mbps):
    """Return minutes + 1 counter values whose rate wanders between the limits."""
    gbps = rng.uniform(MIN_GBPS, MAX_GBPS)
    value = rng.randrange(10**12, 10**14)
    values = [value]
    for _ in range(minutes):
        value += int(gbps * speed_mbps / SPEED_MBPS * 1e9 / 8 * INTERVAL)
        values.append(value)
        step = rng.uniform(-MAX_STEP_GBPS, MAX_STEP_GBPS)
        gbps = min(MAX_GBPS, max(MIN_GBPS, gbps + step))
    return values


def problem_rates(rng, length):
    """Return a rate per second for each minute, which wanders between the limits."""
    low, high = MIN_PROBLEMS_PER_SECOND, MAX_PROBLEMS_PER_SECOND
    # Small and large rates are equally likely to start with.
    rate = low * (high / low) ** rng.random()
    rates = []
    for _ in range(length):
        rates.append(rate)
        rate = min(high, max(low, rate * rng.uniform(0.6, 1.6)))
    return rates


def build_problems(rng, minutes, neighbors):
    """Return {(counter, device, port): {minute: increase}} for a few short periods.

    The periods are spread at random over the last day, or over all of a shorter
    history, and never overlap.
    """
    # Problems are counted at one end. For a server cable that is the switch.
    cables = [e for e, remote in neighbors.items() if is_server(remote[0])]
    cables += [
        e
        for e, remote in neighbors.items()
        if e < remote and not is_server(e[0]) and not is_server(remote[0])
    ]
    window = min(minutes, PROBLEM_WINDOW)
    slot = window // PROBLEM_PERIODS
    problems = {}
    for i in range(PROBLEM_PERIODS):
        length = min(rng.randint(*PERIOD_MINUTES), slot - 1)
        if length < 1:
            break
        # A minute without problems is left at the end of each slot.
        start = minutes - window + i * slot + rng.randint(1, slot - length)
        for device, port in rng.sample(cables, rng.randint(*CABLES_PER_PERIOD)):
            others = [name for name in PROBLEM_COUNTERS[1:] if rng.random() < 0.25]
            for name in PROBLEM_COUNTERS[:1] + others:
                increases = problems.setdefault((name, device, port), {})
                for offset, rate in enumerate(problem_rates(rng, length)):
                    increases[start + offset] = round(rate * INTERVAL)
    return problems


def problem_counter(minutes, increases):
    """Return minutes + 1 values that start at 0 and grow by the given increases."""
    return list(itertools.accumulate(increases.get(i, 0) for i in range(minutes + 1)))


def series(name, labels, values, timestamps):
    """Return one line in the JSON line format of VictoriaMetrics."""
    metric = {"__name__": name} | {k: str(v) for k, v in labels.items()}
    return json.dumps({"metric": metric, "values": values, "timestamps": timestamps})


def build_series(minutes, end, rng):
    """Yield one line per series, each with minutes + 1 samples."""
    count = minutes + 1
    timestamps = [(end - (minutes - i) * INTERVAL) * 1000 for i in range(count)]
    neighbors = build_neighbors()
    # One counter per cable direction, keyed by the sending port. The receiving
    # port reports the same traffic as inbound.
    sent = {
        (device, port): octet_counter(rng, minutes, cable_speed(device, remote))
        for (device, port), remote in neighbors.items()
    }
    boots = {device: rng.randrange(30, 300) * 86400 for device in DEVICES}
    # Drawn last, so that a seed keeps giving the same traffic and uptime.
    problems = build_problems(rng, minutes, neighbors)

    def add(name, labels, values):
        if isinstance(values, int):
            values = [values] * count
        return series(name, labels, values, timestamps)

    for device in DEVICES:
        base = {"job": JOB, "instance": device}
        yield add("sysUpTime", base, [(boots[device] + i * INTERVAL) * 100 for i in range(count)])
        yield add(
            "sysInfo",
            base
            | {
                "sysName": device,
                "sysDescr": descr(device),
                "model": model(device),
                "role": role(device),
            },
            1,
        )
        for port in range(1, (1 if is_server(device) else PORTS) + 1):
            remote = neighbors.get((device, port))
            alias = f"to {remote[0]} {port_name(*remote)}" if remote else ""
            labels = base | {"ifIndex": port, "ifName": port_name(device, port), "ifAlias": alias}
            yield add("ifHighSpeed", labels, cable_speed(device, remote))
            yield add("ifAdminStatus", labels, 1)
            yield add("ifOperStatus", labels, 1 if remote else 2)
            yield add("ifHCOutOctets", labels, sent[device, port] if remote else 0)
            yield add("ifHCInOctets", labels, sent[remote] if remote else 0)
            for name in PROBLEM_COUNTERS:
                increases = problems.get((name, device, port), {})
                yield add(name, labels, problem_counter(minutes, increases))
            if remote:
                yield add(
                    "lldpRemInfo",
                    base
                    | {
                        "lldpLocPortNum": port,
                        "lldpLocPortId": port_name(device, port),
                        "lldpRemSysName": remote[0],
                        "lldpRemPortId": port_name(*remote),
                        "lldpRemSysDesc": descr(remote[0]),
                    },
                    1,
                )


def request(url, data=None, method="POST"):
    try:
        req = urllib.request.Request(url, data=data, method=method)
        with urllib.request.urlopen(req, timeout=30) as response:
            return response.read().decode()
    except urllib.error.HTTPError as err:
        sys.exit(f"error: {url} returned {err.code}: {err.read().decode()[:300]}")
    except OSError as err:
        sys.exit(f"error: cannot reach {url}: {err}")


def positive_int(text):
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", default="http://localhost:8428", help="VictoriaMetrics URL")
    parser.add_argument("--minutes", type=positive_int, default=60, help="history to load")
    parser.add_argument(
        "--future-minutes", type=positive_int, default=0, help="also load data ahead of now"
    )
    parser.add_argument(
        "--skip-delete", action="store_true", help="keep earlier data, for an empty database"
    )
    parser.add_argument("--seed", type=int, help="make the random values repeatable")
    args = parser.parse_args()
    url = args.url.rstrip("/")

    request(f"{url}/health", method="GET")
    minutes = args.minutes + args.future_minutes
    end = (int(time.time()) // INTERVAL + args.future_minutes) * INTERVAL
    lines = build_series(minutes, end, random.Random(args.seed))

    if not args.skip_delete:
        selector = urllib.parse.urlencode({"match[]": f'{{job="{JOB}"}}'}).encode()
        request(f"{url}/api/v1/admin/tsdb/delete_series", selector)
    count = 0
    while batch := list(itertools.islice(lines, SERIES_PER_REQUEST)):
        request(f"{url}/api/v1/import", ("\n".join(batch) + "\n").encode())
        count += len(batch)
    request(f"{url}/internal/force_flush")
    request(f"{url}/internal/resetRollupResultCache")

    cables = len(build_neighbors()) // 2
    print(f"Loaded {count * (minutes + 1):,} samples")
    print(f"{len(SWITCHES)} switches, {len(SERVER_LINKS)} servers and {cables} cables")
    print(f"From {time.ctime(end - minutes * INTERVAL)} to {time.ctime(end)}")


if __name__ == "__main__":
    main()
