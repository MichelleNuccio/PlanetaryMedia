#!/usr/bin/env python3
"""Propagate the local GNSS OMM snapshot and display a true-scale 3D Earth view."""

from __future__ import annotations

import argparse
import csv
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

import cartopy.io.shapereader as shapereader
import matplotlib.pyplot as plt
import numpy as np
import shapely
from matplotlib.colors import to_rgba
from matplotlib.lines import Line2D
from sgp4.api import SGP4_ERRORS, Satrec, jday
from sgp4.omm import initialize


ROOT = Path(__file__).resolve().parent
DEFAULT_DATA = ROOT.parents[1] / "data" / "gnss_satellites.csv"
EARTH_EQUATORIAL_RADIUS_KM = 6378.137
EARTH_POLAR_RADIUS_KM = 6356.752314245
EARTH_MEAN_RADIUS_KM = 6371.0088
OMM_FIELDS = (
    "OBJECT_NAME",
    "OBJECT_ID",
    "EPOCH",
    "MEAN_MOTION",
    "ECCENTRICITY",
    "INCLINATION",
    "RA_OF_ASC_NODE",
    "ARG_OF_PERICENTER",
    "MEAN_ANOMALY",
    "EPHEMERIS_TYPE",
    "CLASSIFICATION_TYPE",
    "NORAD_CAT_ID",
    "ELEMENT_SET_NO",
    "REV_AT_EPOCH",
    "BSTAR",
    "MEAN_MOTION_DOT",
    "MEAN_MOTION_DDOT",
)
CONSTELLATION_COLORS = {
    "GPS": "#59a5ff",
    "GLONASS": "#ff7878",
    "Galileo": "#b18cff",
    "BeiDou": "#ffd166",
    "QZSS": "#54d6bd",
    "NavIC": "#ff9f55",
    "SBAS": "#d9e36f",
}
STATUS_LABELS = {
    "+": "Operativo",
    "P": "Parzialmente operativo",
    "B": "Riserva",
    "S": "Spare",
}
STATUS_MARKERS = {"+": "o", "P": "^", "B": "s", "S": "D"}
STATUS_ALPHA = {"+": 1.0, "P": 0.9, "B": 0.7, "S": 0.6}


@dataclass(frozen=True)
class SatellitePosition:
    name: str
    catalog_id: int
    constellation: str
    status: str
    x_km: float
    y_km: float
    z_km: float
    latitude_deg: float
    longitude_deg: float
    altitude_km: float


def parse_utc_time(value: str) -> datetime:
    normalized = value.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError as error:
        raise argparse.ArgumentTypeError(
            "Usa una data ISO 8601, per esempio 2026-12-06T22:00:00Z."
        ) from error
    if parsed.tzinfo is None:
        raise argparse.ArgumentTypeError("La data deve includere un fuso orario UTC.")
    return parsed.astimezone(timezone.utc)


def constellation_for_name(name: str) -> str:
    normalized = name.upper()
    if normalized.startswith("GPS "):
        return "GPS"
    if normalized.startswith("COSMOS "):
        return "GLONASS"
    if normalized.startswith("BEIDOU"):
        return "BeiDou"
    if normalized.startswith("QZS-"):
        return "QZSS"
    if normalized.startswith(("IRNSS-", "NVS-")):
        return "NavIC"
    if "GALILEO" in normalized or normalized.startswith("GSAT0"):
        return "Galileo"
    return "SBAS"


def gmst_angle_radians(julian_day: float, day_fraction: float) -> float:
    centuries = (julian_day + day_fraction - 2451545.0) / 36525.0
    sidereal_seconds = (
        67310.54841
        + (876600.0 * 3600.0 + 8640184.812866) * centuries
        + 0.093104 * centuries**2
        - 6.2e-6 * centuries**3
    )
    return math.radians((sidereal_seconds / 240.0) % 360.0)


