"""Певицата за екраните до сцената: снима я webgl.mjs на черно и на бяло, разликата дава прозрачността."""
import os, subprocess, tempfile
import numpy as np
from PIL import Image

ROOT = os.path.abspath(f'{os.path.dirname(os.path.abspath(__file__))}/../..')
W, H = 800, 640

if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as out:
        q = f's=portrait&light=film&yaw=44&w={2 * W}&h={2 * H}&bg='
        subprocess.run(['node', '--no-warnings', f'{ROOT}/tools/people/webgl.mjs', out, f'black=>{q}0', f'white=>{q}16777215'], check=True, cwd=ROOT)
        b, w = (np.asarray(Image.open(f'{out}/{n}.png').convert('RGB'), float) / 255 for n in ('black', 'white'))
    a = np.clip(1 - (w - b).mean(-1), 0, 1); c = b
    small = lambda x: x.reshape(H, 2, W, 2, -1).mean((1, 3))
    a, c = small(a[..., None]), small(c)
    c = np.clip(c / np.maximum(a, .02), 0, 1)
    im = np.concatenate([c, a], -1)
    f = f'{ROOT}/src/engine/people/people-singer.webp'
    Image.fromarray((im * 255 + .5).astype(np.uint8), 'RGBA').save(f, quality=58, method=6, alpha_quality=60)
    print(f, os.path.getsize(f), im.shape)
