# -*- coding: utf-8 -*-
"""Current flow, 2D prototype.

Three questions, in order of how likely they are to kill the idea:

  1. does the iteration converge at all?  sigma depends on V and V depends on
     sigma, and the junction rule makes that dependence a step function. This
     is exactly the convergence problem that got drift-diffusion ruled out of
     scope, so if it bites here too the whole approach is in trouble.
  2. does a pn junction rectify?  forward current must beat reverse by a lot.
  3. does a gate open a channel?  and does it do so without any code knowing
     the word "MOSFET".

Nothing here names a device. Conductivity is decided face by face from the two
neighbouring cells, and a diode, a resistor and a transistor all come out of
the same table.
"""
import math

# ---------------------------------------------------------------- materials
VAC, SI, OX, MET = 0, 1, 2, 3
NAME = {VAC: "vacuum", SI: "Si", OX: "SiO2", MET: "metal"}

SIG_METAL = 1e4          # a metal is just very conductive
SIG_INTRINSIC = 1e-4     # undoped silicon: poor, but not an insulator
SIG_PER_DOPING = 1.0     # sigma from |net doping|, arbitrary units

# behaviour knobs, not physical constants
JUNCTION_OFF = 1e-6      # depleted silicon, relative to its doped conductivity
V_BUILTIN = 0.7          # where the exponential crosses over
V_THERMAL = 0.09         # how sharply it turns on -- the diode's ideality
DEPL_W0 = 3.0            # depletion half-width at zero bias, in cells
DEPL_VREF = 1.0          # volts that widen it by another sqrt step
V_THRESHOLD = 1.0        # gate voltage that inverts the surface
INV_SIGMA = 3.0          # conductivity of a fully inverted surface cell
INV_SPAN = 1.0           # volts of overdrive to reach full inversion


class Grid:
    def __init__(self, nx, nz):
        self.nx, self.nz = nx, nz
        self.n = nx * nz
        self.mat = [VAC] * self.n
        self.net = [0.0] * self.n      # net doping: + donor (n), - acceptor (p)
        self.gate_v = [None] * self.n  # electrode voltage if this cell is one

    def at(self, x, z):
        return z * self.nx + x

    def xz(self, i):
        return i % self.nx, i // self.nx

    def fill(self, x0, x1, z0, z1, m, net=None):
        for z in range(z0, z1):
            for x in range(x0, x1):
                i = self.at(x, z)
                self.mat[i] = m
                if net is not None:
                    self.net[i] = net


# ---------------------------------------------------------------- sigma rules
def find_junctions(g):
    """Cells sitting on a p/n boundary. Geometry, so found once."""
    seeds = []
    for i in range(g.n):
        if g.mat[i] != SI or g.net[i] == 0:
            continue
        for j in neighbours(g, i):
            if g.mat[j] == SI and g.net[i] * g.net[j] < 0:
                seeds.append(i)
                break
    return seeds


def junction_distance(g, seeds):
    """Distance to the nearest p/n boundary, measured through silicon."""
    BIG = 1e9
    d = [BIG] * g.n
    q = list(seeds)
    for i in q:
        d[i] = 0
    h = 0
    while h < len(q):
        c = q[h]
        h += 1
        for j in neighbours(g, c):
            if g.mat[j] == SI and d[j] > d[c] + 1:
                d[j] = d[c] + 1
                q.append(j)
    return d


def junction_bias_field(g, V, seeds, jdist):
    """Forward bias felt by EACH junction, spread to the cells around it.

    A single global number cannot describe a MOSFET: its source and drain
    junctions sit at different potentials, and lumping them together kept both
    shut no matter what the gate did. Each boundary cell measures its own bias
    and the value is carried outward with the same BFS that measured distance,
    so every cell knows which junction it belongs to.
    """
    BIG = 1e9
    bias = [0.0] * g.n
    seen = [False] * g.n
    q = []
    for i in seeds:
        tot = cnt = 0.0
        for j in neighbours(g, i):
            if g.mat[j] != SI or g.net[i] * g.net[j] >= 0:
                continue
            pp, nn = (i, j) if g.net[i] < 0 else (j, i)
            tot += V[pp] - V[nn]
            cnt += 1
        if cnt:
            bias[i] = tot / cnt
            seen[i] = True
            q.append(i)
    h = 0
    while h < len(q):
        c = q[h]
        h += 1
        for j in neighbours(g, c):
            if g.mat[j] == SI and not seen[j] and jdist[j] > jdist[c]:
                bias[j] = bias[c]
                seen[j] = True
                q.append(j)
    return bias