def teme_to_ecef(position_teme: Sequence[float], gmst: float) -> tuple[float, float, float]:
    x_teme, y_teme, z_teme = position_teme
    cosine = math.cos(gmst)
    sine = math.sin(gmst)
    return (
        cosine * x_teme + sine * y_teme,
        -sine * x_teme + cosine * y_teme,
        z_teme,
    )


def load_positions(csv_path: Path, moment: datetime) -> list[SatellitePosition]:
    jd, day_fraction = jday(
        moment.year,
        moment.month,
        moment.day,
        moment.hour,
        moment.minute,
        moment.second + moment.microsecond / 1_000_000,
    )
    gmst = gmst_angle_radians(jd, day_fraction)
    positions: list[SatellitePosition] = []

    with csv_path.open(newline="", encoding="utf-8") as file:
        reader = csv.DictReader(file)
        missing_fields = set(OMM_FIELDS) - set(reader.fieldnames or ())
        if missing_fields:
            raise ValueError(
                f"Il CSV non contiene i campi OMM richiesti: {', '.join(sorted(missing_fields))}"
            )

        for line_number, row in enumerate(reader, start=2):
            name = row["OBJECT_NAME"]
            catalog_id = int(row["NORAD_CAT_ID"])
            status = row["OPS_STATUS"]
            if status not in STATUS_LABELS:
                raise ValueError(
                    f"Stato operativo non riconosciuto alla riga {line_number}: {status!r}"
                )

            satellite = Satrec()
            omm_record = {field: row[field] for field in OMM_FIELDS}
            try:
                initialize(satellite, omm_record)
            except (KeyError, TypeError, ValueError) as error:
                raise ValueError(
                    f"OMM non valido per NORAD {catalog_id} ({name}), riga {line_number}: {error}"
                ) from error

            error_code, position_teme, _velocity = satellite.sgp4(jd, day_fraction)
            if error_code:
                explanation = SGP4_ERRORS.get(error_code, f"errore SGP4 {error_code}")
                raise RuntimeError(
                    f"SGP4 non ha propagato NORAD {catalog_id} ({name}): {explanation}"
                )

            x_km, y_km, z_km = teme_to_ecef(position_teme, gmst)
            horizontal_distance = math.hypot(x_km, y_km)
            longitude_deg = math.degrees(math.atan2(y_km, x_km))
            latitude_deg = math.degrees(math.atan2(z_km, horizontal_distance))
            altitude_km = math.sqrt(x_km**2 + y_km**2 + z_km**2) - EARTH_MEAN_RADIUS_KM
            positions.append(
                SatellitePosition(
                    name=name,
                    catalog_id=catalog_id,
                    constellation=constellation_for_name(name),
                    status=status,
                    x_km=x_km,
                    y_km=y_km,
                    z_km=z_km,
                    latitude_deg=latitude_deg,
                    longitude_deg=longitude_deg,
                    altitude_km=altitude_km,
                )
            )

    if not positions:
        raise ValueError(f"Nessun satellite trovato in {csv_path}.")
    return positions


def land_geometry():
    land_path = shapereader.natural_earth(
        resolution="110m",
        category="physical",
        name="land",
    )
    geometries = list(shapereader.Reader(land_path).geometries())
    if not geometries:
        raise RuntimeError("Il dataset Natural Earth non contiene geometrie terrestri.")
    return shapely.union_all(geometries)


def earth_mesh(land):
    latitudes_deg = np.linspace(-90, 90, 121)
    longitudes_deg = np.linspace(-180, 180, 241)
    longitude_grid_deg, latitude_grid_deg = np.meshgrid(longitudes_deg, latitudes_deg)
    longitude_grid = np.radians(longitude_grid_deg)
    latitude_grid = np.radians(latitude_grid_deg)
    cos_latitude = np.cos(latitude_grid)
    x = EARTH_EQUATORIAL_RADIUS_KM * cos_latitude * np.cos(longitude_grid)
    y = EARTH_EQUATORIAL_RADIUS_KM * cos_latitude * np.sin(longitude_grid)
    z = EARTH_POLAR_RADIUS_KM * np.sin(latitude_grid)

    is_land = shapely.contains_xy(land, longitude_grid_deg, latitude_grid_deg)
    facecolors = np.empty((*is_land.shape, 4), dtype=float)
    facecolors[:] = to_rgba("#10283b")
    facecolors[is_land] = to_rgba("#537b63")
    return x, y, z, facecolors


