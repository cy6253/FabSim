# -*- coding: utf-8 -*-
"""Verification run for the current model. Three structures, one set of rules.

Nothing in m6_current.py names a device. Conductivity is decided cell by cell
from doping, from what a nearby conductor does across an insulator, and from
how depleted the cell is. A resistor, a diode and a transistor are the same
code with different geometry -- that is the point of the exercise.

What each case proves:
  1. resistor  the solver is unbiased: equal current either way
  2. diode     a depletion REGION, not a throttled face, is what blocks
  3. MOSFET    a gate opens a channel with no device-specific code
"""
import time
import m6_current as M


def bias(g, groups):
    el = {}
    for cells, volts in groups:
        el.update({i: volts for i in cells})
    return el


def run(g, groups, measure_at):
    V, info = M.solve(g, bias(g, groups))
    cur = M.terminal_current(g, V, measure_at, info["boost"], info["depl"],
                             info["jopen"])
    return cur, info


def case_resistor():
    print("1. resistor: uniformly doped bar, must be ohmic")
    g, a, b = M.make_resistor()
    out = {}
    for v in (-2.0, -1.0, 1.0, 2.0):
        cur, info = run(g, [(a, v), (b, 0.0)], a)
        out[v] = cur
        print(f"   V={v:+5.1f}  I={cur:+12.6f}   conv={info['converged']}")
    r = abs(out[2.0] / out[-2.0])
    print(f"   |I(+2)/I(-2)| = {r:.4f}   (1.0 = perfectly ohmic)")
    return abs(r - 1.0) < 0.01


def case_diode():
    print("\n2. pn diode: forward must beat reverse by orders of magnitude")
    g, anode, cathode = M.make_diode()
    out, conv = {}, True
    for v in (-2.0, -1.0, -0.5, 0.5, 0.8, 1.0, 1.5, 2.0):
        cur, info = run(g, [(anode, v), (cathode, 0.0)], anode)
        out[v] = cur
        conv = conv and info["converged"]
        print(f"   V={v:+5.1f}  I={cur:+12.6f}   conv={info['converged']}"
              f"  depletion w={info['w']:.2f}")
    ratio = abs(out[2.0]) / max(abs(out[-2.0]), 1e-30)
    fwd = [out[v] for v in (0.5, 0.8, 1.0, 1.5, 2.0)]
    mono = all(a < b for a, b in zip(fwd, fwd[1:]))
    print(f"   rectification |I(+2)/I(-2)| = {ratio:,.0f}")
    print(f"   forward monotonic: {mono}   all converged: {conv}")
    return ratio > 1000 and mono


def case_mosfet():
    print("\n3. MOSFET: the gate must open a channel, nothing named")
    g, src, drn, gate = M.make_mosfet()
    ids, conv = {}, True
    for vg in (0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0):
        cur, info = run(g, [(src, 0.0), (drn, 1.0), (gate, vg)], drn)
        ids[vg] = abs(cur)
        conv = conv and info["converged"]
        inv = sum(1 for i in range(g.n) if info["boost"][i] > 0.1)
        print(f"   Vg={vg:4.1f}  Id={cur:+12.6f}   conv={info['converged']}"
              f"  inverted cells={inv}")
    keys = sorted(ids)
    mono = all(ids[a] <= ids[b] * 1.001 for a, b in zip(keys, keys[1:]))
    ratio = ids[3.0] / max(ids[0.0], 1e-30)
    print(f"   on/off = {ratio:,.0f}   monotonic in Vg: {mono}"
          f"   all converged: {conv}")
    return ratio > 100 and mono


if __name__ == "__main__":
    t0 = time.time()
    ok = [case_resistor(), case_diode(), case_mosfet()]
    print(f"\n{sum(ok)}/3 passed   [{time.time()-t0:.0f}s]")