def depletion_mask(g, jdist, bias, dref=None):
    """How depleted each cell is: 0 neutral .. 1 fully depleted.

    THIS is what makes a diode rectify. Choking a single face does almost
    nothing, because that face is one resistor in a chain of forty -- the first
    prototype scored a rectification ratio of 3 for exactly that reason. A real
    junction blocks because a REGION empties of carriers and takes the whole
    applied voltage, and that region widens under reverse bias.

    The width follows sqrt(V_bi - V), and the residual conductivity of the
    depleted cells rises exponentially with forward bias rather than switching
    on at a threshold. The switch version had no fixed point: opening the
    junction removed the voltage across it, which shut it again.
    """
    mask = [0.0] * g.n
    wmax = 0.0
    for i in range(g.n):
        if g.mat[i] != SI:
            continue
        b = min(bias[i], V_BUILTIN)
        w = DEPL_W0 * math.sqrt(max(0.0, (V_BUILTIN - b) / DEPL_VREF))
        # A depletion region eats mostly into the LIGHTLY doped side -- w goes
        # as 1/sqrt(N). Giving every junction the same width regardless of
        # doping meant a lightly doped body was not protected at all, and
        # source-to-drain current just went around through the bulk.
        nd = abs(g.net[i])
        if nd > 1e-9 and dref:
            w *= math.sqrt(dref / nd)
        if w > wmax:
            wmax = w
        d = jdist[i]
        if w > 1e-6 and d < w:
            mask[i] = 1.0 - (d / w) ** 2       # soft edge: no cliff for the solver
    return mask, wmax


def junction_open(bias):
    """Residual conductance of a depleted cell, 0..1. Exponential in bias, so
    forward current keeps growing while the drop stays near V_BUILTIN."""
    return min(1.0, math.exp((bias - V_BUILTIN) / V_THERMAL))


def cell_sigma(g, i, boost, depl, jopen):
    """Bulk conductivity of one cell. Knows nothing about devices.

    Three terms, none of which names a device: doping, whatever the gate adds,
    and how much the depletion region has taken away. An inverted surface is
    not depleted even if it sits inside one -- that is precisely what a channel
    is, and it is why the source/drain junctions stop blocking once the gate
    turns on.
    """
    m = g.mat[i]
    if m == MET:
        return SIG_METAL
    if m == SI:
        s = SIG_INTRINSIC + SIG_PER_DOPING * abs(g.net[i])
        d = depl[i] * (1.0 - jopen[i])
        if boost[i] > 0:
            d *= max(0.0, 1.0 - boost[i] / INV_SIGMA)
        return (s + boost[i]) * (1.0 - d * (1.0 - JUNCTION_OFF))
    return 0.0


def face_sigma(g, i, j, boost, depl, jopen):
    """Harmonic mean of the two cells, as in the anneal. There is no junction
    special case here any more -- the junction lives in the depletion field."""
    si, sj = cell_sigma(g, i, boost, depl, jopen), cell_sigma(g, j, boost, depl, jopen)
    if si <= 0 or sj <= 0:
        return 0.0
    return 2 * si * sj / (si + sj)


