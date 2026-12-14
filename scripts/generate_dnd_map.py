"""
D&D Battlemap Generator - Procedural & Tactical Map Synthesis Engine
Generates authentic top-down 2D battlemaps for D&D tabletop RPGs.
Strictly constrained to D&D battlemaps (dungeons, caves, taverns, houses, temples, forests).
"""

import sys
import os
import argparse
import random
import math
import re
import json
import time
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance

CELL_SIZE = 50  # 50px per 5ft cell

def analyze_tactical_prompt(prompt_str):
    p = str(prompt_str or '').lower()
    if not p.strip():
        return []

    requests = []
    seen = set()
    def add_req(rtype, label, short_name, is_spiral=False):
        if rtype not in seen:
            seen.add(rtype)
            requests.append({'type': rtype, 'label': label, 'shortName': short_name, 'isSpiral': is_spiral})

    is_spiral = bool(re.search(r'винтов|спирал|spiral', p))
    mentions_up = bool(re.search(r'(вверх|наверх|подъем|верхн|2\s*этаж|втор.*этаж|выход|up)', p))
    mentions_down = bool(re.search(r'(вниз|спуск|катакомб|подвал|глуб|down)', p))
    mentions_stairs = bool(re.search(r'(лестниц|ступен|трап|stair|step)', p))

    if mentions_stairs or mentions_up or mentions_down:
        if mentions_up and mentions_down:
            add_req('stairs_up', '🌀 Винтовая лестница вверх' if is_spiral else '🪜 Каменная лестница вверх', 'Лестница вверх', is_spiral)
            add_req('stairs_down', '🌀 Винтовая лестница вниз' if is_spiral else '🪜 Каменная лестница вниз', 'Лестница вниз', is_spiral)
        elif mentions_up:
            add_req('stairs_up', '🌀 Винтовая лестница вверх' if is_spiral else '🪜 Каменная лестница вверх', 'Лестница вверх', is_spiral)
        elif mentions_down:
            add_req('stairs_down', '🌀 Винтовая лестница вниз' if is_spiral else '🪜 Каменная лестница вниз', 'Лестница вниз', is_spiral)
        elif mentions_stairs:
            add_req('stairs_down', '🌀 Винтовая лестница' if is_spiral else '🪜 Каменная лестница вниз', 'Лестница', is_spiral)

    if re.search(r'рун|магическ.*круг|круг.*призыв|пентаграмм|rune|circle|sigil', p):
        add_req('magic_runes', '✨ Магический круг рун', 'Руны')

    if re.search(r'алтар|жертвенник|altar|shrine', p):
        add_req('altar', '🩸 Кровавый алтарь', 'Алтарь')

    if re.search(r'тюрьм|клетк|решетк|камер|плен|кандал|заключен|prison|jail|cells|bars', p):
        add_req('prison_block', '⛓️ Тюремный блок с решетками', 'Тюрьма')

    if re.search(r'трон|корол|цар|throne', p):
        add_req('throne_room', '👑 Тронный зал', 'Трон')

    if re.search(r'сокровищ|сундук|клад|золот|драгоцен|treasure|chest', p):
        add_req('treasury', '💰 Сокровищница', 'Сокровищница')

    if re.search(r'библиот|книг|архив|свитк|library|book', p):
        add_req('library', '📚 Библиотека', 'Библиотека')

    if re.search(r'колодец|фонтан|бассейн|вод|well|fountain|pool', p):
        add_req('well', '💧 Каменный колодец', 'Колодец')

    if re.search(r'склеп|саркофаг|гробниц|могил|crypt|tomb', p):
        add_req('crypt', '⚰️ Склеп с саркофагами', 'Склеп')

    if re.search(r'кузниц|наковальн|лав|горн|forge|anvil|lava', p):
        add_req('forge', '🔥 Кузница', 'Кузница')

    if re.search(r'оружейн|казарм|стойк.*оружи|armory|barracks', p):
        add_req('armory', '⚔️ Оружейная', 'Оружейная')

    return requests