def draw_graticule(axis) -> None:
    for longitude_deg in range(-150, 180, 30):
        latitudes = np.linspace(-90, 90, 181)
        longitude = math.radians(longitude_deg)
        latitude = np.radians(latitudes)
        axis.plot(
            EARTH_EQUATORIAL_RADIUS_KM * np.cos(latitude) * math.cos(longitude),
            EARTH_EQUATORIAL_RADIUS_KM * np.cos(latitude) * math.sin(longitude),
            EARTH_POLAR_RADIUS_KM * np.sin(latitude),
            color="#a8bdc9",
            linewidth=0.35,
            alpha=0.28,
            zorder=2,
        )

    for latitude_deg in range(-60, 90, 30):
        longitudes = np.radians(np.linspace(-180, 180, 361))
        latitude = math.radians(latitude_deg)
        axis.plot(
            EARTH_EQUATORIAL_RADIUS_KM * math.cos(latitude) * np.cos(longitudes),
            EARTH_EQUATORIAL_RADIUS_KM * math.cos(latitude) * np.sin(longitudes),
            np.full_like(longitudes, EARTH_POLAR_RADIUS_KM * math.sin(latitude)),
            color="#a8bdc9",
            linewidth=0.35,
            alpha=0.28,
            zorder=2,
        )


def draw_satellite_positions(axis, positions: list[SatellitePosition]) -> None:
    for constellation, color in CONSTELLATION_COLORS.items():
        for status, marker in STATUS_MARKERS.items():
            group = [
                satellite
                for satellite in positions
                if satellite.constellation == constellation and satellite.status == status
            ]
            if not group:
                continue
            axis.scatter(
                [satellite.x_km for satellite in group],
                [satellite.y_km for satellite in group],
                [satellite.z_km for satellite in group],
                color=color,
                marker=marker,
                s=30 if status == "+" else 38,
                alpha=STATUS_ALPHA[status],
                edgecolors="#f2f5f7",
                linewidths=0.45,
                depthshade=True,
                zorder=5,
            )


def create_legend(axis) -> None:
    constellation_handles = [
        Line2D(
            [0],
            [0],
            marker="o",
            linestyle="",
            markerfacecolor=color,
            markeredgecolor="#f2f5f7",
            markersize=7,
            label=constellation,
        )
        for constellation, color in CONSTELLATION_COLORS.items()
    ]
    constellation_legend = axis.legend(
        handles=constellation_handles,
        title="Costellazioni",
        loc="upper left",
        bbox_to_anchor=(1.02, 1.0),
        frameon=False,
        labelcolor="#dce6ed",
        title_fontsize=10,
    )
    constellation_legend.get_title().set_color("#dce6ed")
    axis.add_artist(constellation_legend)

    status_handles = [
        Line2D(
            [0],
            [0],
            marker=marker,
            linestyle="",
            color="#dce6ed",
            markerfacecolor="#aebdca",
            markeredgecolor="#f2f5f7",
            markersize=7,
            label=f"{status} · {STATUS_LABELS[status]}",
        )
        for status, marker in STATUS_MARKERS.items()
    ]
    status_legend = axis.legend(
        handles=status_handles,
        title="Stato CelesTrak",
        loc="lower left",
        bbox_to_anchor=(1.02, 0.0),
        frameon=False,
        labelcolor="#dce6ed",
        title_fontsize=10,
    )
    status_legend.get_title().set_color("#dce6ed")


