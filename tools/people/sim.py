"""Смята платовете за избраните хора: sim.py f1 f2 ... (резултатът остава в $PPL_WORK/sim)."""
import sys, time
import bpy
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from cast import CAST, poses_of
from character import Char

for c in sys.argv[1:] or CAST:
    t = time.time(); ch = Char(c)
    for p in poses_of(c):
        o = ch.sim(p); print(c, p, o['P']['warn'], round(time.time() - t, 1), flush=True)