def surface_boost(g, V):
    """A semiconductor cell facing a conductor across an insulator has its
    surface conductivity modulated by that conductor's potential.

    This is the whole of the gate -- one local rule, and the word MOSFET appears
    nowhere. A MOS capacitor, a transistor and an accidental overlap all go
    through it. Returns ADDED conductivity so an inverted p-surface conducts
    like n-type rather than merely scaling its own tiny p-type value.
    """
    boost = [0.0] * g.n
    for i in range(g.n):
        if g.mat[i] != SI:
            continue
        best = 0.0
        for j in insulator_neighbours(g, i):
            drive = V[j] - V[i]
            over = (drive - V_THRESHOLD) if g.net[i] < 0 else (-drive - V_THRESHOLD)
            if over > best:
                best = over
        if best > 0:
            boost[i] = INV_SIGMA * min(1.0, best / INV_SPAN)

    # An inverted surface has to REACH the neighbouring n+ regions or it is a
    # channel connected to nothing. The cells right at the junction are already
    # n-type, so the inversion rule above skips them, and the channel stopped one
    # cell short at each end. Carry the boost along the surface into any
    # same-polarity neighbour that the gate also covers.
    for _ in range(2):
        for i in range(g.n):
            if g.mat[i] != SI or boost[i] > 0:
                continue
            if not insulator_neighbours(g, i):
                continue
            for j in neighbours(g, i):
                if g.mat[j] == SI and boost[j] > 0:
                    boost[i] = boost[j]
                    break
    return boost


def insulator_neighbours(g, i, max_ox=3):
    """Conductors reachable from i by stepping through insulator only."""
    out = []
    x, z = g.xz(i)
    for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        steps = 0
        cx, cz = x + dx, z + dz
        while 0 <= cx < g.nx and 0 <= cz < g.nz and steps <= max_ox:
            j = g.at(cx, cz)
            if g.mat[j] == OX:
                steps += 1
                cx += dx; cz += dz
                continue
            if steps > 0 and g.mat[j] in (MET, SI):
                out.append(j)
            break
    return out


# ---------------------------------------------------------------- solver
def solve(g, electrodes, iters=40, sweeps=300, tol=1e-6, damping=0.3,
          drift_tol=1e-3):
    """Outer loop updates sigma from V; inner loop relaxes V at frozen sigma.

    Two things the first version got wrong. It computed a damped sigma and then
    overwrote it with a fresh undamped one at the top of the next pass, so the
    damping did nothing. And it treated the junction as a switch, which has no
    fixed point -- the solve oscillated between open and shut forever.
    """
    V = [0.0] * g.n
    fixed = [False] * g.n
    for i, volts in electrodes.items():
        V[i] = volts
        fixed[i] = True
    lo, hi = min(electrodes.values()), max(electrodes.values())
    for i in range(g.n):
        if not fixed[i] and g.mat[i] != VAC:
            V[i] = (lo + hi) / 2

    seeds = find_junctions(g)
    jdist = junction_distance(g, seeds) if seeds else [1e9] * g.n
    dref = max((abs(g.net[i]) for i in range(g.n) if g.mat[i] == SI), default=1.0)

    def fields(Vin):
        b = surface_boost(g, Vin)
        bias = junction_bias_field(g, Vin, seeds, jdist) if seeds else [0.0] * g.n
        d, w = depletion_mask(g, jdist, bias, dref)
        o = [junction_open(bias[i]) for i in range(g.n)]
        return b, d, o, w

    boost, depl, jopen, w = fields(V)
    history = []

    for outer in range(iters):
        for _ in range(sweeps):
            worst = 0.0
            for i in range(g.n):
                if fixed[i] or g.mat[i] == VAC:
                    continue
                num = den = 0.0
                for j in neighbours(g, i):
                    sf = face_sigma(g, i, j, boost, depl, jopen)
                    if sf > 0:
                        num += sf * V[j]
                        den += sf
                if den <= 0:
                    continue
                nv = num / den
                dv = abs(nv - V[i])
                if dv > worst:
                    worst = dv
                V[i] = nv
            if worst < tol:
                break

        nb, nd, no, w = fields(V)
        drift = 0.0
        for i in range(g.n):
            drift = max(drift, abs(nb[i] - boost[i]), abs(nd[i] - depl[i]),
                        abs(no[i] - jopen[i]))
        history.append(drift)
        # Judge on the field that feeds the answer, not on machine epsilon.
        # A 1e-6 threshold was never reached and reported converged=False on
        # solves whose current had already settled to four decimals -- the
        # damped update decays geometrically, so it approaches without arriving.
        if drift < drift_tol:
            return V, {"converged": True, "outer": outer + 1, "w": w,
                       "boost": boost, "depl": depl, "jopen": jopen,
                       "history": history}
        for i in range(g.n):                    # damped, and actually kept
            boost[i] += damping * (nb[i] - boost[i])
            depl[i] += damping * (nd[i] - depl[i])
            jopen[i] += damping * (no[i] - jopen[i])
    return V, {"converged": False, "outer": iters, "w": w,
               "boost": boost, "depl": depl, "jopen": jopen, "history": history}


