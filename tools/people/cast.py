"""Хората: форма на тялото и лицето. Дрехи и коса сочат към garments.py и hair.py."""
R = lambda c=0, a=0, n=0: {'caucasian': c, 'african': n, 'asian': a}
U = 'expression/units/caucasian/'
SMILE = lambda k: {U + 'mouth-corner-puller': k, U + 'mouth-elevation': k * .3, U + 'eye-left-opened-up': .25, U + 'eye-right-opened-up': .25}

CAST = {
    # жени
    'f1': dict(sex=.0, age=.52, muscle=.45, weight=.42, height=.55, race=R(1), bust=.55, prop=.75,
               extra={'head/head-oval': .6, 'nose/nose-scale-horiz-decr': .4, 'mouth/mouth-scale-horiz-incr': .25, **SMILE(.6)}),
    'f2': dict(sex=.0, age=.55, muscle=.5, weight=.55, height=.5, race=R(.1, 0, .9), bust=.65, prop=.7,
               extra={'head/head-round': .3, 'mouth/mouth-scale-vert-incr': .2, **SMILE(.8)}),
    'f3': dict(sex=.0, age=.72, muscle=.42, weight=.62, height=.45, race=R(1), bust=.7, prop=.5, firm=.35,
               extra={'head/head-square': .35, 'nose/nose-hump-incr': .4, 'chin/chin-width-incr': .2, **SMILE(.35)}),
    'f4': dict(sex=.0, age=.92, muscle=.35, weight=.5, height=.4, race=R(1), bust=.55, prop=.4, firm=.2,
               extra={'head/head-diamond': .3, 'nose/nose-point-down': .3, **SMILE(.4)}),
    'f5': dict(sex=.0, age=.51, muscle=.45, weight=.38, height=.56, race=R(0, 1), bust=.4, prop=.7,
               extra={'head/head-oval': .4, **SMILE(.7)}),
    'f6': dict(sex=.0, age=.6, muscle=.4, weight=1., height=.55, race=R(.7, 0, .3), bust=.75, prop=.45, firm=.4,
               extra={'head/head-round': .7, 'head/head-fat-incr': .3, **SMILE(.6)}),
    # мъже
    'm1': dict(sex=1., age=.53, muscle=.6, weight=.42, height=.6, race=R(1), prop=.75,
               extra={'head/head-oval': .4, 'chin/chin-prominent-incr': .25, **SMILE(.45)}),
    'm2': dict(sex=1., age=.7, muscle=.5, weight=1., height=.55, race=R(1), prop=.4,
               extra={'stomach/stomach-pregnant-incr': .35, 'head/head-round': .5, 'neck/neck-double-incr': .4, 'nose/nose-scale-horiz-incr': .3, **SMILE(.3)}),
    'm3': dict(sex=1., age=.88, muscle=.42, weight=.55, height=.5, race=R(1), prop=.45,
               extra={'head/head-rectangular': .5, 'nose/nose-hump-incr': .5, 'ears/*-ear-scale-incr': .4, **SMILE(.25)}),
    'm4': dict(sex=1., age=.54, muscle=.72, weight=.5, height=.54, race=R(.05, 0, .95), prop=.8,
               extra={'head/head-square': .4, **SMILE(.7)}),
    'm5': dict(sex=1., age=.55, muscle=.5, weight=.45, height=.53, race=R(0, 1), prop=.65,
               extra={'head/head-oval': .3, 'nose/nose-base-up': .2, **SMILE(.5)}),
    'm6': dict(sex=1., age=.62, muscle=.6, weight=.55, height=.62, race=R(.85, 0, .15), prop=.6,
               extra={'head/head-rectangular': .4, 'chin/chin-jaw-drop-incr': .2, **SMILE(.35)}),
}

