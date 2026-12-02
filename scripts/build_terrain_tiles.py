"""Build offline XYZ terrain tiles and native-resolution elevation sample tiles."""
import argparse
import gzip
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

TILE_SIZE = 256
MIN_ZOOM, MAX_ZOOM = 7, 13
PALETTE = [
    (0, (48, 112, 104)), (35, (81, 142, 110)), (100, (136, 163, 110)),
    (200, (165, 176, 118)), (400, (196, 170, 122)), (800, (170, 134, 101)),
    (1400, (137, 110, 97)), (2200, (237, 226, 209)),
]


def mercator_y(latitude):
    return (1 - math.asinh(math.tan(math.radians(latitude))) / math.pi) / 2


def write_sample_tiles(dem, nodata, output):
    for y in range(0, dem.shape[0], TILE_SIZE):
        for x in range(0, dem.shape[1], TILE_SIZE):
            height = dem[y:y + TILE_SIZE, x:x + TILE_SIZE]
            packed = height.astype(np.int32) + 32768
            pixels = np.zeros((*height.shape, 4), dtype=np.uint8)
            pixels[:, :, 0] = packed >> 8
            pixels[:, :, 1] = packed & 255
            pixels[:, :, 3] = np.where(height == nodata, 0, 255)
            path = output / str(x // TILE_SIZE) / f"{y // TILE_SIZE}.png"
            path.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(pixels).save(path)


def write_xyz(dem, meta, output):
    west, south, east, north = meta["bbox"]
    origin_x, origin_y = meta["origin_lon"], meta["origin_lat"]
    dx, dy = meta["pixel_lon"], meta["pixel_lat"]
    nodata = meta["nodata"]
    levels, colors = zip(*PALETTE)
    distance_x = dx * 111320 * math.cos(math.radians((north + south) / 2))
    distance_y = dy * 111320
    offsets = np.arange(-1, TILE_SIZE + 1) + .5
    for zoom in range(MIN_ZOOM, MAX_ZOOM + 1):
        tiles = 2 ** zoom
        start_x = math.floor((west + 180) / 360 * tiles)
        end_x = math.ceil((east + 180) / 360 * tiles)
        start_y = math.floor(mercator_y(north) * tiles)
        end_y = math.ceil(mercator_y(south) * tiles)
        # Smooth low zooms without pretending the source has finer detail.
        stride = 2 ** max(0, 12 - zoom)
        data = dem[::stride, ::stride] if stride == 1 else np.asarray(
            Image.fromarray(dem.astype(np.float32)).resize(
                (math.ceil(dem.shape[1] / stride), math.ceil(dem.shape[0] / stride)),
                Image.Resampling.BOX,
            )
        )
        scaled_dx, scaled_dy = (east - west) / data.shape[1], (north - south) / data.shape[0]
        for x in range(start_x, end_x):
            target = output / str(zoom) / str(x)
            target.mkdir(parents=True, exist_ok=True)
            lons = ((x + offsets / TILE_SIZE) / tiles) * 360 - 180
            cols = np.clip(((lons - origin_x) / scaled_dx).astype(int), 0, data.shape[1] - 1)
            for y in range(start_y, end_y):
                lats = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (y + offsets / TILE_SIZE) / tiles))))
                rows = np.clip(((origin_y - lats) / scaled_dy).astype(int), 0, data.shape[0] - 1)
                values = data[np.ix_(rows, cols)]
                z = values[1:-1, 1:-1]
                # Elevation tint combined with a northwest hillshade.
                pixel_m = 2 * math.pi * 6378137 * math.cos(math.radians(float(lats[128]))) / (tiles * TILE_SIZE)
                gx = (values[1:-1, 2:].astype(float) - values[1:-1, :-2]) / (2 * max(pixel_m, distance_x))
                gy = (values[2:, 1:-1].astype(float) - values[:-2, 1:-1]) / (2 * max(pixel_m, distance_y))
                shade = np.clip((1 + .58 * (gx + gy)) / np.sqrt(1 + gx*gx + gy*gy), .46, 1.30)
                valid = ((lons[1:-1] >= west) & (lons[1:-1] < east))[None, :] & (
                    (lats[1:-1] > south) & (lats[1:-1] <= north))[:, None] & (z != nodata)
                rgba = np.empty((TILE_SIZE, TILE_SIZE, 4), dtype=np.uint8)
                for channel in range(3):
                    rgba[:, :, channel] = np.clip(np.interp(z, levels, [c[channel] for c in colors]) * shade, 0, 255)
                rgba[:, :, 3] = np.where(valid, 255, 0)
                Image.fromarray(rgba).save(target / f"{y}.webp", quality=78, method=3)
        print(f"z{zoom}: {(end_x-start_x)*(end_y-start_y)} tiles", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dem_metadata", type=Path)
    parser.add_argument("maps", type=Path, help="Map asset directory containing sr4-terrain.json")
    args = parser.parse_args()
    meta = json.loads(args.dem_metadata.read_text(encoding="utf-8"))
    current = args.maps / "sr4-terrain.json"
    manifest = json.loads(current.read_text(encoding="utf-8"))
    if meta["source_sha256"] != manifest["source_sha256"] or meta["bbox"] != manifest["extent"]:
        raise ValueError("DEM source or extent differs from the active map")
    if (meta["crs"], meta["dtype"], meta["byteorder"], meta["row_direction"]) != (
        "EPSG:4326", "int16", "little", "north_to_south",
    ):
        raise ValueError("Expected a north-to-south EPSG:4326 int16 DEM")
    raw = gzip.decompress((args.dem_metadata.parent / meta["data_file"]).read_bytes())
    dem = np.frombuffer(raw, dtype="<i2").reshape(meta["height"], meta["width"])
    # Current input rasters have complete coverage. Preserve nodata in numeric tiles and
    # reject incomplete rasters rather than averaging their sentinel into the color layer.
    if np.any(dem == meta["nodata"]):
        raise ValueError("Pyramid generation currently requires a DEM without missing cells")
    tiles = args.maps / "elevation" / ("v1-" + meta["source_sha256"][:16])
    write_xyz(dem, meta, tiles / "xyz")
    write_sample_tiles(dem, meta["nodata"], tiles / "values")
    manifest["pyramid"] = {
        "version": 1, "minZoom": MIN_ZOOM, "maxZoom": MAX_ZOOM,
        "sampleTileSize": TILE_SIZE, "width": meta["width"], "height": meta["height"],
        "pixelLon": meta["pixel_lon"], "pixelLat": meta["pixel_lat"],
        "minimum": int(dem.min()), "maximum": int(dem.max()),
    }
    current.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
