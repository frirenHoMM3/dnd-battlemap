"""
Procedural World Map Generator for D&D Battlemap VTT
Generates high-resolution geological terrain maps with continents, oceans,
mountains, forests, plains, rivers, and deserts.

Outputs PNG image and returns JSON metadata.
"""

import sys
import os
import argparse
import random
import math
import json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance
import scipy.ndimage as ndimage

def generate_fractal_noise(width, height, octaves=6, persistence=0.5, lacunarity=2.0, seed=None):
    """
    Generates high quality 2D fractal noise using smooth cubic/spline upsampled random grids.
    Fast and 100% vectorized in NumPy + SciPy.
    """
    if seed is not None:
        rng = np.random.default_rng(seed)
    else:
        rng = np.random.default_rng()

    # Base grid size
    total = np.zeros((height, width), dtype=np.float32)
    max_val = 0.0
    amplitude = 1.0
    freq_scale = 1.0

    min_dim = min(width, height)
    base_step = max(4, min_dim // 16)

    for oct_idx in range(octaves):
        step = max(2, int(base_step / freq_scale))
        gh = max(2, int(math.ceil(height / step)) + 1)
        gw = max(2, int(math.ceil(width / step)) + 1)

        # Random values at grid nodes
        grid = rng.standard_normal((gh, gw)).astype(np.float32)

        # Smooth spline interpolation using scipy zoom
        zoom_y = height / ((gh - 1) * step) * step / (height / (gh - 1))
        # Better: directly zoom grid to (height, width)
        zoom_factors = (height / gh, width / gw)
        upsampled = ndimage.zoom(grid, zoom_factors, order=2, mode='reflect')
        # Crop or pad to exact dimensions
        upsampled = upsampled[:height, :width]
        if upsampled.shape != (height, width):
            h_pad = height - upsampled.shape[0]
            w_pad = width - upsampled.shape[1]
            upsampled = np.pad(upsampled, ((0, max(0, h_pad)), (0, max(0, w_pad))), mode='edge')[:height, :width]

        total += upsampled * amplitude
        max_val += amplitude
        amplitude *= persistence
        freq_scale *= lacunarity

    # Normalize to [0.0, 1.0]
    t_min = total.min()
    t_max = total.max()
    if t_max > t_min:
        total = (total - t_min) / (t_max - t_min)
    else:
        total = np.zeros((height, width), dtype=np.float32)

    return total


def apply_theme_mask(heightmap, theme, width, height, rng):
    """
    Applies landmass shaping mask based on the chosen theme.
    """
    y, x = np.ogrid[:height, :width]
    cx = width / 2.0
    cy = height / 2.0
    # Normalized radial distance [0, 1]
    dx = (x - cx) / (width / 2.0)
    dy = (y - cy) / (height / 2.0)
    dist = np.sqrt(dx * dx + dy * dy)

    if theme == 'archipelago':
        # Many island clusters, water level high
        mask = 1.0 - 0.45 * np.clip(dist * 0.8, 0.0, 1.0)
        hm = heightmap * mask
        # Lower baseline so mostly water with scattered island chains
        hm = (hm - 0.12) / 0.88
        return np.clip(hm, 0.0, 1.0)

    elif theme == 'pangea':
        # Single central continent
        falloff = np.clip(1.0 - (dist / 1.15) ** 2, 0.0, 1.0)
        falloff = falloff ** 1.3
        hm = heightmap * 0.6 + falloff * 0.55
        return np.clip(hm, 0.0, 1.0)

    elif theme == 'desert_realms':
        # Vast arid continent with large central landmass
        falloff = np.clip(1.0 - (dist / 1.3) ** 2.2, 0.0, 1.0)
        hm = heightmap * 0.7 + falloff * 0.4
        return np.clip(hm, 0.0, 1.0)

    elif theme == 'continents':
        # 2 to 3 distinct continental masses
        # Multiple falloff centers
        c1x, c1y = width * 0.32, height * 0.45
        c2x, c2y = width * 0.70, height * 0.55
        d1 = np.sqrt(((x - c1x)/(width*0.4))**2 + ((y - c1y)/(height*0.45))**2)
        d2 = np.sqrt(((x - c2x)/(width*0.38))**2 + ((y - c2y)/(height*0.42))**2)
        m1 = np.clip(1.0 - d1**2, 0.0, 1.0)
        m2 = np.clip(1.0 - d2**2, 0.0, 1.0)
        continent_mask = np.maximum(m1, m2)
        hm = heightmap * 0.65 + continent_mask * 0.45
        return np.clip(hm, 0.0, 1.0)

    else:
        # 'fantasy' default: Great northern and southern lands, central seas and bays
        # Edge falloff so ocean surrounds borders
        edge_x = np.minimum(x, width - 1 - x) / (width * 0.12)
        edge_y = np.minimum(y, height - 1 - y) / (height * 0.12)
        edge_dist = np.minimum(edge_x, edge_y)
        edge_mask = np.clip(edge_dist, 0.0, 1.0)
        edge_mask = edge_mask ** 0.6

        hm = heightmap * (0.35 + 0.65 * edge_mask)
        return np.clip(hm, 0.0, 1.0)


def generate_rivers(heightmap, moisture, width, height, seed, num_springs=14):
    """
    Traces natural river courses downhill from high elevation sources to oceans.
    Returns river mask and list of river paths.
    """
    rng = random.Random(seed)
    sea_level = 0.42

    land_coords = np.argwhere(heightmap >= sea_level)
    if len(land_coords) == 0:
        return np.zeros((height, width), dtype=np.float32), []

    # River springs in higher altitudes
    p80 = float(np.percentile(heightmap[heightmap >= sea_level], 75))
    candidates = np.argwhere((heightmap >= p80) & (heightmap < 0.92))
    if len(candidates) < 10:
        candidates = np.argwhere(heightmap >= sea_level + 0.15)
    if len(candidates) == 0:
        return np.zeros((height, width), dtype=np.float32), []

    # Sample springs
    indices = list(range(len(candidates)))
    rng.shuffle(indices)
    spring_indices = indices[:min(num_springs * 4, len(indices))]

    river_mask = np.zeros((height, width), dtype=np.float32)
    river_paths = []

    for s_idx in spring_indices:
        if len(river_paths) >= num_springs:
            break

        sy, sx = candidates[s_idx]
        path = [(int(sx), int(sy))]
        cy, cx = int(sy), int(sx)
        visited = {(cx, cy)}

        for _ in range(800):
            # Look for steepest descent in 8-neighborhood
            best_n = None
            min_h = heightmap[cy, cx]

            # Jitter order of neighbors
            nbrs = [
                (-1, -1), (-1, 0), (-1, 1),
                (0, -1),           (0, 1),
                (1, -1),  (1, 0),  (1, 1)
            ]
            rng.shuffle(nbrs)

            for dy, dx in nbrs:
                ny, nx = cy + dy, cx + dx
                if 0 <= ny < height and 0 <= nx < width:
                    if (nx, ny) not in visited:
                        nh = heightmap[ny, nx]
                        if nh < min_h:
                            min_h = nh
                            best_n = (nx, ny)

            # If no direct descent, search up to radius 3 for lower terrain (depression breaching)
            if best_n is None:
                for r in range(2, 4):
                    ring_nbrs = []
                    for dy in range(-r, r + 1):
                        for dx in range(-r, r + 1):
                            if max(abs(dy), abs(dx)) == r:
                                ring_nbrs.append((dy, dx))
                    rng.shuffle(ring_nbrs)
                    for dy, dx in ring_nbrs:
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < height and 0 <= nx < width and (nx, ny) not in visited:
                            if heightmap[ny, nx] < heightmap[cy, cx]:
                                best_n = (nx, ny)
                                break
                    if best_n is not None:
                        break

            if best_n is None:
                break

            cx, cy = best_n
            visited.add((cx, cy))
            path.append((cx, cy))

            # Stop when reaching sea
            if heightmap[cy, cx] <= sea_level:
                break

        if len(path) >= 15:
            river_paths.append(path)

    # Render rivers onto mask with progressive width
    for path in river_paths:
        p_len = len(path)
        for i, (px, py) in enumerate(path):
            flow_progress = i / max(1, p_len - 1)
            radius = int(1 + flow_progress * 3.5)
            y1 = max(0, py - radius)
            y2 = min(height, py + radius + 1)
            x1 = max(0, px - radius)
            x2 = min(width, px + radius + 1)
            river_mask[y1:y2, x1:x2] = 1.0

    return river_mask, river_paths


def calculate_hillshade(heightmap, azimuth=315.0, altitude=45.0):
    """
    Calculates directional hillshade relief using Sobel gradients.
    """
    az_rad = math.radians(azimuth)
    alt_rad = math.radians(altitude)

    # Gradients
    gy, gx = np.gradient(heightmap * 140.0)

    slope = np.pi / 2.0 - np.arctan(np.sqrt(gx * gx + gy * gy))
    aspect = np.arctan2(-gx, gy)

    shaded = (
        np.sin(alt_rad) * np.sin(slope)
        + np.cos(alt_rad) * np.cos(slope) * np.cos(az_rad - aspect)
    )
    shaded = np.clip(shaded, 0.0, 1.0)
    return shaded


def render_world_map(width=2400, height=1600, seed=None, theme='fantasy'):
    """
    Full procedural geological world map generation.
    Returns PIL Image, metadata dictionary.
    """
    if seed is None:
        seed = random.randint(100000, 999999)

    rng = np.random.default_rng(seed)

    # 1. Heightmap generation
    # Multi-octave fBm
    raw_h = generate_fractal_noise(width, height, octaves=6, persistence=0.52, lacunarity=2.05, seed=seed)
    # Apply theme shaping
    h = apply_theme_mask(raw_h, theme, width, height, rng)

    # 2. Moisture generation
    raw_m = generate_fractal_noise(width, height, octaves=4, persistence=0.55, lacunarity=2.0, seed=seed + 777)
    # Proximity to ocean increases moisture
    land_mask = (h >= 0.40)
    sea_mask = ~land_mask

    # Distance to water
    dist_to_sea = ndimage.distance_transform_edt(land_mask)
    max_d = np.max(dist_to_sea) if np.max(dist_to_sea) > 0 else 1.0
    coastal_humidity = 1.0 - np.clip(dist_to_sea / (max_d * 0.45), 0.0, 0.85)

    if theme == 'desert_realms':
        moisture = np.clip(raw_m * 0.45 + coastal_humidity * 0.25 - 0.15, 0.0, 1.0)
    else:
        moisture = np.clip(raw_m * 0.65 + coastal_humidity * 0.35, 0.0, 1.0)

    # 3. Temperature gradient (Latitude cold at north/south + altitude penalty)
    y_coords = np.linspace(-1.0, 1.0, height)[:, None]
    lat_temp = 1.0 - (y_coords ** 2) * 0.65
    temp = np.clip(lat_temp - (h - 0.40) * 0.7, 0.0, 1.0)

    # 4. Generate rivers
    river_mask, river_paths = generate_rivers(h, moisture, width, height, seed, num_springs=16)

    # 5. Hillshading
    hillshade = calculate_hillshade(h, azimuth=315.0, altitude=48.0)
    hillshade = ndimage.gaussian_filter(hillshade, sigma=0.8)

    # 6. Biome classification and base color RGB arrays
    img_rgb = np.zeros((height, width, 3), dtype=np.float32)

    # Biome color definitions (RGB float [0, 1])
    C_DEEP_OCEAN     = np.array([22, 52, 92], dtype=np.float32) / 255.0
    C_MID_OCEAN      = np.array([36, 88, 142], dtype=np.float32) / 255.0
    C_SHALLOW_OCEAN  = np.array([56, 132, 185], dtype=np.float32) / 255.0
    C_COAST_SHELF    = np.array([88, 168, 204], dtype=np.float32) / 255.0
    C_BEACH          = np.array([226, 205, 155], dtype=np.float32) / 255.0
    C_DESERT         = np.array([230, 196, 126], dtype=np.float32) / 255.0
    C_SAVANNA        = np.array([184, 186, 102], dtype=np.float32) / 255.0
    C_PLAINS         = np.array([96, 162, 68], dtype=np.float32) / 255.0
    C_GRASSLAND_LUSH = np.array([72, 146, 54], dtype=np.float32) / 255.0
    C_FOREST         = np.array([38, 104, 48], dtype=np.float32) / 255.0
    C_DENSE_FOREST   = np.array([24, 76, 36], dtype=np.float32) / 255.0
    C_TAIGA          = np.array([42, 85, 75], dtype=np.float32) / 255.0
    C_HILLS          = np.array([140, 142, 108], dtype=np.float32) / 255.0
    C_MOUNTAINS      = np.array([112, 108, 102], dtype=np.float32) / 255.0
    C_HIGH_PEAKS     = np.array([168, 166, 162], dtype=np.float32) / 255.0
    C_SNOW           = np.array([242, 246, 252], dtype=np.float32) / 255.0
    C_TUNDRA         = np.array([178, 186, 172], dtype=np.float32) / 255.0

    # Masks
    m_deep_ocean = (h < 0.22)
    m_mid_ocean = (h >= 0.22) & (h < 0.32)
    m_shallow_ocean = (h >= 0.32) & (h < 0.38)
    m_coast_shelf = (h >= 0.38) & (h < 0.40)
    m_beach = (h >= 0.40) & (h < 0.43)

    # Land biomes
    m_land = (h >= 0.43)
    m_snow = m_land & ((h >= 0.84) | ((h >= 0.75) & (temp < 0.32)))
    m_high_peaks = m_land & (h >= 0.76) & ~m_snow
    m_mountains = m_land & (h >= 0.68) & (h < 0.76) & ~m_snow
    m_hills = m_land & (h >= 0.60) & (h < 0.68) & ~m_snow

    # Lowlands (h between 0.43 and 0.60)
    m_lowlands = m_land & (h < 0.60)
    m_desert = m_lowlands & (moisture < 0.28) & (temp >= 0.45)
    m_tundra = m_lowlands & (temp < 0.28) & ~m_snow
    m_savanna = m_lowlands & (moisture >= 0.28) & (moisture < 0.42) & (temp >= 0.45)
    m_plains = m_lowlands & (((moisture >= 0.42) & (moisture < 0.60)) | ((moisture < 0.42) & (temp < 0.45) & ~m_tundra))
    m_forest = m_lowlands & (moisture >= 0.60) & (moisture < 0.78) & ~m_tundra
    m_dense_forest = m_lowlands & (moisture >= 0.78) & ~m_tundra

    # Paint biomes
    img_rgb[m_deep_ocean] = C_DEEP_OCEAN
    img_rgb[m_mid_ocean] = C_MID_OCEAN
    img_rgb[m_shallow_ocean] = C_SHALLOW_OCEAN
    img_rgb[m_coast_shelf] = C_COAST_SHELF
    img_rgb[m_beach] = C_BEACH
    img_rgb[m_desert] = C_DESERT
    img_rgb[m_tundra] = C_TUNDRA
    img_rgb[m_savanna] = C_SAVANNA
    img_rgb[m_plains] = C_PLAINS
    img_rgb[m_forest] = C_FOREST
    img_rgb[m_dense_forest] = C_DENSE_FOREST
    img_rgb[m_hills] = C_HILLS
    img_rgb[m_mountains] = C_MOUNTAINS
    img_rgb[m_high_peaks] = C_HIGH_PEAKS
    img_rgb[m_snow] = C_SNOW

    # Apply hillshading to land
    land_shade = hillshade[..., None]
    # Modulate land brightness
    land_shaded = img_rgb * (0.55 + 0.9 * land_shade)
    # Blend shaded land with unshaded ocean (ocean gets subtle bathymetry)
    ocean_shade = 0.85 + 0.3 * (h[..., None] / 0.40)
    ocean_shaded = img_rgb * np.clip(ocean_shade, 0.7, 1.1)

    full_rgb = np.where(land_mask[..., None], land_shaded, ocean_shaded)
    full_rgb = np.clip(full_rgb, 0.0, 1.0)

    # 7. Add rivers
    C_RIVER = np.array([48, 118, 168], dtype=np.float32) / 255.0
    is_river = (river_mask > 0.5) & land_mask
    full_rgb[is_river] = C_RIVER

    # Convert to PIL Image
    base_img = Image.fromarray((full_rgb * 255.0).astype(np.uint8), mode='RGB')

    # 8. Cartographic Embellishments with Pillow & OpenCV/SciPy
    # A. Coastline wave contours (ripple lines around land)
    dist_from_coast = ndimage.distance_transform_edt(sea_mask)
    wave_overlay = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    wave_draw = ImageDraw.Draw(wave_overlay)

    # Ripple bands at 3px, 9px, 18px in the sea
    for dist_px, alpha in [(3.0, 110), (9.0, 65), (18.0, 35)]:
        wave_band = (np.abs(dist_from_coast - dist_px) < 1.2) & sea_mask
        y_pts, x_pts = np.where(wave_band)
        # Fast point draw or mask composite
        if len(x_pts) > 0:
            band_mask = Image.fromarray((wave_band * alpha).astype(np.uint8), mode='L')
            band_color = Image.new('RGBA', (width, height), (220, 245, 255, 255))
            wave_overlay.paste(band_color, (0, 0), band_mask)

    base_img = Image.alpha_composite(base_img.convert('RGBA'), wave_overlay).convert('RGB')

    # B. Subtle Parchment / Vignette Frame
    frame_overlay = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    frame_draw = ImageDraw.Draw(frame_overlay)

    # Double antique border neatline
    border_margin = 16
    frame_draw.rectangle(
        [border_margin, border_margin, width - border_margin, height - border_margin],
        outline=(55, 42, 28, 220), width=4
    )
    frame_draw.rectangle(
        [border_margin + 6, border_margin + 6, width - border_margin - 6, height - border_margin - 6],
        outline=(160, 138, 92, 180), width=2
    )

    # Corner decorative brackets
    bracket_size = 32
    for cx_b, cy_b in [
        (border_margin + 6, border_margin + 6),
        (width - border_margin - 6, border_margin + 6),
        (border_margin + 6, height - border_margin - 6),
        (width - border_margin - 6, height - border_margin - 6)
    ]:
        frame_draw.rectangle([cx_b - 8, cy_b - 8, cx_b + 8, cy_b + 8], fill=(62, 48, 30, 240), outline=(218, 185, 115, 240), width=2)

    # C. Compass Rose watermark in ocean area
    # Find a good open ocean coordinate for compass
    compass_x, compass_y = int(width * 0.12), int(height * 0.85)
    if h[compass_y, compass_x] > 0.38:
        # Fallback to top-right
        compass_x, compass_y = int(width * 0.88), int(height * 0.15)

    cr = 45
    # Compass circle
    frame_draw.ellipse([compass_x - cr, compass_y - cr, compass_x + cr, compass_y + cr], outline=(40, 60, 90, 160), width=2)
    frame_draw.ellipse([compass_x - cr + 8, compass_y - cr + 8, compass_x + cr - 8, compass_y + cr - 8], outline=(70, 100, 140, 130), width=1)
    # North needle
    frame_draw.polygon([(compass_x, compass_y - cr - 10), (compass_x - 8, compass_y), (compass_x, compass_y - 4)], fill=(180, 45, 45, 220))
    frame_draw.polygon([(compass_x, compass_y - cr - 10), (compass_x + 8, compass_y), (compass_x, compass_y - 4)], fill=(220, 85, 85, 220))
    # South needle
    frame_draw.polygon([(compass_x, compass_y + cr + 10), (compass_x - 8, compass_y), (compass_x, compass_y + 4)], fill=(60, 75, 100, 200))
    frame_draw.polygon([(compass_x, compass_y + cr + 10), (compass_x + 8, compass_y), (compass_x, compass_y + 4)], fill=(120, 145, 175, 200))
    # East & West
    frame_draw.polygon([(compass_x + cr + 10, compass_y), (compass_x, compass_y - 6), (compass_x + 4, compass_y)], fill=(160, 140, 100, 200))
    frame_draw.polygon([(compass_x - cr - 10, compass_y), (compass_x, compass_y - 6), (compass_x - 4, compass_y)], fill=(160, 140, 100, 200))
    frame_draw.text((compass_x, compass_y - cr - 24), "N", fill=(220, 230, 245, 230), anchor="mm")

    # Composite frame overlay
    base_img = Image.alpha_composite(base_img.convert('RGBA'), frame_overlay).convert('RGB')

    # 9. Compute Biome Statistics
    total_pixels = width * height
    biomes_data = [
        {"code": "deep_ocean", "name": "Глубокий океан", "color": "#16345c", "percent": round(float(np.sum(m_deep_ocean) / total_pixels * 100), 1)},
        {"code": "shallow_water", "name": "Мелководье и заливы", "color": "#3884b9", "percent": round(float(np.sum(m_mid_ocean | m_shallow_ocean | m_coast_shelf) / total_pixels * 100), 1)},
        {"code": "beach", "name": "Побережье и пляжи", "color": "#e2cd9b", "percent": round(float(np.sum(m_beach) / total_pixels * 100), 1)},
        {"code": "plains", "name": "Зеленые равнины", "color": "#60a244", "percent": round(float(np.sum(m_plains | m_savanna) / total_pixels * 100), 1)},
        {"code": "forest", "name": "Дремучие леса", "color": "#184c24", "percent": round(float(np.sum(m_forest | m_dense_forest) / total_pixels * 100), 1)},
        {"code": "desert", "name": "Пустыни и пустоши", "color": "#e6c47e", "percent": round(float(np.sum(m_desert) / total_pixels * 100), 1)},
        {"code": "mountains", "name": "Горные хребты", "color": "#706c66", "percent": round(float(np.sum(m_hills | m_mountains | m_high_peaks) / total_pixels * 100), 1)},
        {"code": "snow_peaks", "name": "Снежные вершины", "color": "#f2f6fc", "percent": round(float(np.sum(m_snow | m_tundra) / total_pixels * 100), 1)}
    ]

    # 10. Intelligent Placement of Initial POIs on Viable Land
    pois = []
    # Find candidate locations
    plains_pts = np.argwhere(m_plains)
    forest_pts = np.argwhere(m_forest)
    mountain_pts = np.argwhere(m_mountains)
    coast_pts = np.argwhere(m_beach)
    desert_pts = np.argwhere(m_desert)

    def pick_point(pts_array, default_x, default_y):
        if len(pts_array) > 0:
            idx = rng.integers(0, len(pts_array))
            py, px = pts_array[idx]
            return int(px), int(py)
        return int(default_x), int(default_y)

    cap_x, cap_y = pick_point(plains_pts, width * 0.5, height * 0.5)
    pois.append({
        "id": f"poi-cap-{seed}",
        "name": "Столица Серебряного Престола",
        "type": "city",
        "x": cap_x,
        "y": cap_y,
        "icon": "👑",
        "description": "Величественная белокаменная столица срединного королевства, защищенная высокими крепостными стенами.",
        "battlemapSeed": seed + 101,
        "battlemapType": "temple"
    })

    port_x, port_y = pick_point(coast_pts, width * 0.35, height * 0.45)
    pois.append({
        "id": f"poi-port-{seed}",
        "name": "Портовый Город Морской Бриз",
        "type": "city",
        "x": port_x,
        "y": port_y,
        "icon": "⚓",
        "description": "Шумная гавань с деревянными пирсами, складами специй и знаменитой таверной мореходов.",
        "battlemapSeed": seed + 202,
        "battlemapType": "tavern"
    })

    cave_x, cave_y = pick_point(mountain_pts, width * 0.65, height * 0.4)
    pois.append({
        "id": f"poi-cave-{seed}",
        "name": "Забытая Пещера Гоблинов",
        "type": "cave",
        "x": cave_x,
        "y": cave_y,
        "icon": "🕳️",
        "description": "Темный разлом в скале, из которого тянет сыростью и запахом серы. Местные жители боятся подходить сюда.",
        "battlemapSeed": seed + 303,
        "battlemapType": "cave"
    })

    vil_x, vil_y = pick_point(forest_pts, width * 0.45, height * 0.6)
    pois.append({
        "id": f"poi-vil-{seed}",
        "name": "Деревня Озерный Край",
        "type": "village",
        "x": vil_x,
        "y": vil_y,
        "icon": "🏘️",
        "description": "Уютное поселение дровосеков и охотников на краю векового дубового бора.",
        "battlemapSeed": seed + 404,
        "battlemapType": "house"
    })

    ruins_source = desert_pts if len(desert_pts) > 0 else mountain_pts
    ruin_x, ruin_y = pick_point(ruins_source, width * 0.7, height * 0.7)
    pois.append({
        "id": f"poi-ruin-{seed}",
        "name": "Руины Цитадели Дракона",
        "type": "ruins",
        "x": ruin_x,
        "y": ruin_y,
        "icon": "🏰",
        "description": "Полуразрушенная древняя крепость забытой династии, скрывающая подземелья с ловушками и сокровищами.",
        "battlemapSeed": seed + 505,
        "battlemapType": "dungeon"
    })

    # Recommended party token start point (near the capital or a safe village)
    party_start = {"x": cap_x + 35, "y": cap_y + 30}

    metadata = {
        "ok": True,
        "seed": seed,
        "theme": theme,
        "dimensions": {"w": width, "h": height},
        "width": width,
        "height": height,
        "biomes": biomes_data,
        "riversCount": len(river_paths),
        "pois": pois,
        "partyToken": party_start
    }

    return base_img, metadata


def main():
    parser = argparse.ArgumentParser(description="Procedural World Map Generator for D&D Battlemap VTT")
    parser.add_argument("--width", type=int, default=2400, help="Map image width in pixels (default: 2400)")
    parser.add_argument("--height", type=int, default=1600, help="Map image height in pixels (default: 1600)")
    parser.add_argument("--seed", type=int, default=None, help="Generation seed integer (optional)")
    parser.add_argument("--theme", type=str, default="fantasy", choices=["fantasy", "continents", "archipelago", "pangea", "desert_realms"], help="Geographical world theme")
    parser.add_argument("--out", type=str, default="", help="Output path (or 'stdout' for binary PNG)")
    parser.add_argument("--id", type=str, default="", help="Map identifier (used in default filename)")

    args = parser.parse_args()

    width = max(800, min(4800, args.width))
    height = max(600, min(3600, args.height))
    theme = args.theme
    seed = args.seed if args.seed is not None else random.randint(100000, 999999)
    map_id = args.id if args.id else f"wm_{seed}_{int(random.random()*10000)}"

    # Generate the map
    img, metadata = render_world_map(width=width, height=height, seed=seed, theme=theme)
    metadata["id"] = map_id

    # Determine output mode
    if args.out == "stdout":
        img.save(sys.stdout.buffer, format="PNG", optimize=True)
    else:
        # Determine target file path
        if args.out:
            out_path = os.path.abspath(args.out)
        else:
            # Default to public/maps/world_map_<id>.png
            base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
            maps_dir = os.path.join(base_dir, "public", "maps")
            os.makedirs(maps_dir, exist_ok=True)
            out_path = os.path.join(maps_dir, f"world_map_{map_id}.png")

        # Ensure directory exists
        try:
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            img.save(out_path, format="PNG", optimize=True)
            rel_url = f"/maps/world_map_{map_id}.png"
            metadata["url"] = rel_url
            metadata["filePath"] = out_path
        except (PermissionError, OSError) as e:
            import io as pyio
            import base64
            buf = pyio.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            b64_str = base64.b64encode(buf.getvalue()).decode('utf-8')
            metadata["url"] = f"data:image/png;base64,{b64_str}"
            metadata["base64"] = b64_str
            metadata["filePath"] = out_path
            metadata["warning"] = f"Saved as Data URL due to disk write limitation: {str(e)}"

        # Print JSON metadata to stdout
        print(json.dumps(metadata, ensure_ascii=False))


if __name__ == "__main__":
    main()