def draw_tactical_badge(draw, x, y, text, bg_color, border_color):
    """Draws a clean top-down tactical label badge on the map."""
    try:
        w = len(text) * 8 + 16
        h = 22
        rx1 = int(x - w // 2)
        ry1 = int(y - h // 2)
        rx2 = int(rx1 + w)
        ry2 = int(ry1 + h)
        # Drop shadow
        draw.rectangle([rx1 + 2, ry1 + 2, rx2 + 2, ry2 + 2], fill=(0, 0, 0, 160))
        # Background box
        draw.rectangle([rx1, ry1, rx2, ry2], fill=bg_color, outline=border_color, width=2)
        # Text label
        draw.text((int(x), int(y)), text, fill=(255, 255, 255, 255), anchor="mm")
    except Exception:
        pass

def extract_grid_walls(grid, cols, rows, cell_size):
    """Extracts merged horizontal and vertical boundary walls between walkable (>0) and solid (0) cells."""
    walls = []
    # Horizontal edges (top/bottom of walkable cells)
    for r in range(rows):
        # Top edge of row r
        start_c = None
        for c in range(cols + 1):
            is_edge = False
            if c < cols and grid[r, c] > 0 and (r == 0 or grid[r - 1, c] == 0):
                is_edge = True
            if is_edge and start_c is None:
                start_c = c
            elif not is_edge and start_c is not None:
                walls.append({'x1': start_c * cell_size, 'y1': r * cell_size, 'x2': c * cell_size, 'y2': r * cell_size, 'coverType': 'total'})
                start_c = None
        # Bottom edge of row r
        start_c = None
        for c in range(cols + 1):
            is_edge = False
            if c < cols and grid[r, c] > 0 and (r == rows - 1 or grid[r + 1, c] == 0):
                is_edge = True
            if is_edge and start_c is None:
                start_c = c
            elif not is_edge and start_c is not None:
                walls.append({'x1': start_c * cell_size, 'y1': (r + 1) * cell_size, 'x2': c * cell_size, 'y2': (r + 1) * cell_size, 'coverType': 'total'})
                start_c = None

    # Vertical edges (left/right of walkable cells)
    for c in range(cols):
        start_r = None
        for r in range(rows + 1):
            is_edge = False
            if r < rows and grid[r, c] > 0 and (c == 0 or grid[r, c - 1] == 0):
                is_edge = True
            if is_edge and start_r is None:
                start_r = r
            elif not is_edge and start_r is not None:
                walls.append({'x1': c * cell_size, 'y1': start_r * cell_size, 'x2': c * cell_size, 'y2': r * cell_size, 'coverType': 'total'})
                start_r = None
        start_r = None
        for r in range(rows + 1):
            is_edge = False
            if r < rows and grid[r, c] > 0 and (c == cols - 1 or grid[r, c + 1] == 0):
                is_edge = True
            if is_edge and start_r is None:
                start_r = r
            elif not is_edge and start_r is not None:
                walls.append({'x1': (c + 1) * cell_size, 'y1': start_r * cell_size, 'x2': (c + 1) * cell_size, 'y2': r * cell_size, 'coverType': 'total'})
                start_r = None

    return walls

def create_dungeon_map(width=2000, height=1500, detail='high', seed=None, prompt='', grid_size=None):
    global CELL_SIZE
    if grid_size is not None and grid_size > 0:
        CELL_SIZE = grid_size
    if seed is not None:
        random.seed(seed)
        np.random.seed(seed)

    cols = width // CELL_SIZE
    rows = height // CELL_SIZE

    reqs = analyze_tactical_prompt(prompt)
    min_rooms = max(9, len(reqs) + 4)
    num_rooms = min(16, min_rooms + random.randint(0, 3))

    grid = np.zeros((rows, cols), dtype=np.uint8)
    rooms = []

    for _ in range(num_rooms * 4):
        rw = random.randint(5, 9)
        rh = random.randint(4, 7)
        max_rx = max(2, cols - rw - 3)
        max_ry = max(2, rows - rh - 3)
        rx = random.randint(2, max_rx) if max_rx >= 2 else 1
        ry = random.randint(2, max_ry) if max_ry >= 2 else 1

        overlap = False
        for (ox, oy, ow, oh) in rooms:
            if (rx < ox + ow + 1 and rx + rw + 1 > ox and
                ry < oy + oh + 1 and ry + rh + 1 > oy):
                overlap = True
                break

        if not overlap:
            rooms.append((rx, ry, rw, rh))
            grid[ry:ry+rh, rx:rx+rw] = 1
            if len(rooms) >= num_rooms:
                break

    # Connect rooms with corridors
    for i in range(len(rooms) - 1):
        x1 = rooms[i][0] + rooms[i][2] // 2
        y1 = rooms[i][1] + rooms[i][3] // 2
        x2 = rooms[i+1][0] + rooms[i+1][2] // 2
        y2 = rooms[i+1][1] + rooms[i+1][3] // 2

        # L-shaped corridor
        if random.random() < 0.5:
            # Horizontal then vertical
            for x in range(min(x1, x2), max(x1, x2) + 1):
                grid[y1, x] = 2
                if y1 + 1 < rows: grid[y1 + 1, x] = 2
            for y in range(min(y1, y2), max(y1, y2) + 1):
                grid[y, x2] = 2
                if x2 + 1 < cols: grid[y, x2 + 1] = 2
        else:
            # Vertical then horizontal
            for y in range(min(y1, y2), max(y1, y2) + 1):
                grid[y, x1] = 2
                if x1 + 1 < cols: grid[y, x1 + 1] = 2
            for x in range(min(x1, x2), max(x1, x2) + 1):
                grid[y2, x] = 2
                if y2 + 1 < rows: grid[y2 + 1, x] = 2

    # Base image: Stone wall void background
    bg_color = (24, 27, 34)
    img = Image.new('RGB', (width, height), bg_color)
    draw = ImageDraw.Draw(img)

    # 1. Procedural flagstone floor texture
    floor_canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    floor_draw = ImageDraw.Draw(floor_canvas)

    # Base floor colors
    stone_base = (148, 140, 130)
    stone_dark = (115, 108, 100)
    stone_light = (175, 168, 158)

    # Draw tiles on walkable cells
    for r in range(rows):
        for c in range(cols):
            cell_type = grid[r, c]
            if cell_type in (1, 2):
                x = c * CELL_SIZE
                y = r * CELL_SIZE

                # Color variation per tile
                noise_val = (math.sin(c * 0.7) * math.cos(r * 0.7) + 1) * 0.5
                r_var = int(stone_base[0] + (noise_val - 0.5) * 40 + random.randint(-8, 8))
                g_var = int(stone_base[1] + (noise_val - 0.5) * 40 + random.randint(-8, 8))
                b_var = int(stone_base[2] + (noise_val - 0.5) * 40 + random.randint(-8, 8))
                tile_color = (max(0, min(255, r_var)), max(0, min(255, g_var)), max(0, min(255, b_var)), 255)

                # Flagstone tile: EXACTLY 1 TILE = 1 GAME CELL (CELL_SIZE x CELL_SIZE)
                floor_draw.rectangle([x, y, x + CELL_SIZE, y + CELL_SIZE], fill=tile_color)
                # Outer bevel on cell borders
                floor_draw.line([(x, y), (x + CELL_SIZE, y)], fill=(min(255, tile_color[0] + 25), min(255, tile_color[1] + 25), min(255, tile_color[2] + 25), 180))
                floor_draw.line([(x, y), (x, y + CELL_SIZE)], fill=(min(255, tile_color[0] + 25), min(255, tile_color[1] + 25), min(255, tile_color[2] + 25), 180))
                floor_draw.line([(x + CELL_SIZE - 1, y), (x + CELL_SIZE - 1, y + CELL_SIZE)], fill=(max(0, tile_color[0] - 30), max(0, tile_color[1] - 30), max(0, tile_color[2] - 30), 180))
                floor_draw.line([(x, y + CELL_SIZE - 1), (x + CELL_SIZE, y + CELL_SIZE - 1)], fill=(max(0, tile_color[0] - 30), max(0, tile_color[1] - 30), max(0, tile_color[2] - 30), 180))

    # Composite floor
    img.paste(floor_canvas, (0, 0), floor_canvas)

    # 2. Ambient Occlusion & Wall Shadows
    # Find all wall edges adjacent to floor
    shadow_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow_layer)

    wall_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    wall_draw = ImageDraw.Draw(wall_layer)

    wall_color = (48, 52, 62, 255)
    wall_highlight = (85, 92, 108, 255)
    wall_shadow = (15, 17, 22, 255)

    for r in range(rows):
        for c in range(cols):
            if grid[r, c] == 0:
                # Check if neighboring a floor
                neighbors = []
                for dr, dc in [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]:
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < rows and 0 <= nc < cols:
                        if grid[nr, nc] in (1, 2):
                            neighbors.append((dr, dc))

                if neighbors:
                    x = c * CELL_SIZE
                    y = r * CELL_SIZE
                    # Draw solid stone wall block
                    wall_draw.rectangle([x, y, x + CELL_SIZE, y + CELL_SIZE], fill=wall_color)
                    wall_draw.rectangle([x + 3, y + 3, x + CELL_SIZE - 3, y + CELL_SIZE - 3], fill=(58, 63, 75, 255))
                    # Wall bevel
                    wall_draw.line([(x, y), (x + CELL_SIZE, y)], fill=wall_highlight, width=2)
                    wall_draw.line([(x, y), (x, y + CELL_SIZE)], fill=wall_highlight, width=2)
                    wall_draw.line([(x, y + CELL_SIZE), (x + CELL_SIZE, y + CELL_SIZE)], fill=wall_shadow, width=2)
                    wall_draw.line([(x + CELL_SIZE, y), (x + CELL_SIZE, y + CELL_SIZE)], fill=wall_shadow, width=2)

                    # Cast drop shadow onto neighboring floor
                    for dr, dc in neighbors:
                        fx = (c + dc) * CELL_SIZE
                        fy = (r + dr) * CELL_SIZE
                        if dr == 1: # Wall is above floor, shadow falls down
                            shadow_draw.rectangle([fx, fy, fx + CELL_SIZE, fy + 14], fill=(0, 0, 0, 140))
                        elif dc == 1: # Wall is to left, shadow falls right
                            shadow_draw.rectangle([fx, fy, fx + 14, fy + CELL_SIZE], fill=(0, 0, 0, 140))

    # Blur shadows for soft ambient occlusion
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=6))
    img.paste(shadow_layer, (0, 0), shadow_layer)
    img.paste(wall_layer, (0, 0), wall_layer)

    # 3. Add Props & Tactical Architecture (Columns, Torches, Rugs)
    prop_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    prop_draw = ImageDraw.Draw(prop_layer)

    light_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    light_draw = ImageDraw.Draw(light_layer)

    torches = []

    for rx, ry, rw, rh in rooms:
        # Add wall torches
        torches.append((rx * CELL_SIZE + 4, (ry + 2) * CELL_SIZE))
        torches.append(((rx + rw) * CELL_SIZE - 4, (ry + rh - 2) * CELL_SIZE))

    # Room Allocation for all analyzed tactical requests
    feature_room_map = {}
    used_room_indices = set()

    # Safe rooms with margin away from outer boundaries so features never clip
    safe_rooms = [(idx, r) for idx, r in enumerate(rooms) if r[0] >= 2 and r[1] >= 2 and r[0] + r[2] <= cols - 2 and r[1] + r[3] <= rows - 2]
    if len(safe_rooms) < 3:
        safe_rooms = list(enumerate(rooms))

    # 1. Stairs Down -> Placed in safe room 0
    req_down = next((r for r in reqs if r['type'] == 'stairs_down'), None)
    if req_down and len(safe_rooms) > 0:
        first_idx, first_r = safe_rooms[0]
        feature_room_map['stairs_down'] = first_r
        used_room_indices.add(first_idx)

    # 2. Stairs Up -> Placed in safe room farthest from Stairs Down
    req_up = next((r for r in reqs if r['type'] == 'stairs_up'), None)
    if req_up and len(safe_rooms) > 1:
        base_r = feature_room_map.get('stairs_down', safe_rooms[0][1])
        max_dist = -1
        best_up_idx = safe_rooms[1][0]
        best_up_r = safe_rooms[1][1]
        for idx, r in safe_rooms:
            if idx in used_room_indices: continue
            d = math.hypot(r[0] - base_r[0], r[1] - base_r[1])
            if d > max_dist:
                max_dist = d
                best_up_idx = idx
                best_up_r = r
        feature_room_map['stairs_up'] = best_up_r
        used_room_indices.add(best_up_idx)

    # 3. Other requests -> Distribute to remaining unused rooms
    for req in reqs:
        rtype = req['type']
        if rtype in ('stairs_down', 'stairs_up'): continue
        avail = [item for item in safe_rooms if item[0] not in used_room_indices]
        if not avail:
            avail = [(i, rooms[i]) for i in range(len(rooms)) if i not in used_room_indices]
        if not avail: break
        if rtype in ('prison_block', 'throne_room'):
            chosen_idx, chosen_r = sorted(avail, key=lambda item: item[1][2] * item[1][3], reverse=True)[0]
        else:
            chosen_idx, chosen_r = avail[0]
        used_room_indices.add(chosen_idx)
        feature_room_map[rtype] = chosen_r

    # In remaining EMPTY rooms without special features: add stone columns for tactical cover!
    for idx, (rx, ry, rw, rh) in enumerate(rooms):
        if idx in used_room_indices: continue
        if rw >= 6 and rh >= 5:
            col_x1 = (rx + 2) * CELL_SIZE + CELL_SIZE // 2
            col_y1 = (ry + 2) * CELL_SIZE + CELL_SIZE // 2
            col_x2 = (rx + rw - 3) * CELL_SIZE + CELL_SIZE // 2
            col_y2 = (ry + rh - 3) * CELL_SIZE + CELL_SIZE // 2

            for (col_x, col_y) in [(col_x1, col_y1), (col_x2, col_y1), (col_x1, col_y2), (col_x2, col_y2)]:
                # Column shadow
                prop_draw.ellipse([col_x - 16, col_y - 12, col_x + 20, col_y + 24], fill=(0, 0, 0, 110))
                # Column base & body
                prop_draw.ellipse([col_x - 16, col_y - 16, col_x + 16, col_y + 16], fill=(70, 75, 88, 255), outline=(100, 108, 125, 255), width=2)
                prop_draw.ellipse([col_x - 11, col_y - 11, col_x + 11, col_y + 11], fill=(95, 102, 118, 255), outline=(125, 134, 155, 255), width=2)

    # --- Render Synthesized Features ---

    # 1. Stairs Up (Лестница вверх)
    if 'stairs_up' in feature_room_map:
        s_rx, s_ry, s_rw, s_rh = feature_room_map['stairs_up']
        req = req_up or {}
        stair_cols = min(max(2, s_rw - 2), 3)
        stair_rows = min(max(3, s_rh - 2), 4)
        stair_w = stair_cols * CELL_SIZE
        stair_h = stair_rows * CELL_SIZE
        sx = (s_rx + (s_rw - stair_cols) // 2) * CELL_SIZE
        sy = (s_ry + 1) * CELL_SIZE

        # Illuminated portal at top of stairs
        prop_draw.rectangle([sx, sy, sx + stair_w, sy + stair_h], fill=(28, 25, 23, 255))
        num_steps = 8
        step_h = stair_h / num_steps
        for s in range(num_steps):
            step_y1 = int(sy + s * step_h)
            step_y2 = int(sy + (s + 1) * step_h)
            t = 1.0 - (s / num_steps)
            r_col = int(75 + t * 140)
            g_col = int(75 + t * 125)
            b_col = int(75 + t * 70)
            prop_draw.rectangle([sx + 4, step_y1, sx + stair_w - 4, step_y2], fill=(r_col, g_col, b_col, 255))
            prop_draw.line([(sx + 4, step_y1), (sx + stair_w - 4, step_y1)], fill=(min(255, r_col + 45), min(255, g_col + 45), min(255, b_col + 45), 230), width=2)
            prop_draw.line([(sx + 4, step_y2 - 1), (sx + stair_w - 4, step_y2 - 1)], fill=(0, 0, 0, 160), width=2)

        # Top illuminated archway
        prop_draw.rectangle([sx - 4, sy - 8, sx + stair_w + 4, sy], fill=(100, 116, 139, 255), outline=(51, 65, 85, 255), width=2)
        prop_draw.rectangle([sx + 4, sy - 6, sx + stair_w - 4, sy], fill=(254, 240, 138, 255))
        # Side railings
        prop_draw.rectangle([sx - 3, sy, sx + 4, sy + stair_h], fill=(71, 85, 105, 255), outline=(15, 23, 42, 255), width=2)
        prop_draw.rectangle([sx + stair_w - 4, sy, sx + stair_w + 3, sy + stair_h], fill=(71, 85, 105, 255), outline=(15, 23, 42, 255), width=2)

        # Warm radial light from upstairs
        light_draw.ellipse([sx + stair_w // 2 - 80, sy - 40, sx + stair_w // 2 + 80, sy + 100], fill=(255, 225, 120, 80))

        # Tactical badge
        draw_tactical_badge(prop_draw, sx + stair_w // 2, sy + stair_h + 16, '▲ ВВЕРХ (на верхний ярус)', (6, 95, 70, 240), (52, 211, 153, 255))

    # 2. Stairs Down (Лестница вниз)
    if 'stairs_down' in feature_room_map:
        s_rx, s_ry, s_rw, s_rh = feature_room_map['stairs_down']
        req = req_down or {}
        stair_cols = min(max(2, s_rw - 2), 3)
        stair_rows = min(max(3, s_rh - 2), 4)
        stair_w = stair_cols * CELL_SIZE
        stair_h = stair_rows * CELL_SIZE
        sx = (s_rx + (s_rw - stair_cols) // 2) * CELL_SIZE
        sy = (s_ry + 1) * CELL_SIZE

        # Dark void
        prop_draw.rectangle([sx, sy, sx + stair_w, sy + stair_h], fill=(10, 12, 15, 255))
        num_steps = 8
        step_h = stair_h / num_steps
        for s in range(num_steps):
            step_y1 = int(sy + s * step_h)
            step_y2 = int(sy + (s + 1) * step_h)
            shade = int(145 - (s / num_steps) * 95)
            col = (shade, max(0, shade - 5), max(0, shade - 12), 255)
            prop_draw.rectangle([sx + 4, step_y1, sx + stair_w - 4, step_y2], fill=col)
            prop_draw.line([(sx + 4, step_y1), (sx + stair_w - 4, step_y1)], fill=(min(255, shade + 45), min(255, shade + 40), min(255, shade + 35), 230), width=2)
            prop_draw.line([(sx + 4, step_y2 - 1), (sx + stair_w - 4, step_y2 - 1)], fill=(0, 0, 0, 190), width=2)

        prop_draw.rectangle([sx - 3, sy, sx + 4, sy + stair_h], fill=(55, 65, 81, 255), outline=(17, 24, 39, 255), width=2)
        prop_draw.rectangle([sx + stair_w - 4, sy, sx + stair_w + 3, sy + stair_h], fill=(55, 65, 81, 255), outline=(17, 24, 39, 255), width=2)

        # Tactical badge
        draw_tactical_badge(prop_draw, sx + stair_w // 2, sy + stair_h + 16, '▼ ВНИЗ (в катакомбы)', (120, 53, 15, 240), (245, 158, 11, 255))

    # 3. Magic Runes (Магический круг рун)
    if 'magic_runes' in feature_room_map:
        mr = feature_room_map['magic_runes']
        mcx = (mr[0] + mr[2] // 2) * CELL_SIZE + CELL_SIZE // 2
        mcy = (mr[1] + mr[3] // 2) * CELL_SIZE + CELL_SIZE // 2
        m_rad = int(min(mr[2], mr[3]) * CELL_SIZE * 0.38)

        prop_draw.ellipse([mcx - m_rad - 6, mcy - m_rad - 6, mcx + m_rad + 6, mcy + m_rad + 6], fill=(15, 14, 23, 255), outline=(168, 85, 247, 255), width=3)
        prop_draw.ellipse([mcx - int(m_rad * 0.74), mcy - int(m_rad * 0.74), mcx + int(m_rad * 0.74), mcy + int(m_rad * 0.74)], outline=(192, 132, 252, 200), width=2)
        for i in range(6):
            a1 = i * (2 * math.pi / 6)
            a2 = (i + 2) * (2 * math.pi / 6)
            p1 = (mcx + math.cos(a1) * m_rad * 0.74, mcy + math.sin(a1) * m_rad * 0.74)
            p2 = (mcx + math.cos(a2) * m_rad * 0.74, mcy + math.sin(a2) * m_rad * 0.74)
            prop_draw.line([p1, p2], fill=(168, 85, 247, 180), width=2)
        prop_draw.ellipse([mcx - 14, mcy - 14, mcx + 14, mcy + 14], fill=(233, 213, 255, 255), outline=(168, 85, 247, 255), width=2)

        draw_tactical_badge(prop_draw, mcx, mcy + m_rad + 18, '✨ МАГИЧЕСКИЙ КРУГ РУН', (76, 29, 149, 240), (192, 132, 252, 255))

    # 4. Prison Block (Тюремный блок с решетками)
    if 'prison_block' in feature_room_map:
        pr = feature_room_map['prison_block']
        px = pr[0] * CELL_SIZE
        py = pr[1] * CELL_SIZE
        pw = pr[2] * CELL_SIZE
        num_cells = min(3, max(2, pr[2] // 2))
        cell_w = pw // num_cells
        cell_h = int(min(pr[3] * CELL_SIZE * 0.55, CELL_SIZE * 2.5))

        for c_idx in range(num_cells):
            cx = px + c_idx * cell_w
            # Dirty floor & straw
            prop_draw.rectangle([cx + 2, py + 4, cx + cell_w - 4, py + cell_h], fill=(28, 25, 23, 200))
            prop_draw.rectangle([cx + 6, py + 8, cx + int(CELL_SIZE * 0.9), py + int(CELL_SIZE * 0.7)], fill=(120, 53, 15, 255), outline=(217, 119, 6, 255))
            # Wall shackles
            prop_draw.rectangle([cx + cell_w // 2 - 10, py + 2, cx + cell_w // 2 + 10, py + 6], fill=(71, 85, 105, 255))
            # Partitions
            prop_draw.rectangle([cx, py, cx + 5, py + cell_h], fill=(30, 41, 59, 255))
            # Iron bars grating
            bar_y = py + cell_h
            prop_draw.line([(cx, bar_y - cell_h), (cx + cell_w, bar_y - cell_h)], fill=(51, 65, 85, 255), width=3)
            prop_draw.line([(cx, bar_y - cell_h // 2), (cx + cell_w, bar_y - cell_h // 2)], fill=(51, 65, 85, 255), width=3)
            prop_draw.line([(cx, bar_y), (cx + cell_w, bar_y)], fill=(51, 65, 85, 255), width=3)
            for bx in range(cx + 8, cx + cell_w - 4, 10):
                prop_draw.line([(bx, bar_y - cell_h), (bx, bar_y)], fill=(148, 163, 184, 255), width=3)
            # Padlock
            prop_draw.rectangle([cx + cell_w // 2 - 6, bar_y - cell_h // 2 - 6, cx + cell_w // 2 + 6, bar_y - cell_h // 2 + 6], fill=(15, 23, 42, 255), outline=(203, 213, 225, 255), width=2)

        draw_tactical_badge(prop_draw, px + pw // 2, py + int(pr[3] * CELL_SIZE) - 16, '⛓️ ТЮРЕМНЫЕ КАМЕРЫ', (30, 41, 59, 240), (148, 163, 184, 255))

    # 5. Sacrificial Altar (Кровавый алтарь)
    if 'altar' in feature_room_map:
        ar = feature_room_map['altar']
        ax = (ar[0] + ar[2] // 2) * CELL_SIZE
        ay = (ar[1] + ar[3] // 2) * CELL_SIZE
        prop_draw.rectangle([ax - 45, ay - 30, ax + 45, ay + 30], fill=(20, 10, 10, 255), outline=(90, 15, 15, 255), width=3)
        prop_draw.rectangle([ax - 38, ay - 24, ax + 38, ay + 24], fill=(75, 15, 15, 255), outline=(180, 30, 30, 255), width=2)
        prop_draw.ellipse([ax - 16, ay - 16, ax + 16, ay + 16], outline=(239, 68, 68, 255), width=2)
        draw_tactical_badge(prop_draw, ax, ay + 44, '🩸 КРОВАВЫЙ АЛТАРЬ', (69, 10, 10, 240), (239, 68, 68, 255))

    # 6. Throne (Трон)
    if 'throne_room' in feature_room_map:
        tr = feature_room_map['throne_room']
        tx = (tr[0] + tr[2] // 2) * CELL_SIZE
        ty = (tr[1] + 1) * CELL_SIZE
        prop_draw.rectangle([tx - 25, ty, tx + 25, ty + tr[3] * CELL_SIZE - CELL_SIZE], fill=(130, 20, 20, 255))
        prop_draw.rectangle([tx - 20, ty + 10, tx + 20, ty + 40], fill=(180, 83, 9, 255), outline=(251, 191, 36, 255), width=2)

    # 7. Well (Колодец)
    if 'well' in feature_room_map:
        wr = feature_room_map['well']
        wx = (wr[0] + wr[2] // 2) * CELL_SIZE
        wy = (wr[1] + wr[3] // 2) * CELL_SIZE
        prop_draw.ellipse([wx - 26, wy - 26, wx + 26, wy + 26], fill=(15, 23, 42, 255), outline=(100, 116, 139, 255), width=4)
        prop_draw.ellipse([wx - 18, wy - 18, wx + 18, wy + 18], fill=(3, 105, 161, 255))

    # 8. Treasury (Сокровищница)
    if 'treasury' in feature_room_map:
        tr = feature_room_map['treasury']
        tcx = (tr[0] + tr[2] // 2) * CELL_SIZE
        tcy = (tr[1] + tr[3] // 2) * CELL_SIZE
        prop_draw.rectangle([tcx - 28, tcy - 14, tcx - 4, tcy + 6], fill=(120, 53, 15, 255), outline=(217, 119, 6, 255), width=2)
        prop_draw.rectangle([tcx + 6, tcy - 14, tcx + 30, tcy + 6], fill=(180, 83, 9, 255), outline=(251, 191, 36, 255), width=2)
        for i in range(12):
            prop_draw.ellipse([tcx - 16 + (i * 5) % 32, tcy + 8 + (i * 3) % 12, tcx - 12 + (i * 5) % 32, tcy + 12 + (i * 3) % 12], fill=(251, 191, 36, 255))

    # Render Torches & Dynamic Warm Radial Lighting
    for tx, ty in torches:
        # Torch sconce
        prop_draw.ellipse([tx - 4, ty - 4, tx + 4, ty + 4], fill=(140, 75, 20, 255), outline=(60, 30, 10, 255))
        prop_draw.ellipse([tx - 2, ty - 2, tx + 2, ty + 2], fill=(255, 200, 50, 255))

        # Radial warm light halo
        radius = random.randint(140, 180)
        light_draw.ellipse([tx - radius, ty - radius, tx + radius, ty + radius], fill=(255, 175, 55, 45))
        inner_r = radius // 2
        light_draw.ellipse([tx - inner_r, ty - inner_r, tx + inner_r, ty + inner_r], fill=(255, 215, 95, 70))

    # Blur lighting layer
    light_layer = light_layer.filter(ImageFilter.GaussianBlur(radius=18))

    img.paste(prop_layer, (0, 0), prop_layer)
    img.paste(light_layer, (0, 0), light_layer)

    # ВАЖНО: Сетка намеренно НЕ запекается в картинку,
    # так как сетку отрисовывает интерактивный VTT движок браузера (gridCanvas)!
    walls = extract_grid_walls(grid, cols, rows, CELL_SIZE)
    return img, {'walls': walls, 'objects': []}

def create_tavern_map(width=2000, height=1500, detail='high', seed=None, prompt='', grid_size=None):
    global CELL_SIZE
    if grid_size is not None and grid_size > 0:
        CELL_SIZE = grid_size
    if seed is not None:
        random.seed(seed)
        np.random.seed(seed)

    # Tactical Architectural Features synthesized from prompt
    p_str = (prompt or '').lower()
    has_stairs = bool(re.search(r'лестниц|ступен|трап|спуск|stair|step', p_str))
    is_spiral = bool(re.search(r'винтов|спирал|круг|spiral', p_str))
    has_altar = bool(re.search(r'алтар|жертво|рун|altar|shrine', p_str))
    has_prison = bool(re.search(r'тюрьм|клетк|решетк|камер|плен|jail|prison|cell|bars', p_str))
    has_throne = bool(re.search(r'трон|владик|цар|корол|throne', p_str))
    has_well = bool(re.search(r'колодец|вод|фонтан|well|water|fountain', p_str))

    cols = width // CELL_SIZE
    rows = height // CELL_SIZE

    # Warm cozy tavern floorplan
    img = Image.new('RGB', (width, height), (22, 18, 14))
    draw = ImageDraw.Draw(img)

    # Main tavern building bounds
    tx1, ty1 = 3, 3
    tx2, ty2 = cols - 4, rows - 4

    floor_canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    floor_draw = ImageDraw.Draw(floor_canvas)

    # Wooden planks floor
    plank_colors = [
        (139, 90, 43), (120, 75, 35), (155, 105, 55), (110, 68, 30), (145, 95, 48)
    ]

    for r in range(ty1, ty2):
        for c in range(tx1, tx2):
            x = c * CELL_SIZE
            y = r * CELL_SIZE

            # Horizontal wooden planks
            plank_h = CELL_SIZE // 3
            for pi in range(3):
                py = y + pi * plank_h
                pc = plank_colors[(r * 5 + c + pi) % len(plank_colors)]
                r_c = max(0, min(255, pc[0] + random.randint(-6, 6)))
                g_c = max(0, min(255, pc[1] + random.randint(-6, 6)))
                b_c = max(0, min(255, pc[2] + random.randint(-6, 6)))
                floor_draw.rectangle([x, py, x + CELL_SIZE, py + plank_h - 1], fill=(r_c, g_c, b_c, 255))
                # Plank border line
                floor_draw.line([(x, py + plank_h - 1), (x + CELL_SIZE, py + plank_h - 1)], fill=(50, 30, 15, 200))

    img.paste(floor_canvas, (0, 0), floor_canvas)

    # Tavern walls and partitions (Outer walls + kitchen + private rooms)
    wall_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    wall_draw = ImageDraw.Draw(wall_layer)
    wall_col = (65, 45, 30, 255)
    wall_high = (105, 75, 50, 255)

    # Outer timber walls
    bx1, by1 = tx1 * CELL_SIZE, ty1 * CELL_SIZE
    bx2, by2 = tx2 * CELL_SIZE, ty2 * CELL_SIZE
    wall_draw.rectangle([bx1, by1, bx2, by2], outline=wall_col, width=16)

    # Partition: Kitchen and backrooms
    mid_x = (tx1 + (tx2 - tx1) // 3) * CELL_SIZE
    wall_draw.line([(mid_x, by1), (mid_x, by1 + (by2 - by1) // 2)], fill=wall_col, width=12)
    door_y = by1 + (by2 - by1) // 4
    # Door gap
    floor_draw.rectangle([mid_x - 10, door_y - 25, mid_x + 10, door_y + 25], fill=(130, 85, 40, 255))

    # Bar Counter (L-shaped)
    bar_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    bar_draw = ImageDraw.Draw(bar_layer)
    bar_x = mid_x + CELL_SIZE * 2
    bar_y = by1 + CELL_SIZE * 3
    bar_w = CELL_SIZE * 6
    bar_h = CELL_SIZE * 2
    # Shadow
    bar_draw.rectangle([bar_x + 4, bar_y + 4, bar_x + bar_w + 4, bar_y + 24 + 4], fill=(0, 0, 0, 110))
    # Polished oak counter top
    bar_draw.rectangle([bar_x, bar_y, bar_x + bar_w, bar_y + 24], fill=(85, 45, 18, 255), outline=(135, 80, 35, 255), width=2)
    bar_draw.rectangle([bar_x + bar_w - 24, bar_y, bar_x + bar_w, bar_y + bar_h], fill=(85, 45, 18, 255), outline=(135, 80, 35, 255), width=2)

    # Check for stairs in prompt
    p_str = (prompt or '').lower()
    if re.search(r'лестниц|ступен|трап|stair|step', p_str):
        stair_x = bx1 + 24
        stair_y = by1 + 24
        stair_w = CELL_SIZE * 2
        stair_h = CELL_SIZE * 3
        bar_draw.rectangle([stair_x, stair_y, stair_x + stair_w, stair_y + stair_h], fill=(25, 18, 12, 255), outline=(75, 45, 25, 255), width=2)
        num_steps = 7
        step_h = stair_h / num_steps
        for s in range(num_steps):
            sy1 = int(stair_y + s * step_h)
            sy2 = int(stair_y + (s + 1) * step_h)
            shade_wood = int(130 - (s / num_steps) * 60)
            bar_draw.rectangle([stair_x + 2, sy1, stair_x + stair_w - 2, sy2], fill=(shade_wood, int(shade_wood * 0.65), int(shade_wood * 0.35), 255))
            bar_draw.line([(stair_x + 2, sy1), (stair_x + stair_w - 2, sy1)], fill=(210, 160, 100, 220), width=2)

    # Tavern Tables & Chairs
    table_coords = [
        (bar_x + CELL_SIZE * 2, bar_y + CELL_SIZE * 4),
        (bar_x + CELL_SIZE * 5, bar_y + CELL_SIZE * 4),
        (bar_x + CELL_SIZE * 2, bar_y + CELL_SIZE * 8),
        (bar_x + CELL_SIZE * 5, bar_y + CELL_SIZE * 8),
        (bar_x + CELL_SIZE * 8, bar_y + CELL_SIZE * 6)
    ]

    for (tax, tay) in table_coords:
        if tax + 60 < bx2 and tay + 40 < by2:
            # Table shadow
            bar_draw.ellipse([tax - 32, tay - 22, tax + 36, tay + 26], fill=(0, 0, 0, 90))
            # Round oak table
            bar_draw.ellipse([tax - 30, tay - 20, tax + 30, tay + 20], fill=(100, 60, 25, 255), outline=(145, 95, 45, 255), width=2)
            # Chairs around table
            for angle in [0, 90, 180, 270]:
                rad = math.radians(angle)
                cx = tax + math.cos(rad) * 36
                cy = tay + math.sin(rad) * 26
                bar_draw.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=(75, 45, 20, 255), outline=(115, 75, 35, 255))

    # Fireplace / Hearth on the wall
    hx = bx2 - 10
    hy = (by1 + by2) // 2
    bar_draw.rectangle([hx - 40, hy - 40, hx, hy + 40], fill=(70, 70, 75, 255), outline=(120, 120, 130, 255), width=3)
    bar_draw.rectangle([hx - 25, hy - 25, hx, hy + 25], fill=(30, 20, 15, 255))
    # Hearth fire glow
    hearth_glow = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    h_draw = ImageDraw.Draw(hearth_glow)
    h_draw.ellipse([hx - 220, hy - 180, hx + 40, hy + 180], fill=(255, 120, 25, 75))
    h_draw.ellipse([hx - 120, hy - 100, hx + 20, hy + 100], fill=(255, 200, 60, 110))
    hearth_glow = hearth_glow.filter(ImageFilter.GaussianBlur(radius=20))

    img.paste(wall_layer, (0, 0), wall_layer)
    img.paste(bar_layer, (0, 0), bar_layer)
    img.paste(hearth_glow, (0, 0), hearth_glow)

    door_gap_top = door_y - CELL_SIZE // 2
    door_gap_bot = door_y + CELL_SIZE // 2
    front_door_x = (bx1 + bx2) // 2
    tavern_walls = [
        {'x1': bx1, 'y1': by1, 'x2': bx2, 'y2': by1, 'coverType': 'total'},
        {'x1': bx1, 'y1': by1, 'x2': bx1, 'y2': by2, 'coverType': 'total'},
        {'x1': bx2, 'y1': by1, 'x2': bx2, 'y2': by2, 'coverType': 'total'},
        {'x1': bx1, 'y1': by2, 'x2': front_door_x - CELL_SIZE // 2, 'y2': by2, 'coverType': 'total'},
        {'x1': front_door_x + CELL_SIZE // 2, 'y1': by2, 'x2': bx2, 'y2': by2, 'coverType': 'total'},
        {'x1': mid_x, 'y1': by1, 'x2': mid_x, 'y2': max(by1, door_gap_top), 'coverType': 'total'},
        {'x1': mid_x, 'y1': min(by2, door_gap_bot), 'x2': mid_x, 'y2': by1 + (by2 - by1) // 2, 'coverType': 'total'}
    ]
    return img, {'walls': tavern_walls, 'objects': []}

def create_cave_map(width=2000, height=1500, detail='high', seed=None, prompt='', grid_size=None):
    global CELL_SIZE
    if grid_size is not None and grid_size > 0:
        CELL_SIZE = grid_size
    if seed is not None:
        random.seed(seed)
        np.random.seed(seed)

    # Tactical Architectural Features synthesized from prompt
    p_str = (prompt or '').lower()
    has_stairs = bool(re.search(r'лестниц|ступен|трап|спуск|stair|step', p_str))
    is_spiral = bool(re.search(r'винтов|спирал|круг|spiral', p_str))
    has_altar = bool(re.search(r'алтар|жертво|рун|altar|shrine', p_str))
    has_prison = bool(re.search(r'тюрьм|клетк|решетк|камер|плен|jail|prison|cell|bars', p_str))
    has_throne = bool(re.search(r'трон|владик|цар|корол|throne', p_str))
    has_well = bool(re.search(r'колодец|вод|фонтан|well|water|fountain', p_str))

    cols = width // CELL_SIZE
    rows = height // CELL_SIZE

    # Cellular automata cave generation
    cave = np.random.choice([0, 1], size=(rows, cols), p=[0.44, 0.56])
    # Set borders to solid rock (0)
    cave[0:2, :] = 0
    cave[-2:, :] = 0
    cave[:, 0:2] = 0
    cave[:, -2:] = 0

    # 4 iterations of smoothing
    for _ in range(4):
        new_cave = cave.copy()
        for r in range(1, rows - 1):
            for c in range(1, cols - 1):
                neighbors = np.sum(cave[r-1:r+2, c-1:c+2])
                if neighbors >= 5:
                    new_cave[r, c] = 1
                else:
                    new_cave[r, c] = 0
        cave = new_cave

    # Base dark rock void
    img = Image.new('RGB', (width, height), (18, 16, 20))

    floor_canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    floor_draw = ImageDraw.Draw(floor_canvas)

    # Natural dirt/stone floor
    dirt_base = (95, 82, 70)
    for r in range(rows):
        for c in range(cols):
            if cave[r, c] == 1:
                x = c * CELL_SIZE
                y = r * CELL_SIZE
                var = random.randint(-12, 12)
                col = (max(0, min(255, dirt_base[0] + var)),
                       max(0, min(255, dirt_base[1] + var)),
                       max(0, min(255, dirt_base[2] + var)), 255)
                floor_draw.rectangle([x, y, x + CELL_SIZE, y + CELL_SIZE], fill=col)

    # Underground stream running through cave
    water_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    water_draw = ImageDraw.Draw(water_layer)
    stream_y = rows // 2
    for c in range(cols):
        offset = int(math.sin(c * 0.4) * 2.5 + math.cos(c * 0.2) * 1.5)
        sy = (stream_y + offset)
        if 2 <= sy < rows - 2:
            if cave[sy, c] == 1:
                wx = c * CELL_SIZE
                wy = sy * CELL_SIZE
                water_draw.rectangle([wx, wy, wx + CELL_SIZE, wy + CELL_SIZE + 10], fill=(30, 95, 145, 210))
                # Waves / foam highlight
                water_draw.line([(wx, wy + 8), (wx + CELL_SIZE, wy + 12)], fill=(120, 195, 235, 160), width=2)

    # Natural cave rock walls (dark jagged contours)
    wall_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    wall_draw = ImageDraw.Draw(wall_layer)
    shadow_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow_layer)

    for r in range(rows):
        for c in range(cols):
            if cave[r, c] == 0:
                # If touching open cavern floor
                neighbors = []
                for dr, dc in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < rows and 0 <= nc < cols and cave[nr, nc] == 1:
                        neighbors.append((dr, dc))
                if neighbors:
                    x = c * CELL_SIZE
                    y = r * CELL_SIZE
                    wall_draw.rectangle([x, y, x + CELL_SIZE, y + CELL_SIZE], fill=(42, 36, 44, 255), outline=(62, 54, 66, 255), width=2)
                    for dr, dc in neighbors:
                        shadow_draw.rectangle([(c + dc) * CELL_SIZE, (r + dr) * CELL_SIZE, (c + dc + 1) * CELL_SIZE, (r + dr + 1) * CELL_SIZE], fill=(0, 0, 0, 110))

    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=8))

    img.paste(floor_canvas, (0, 0), floor_canvas)
    img.paste(water_layer, (0, 0), water_layer)
    img.paste(shadow_layer, (0, 0), shadow_layer)
    img.paste(wall_layer, (0, 0), wall_layer)
    walls = extract_grid_walls(cave, cols, rows, CELL_SIZE)
    return img, {'walls': walls, 'objects': []}

def create_temple_map(width=2000, height=1500, detail='high', seed=None, prompt='', grid_size=None):
    global CELL_SIZE
    if grid_size is not None and grid_size > 0:
        CELL_SIZE = grid_size
    if seed is not None:
        random.seed(seed)
        np.random.seed(seed)

    # Tactical Architectural Features synthesized from prompt
    p_str = (prompt or '').lower()
    has_stairs = bool(re.search(r'лестниц|ступен|трап|спуск|stair|step', p_str))
    is_spiral = bool(re.search(r'винтов|спирал|круг|spiral', p_str))
    has_altar = bool(re.search(r'алтар|жертво|рун|altar|shrine', p_str))
    has_prison = bool(re.search(r'тюрьм|клетк|решетк|камер|плен|jail|prison|cell|bars', p_str))
    has_throne = bool(re.search(r'трон|владик|цар|корол|throne', p_str))
    has_well = bool(re.search(r'колодец|вод|фонтан|well|water|fountain', p_str))

    cols = width // CELL_SIZE
    rows = height // CELL_SIZE

    img = Image.new('RGB', (width, height), (20, 22, 28))

    floor_canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    floor_draw = ImageDraw.Draw(floor_canvas)

    # Marble tiles
    for r in range(2, rows - 2):
        for c in range(2, cols - 2):
            x = c * CELL_SIZE
            y = r * CELL_SIZE
            # Checkerboard marble pattern
            is_dark = (r + c) % 2 == 0
            if is_dark:
                col = (135, 140, 150, 255)
            else:
                col = (185, 190, 200, 255)
            floor_draw.rectangle([x + 1, y + 1, x + CELL_SIZE - 1, y + CELL_SIZE - 1], fill=col, outline=(100, 105, 115, 255))

    # Ceremonial red/gold carpet runner down center aisle
    mid_r = rows // 2
    for c in range(4, cols - 4):
        x = c * CELL_SIZE
        y = mid_r * CELL_SIZE - CELL_SIZE
        floor_draw.rectangle([x, y, x + CELL_SIZE, y + CELL_SIZE * 2], fill=(155, 28, 28, 255))
        # Gold trim
        floor_draw.line([(x, y + 2), (x + CELL_SIZE, y + 2)], fill=(225, 185, 50, 255), width=2)
        floor_draw.line([(x, y + CELL_SIZE * 2 - 2), (x + CELL_SIZE, y + CELL_SIZE * 2 - 2)], fill=(225, 185, 50, 255), width=2)

    # Temple Colonnade (two grand rows of stone pillars)
    col_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    col_draw = ImageDraw.Draw(col_layer)

    for c in range(5, cols - 5, 3):
        for r_offset in [-3, 2]:
            cx = c * CELL_SIZE + CELL_SIZE // 2
            cy = (mid_r + r_offset) * CELL_SIZE + CELL_SIZE // 2
            # Drop shadow
            col_draw.ellipse([cx - 20, cy - 14, cx + 24, cy + 28], fill=(0, 0, 0, 120))
            # Marble pillar
            col_draw.ellipse([cx - 18, cy - 18, cx + 18, cy + 18], fill=(160, 165, 175, 255), outline=(210, 215, 225, 255), width=3)
            col_draw.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], fill=(195, 200, 210, 255), outline=(235, 240, 250, 255), width=2)

    # Grand Altar / Sarcophagus at eastern end
    ax = (cols - 6) * CELL_SIZE
    ay = mid_r * CELL_SIZE - CELL_SIZE // 2
    col_draw.rectangle([ax - 10, ay - 10, ax + 70, ay + 60], fill=(0, 0, 0, 140))
    col_draw.rectangle([ax, ay, ax + 60, ay + 50], fill=(110, 30, 45, 255), outline=(235, 195, 60, 255), width=3)

    # Walls around temple
    wall_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    wall_draw = ImageDraw.Draw(wall_layer)
    bx1, by1 = 2 * CELL_SIZE, 2 * CELL_SIZE
    bx2, by2 = (cols - 2) * CELL_SIZE, (rows - 2) * CELL_SIZE
    wall_draw.rectangle([bx1, by1, bx2, by2], outline=(55, 60, 70, 255), width=18)

    img.paste(floor_canvas, (0, 0), floor_canvas)
    img.paste(wall_layer, (0, 0), wall_layer)
    img.paste(col_layer, (0, 0), col_layer)

    door_top = mid_r * CELL_SIZE - CELL_SIZE
    door_bot = mid_r * CELL_SIZE + CELL_SIZE
    temple_walls = [
        {'x1': bx1, 'y1': by1, 'x2': bx2, 'y2': by1, 'coverType': 'total'},
        {'x1': bx1, 'y1': by2, 'x2': bx2, 'y2': by2, 'coverType': 'total'},
        {'x1': bx2, 'y1': by1, 'x2': bx2, 'y2': by2, 'coverType': 'total'},
        {'x1': bx1, 'y1': by1, 'x2': bx1, 'y2': door_top, 'coverType': 'total'},
        {'x1': bx1, 'y1': door_bot, 'x2': bx1, 'y2': by2, 'coverType': 'total'}
    ]
    return img, {'walls': temple_walls, 'objects': []}

def create_forest_ruins_map(width=2000, height=1500, detail='high', seed=None, prompt='', grid_size=None):
    global CELL_SIZE
    if grid_size is not None and grid_size > 0:
        CELL_SIZE = grid_size
    if seed is not None:
        random.seed(seed)
        np.random.seed(seed)

    # Tactical Architectural Features synthesized from prompt
    p_str = (prompt or '').lower()
    has_stairs = bool(re.search(r'лестниц|ступен|трап|спуск|stair|step', p_str))
    is_spiral = bool(re.search(r'винтов|спирал|круг|spiral', p_str))
    has_altar = bool(re.search(r'алтар|жертво|рун|altar|shrine', p_str))
    has_prison = bool(re.search(r'тюрьм|клетк|решетк|камер|плен|jail|prison|cell|bars', p_str))
    has_throne = bool(re.search(r'трон|владик|цар|корол|throne', p_str))
    has_well = bool(re.search(r'колодец|вод|фонтан|well|water|fountain', p_str))

    cols = width // CELL_SIZE
    rows = height // CELL_SIZE

    # Lush grass base
    img = Image.new('RGB', (width, height), (42, 68, 35))
    draw = ImageDraw.Draw(img)

    floor_canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    floor_draw = ImageDraw.Draw(floor_canvas)

    # Grass texture noise
    grass_colors = [(48, 76, 38), (40, 64, 32), (56, 88, 45), (44, 70, 36)]
    for r in range(rows):
        for c in range(cols):
            x = c * CELL_SIZE
            y = r * CELL_SIZE
            col = random.choice(grass_colors)
            floor_draw.rectangle([x, y, x + CELL_SIZE, y + CELL_SIZE], fill=(col[0], col[1], col[2], 255))

    # Dirt path winding through forest
    mid_r = rows // 2
    for c in range(cols):
        py = int(mid_r + math.sin(c * 0.3) * 3) * CELL_SIZE
        px = c * CELL_SIZE
        floor_draw.rectangle([px, py - 20, px + CELL_SIZE, py + CELL_SIZE + 20], fill=(108, 92, 65, 220))

    # Ancient mossy stone ruins
    ruin_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    ruin_draw = ImageDraw.Draw(ruin_layer)

    # Broken stone walls
    rx = (cols // 3) * CELL_SIZE
    ry = (rows // 3) * CELL_SIZE
    ruin_draw.rectangle([rx, ry, rx + CELL_SIZE * 6, ry + 16], fill=(95, 102, 110, 255), outline=(135, 142, 150, 255), width=2)
    ruin_draw.rectangle([rx, ry, rx + 16, ry + CELL_SIZE * 5], fill=(95, 102, 110, 255), outline=(135, 142, 150, 255), width=2)
    ruin_draw.rectangle([rx + CELL_SIZE * 6, ry + CELL_SIZE * 2, rx + CELL_SIZE * 6 + 16, ry + CELL_SIZE * 5], fill=(95, 102, 110, 255), outline=(135, 142, 150, 255), width=2)

    # Boulders and trees casting shadows
    for _ in range(12):
        bx = random.randint(min(50, width // 4), max(50, width - 50))
        by = random.randint(min(50, height // 4), max(50, height - 50))
        br = random.randint(18, 35)
        ruin_draw.ellipse([bx - br + 6, by - br + 8, bx + br + 6, by + br + 8], fill=(0, 0, 0, 95)) # shadow
        ruin_draw.ellipse([bx - br, by - br, bx + br, by + br], fill=(85, 92, 95, 255), outline=(120, 130, 135, 255), width=2)
        # Moss spot
        ruin_draw.ellipse([bx - br//2, by - br//2, bx + br//3, by + br//3], fill=(55, 85, 42, 200))

    img.paste(floor_canvas, (0, 0), floor_canvas)
    img.paste(ruin_layer, (0, 0), ruin_layer)
    forest_walls = [
        {'x1': rx, 'y1': ry, 'x2': rx + CELL_SIZE * 6, 'y2': ry, 'coverType': 'total'},
        {'x1': rx, 'y1': ry, 'x2': rx, 'y2': ry + CELL_SIZE * 5, 'coverType': 'total'},
        {'x1': rx + CELL_SIZE * 6, 'y1': ry + CELL_SIZE * 2, 'x2': rx + CELL_SIZE * 6, 'y2': ry + CELL_SIZE * 5, 'coverType': 'total'}
    ]
    return img, {'walls': forest_walls, 'objects': []}

def create_village_map(width=2000, height=1500, detail='high', seed=None, prompt='', grid_size=None):
    global CELL_SIZE
    if grid_size is not None and grid_size > 0:
        CELL_SIZE = grid_size
    if seed is not None:
        random.seed(seed)
        np.random.seed(seed)

    cols = width // CELL_SIZE
    rows = height // CELL_SIZE

    img = Image.new('RGB', (width, height), (54, 88, 42))
    floor_canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    floor_draw = ImageDraw.Draw(floor_canvas)

    # 1. Meadow grass tiles
    grass_colors = [(58, 94, 45), (52, 86, 40), (66, 102, 50), (49, 80, 38)]
    for r in range(rows):
        for c in range(cols):
            col = random.choice(grass_colors)
            floor_draw.rectangle([c * CELL_SIZE, r * CELL_SIZE, (c + 1) * CELL_SIZE, (r + 1) * CELL_SIZE], fill=(col[0], col[1], col[2], 255))

    # 2. Main dirt crossroads + village cobblestone plaza
    mid_c = cols // 2
    mid_r = rows // 2
    # East-West road
    floor_draw.rectangle([0, (mid_r - 1) * CELL_SIZE, width, (mid_r + 2) * CELL_SIZE], fill=(138, 106, 72, 240))
    # North-South road
    floor_draw.rectangle([(mid_c - 1) * CELL_SIZE, 0, (mid_c + 2) * CELL_SIZE, height], fill=(138, 106, 72, 240))

    # Cobblestone central square
    sq_c1, sq_c2 = max(2, mid_c - 4), min(cols - 2, mid_c + 5)
    sq_r1, sq_r2 = max(2, mid_r - 3), min(rows - 2, mid_r + 4)
    for r in range(sq_r1, sq_r2):
        for c in range(sq_c1, sq_c2):
            sx = c * CELL_SIZE
            sy = r * CELL_SIZE
            shade = random.randint(-10, 10)
            cob = (145 + shade, 142 + shade, 134 + shade, 255)
            floor_draw.rectangle([sx + 1, sy + 1, sx + CELL_SIZE - 1, sy + CELL_SIZE - 1], fill=cob, outline=(105, 102, 95, 220))

    img.paste(floor_canvas, (0, 0), floor_canvas)

    prop_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    prop_draw = ImageDraw.Draw(prop_layer)
    wall_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    wall_draw = ImageDraw.Draw(wall_layer)
    glow_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow_layer)

    # Central village stone well
    well_cx = mid_c * CELL_SIZE + CELL_SIZE // 2
    well_cy = mid_r * CELL_SIZE + CELL_SIZE // 2
    prop_draw.ellipse([well_cx - 26, well_cy - 24, well_cx + 30, well_cy + 32], fill=(0, 0, 0, 110))
    prop_draw.ellipse([well_cx - 24, well_cy - 24, well_cx + 24, well_cy + 24], fill=(120, 128, 138, 255), outline=(72, 78, 86, 255), width=4)
    prop_draw.ellipse([well_cx - 15, well_cy - 15, well_cx + 15, well_cy + 15], fill=(32, 112, 168, 255))

    # 3. Village houses (floors, wooden walls with doors, props, roofs accents)
    buildings = [
        # Elder's Hall / Tavern (top-left)
        {'c': 4, 'r': 3, 'w': 9, 'h': 7, 'door': 'bottom', 'floor': (148, 98, 56), 'wall': (82, 56, 36), 'label': 'ТАВЕРНА', 'hearth': True},
        # Blacksmith Forge (top-right)
        {'c': cols - 13, 'r': 3, 'w': 8, 'h': 6, 'door': 'bottom', 'floor': (112, 108, 102), 'wall': (72, 68, 66), 'label': 'КУЗНИЦА', 'forge': True},
        # Trading Post / Store (bottom-left)
        {'c': 5, 'r': rows - 10, 'w': 7, 'h': 6, 'door': 'top', 'floor': (138, 92, 52), 'wall': (86, 58, 36), 'label': 'ЛАВКА'},
        # Watchtower / Guardhouse (bottom-right)
        {'c': cols - 12, 'r': rows - 10, 'w': 7, 'h': 6, 'door': 'top', 'floor': (128, 124, 118), 'wall': (76, 80, 90), 'label': 'ЗАСТАВА'},
        # Cottage by the road (mid-left north)
        {'c': 3, 'r': mid_r + 3, 'w': 5, 'h': 4, 'door': 'right', 'floor': (142, 95, 55), 'wall': (92, 62, 38), 'label': 'ДОМ СТАРОСТЫ'},
        # Fisherman Cottage (mid-right)
        {'c': cols - 8, 'r': mid_r - 6, 'w': 5, 'h': 4, 'door': 'left', 'floor': (136, 92, 54), 'wall': (88, 60, 38), 'label': 'ХИЖИНА'}
    ]

    village_walls = []
    village_objects = []

    for idx, b in enumerate(buildings):
        bx1 = max(CELL_SIZE, b['c'] * CELL_SIZE)
        by1 = max(CELL_SIZE, b['r'] * CELL_SIZE)
        bx2 = min(width - CELL_SIZE, (b['c'] + b['w']) * CELL_SIZE)
        by2 = min(height - CELL_SIZE, (b['r'] + b['h']) * CELL_SIZE)
        if bx2 - bx1 < CELL_SIZE * 3 or by2 - by1 < CELL_SIZE * 3:
            continue

        # Drop shadow around building
        prop_draw.rectangle([bx1 + 8, by1 + 10, bx2 + 12, by2 + 12], fill=(0, 0, 0, 95))

        # Wooden plank / stone interior floor
        fc = b['floor']
        for py in range(by1, by2, max(8, CELL_SIZE // 3)):
            ph = min(max(8, CELL_SIZE // 3), by2 - py)
            shade = random.randint(-8, 8)
            prop_draw.rectangle([bx1, py, bx2, py + ph], fill=(fc[0] + shade, fc[1] + shade, fc[2] + shade, 255))
            prop_draw.line([(bx1, py + ph), (bx2, py + ph)], fill=(45, 30, 18, 130), width=1)

        # Interior furniture/props
        cx = (bx1 + bx2) // 2
        cy = (by1 + by2) // 2
        prop_draw.rectangle([cx - 32, cy - 16, cx + 32, cy + 16], fill=(115, 72, 36, 255), outline=(65, 38, 18, 255), width=2)
        if b.get('forge'):
            prop_draw.rectangle([bx2 - 44, by1 + 14, bx2 - 12, by1 + 48], fill=(55, 55, 60, 255), outline=(234, 88, 12, 255), width=2)
            glow_draw.ellipse([bx2 - 120, by1 - 30, bx2 + 30, by1 + 110], fill=(249, 115, 22, 80))
        if b.get('hearth'):
            prop_draw.rectangle([bx1 + 12, by1 + 12, bx1 + 46, by1 + 44], fill=(64, 64, 70, 255), outline=(245, 158, 11, 255), width=2)
            glow_draw.ellipse([bx1 - 30, by1 - 30, bx1 + 120, by1 + 110], fill=(251, 146, 60, 75))

        # Walls with 1-cell doorway gap
        wc = (*b['wall'], 255)
        door = b['door']
        door_half = CELL_SIZE // 2
        door_x = (bx1 + bx2) // 2
        door_y = (by1 + by2) // 2

        # Top wall
        if door == 'top':
            wall_draw.line([(bx1, by1), (door_x - door_half, by1)], fill=wc, width=10)
            wall_draw.line([(door_x + door_half, by1), (bx2, by1)], fill=wc, width=10)
            village_walls.append({'x1': bx1, 'y1': by1, 'x2': door_x - door_half, 'y2': by1, 'coverType': 'total'})
            village_walls.append({'x1': door_x + door_half, 'y1': by1, 'x2': bx2, 'y2': by1, 'coverType': 'total'})
        else:
            wall_draw.line([(bx1, by1), (bx2, by1)], fill=wc, width=10)
            village_walls.append({'x1': bx1, 'y1': by1, 'x2': bx2, 'y2': by1, 'coverType': 'total'})

        # Bottom wall
        if door == 'bottom':
            wall_draw.line([(bx1, by2), (door_x - door_half, by2)], fill=wc, width=10)
            wall_draw.line([(door_x + door_half, by2), (bx2, by2)], fill=wc, width=10)
            village_walls.append({'x1': bx1, 'y1': by2, 'x2': door_x - door_half, 'y2': by2, 'coverType': 'total'})
            village_walls.append({'x1': door_x + door_half, 'y1': by2, 'x2': bx2, 'y2': by2, 'coverType': 'total'})
        else:
            wall_draw.line([(bx1, by2), (bx2, by2)], fill=wc, width=10)
            village_walls.append({'x1': bx1, 'y1': by2, 'x2': bx2, 'y2': by2, 'coverType': 'total'})

        # Left wall
        if door == 'left':
            wall_draw.line([(bx1, by1), (bx1, door_y - door_half)], fill=wc, width=10)
            wall_draw.line([(bx1, door_y + door_half), (bx1, by2)], fill=wc, width=10)
            village_walls.append({'x1': bx1, 'y1': by1, 'x2': bx1, 'y2': door_y - door_half, 'coverType': 'total'})
            village_walls.append({'x1': bx1, 'y1': door_y + door_half, 'x2': bx1, 'y2': by2, 'coverType': 'total'})
        else:
            wall_draw.line([(bx1, by1), (bx1, by2)], fill=wc, width=10)
            village_walls.append({'x1': bx1, 'y1': by1, 'x2': bx1, 'y2': by2, 'coverType': 'total'})

        # Right wall
        if door == 'right':
            wall_draw.line([(bx2, by1), (bx2, door_y - door_half)], fill=wc, width=10)
            wall_draw.line([(bx2, door_y + door_half), (bx2, by2)], fill=wc, width=10)
            village_walls.append({'x1': bx2, 'y1': by1, 'x2': bx2, 'y2': door_y - door_half, 'coverType': 'total'})
            village_walls.append({'x1': bx2, 'y1': door_y + door_half, 'x2': bx2, 'y2': by2, 'coverType': 'total'})
        else:
            wall_draw.line([(bx2, by1), (bx2, by2)], fill=wc, width=10)
            village_walls.append({'x1': bx2, 'y1': by1, 'x2': bx2, 'y2': by2, 'coverType': 'total'})

        draw_tactical_badge(wall_draw, cx, by1 - 14, b['label'], (24, 28, 38, 220), (217, 119, 6, 255))

    # 4. Village carts, crates, wooden fences and perimeter trees
    cart_x = (mid_c - 3) * CELL_SIZE
    cart_y = (mid_r + 1) * CELL_SIZE
    prop_draw.rectangle([cart_x, cart_y, cart_x + CELL_SIZE * 2, cart_y + CELL_SIZE], fill=(120, 74, 34, 255), outline=(65, 38, 16, 255), width=3)
    village_objects.append({
        'name': 'Деревянная повозка',
        'x': cart_x,
        'y': cart_y,
        'wCells': 2,
        'hCells': 1,
        'coverType': 'half',
        'color': '#784a22',
        'icon': '🛒'
    })

    # Trees along village outskirts
    tree_spots = [
        (CELL_SIZE * 2, CELL_SIZE * 2), (width - CELL_SIZE * 2, CELL_SIZE * 2),
        (CELL_SIZE * 2, height - CELL_SIZE * 2), (width - CELL_SIZE * 2, height - CELL_SIZE * 2),
        (CELL_SIZE * 2, mid_r * CELL_SIZE - CELL_SIZE * 3), (width - CELL_SIZE * 2, mid_r * CELL_SIZE + CELL_SIZE * 4),
        (mid_c * CELL_SIZE - CELL_SIZE * 3, CELL_SIZE * 2), (mid_c * CELL_SIZE + CELL_SIZE * 4, height - CELL_SIZE * 2)
    ]
    for tx, ty in tree_spots:
        tr = int(CELL_SIZE * 0.95)
        prop_draw.ellipse([tx - tr + 10, ty - tr + 12, tx + tr + 10, ty + tr + 12], fill=(0, 0, 0, 90))
        prop_draw.ellipse([tx - tr, ty - tr, tx + tr, ty + tr], fill=(34, 78, 34, 255), outline=(22, 54, 22, 255), width=3)
        prop_draw.ellipse([tx - tr // 2, ty - tr // 2, tx + tr // 3, ty + tr // 3], fill=(48, 102, 46, 230))

    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=16))
    img.paste(prop_layer, (0, 0), prop_layer)
    img.paste(wall_layer, (0, 0), wall_layer)
    img.paste(glow_layer, (0, 0), glow_layer)

    return img, {'walls': village_walls, 'objects': village_objects}

MAP_GENERATORS = {
    'dungeon': create_dungeon_map,
    'tavern': create_tavern_map,
    'cave': create_cave_map,
    'temple': create_temple_map,
    'forest': create_forest_ruins_map,
    'village': create_village_map,
    'house': create_tavern_map # uses warm indoor floorplan
}

def inpaint_map(base_map_path=None, selection_col=0, selection_row=0, selection_w=5, selection_h=6,
                prompt='', auto_connect=True, grid_size=50, output_path=None, seed=None):
    """
    Selective generation / inpainting engine for D&D battlemaps:
    - Carves room into arbitrary grid box (e.g. 5x6 cells) or outside existing map perimeter.
    - Expands canvas dimensions if room is outside existing map.
    - Connects cleanly to closest existing walkable room via corridor without wall clashing.
    - Semantically detects mimic chest, boss arena (throne, pillars, hazards), and builds tactical features.
    """
    if seed is not None:
        random.seed(seed)
        np.random.seed(seed)

    grid_size = int(grid_size) if grid_size else 50
    sel_c = int(round(float(selection_col)))
    sel_r = int(round(float(selection_row)))
    sel_w = max(2, int(round(float(selection_w))))
    sel_h = max(2, int(round(float(selection_h))))

    # 1. Load or initialize base map
    base_img = None
    if base_map_path:
        try:
            if str(base_map_path).startswith('data:image'):
                import base64, io
                header, encoded = str(base_map_path).split(',', 1)
                img_data = base64.b64decode(encoded)
                base_img = Image.open(io.BytesIO(img_data)).convert('RGB')
            elif os.path.exists(base_map_path):
                base_img = Image.open(base_map_path).convert('RGB')
        except Exception as e:
            print(f"Warning: could not open base map {base_map_path}: {e}", file=sys.stderr)

    if base_img is None:
        base_w, base_h = 2000, 1500
        base_img = Image.new('RGB', (base_w, base_h), (24, 27, 34))
    else:
        base_w, base_h = base_img.size

    base_cols = max(1, base_w // grid_size)
    base_rows = max(1, base_h // grid_size)

    # 2. Check if selection box is outside and expand canvas with padding
    sel_c2 = sel_c + sel_w
    sel_r2 = sel_r + sel_h

    margin = 2
    min_c = min(0, sel_c - margin)
    min_r = min(0, sel_r - margin)
    max_c = max(base_cols, sel_c2 + margin)
    max_r = max(base_rows, sel_r2 + margin)

    shift_col = -min_c if min_c < 0 else 0
    shift_row = -min_r if min_r < 0 else 0
    shift_x = shift_col * grid_size
    shift_y = shift_row * grid_size

    total_cols = max_c - min_c
    total_rows = max_r - min_r
    new_w = total_cols * grid_size
    new_h = total_rows * grid_size

    canvas = Image.new('RGB', (new_w, new_h), (24, 27, 34))
    canvas.paste(base_img, (shift_x, shift_y))

    # 3. Detect existing walkable cells from base image
    existing_walkable = []
    base_arr = np.array(base_img)
    for r in range(base_rows):
        for c in range(base_cols):
            cy = r * grid_size + grid_size // 2
            cx = c * grid_size + grid_size // 2
            if 0 <= cy < base_h and 0 <= cx < base_w:
                y1 = max(0, cy - 8)
                y2 = min(base_h, cy + 9)
                x1 = max(0, cx - 8)
                x2 = min(base_w, cx + 9)
                patch = base_arr[y1:y2, x1:x2]
                if patch.size > 0:
                    mean_rgb = patch.mean(axis=(0, 1))
                    br = mean_rgb.mean()
                    if br > 65 and (mean_rgb[0] > 60 or mean_rgb[1] > 60 or mean_rgb[2] > 60):
                        existing_walkable.append((c + shift_col, r + shift_row))

    if not existing_walkable:
        existing_walkable.append((shift_col + base_cols // 2, shift_row + base_rows // 2))

    # 4. Selection room coordinates in new canvas
    room_c = sel_c + shift_col
    room_r = sel_r + shift_row
    room_w = sel_w
    room_h = sel_h

    # Parse prompt semantics
    p_lower = str(prompt or '').lower()
    has_mimic = bool(re.search(r'мимик|mimic', p_lower))
    has_chest = bool(re.search(r'сундук|chest|ларчик|сокровищ|treasure', p_lower)) or has_mimic
    has_boss = bool(re.search(r'босс|бос|главар|boss', p_lower))
    has_arena = bool(re.search(r'арен|arena|зал.*битв|зал.*боя|трон', p_lower)) or has_boss
    has_path = bool(re.search(r'путь|проход|коридор|соедин|дорог|двер|path|corridor|connect', p_lower))
    do_connect = auto_connect or has_path

    room_cells = set()
    if has_arena and (room_w >= 6 and room_h >= 6):
        for r in range(room_r, room_r + room_h):
            for c in range(room_c, room_c + room_w):
                is_corner = (r == room_r and (c == room_c or c == room_c + room_w - 1)) or \
                            (r == room_r + room_h - 1 and (c == room_c or c == room_c + room_w - 1))
                if not is_corner:
                    room_cells.add((c, r))
    else:
        for r in range(room_r, room_r + room_h):
            for c in range(room_c, room_c + room_w):
                room_cells.add((c, r))

    # Corridor connection to closest existing room
    corridor_cells = set()
    if do_connect and existing_walkable:
        best_dist = float('inf')
        best_rc = None
        best_ec = None

        boundary = [cell for cell in room_cells if any((cell[0]+dx, cell[1]+dy) not in room_cells for dx, dy in [(-1,0),(1,0),(0,-1),(0,1)])]
        if not boundary:
            boundary = list(room_cells)

        for rc in boundary:
            for ec in existing_walkable:
                d = abs(rc[0] - ec[0]) + abs(rc[1] - ec[1])
                if d < best_dist:
                    best_dist = d
                    best_rc = rc
                    best_ec = ec

        if best_rc and best_ec:
            rx, ry = best_rc
            ex, ey = best_ec
            min_x, max_x = min(rx, ex), max(rx, ex)
            min_y, max_y = min(ry, ey), max(ry, ey)

            # L-shaped corridor of width 2 cells (10ft hallway)
            for x in range(min_x, max_x + 1):
                corridor_cells.add((x, ry))
                if ry + 1 < total_rows:
                    corridor_cells.add((x, ry + 1))
            for y in range(min_y, max_y + 1):
                corridor_cells.add((ex, y))
                if ex + 1 < total_cols:
                    corridor_cells.add((ex + 1, y))

    new_walkable = room_cells | corridor_cells

    # 5. Draw Floor Tiles on canvas
    floor_layer = Image.new('RGBA', (new_w, new_h), (0, 0, 0, 0))
    floor_draw = ImageDraw.Draw(floor_layer)

    stone_base = (148, 140, 130)
    for (c, r) in new_walkable:
        x = c * grid_size
        y = r * grid_size
        noise_val = (math.sin(c * 0.7) * math.cos(r * 0.7) + 1) * 0.5
        r_var = int(stone_base[0] + (noise_val - 0.5) * 35 + random.randint(-6, 6))
        g_var = int(stone_base[1] + (noise_val - 0.5) * 35 + random.randint(-6, 6))
        b_var = int(stone_base[2] + (noise_val - 0.5) * 35 + random.randint(-6, 6))
        tile_color = (max(0, min(255, r_var)), max(0, min(255, g_var)), max(0, min(255, b_var)), 255)

        floor_draw.rectangle([x, y, x + grid_size, y + grid_size], fill=tile_color)
        floor_draw.line([(x, y), (x + grid_size, y)], fill=(min(255, tile_color[0] + 25), min(255, tile_color[1] + 25), min(255, tile_color[2] + 25), 180))
        floor_draw.line([(x, y), (x, y + grid_size)], fill=(min(255, tile_color[0] + 25), min(255, tile_color[1] + 25), min(255, tile_color[2] + 25), 180))
        floor_draw.line([(x + grid_size - 1, y), (x + grid_size - 1, y + grid_size)], fill=(max(0, tile_color[0] - 30), max(0, tile_color[1] - 30), max(0, tile_color[2] - 30), 180))
        floor_draw.line([(x, y + grid_size - 1), (x + grid_size, y + grid_size - 1)], fill=(max(0, tile_color[0] - 30), max(0, tile_color[1] - 30), max(0, tile_color[2] - 30), 180))

    canvas.paste(floor_layer, (0, 0), floor_layer)

    # 6. Ambient Occlusion & Walls
    wall_layer = Image.new('RGBA', (new_w, new_h), (0, 0, 0, 0))
    wall_draw = ImageDraw.Draw(wall_layer)
    shadow_layer = Image.new('RGBA', (new_w, new_h), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow_layer)

    wall_color = (48, 52, 62, 255)
    wall_highlight = (85, 92, 108, 255)
    wall_shadow = (15, 17, 22, 255)

    existing_walkable_set = set(existing_walkable)

    for r in range(total_rows):
        for c in range(total_cols):
            if (c, r) not in new_walkable and (c, r) not in existing_walkable_set:
                neighbors = []
                for dr, dc in [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]:
                    nr, nc = r + dr, c + dc
                    if (nc, nr) in new_walkable:
                        neighbors.append((dr, dc))
                if neighbors:
                    x = c * grid_size
                    y = r * grid_size
                    wall_draw.rectangle([x, y, x + grid_size, y + grid_size], fill=wall_color)
                    wall_draw.rectangle([x + 3, y + 3, x + grid_size - 3, y + grid_size - 3], fill=(58, 63, 75, 255))
                    wall_draw.line([(x, y), (x + grid_size, y)], fill=wall_highlight, width=2)
                    wall_draw.line([(x, y), (x, y + grid_size)], fill=wall_highlight, width=2)
                    wall_draw.line([(x, y + grid_size), (x + grid_size, y + grid_size)], fill=wall_shadow, width=2)
                    wall_draw.line([(x + grid_size, y), (x + grid_size, y + grid_size)], fill=wall_shadow, width=2)

                    for dr, dc in neighbors:
                        fx = (c + dc) * grid_size
                        fy = (r + dr) * grid_size
                        if dr == 1:
                            shadow_draw.rectangle([fx, fy, fx + grid_size, fy + 14], fill=(0, 0, 0, 140))
                        elif dc == 1:
                            shadow_draw.rectangle([fx, fy, fx + 14, fy + grid_size], fill=(0, 0, 0, 140))

    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=6))
    canvas.paste(shadow_layer, (0, 0), shadow_layer)
    canvas.paste(wall_layer, (0, 0), wall_layer)

    # 7. Render Props & Semantic Features
    prop_layer = Image.new('RGBA', (new_w, new_h), (0, 0, 0, 0))
    prop_draw = ImageDraw.Draw(prop_layer)
    light_layer = Image.new('RGBA', (new_w, new_h), (0, 0, 0, 0))
    light_draw = ImageDraw.Draw(light_layer)

    ts = int(time.time() * 1000)
    new_objects = []

    # Mimic or Treasure Chest
    if has_chest:
        mc_c = room_c + room_w // 2
        mc_r = room_r + room_h // 2
        if (mc_c, mc_r) not in room_cells and room_cells:
            mc_c, mc_r = next(iter(room_cells))

        cx = mc_c * grid_size + grid_size // 2
        cy = mc_r * grid_size + grid_size // 2

        prop_draw.rectangle([cx - 20, cy - 8, cx + 22, cy + 20], fill=(0, 0, 0, 110))
        prop_draw.rectangle([cx - 18, cy - 10, cx + 18, cy + 14], fill=(130, 75, 30, 255), outline=(75, 40, 15, 255), width=2)
        prop_draw.rectangle([cx - 14, cy - 10, cx - 10, cy + 14], fill=(85, 95, 105, 255))
        prop_draw.rectangle([cx + 10, cy - 10, cx + 14, cy + 14], fill=(85, 95, 105, 255))

        if has_mimic:
            prop_draw.rectangle([cx - 14, cy - 4, cx + 14, cy + 6], fill=(20, 10, 15, 255))
            for tx_i in range(cx - 12, cx + 12, 4):
                prop_draw.polygon([(tx_i, cy - 4), (tx_i + 2, cy - 1), (tx_i + 4, cy - 4)], fill=(245, 245, 240, 255))
                prop_draw.polygon([(tx_i, cy + 6), (tx_i + 2, cy + 3), (tx_i + 4, cy + 6)], fill=(245, 245, 240, 255))
            prop_draw.ellipse([cx - 4, cy - 1, cx + 6, cy + 8], fill=(168, 85, 247, 255))
            prop_draw.ellipse([cx - 9, cy - 8, cx - 5, cy - 5], fill=(239, 68, 68, 255))
            prop_draw.ellipse([cx + 5, cy - 8, cx + 9, cy - 5], fill=(239, 68, 68, 255))

            draw_tactical_badge(prop_draw, cx, cy + 26, '🦷 СУНДУК-МИМИК', (136, 19, 55, 240), (244, 63, 94, 255))
            new_objects.append({
                'id': f'obj-mimic-{ts}',
                'name': 'Сундук-мимик',
                'icon': '🦷',
                'col': mc_c,
                'row': mc_r,
                'x': mc_c * grid_size,
                'y': mc_r * grid_size,
                'wCells': 1,
                'hCells': 1,
                'coverType': 'half',
                'color': '#881337',
                'description': 'Коварный сундук-мимик (засада для искателей приключений)'
            })
        else:
            prop_draw.rectangle([cx - 4, cy - 2, cx + 4, cy + 6], fill=(245, 158, 11, 255), outline=(180, 83, 9, 255))
            draw_tactical_badge(prop_draw, cx, cy + 26, '💰 СУНДУК', (120, 53, 15, 240), (245, 158, 11, 255))
            new_objects.append({
                'id': f'obj-chest-{ts}',
                'name': 'Сундук с сокровищами',
                'icon': '📦',
                'col': mc_c,
                'row': mc_r,
                'x': mc_c * grid_size,
                'y': mc_r * grid_size,
                'wCells': 1,
                'hCells': 1,
                'coverType': 'half',
                'color': '#78350f',
                'description': 'Сундук с ценной добычей'
            })

    # Boss Arena Features
    if has_boss or has_arena:
        throne_c = room_c + room_w // 2
        throne_r = room_r + 1
        tx = throne_c * grid_size
        ty = throne_r * grid_size

        prop_draw.rectangle([tx - 30, ty - 10, tx + 30, ty + 35], fill=(50, 55, 65, 255), outline=(100, 110, 125, 255), width=2)
        prop_draw.rectangle([tx - 24, ty - 6, tx + 24, ty + 30], fill=(65, 70, 82, 255))
        prop_draw.rectangle([tx - 16, ty, tx + 16, ty + 50], fill=(127, 29, 29, 255), outline=(185, 28, 28, 255))
        prop_draw.rectangle([tx - 18, ty - 4, tx + 18, ty + 24], fill=(30, 20, 20, 255), outline=(234, 179, 8, 255), width=2)
        prop_draw.rectangle([tx - 12, ty, tx + 12, ty + 20], fill=(153, 27, 27, 255))
        prop_draw.ellipse([tx - 6, ty - 10, tx + 6, ty - 2], fill=(234, 179, 8, 255))

        draw_tactical_badge(prop_draw, tx, ty + 46, '👑 ТРОН БОССА', (127, 29, 29, 240), (239, 68, 68, 255))
        new_objects.append({
            'id': f'obj-throne-{ts}',
            'name': 'Трон босса',
            'icon': '👑',
            'col': throne_c,
            'row': throne_r,
            'x': (throne_c - 1) * grid_size,
            'y': throne_r * grid_size,
            'wCells': 2,
            'hCells': 1,
            'coverType': 'total',
            'color': '#7f1d1d',
            'description': 'Трон темного владыки на возвышении (полное укрытие)'
        })

        pillar_offsets = [
            (2, 2),
            (room_w - 3, 2),
            (2, room_h - 3),
            (room_w - 3, room_h - 3)
        ]
        for p_idx, (p_dc, p_dr) in enumerate(pillar_offsets):
            pc = room_c + p_dc
            pr = room_r + p_dr
            if (pc, pr) in room_cells and (pc, pr) != (throne_c, throne_r):
                px = pc * grid_size + grid_size // 2
                py = pr * grid_size + grid_size // 2
                prop_draw.ellipse([px - 16, py - 12, px + 20, py + 24], fill=(0, 0, 0, 110))
                prop_draw.ellipse([px - 16, py - 16, px + 16, py + 16], fill=(70, 75, 88, 255), outline=(100, 108, 125, 255), width=2)
                prop_draw.ellipse([px - 11, py - 11, px + 11, py + 11], fill=(95, 102, 118, 255), outline=(125, 134, 155, 255), width=2)

                new_objects.append({
                    'id': f'obj-pillar-{ts}-{p_idx}',
                    'name': 'Каменная колонна',
                    'icon': '🏛️',
                    'col': pc,
                    'row': pr,
                    'x': pc * grid_size,
                    'y': pr * grid_size,
                    'wCells': 1,
                    'hCells': 1,
                    'coverType': 'total',
                    'color': '#475569',
                    'description': 'Массивная опора зала (полное тактическое укрытие)'
                })

        hazard_c = room_c + 1
        hazard_r = room_r + room_h // 2
        if (hazard_c, hazard_r) in room_cells:
            hx = hazard_c * grid_size
            hy = hazard_r * grid_size
            prop_draw.polygon([
                (hx + 8, hy + 5), (hx + grid_size - 10, hy + 12),
                (hx + grid_size - 6, hy + grid_size - 8), (hx + 12, hy + grid_size - 12)
            ], fill=(234, 88, 12, 255), outline=(251, 146, 60, 255), width=2)
            prop_draw.polygon([
                (hx + 14, hy + 12), (hx + grid_size - 16, hy + 18),
                (hx + grid_size - 14, hy + grid_size - 18), (hx + 18, hy + grid_size - 20)
            ], fill=(254, 240, 138, 255))
            light_draw.ellipse([hx - 40, hy - 40, hx + grid_size + 40, hy + grid_size + 40], fill=(255, 120, 20, 60))

            draw_tactical_badge(prop_draw, hx + grid_size // 2, hy + grid_size // 2, '🔥 ЛАВА', (154, 52, 18, 240), (251, 146, 60, 255))
            new_objects.append({
                'id': f'obj-hazard-{ts}',
                'name': 'Лавовая расщелина',
                'icon': '🔥',
                'col': hazard_c,
                'row': hazard_r,
                'x': hazard_c * grid_size,
                'y': hazard_r * grid_size,
                'wCells': 1,
                'hCells': 1,
                'coverType': 'half',
                'color': '#ea580c',
                'description': 'Бурлящая магма (опасная местность D&D, 2d6 урона огнем)'
            })

        arena_cx = (room_c + room_w // 2) * grid_size + grid_size // 2
        arena_cy = (room_r + room_h // 2) * grid_size + grid_size // 2
        rad = min(room_w, room_h) * grid_size // 4
        prop_draw.ellipse([arena_cx - rad, arena_cy - rad, arena_cx + rad, arena_cy + rad], outline=(185, 28, 28, 160), width=3)
        draw_tactical_badge(prop_draw, arena_cx, arena_cy, '💀 АРЕНА БОССА', (30, 20, 20, 240), (220, 38, 38, 255))

    light_layer = light_layer.filter(ImageFilter.GaussianBlur(radius=14))
    canvas.paste(prop_layer, (0, 0), prop_layer)
    canvas.paste(light_layer, (0, 0), light_layer)

    # 8. Compute Wall Segments for VTT collision
    new_walls = []
    wall_idx = 0
    horizontal_edges = set()
    vertical_edges = set()

    for (c, r) in new_walkable:
        if (c, r - 1) not in new_walkable and (c, r - 1) not in existing_walkable_set:
            horizontal_edges.add((c, r))
        if (c, r + 1) not in new_walkable and (c, r + 1) not in existing_walkable_set:
            horizontal_edges.add((c, r + 1))
        if (c - 1, r) not in new_walkable and (c - 1, r) not in existing_walkable_set:
            vertical_edges.add((c, r))
        if (c + 1, r) not in new_walkable and (c + 1, r) not in existing_walkable_set:
            vertical_edges.add((c + 1, r))

    rows_h = {}
    for (c, r) in horizontal_edges:
        rows_h.setdefault(r, []).append(c)

    for r, cols_list in rows_h.items():
        cols_sorted = sorted(cols_list)
        start_c = cols_sorted[0]
        prev_c = cols_sorted[0]
        for c_next in cols_sorted[1:]:
            if c_next == prev_c + 1:
                prev_c = c_next
            else:
                wall_idx += 1
                new_walls.append({
                    'id': f'wall-inpaint-{ts}-{wall_idx}',
                    'x1': start_c * grid_size,
                    'y1': r * grid_size,
                    'x2': (prev_c + 1) * grid_size,
                    'y2': r * grid_size,
                    'coverType': 'total'
                })
                start_c = c_next
                prev_c = c_next
        wall_idx += 1
        new_walls.append({
            'id': f'wall-inpaint-{ts}-{wall_idx}',
            'x1': start_c * grid_size,
            'y1': r * grid_size,
            'x2': (prev_c + 1) * grid_size,
            'y2': r * grid_size,
            'coverType': 'total'
        })

    cols_v = {}
    for (c, r) in vertical_edges:
        cols_v.setdefault(c, []).append(r)

    for c, rows_list in cols_v.items():
        rows_sorted = sorted(rows_list)
        start_r = rows_sorted[0]
        prev_r = rows_sorted[0]
        for r_next in rows_sorted[1:]:
            if r_next == prev_r + 1:
                prev_r = r_next
            else:
                wall_idx += 1
                new_walls.append({
                    'id': f'wall-inpaint-{ts}-{wall_idx}',
                    'x1': c * grid_size,
                    'y1': start_r * grid_size,
                    'x2': c * grid_size,
                    'y2': (prev_r + 1) * grid_size,
                    'coverType': 'total'
                })
                start_r = r_next
                prev_r = r_next
        wall_idx += 1
        new_walls.append({
            'id': f'wall-inpaint-{ts}-{wall_idx}',
            'x1': c * grid_size,
            'y1': start_r * grid_size,
            'x2': c * grid_size,
            'y2': (prev_r + 1) * grid_size,
            'coverType': 'total'
        })

    import io
    import base64
    buf = io.BytesIO()
    canvas.save(buf, format='PNG', optimize=True)
    data_url = f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('utf-8')}"

    saved_file = False
    if output_path and output_path not in ('stdout', '-'):
        try:
            os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
            canvas.save(output_path, 'PNG', optimize=True)
            saved_file = True
        except Exception as write_err:
            print(f"Notice: saving to disk failed ({write_err}), using dataUrl", file=sys.stderr)

    result_meta = {
        'ok': True,
        'width': new_w,
        'height': new_h,
        'gridSize': grid_size,
        'offset': {'x': shift_x, 'y': shift_y},
        'newWalls': new_walls,
        'newObjects': new_objects,
        'newRooms': [{'col': room_c, 'row': room_r, 'wCells': room_w, 'hCells': room_h}],
        'dataUrl': data_url,
        'savedFile': saved_file
    }

    return canvas, result_meta

def generate_map(location_type='dungeon', width=2000, height=1500, detail='high', output_path=None, seed=None, prompt='', grid_size=None, meta_json=False):
    gen_func = MAP_GENERATORS.get(location_type.lower(), create_dungeon_map)
    result = gen_func(width=width, height=height, detail=detail, seed=seed, prompt=prompt, grid_size=grid_size)
    if isinstance(result, tuple):
        img, meta = result
    else:
        img, meta = result, {'walls': [], 'objects': []}

    if output_path in ('stdout', '-'):
        import io
        buf = io.BytesIO()
        img.save(buf, format='PNG', optimize=True)
        sys.stdout.buffer.write(buf.getvalue())
        sys.stdout.buffer.flush()
    elif output_path:
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        img.save(output_path, 'PNG', optimize=True)
        print(f"SUCCESS: Map generated at {output_path} ({width}x{height}px)", file=sys.stderr)
        if meta_json:
            print(json.dumps({
                'ok': True,
                'width': width,
                'height': height,
                'walls': meta.get('walls', []),
                'objects': meta.get('objects', [])
            }, ensure_ascii=False))
    return img

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description="D&D Tactical Battlemap Generator")
    parser.add_argument('--mode', type=str, default='full', choices=['full', 'selective'], help='Generation mode (full map or selective inpaint)')
    parser.add_argument('--type', type=str, default='dungeon', choices=['dungeon', 'tavern', 'cave', 'temple', 'forest', 'village', 'house'], help='D&D Location Type')
    parser.add_argument('--width', type=int, default=2000, help='Map width in px')
    parser.add_argument('--height', type=int, default=1500, help='Map height in px')
    parser.add_argument('--detail', type=str, default='high', help='Detail level')
    parser.add_argument('--out', type=str, required=True, help='Output PNG file path')
    parser.add_argument('--grid-size', type=int, default=50, help='Cell size in px')
    parser.add_argument('--seed', type=int, default=None, help='Random seed')
    parser.add_argument('--prompt', type=str, default='', help='Tactical prompt description')
    parser.add_argument('--meta-json', action='store_true', help='Print JSON metadata including auto-generated walls')

    # Selective inpainting CLI arguments
    parser.add_argument('--base-map', type=str, default=None, help='Base map image path')
    parser.add_argument('--selection-col', type=float, default=0, help='Selection box column (in cells)')
    parser.add_argument('--selection-row', type=float, default=0, help='Selection box row (in cells)')
    parser.add_argument('--selection-w', type=float, default=5, help='Selection box width (in cells)')
    parser.add_argument('--selection-h', type=float, default=6, help='Selection box height (in cells)')
    parser.add_argument('--auto-connect', type=lambda x: str(x).lower() in ('true', '1', 'yes'), default=True, help='Auto-connect corridor to nearest room')

    args = parser.parse_args()
    CELL_SIZE = args.grid_size

    if args.mode == 'selective':
        canvas, meta = inpaint_map(
            base_map_path=args.base_map,
            selection_col=args.selection_col,
            selection_row=args.selection_row,
            selection_w=args.selection_w,
            selection_h=args.selection_h,
            prompt=args.prompt,
            auto_connect=args.auto_connect,
            grid_size=args.grid_size,
            output_path=args.out,
            seed=args.seed
        )
        print(json.dumps(meta, ensure_ascii=False))
    else:
        generate_map(
            location_type=args.type,
            width=args.width,
            height=args.height,
            detail=args.detail,
            output_path=args.out,
            seed=args.seed,
            prompt=args.prompt,
            grid_size=args.grid_size,
            meta_json=args.meta_json
        )
