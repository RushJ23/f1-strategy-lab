"""Report plots (docs/img)."""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

from .fit import fit_model  # noqa: E402
from .ingest import load_race  # noqa: E402
from .validate import pairs_frame, replay  # noqa: E402


def scatter(results: list[dict], path: Path) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(11, 5.2), sharey=True)
    for ax, variant, title in zip(axes, ("race", "half"), ("pace from clean-air race laps", "pace from first-half laps only")):
        df = pairs_frame(results, variant)
        counts = df.groupby(["actual", "pred"]).size().reset_index(name="n")
        ax.plot([1, 20], [1, 20], color="#999", lw=1, zorder=1)
        ax.scatter(counts["actual"], counts["pred"], s=18 + 22 * counts["n"], color="#1f77b4", alpha=0.65, zorder=2)
        err = np.abs(df["actual"] - df["pred"])
        ax.set_title(f"{title}\nmean |err| {err.mean():.2f}, within 1 place {np.mean(err <= 1):.0%} (n={len(df)})", fontsize=10)
        ax.set_xlabel("Actual finishing position")
        ax.set_xticks(range(1, 21, 2))
        ax.set_yticks(range(1, 21, 2))
        ax.grid(alpha=0.25)
    axes[0].set_ylabel("Simulated finishing position (median of MC)")
    fig.suptitle(f"Simulated vs actual finishing position, {len(results)} races pooled (marker area = count)")
    fig.tight_layout()
    fig.savefig(path, dpi=130)
    plt.close(fig)


def position_chart(season: int, round_: int, path: Path, n_sims: int = 500, seed: int = 0) -> None:
    race = load_race(season, round_)
    res = replay(race, fit_model(race), n_sims=n_sims, seed=seed)
    med = np.median(res.positions, axis=0)
    fig, axes = plt.subplots(1, 2, figsize=(14, 6), sharey=True)
    laps_x = np.arange(1, race.total_laps + 1)
    for d in race.drivers:
        real = race.laps[race.laps["driver"] == d["code"]].sort_values("lap")
        axes[0].plot(real["lap"], real["position"], color=d["color"], lw=1.6)
        if len(real):
            axes[0].text(real["lap"].iloc[-1] + 0.4, real["position"].iloc[-1], d["code"], fontsize=7, va="center")
        i = res.drivers.index(d["code"])
        n = d["laps_completed"] if not d["scored"] else race.total_laps
        axes[1].plot(laps_x[:n], med[i, :n], color=d["color"], lw=1.6)
        if n:
            axes[1].text(n + 0.4, med[i, n - 1], d["code"], fontsize=7, va="center")
    for ax, title in zip(axes, ("Real", "Simulated (median position over Monte Carlo runs, real strategies)")):
        for nt in race.neutralisations:
            ax.axvspan(nt["start_lap"] - 0.5, nt["end_lap"] + 0.5, color="#f2c94c", alpha=0.25, lw=0)
        ax.set_title(title, fontsize=10)
        ax.set_xlabel("Lap")
        ax.set_xlim(1, race.total_laps + 4)
        ax.set_yticks(range(1, len(race.drivers) + 1))
        ax.grid(alpha=0.2)
    axes[0].invert_yaxis()
    axes[0].set_ylabel("Position")
    fig.suptitle(f"{race.season} {race.name}: position chart, real vs simulated")
    fig.tight_layout()
    fig.savefig(path, dpi=130)
    plt.close(fig)
