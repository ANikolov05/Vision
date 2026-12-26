"""Всичко наред: дрехи върху телата, изпичане, текстури, далечни фигури, двоични файлове. PPL_WORK = папка за междинното (~150 MB), MH_DATA = данните на MakeHuman."""
import os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, here)
from cast import CAST


def run(f, *a): print(f, *a, flush=True); subprocess.run([sys.executable, f'{here}/{f}', *a], check=True)


if __name__ == '__main__':
    with ThreadPoolExecutor(int(os.environ.get('JOBS', 4))) as ex:
        list(ex.map(lambda c: run('sim.py', c), CAST)); list(ex.map(lambda c: run('bake.py', c), CAST)); list(ex.map(lambda c: run('cards.py', c), CAST))
    for f in ('atlas.py', 'impostor.py', 'pack.py', 'portrait.py'): run(f)
