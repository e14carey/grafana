#!/usr/bin/env python3
"""Load simulated SNMP and LLDP data for a 10-switch network into VictoriaMetrics.

Each run replaces the previous simulated data (job="snmp-sim") with one sample
per minute, ending at the current minute. Uses only the standard library.
"""

import argparse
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
CABLES_PER_LINK = 2
SPEED_MBPS = 100_000
MIN_GBPS, MAX_GBPS, MAX_STEP_GBPS = 10.0, 40.0, 6.0
INTERVAL = 60

# (upstream, downstream). Order matters: ports are assigned from 1 upwards.
LINKS = [("sf-core1", f"sf-leaf{n}") for n in (1, 2, 3)] + [
    (f"sf-leaf{n}", f"sf-tor{n}{m}") for n in (1, 2, 3) for m in (1, 2)
]
SWITCHES = list(dict.fromkeys(name for link in LINKS for name in link))


def role(switch):
    return switch.removeprefix("sf-").rstrip("0123456789")


def port_name(port):
    return f"Ethernet{port}"


def build_neighbors():
    """Return {(switch, port): (neighbor, neighbor_port)} for both cable ends."""
    next_port = dict.fromkeys(SWITCHES, 1)
    neighbors = {}
    for a, b in LINKS:
        for _ in range(CABLES_PER_LINK):
            end_a, end_b = (a, next_port[a]), (b, next_port[b])
            neighbors[end_a], neighbors[end_b] = end_b, end_a
            next_port[a] += 1
            next_port[b] += 1
    return neighbors


def octet_counter(rng, minutes):
    """Return minutes + 1 counter values whose rate wanders between the limits."""
    gbps = rng.uniform(MIN_GBPS, MAX_GBPS)
    value = rng.randrange(10**12, 10**14)
    values = [value]
    for _ in range(minutes):
        value += int(gbps * 1e9 / 8 * INTERVAL)
        values.append(value)
        step = rng.uniform(-MAX_STEP_GBPS, MAX_STEP_GBPS)
        gbps = min(MAX_GBPS, max(MIN_GBPS, gbps + step))
    return values


def series(name, labels, values, timestamps):
    text = ",".join(f'{k}="{v}"' for k, v in labels.items())
    return [f"{name}{{{text}}} {v} {ts}" for v, ts in zip(values, timestamps)]


def build_samples(minutes, end, rng):
    count = minutes + 1
    timestamps = [(end - (minutes - i) * INTERVAL) * 1000 for i in range(count)]
    neighbors = build_neighbors()
    # One counter per cable direction, keyed by the sending port. The receiving
    # port reports the same traffic as inbound.
    sent = {end_: octet_counter(rng, minutes) for end_ in neighbors}
    lines = []

    def add(name, labels, values):
        if isinstance(values, int):
            values = [values] * count
        lines.extend(series(name, labels, values, timestamps))

    for switch in SWITCHES:
        base = {"job": JOB, "instance": switch}
        boot = rng.randrange(30, 300) * 86400
        add("sysUpTime", base, [(boot + i * INTERVAL) * 100 for i in range(count)])
        add(
            "sysInfo",
            base | {"sysName": switch, "sysDescr": DESCR, "model": MODEL, "role": role(switch)},
            1,
        )
        for port in range(1, PORTS + 1):
            remote = neighbors.get((switch, port))
            alias = f"to {remote[0]} {port_name(remote[1])}" if remote else ""
            labels = base | {"ifIndex": port, "ifName": port_name(port), "ifAlias": alias}
            add("ifHighSpeed", labels, SPEED_MBPS)
            add("ifAdminStatus", labels, 1)
            add("ifOperStatus", labels, 1 if remote else 2)
            add("ifHCOutOctets", labels, sent[switch, port] if remote else 0)
            add("ifHCInOctets", labels, sent[remote] if remote else 0)
            if remote:
                add(
                    "lldpRemInfo",
                    base
                    | {
                        "lldpLocPortNum": port,
                        "lldpLocPortId": port_name(port),
                        "lldpRemSysName": remote[0],
                        "lldpRemPortId": port_name(remote[1]),
                        "lldpRemSysDesc": DESCR,
                    },
                    1,
                )
    return lines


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
    parser.add_argument("--seed", type=int, help="make the random values repeatable")
    args = parser.parse_args()
    url = args.url.rstrip("/")

    request(f"{url}/health", method="GET")
    end = int(time.time()) // INTERVAL * INTERVAL
    lines = build_samples(args.minutes, end, random.Random(args.seed))

    selector = urllib.parse.urlencode({"match[]": f'{{job="{JOB}"}}'}).encode()
    request(f"{url}/api/v1/admin/tsdb/delete_series", selector)
    request(f"{url}/api/v1/import/prometheus", ("\n".join(lines) + "\n").encode())
    request(f"{url}/internal/force_flush")
    request(f"{url}/internal/resetRollupResultCache")

    cables = len(build_neighbors()) // 2
    print(f"Loaded {len(lines):,} samples for {len(SWITCHES)} switches and {cables} cables")
    print(f"From {time.ctime(end - args.minutes * INTERVAL)} to {time.ctime(end)}")


if __name__ == "__main__":
    main()