# wear: дрехи отвътре навън; look: какво се рисува в текстурата
WEAR = {
    'f1': dict(pants=dict(straight=.35), tops=[dict(k='tee', neck='scoop', sleeve=.24, ease=.008, hang_k=.45, flare=.008, hem=.0)], hair='long', look=dict(top='tee')),
    'f2': dict(pants=dict(straight=.35), tops=[dict(k='hoodie', sleeve=.97, cuff=1, ease=.017, sleeve_ease=.018, hem=.01, bend=.3)], collar='hood', hair='afro', look=dict(top='hoodie')),
    'f3': dict(pants=dict(straight=.75, waist=.12), tuck=1, tops=[dict(k='blouse', neck='v', sleeve=.95, ease=.011, sleeve_ease=.024, hem=.03, hang_k=.55, flare=.012)], hair='bun', look=dict(top='dots', pants='slacks')),
    'f4': dict(skirt=dict(length=.56, flare=.05), tuck=1, tops=[dict(k='tee', region=5, neck='crew', sleeve=.2, ease=.006, hem=.03, hang_k=.4), dict(k='cardigan', neck='open', sleeve=.93, ease=.016, sleeve_ease=.014, hem=-.05, flare=.012, bend=.25, opening=.04)], collar='rib', hair='pixie', glasses=1, shoes='flat', look=dict(top='knit', pants='skirt')),
    'f5': dict(skirt=dict(length=.5, flare=.22, region=2), tops=[dict(k='tee', neck='scoop', sleeve=.2, ease=.006, hem=.075, hang_k=.25, flare=.0)], hair='pony', shoes='flat', look=dict(top='floral', pants='floral')),
    'f6': dict(pants=dict(straight=.3), tops=[dict(k='shirt', neck='collar', sleeve=.93, ease=.014, sleeve_ease=.016, hem=-.05, hang_k=.9, flare=.02)], collar='shirt', hair='bob', look=dict(top='shirt')),
    'm1': dict(pants=dict(straight=.5), tops=[dict(k='tee', sleeve=.33, ease=.011, sleeve_ease=.018)], collar='band', hair='crop', look=dict(top='print')),
    'm2': dict(pants=dict(straight=.8), tops=[dict(k='shirt', neck='collar', sleeve=.42, ease=.013, sleeve_ease=.022, hem=-.05, flare=.012)], collar='shirt', hair=None, beard=1., look=dict(top='plaid', pants='slacks')),
    'm3': dict(pants=dict(straight=.75), tops=[dict(k='tee', region=5, neck='crew', sleeve=.3, ease=.008), dict(k='jacket', neck='collar', sleeve=.95, ease=.02, sleeve_ease=.016, hem=-.03, flare=.012, bend=.4, opening=.035)], collar='jacket', hair='part', glasses=1, look=dict(top='jacket', pants='slacks')),
    'm4': dict(pants=dict(straight=.4), tops=[dict(k='hoodie', sleeve=.97, cuff=1, ease=.018, sleeve_ease=.02, hem=.0, bend=.3)], collar='hood', hair=None, buzz=1., beard=.25, look=dict(top='hoodie')),
    'm5': dict(pants=dict(straight=.45), tops=[dict(k='tee', sleeve=.95, ease=.012, sleeve_ease=.014, hem=.0)], collar='band', hair='messy', look=dict(top='stripes', pants='slacks')),
    'm6': dict(pants=dict(straight=.45), tops=[dict(k='tee', region=5, neck='crew', sleeve=.3, ease=.008), dict(k='jacket', neck='collar', sleeve=.97, cuff=1, ease=.02, sleeve_ease=.018, hem=.02, flare=.01, bend=.4, opening=.05)], collar='jacket', hair='shaggy', cap=1, beard=.55, look=dict(top='bomber')),
}
SEATED = {'f1': ('s-relaxed', 's-cheer'), 'f2': ('s-clap', 's-phone'), 'f3': ('s-lap', 's-clap'), 'f4': ('s-lap', 's-relaxed'), 'f5': ('s-phone', 's-lap'), 'f6': ('s-relaxed', 's-clap'),
          'm1': ('s-forward', 's-cheer'), 'm2': ('s-relaxed', 's-clap'), 'm3': ('s-forward', 's-lap'), 'm4': ('s-cheer', 's-relaxed'), 'm5': ('s-phone', 's-forward'), 'm6': ('s-lap', 's-forward')}
STANDING = {'f1': 't-phone', 'f2': 't-cheer', 'f3': 't-relaxed', 'f4': 't-clap', 'f5': 't-cheer', 'f6': 't-clap', 'm1': 't-cheer', 'm2': 't-relaxed', 'm3': 't-hang', 'm4': 't-phone', 'm5': 't-clap', 'm6': 't-hang'}
BAND = {'f5': 'p-singer', 'm6': 'p-guitar', 'm4': 'p-bass', 'f3': 'p-keys', 'm5': 'p-drums'}


def poses_of(c): return [*SEATED[c], STANDING[c], *([BAND[c]] if c in BAND else [])]
