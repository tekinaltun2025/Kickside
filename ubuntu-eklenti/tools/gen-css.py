#!/usr/bin/env python3
"""stylesheet.tpl.css -> ../sidekick-ai@tekinaltun/stylesheet.css (açık + koyu tema)."""
import re, pathlib

HERE = pathlib.Path(__file__).parent
TOKENS = {
    'ska-light': dict(sheet='#FFFFFF', paper='#F1F4F3', hover='#EBEFED', ink='#15232B', ink2='#55656D', ink3='#8A979C', ink4='#B4BEC2', press='#DFE5E2', lateSoft='#FBE9E7', markerPress='#F2C93A',
                     line='#DCE2E0', marker='#FFD84A', onmarker='#15232B', pen='#1E4FD6', late='#C4362C',
                     tag0='#2F6FE4', tag1='#2E9B6B', tag2='#8B55D9', tag3='#D9822B', tag4='#D6457F', tag5='#1F9AA8'),
    'ska-dark': dict(sheet='#19242A', paper='#131C21', hover='#24323A', ink='#E7EDEB', ink2='#A6B4B8', ink3='#70818A', ink4='#4A5A62', press='#2D3D46', lateSoft='#4A2623', markerPress='#F2C93A',
                    line='#2D3C44', marker='#FFD84A', onmarker='#15232B', pen='#8FB0FF', late='#FF7D71',
                    tag0='#6EA0FF', tag1='#5CC796', tag2='#B58CF0', tag3='#F0A35C', tag4='#F27AA6', tag5='#5CCBD6'),
}
tpl = (HERE / 'stylesheet.tpl.css').read_text(encoding='utf-8')
out = ['/* Otomatik üretildi: tools/gen-css.py ile tools/stylesheet.tpl.css\'den. Elle düzenleme. */\n']
for scheme, tok in TOKENS.items():
    block = re.sub(r'/\*.*?\*/', '', tpl, flags=re.S)
    block = re.sub(r'\.(ska-root|ska-bp)\b', lambda m: f'.{m.group(1)}.{scheme}', block)
    block = re.sub(r'@(\w+)@', lambda m: tok[m.group(1)], block)
    out.append(f'/* {scheme} */\n' + block.strip() + '\n')
dest = HERE.parent / 'sidekick-ai@tekinaltun' / 'stylesheet.css'
dest.write_text('\n'.join(out), encoding='utf-8')
print('yazıldı', dest)