def neighbours(g, i):
    x, z = g.xz(i)
    out = []
    if x > 0: out.append(i - 1)
    if x < g.nx - 1: out.append(i + 1)
    if z > 0: out.append(i - g.nx)
    if z < g.nz - 1: out.append(i + g.nx)
    return out


def terminal_current(g, V, electrode_cells, boost=None, depl=None, jopen=None):
    """Total current leaving one electrode: sum of sigma*(V_e - V_j) over its
    faces to the rest of the structure. Reuses the solver fields so the current
    is measured with the same sigma the solve converged on."""
    if boost is None or depl is None or jopen is None:
        sd = find_junctions(g)
        jd = junction_distance(g, sd) if sd else [1e9] * g.n
        boost = surface_boost(g, V)
        bias = junction_bias_field(g, V, sd, jd) if sd else [0.0] * g.n
        dr = max((abs(g.net[i]) for i in range(g.n) if g.mat[i] == SI), default=1.0)
        depl, _ = depletion_mask(g, jd, bias, dr)
        jopen = [junction_open(bias[i]) for i in range(g.n)]
    tot = 0.0
    es = set(electrode_cells)
    for i in electrode_cells:
        for j in neighbours(g, i):
            if j in es:
                continue
            sf = face_sigma(g, i, j, boost, depl, jopen)
            tot += sf * (V[i] - V[j])
    return tot