def create_figure(
    positions: list[SatellitePosition],
    moment: datetime,
    land,
    output_path: Path | None,
    show: bool,
) -> None:
    figure = plt.figure(figsize=(15, 10), facecolor="#070b13")
    axis = figure.add_subplot(111, projection="3d")
    axis.set_facecolor("#070b13")

    x, y, z, facecolors = earth_mesh(land)
    axis.plot_surface(
        x,
        y,
        z,
        facecolors=facecolors,
        rstride=1,
        cstride=1,
        linewidth=0,
        antialiased=False,
        shade=False,
        zorder=1,
    )
    draw_graticule(axis)
    draw_satellite_positions(axis, positions)

    maximum_radius = max(
        math.sqrt(satellite.x_km**2 + satellite.y_km**2 + satellite.z_km**2)
        for satellite in positions
    )
    extent = maximum_radius * 1.12
    axis.set_xlim(-extent, extent)
    axis.set_ylim(-extent, extent)
    axis.set_zlim(-extent, extent)
    axis.set_box_aspect((1, 1, 1))
    axis.view_init(elev=22, azim=-58)
    axis.set_xlabel("ECEF X (km)", color="#dce6ed", labelpad=8)
    axis.set_ylabel("ECEF Y (km)", color="#dce6ed", labelpad=8)
    axis.set_zlabel("ECEF Z (km)", color="#dce6ed", labelpad=8)
    axis.tick_params(colors="#c3d0d9", labelsize=8)
    for coordinate_axis in (axis.xaxis, axis.yaxis, axis.zaxis):
        coordinate_axis.pane.set_facecolor("#0a111c")
        coordinate_axis.pane.set_edgecolor("#334454")
    axis.grid(color="#536576", alpha=0.18)
    axis.set_title(
        f"Satelliti GNSS · posizione 3D SGP4\n"
        f"{len(positions)} oggetti · {moment:%Y-%m-%d %H:%M:%S UTC}",
        color="#f0f5f8",
        pad=18,
        fontsize=14,
    )
    create_legend(axis)
    figure.text(
        0.015,
        0.015,
        "Distanze in scala reale · OMM/SGP4 in TEME convertito in ECEF con GMST · "
        "stati dal catalogo CelesTrak",
        color="#aab9c5",
        fontsize=8,
    )
    figure.subplots_adjust(left=0.02, right=0.78, bottom=0.07, top=0.88)

    if output_path is not None:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        figure.savefig(output_path, dpi=180, facecolor=figure.get_facecolor())
        print(f"Immagine salvata in: {output_path}")
    if show:
        plt.show()
    else:
        plt.close(figure)


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Propaga gli elementi OMM GNSS e mostra posizioni 3D in scala reale."
    )
    parser.add_argument(
        "--csv",
        type=Path,
        default=DEFAULT_DATA,
        help=f"CSV OMM con stato operativo (predefinito: {DEFAULT_DATA})",
    )
    parser.add_argument(
        "--time",
        type=parse_utc_time,
        default=None,
        help="Istante UTC ISO 8601; senza questo argomento usa l'ora corrente.",
    )
    parser.add_argument(
        "--save",
        type=Path,
        default=None,
        help="Salva anche un'immagine PNG nel percorso indicato.",
    )
    parser.add_argument(
        "--operational-only",
        action="store_true",
        help="Mostra solo satelliti operativi (+) o parzialmente operativi (P).",
    )
    parser.add_argument(
        "--no-show",
        action="store_true",
        help="Non aprire la finestra interattiva (utile per generare solo il PNG).",
    )
    return parser.parse_args()


def main() -> None:
    arguments = parse_arguments()
    moment = arguments.time or datetime.now(timezone.utc)
    positions = load_positions(arguments.csv, moment)
    if arguments.operational_only:
        positions = [satellite for satellite in positions if satellite.status in {"+", "P"}]
    if not positions:
        raise ValueError("Nessun satellite selezionato per i filtri indicati.")
    land = land_geometry()
    create_figure(
        positions=positions,
        moment=moment,
        land=land,
        output_path=arguments.save,
        show=not arguments.no_show,
    )
    print(f"Satelliti propagati: {len(positions)}")


if __name__ == "__main__":
    main()