# ---------------------------------------------------------------- structures
def make_diode(nx=40, nz=14):
    """p region | n region, metal contact at each end."""
    g = Grid(nx, nz)
    g.fill(0, nx, 2, 10, SI, net=0.0)
    g.fill(0, nx // 2, 2, 10, SI, net=-1.0)      # p
    g.fill(nx // 2, nx, 2, 10, SI, net=+1.0)     # n
    g.fill(0, 3, 2, 10, MET)                     # anode
    g.fill(nx - 3, nx, 2, 10, MET)               # cathode
    anode = [g.at(x, z) for z in range(2, 10) for x in range(0, 3)]
    cathode = [g.at(x, z) for z in range(2, 10) for x in range(nx - 3, nx)]
    return g, anode, cathode


def make_resistor(nx=40, nz=14):
    """Uniformly doped bar -- the control. Must be ohmic in both directions."""
    g = Grid(nx, nz)
    g.fill(0, nx, 2, 10, SI, net=+1.0)
    g.fill(0, 3, 2, 10, MET)
    g.fill(nx - 3, nx, 2, 10, MET)
    a = [g.at(x, z) for z in range(2, 10) for x in range(0, 3)]
    b = [g.at(x, z) for z in range(2, 10) for x in range(nx - 3, nx)]
    return g, a, b


def make_mosfet(nx=44, nz=18):
    """p body, shallow n+ source and drain, gate oxide directly on the silicon.

    The geometry matters as much as the model. An earlier version floated the
    oxide two cells above the surface and made the source/drain DEEPER than the
    channel, which left a bulk path from source to drain that the gate could not
    touch -- inverting the surface then changed nothing. Source and drain must
    reach the surface, and the body must be deep enough that the surface is the
    only short route between them.

    Nothing here is labelled a transistor. It is silicon, doping, oxide, metal.
    """
    g = Grid(nx, nz)
    top = 10                                   # silicon occupies z = 2 .. 9
    g.fill(0, nx, 2, top, SI, net=-0.02)        # p body: lightly doped
    g.fill(4, 17, top - 2, top, SI, net=+3.0)   # n+ source, shallow
    g.fill(27, 40, top - 2, top, SI, net=+3.0)  # n+ drain, shallow
    # The gate overlaps both junctions by a cell -- after the anneal a real
    # self-aligned gate does too, and without the overlap the inverted channel
    # stops short of the source and drain and never connects them.
    g.fill(15, 29, top, top + 1, OX)            # gate oxide, on the surface
    g.fill(15, 29, top + 1, top + 4, MET)       # gate
    g.fill(4, 10, top, top + 3, MET)            # source contact
    g.fill(34, 40, top, top + 3, MET)           # drain contact
    src = [g.at(x, z) for z in range(top, top + 3) for x in range(4, 10)]
    drn = [g.at(x, z) for z in range(top, top + 3) for x in range(34, 40)]
    gate = [g.at(x, z) for z in range(top + 1, top + 4) for x in range(15, 29)]
    return g, src, drn, gate


def electrodes_of(cells, volts):
    return {i: volts for i in cells}


# ---------------------------------------------------------------- checks
def run_bias(g, terminals, current_at):
    el = {}
    for cells, volts in terminals:
        el.update(electrodes_of(cells, volts))
    V, info = solve(g, el)
    return terminal_current(g, V, current_at, info["boost"], info["depl"],
                            info["jopen"]), info


def main():
    print("1. resistor (control): must be ohmic, no rectification")
    g, a, b = make_resistor()
    rows = []
    for v in (-2.0, -1.0, -0.5, 0.5, 1.0, 2.0):
        i_, info = run_bias(g, [(a, v), (b, 0.0)], a)
        rows.append((v, i_, info["converged"], info["outer"]))
    for v, i_, c, o in rows:
        print(f"   V={v:+.1f}  I={i_:+11.4f}   수렴={c} ({o}회)")
    fwd = next(i for v, i, _, _ in rows if v == 2.0)
    rev = next(i for v, i, _, _ in rows if v == -2.0)
    print(f"   |I(+2)/I(-2)| = {abs(fwd / rev):.2f}   (1.0 이면 완전 대칭 = 옴)")

    print()
    print("2. pn diode: forward must beat reverse by orders of magnitude")
    g, anode, cathode = make_diode()
    rows = []
    for v in (-2.0, -1.0, -0.5, 0.5, 1.0, 1.5, 2.0):
        i_, info = run_bias(g, [(anode, v), (cathode, 0.0)], anode)
        rows.append((v, i_, info["converged"], info["outer"]))
    for v, i_, c, o in rows:
        print(f"   V={v:+.1f}  I={i_:+11.4f}   수렴={c} ({o}회)")
    f2 = next(i for v, i, _, _ in rows if v == 2.0)
    r2 = next(i for v, i, _, _ in rows if v == -2.0)
    ratio = abs(f2 / r2) if r2 else float("inf")
    print(f"   정류비 |I(+2)/I(-2)| = {ratio:,.0f}")

    print()
    print("3. MOSFET: the gate must open a channel, with nothing named")
    g, src, drn, gate = make_mosfet()
    print(f"   {'Vg':>5}{'Id':>14}{'수렴':>8}{'반복':>6}")
    ids = []
    for vg in (0.0, 0.5, 1.0, 1.5, 2.0, 3.0):
        i_, info = run_bias(g, [(src, 0.0), (drn, 1.0), (gate, vg)], drn)
        ids.append((vg, abs(i_)))
        print(f"   {vg:>5.1f}{i_:>14.5f}{str(info['converged']):>8}{info['outer']:>6}")
    off = ids[0][1]
    on = ids[-1][1]
    print(f"   on/off = {(on / off if off else float('inf')):,.1f}")


if __name__ == "__main__":
    main()
