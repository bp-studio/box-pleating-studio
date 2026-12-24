
#include "relax.h"
#include "branching/grid.h"
#include "lbfgs.h"
#include "scale.h"

#include <algorithm>
#include <cmath>

namespace {
	/**
	 * The energy is normalized by m^2, i.e. the violations are measured in grid units.
	 * This tolerance thus allows violations of the order 1e-5 grid units,
	 * which is negligible for the fitting stage.
	 */
	constexpr double TARGET = 1e-10;

	constexpr int MAX_ITER = 300;

	/**
	 * Most of the time is spent on proving that a scale is not attainable,
	 * so we give up as soon as the energy stops decreasing noticeably.
	 * Requiring stronger evidence (or more iterations) makes it several times slower
	 * without improving the results, while capping the iterations instead
	 * makes the results systematically worse (the scale stops too early).
	 */
	constexpr double STALL_TOL = 1e-3;
	constexpr int STALL_LIMIT = 10;

	/** Initial relative increment of the scale. */
	constexpr double INITIAL_STEP = 0.05;

	/**
	 * The scale is considered locally maximal once the increment is below this.
	 * Being off by 0.1% is irrelevant for the fitting stage,
	 * and a finer increment costs a few more failed attempts each time.
	 */
	constexpr double MIN_STEP = 1e-3;

	/** Factor for lowering the starting scale when it is not attainable. */
	constexpr double SHRINK = 0.9;

	/**
	 * The skin of the neighbor list, in grid units.
	 * A larger skin means longer lists but fewer rebuilds (each of which costs a full scan of all pairs);
	 * the overall time is rather insensitive to it beyond this value.
	 */
	constexpr double SKIN = 8;
}

void Relaxer::update_neighbors(const double *p, const double m) const {
	const auto &flaps = hierarchy->flaps;
	const int count = (int)flaps.size();
	const double skin = SKIN * m;

	if(m == reference_m) {
		double first = 0;
		double second = 0;
		for(int k = 0; k < count; k++) {
			const double dx = p[k * 2] - reference[k * 2];
			const double dy = p[k * 2 + 1] - reference[k * 2 + 1];
			const double d = sqrt(dx * dx + dy * dy);
			if(d > first) {
				second = first;
				first = d;
			} else if(d > second) {
				second = d;
			}
		}
		if(first + second < skin) return;
	}

	reference.assign(p, p + count * 2);
	reference_m = m;
	neighbors.clear();
	const auto &dist_map = hierarchy->dist_map;
	for(int n = 0; n < (int)dist_map.size(); n++) {
		const auto &[i, j, dist] = dist_map[n];
		const auto &fi = flaps[i];
		const auto &fj = flaps[j];
		const double dx = interval_distance(p[i * 2], m * fi.width, p[j * 2], m * fj.width);
		const double dy = interval_distance(p[i * 2 + 1], m * fi.height, p[j * 2 + 1], m * fj.height);
		const double r = m * dist + skin;
		if(dx * dx + dy * dy < r * r) neighbors.push_back(n);
	}
}

double Relaxer::energy(const double *p, const double m, double *grad) const {
	const auto &flaps = hierarchy->flaps;
	const int dim = (int)flaps.size() * 2;
	for(int k = 0; k < dim; k++) grad[k] = 0;

	update_neighbors(p, m);
	const auto &dist_map = hierarchy->dist_map;
	double e = hierarchy->sheet->bound_penalty(p, m, flaps, grad);
	for(const int n: neighbors) {
		const auto &[i, j, dist] = dist_map[n];
		const auto &fi = flaps[i];
		const auto &fj = flaps[j];
		const double dx = interval_distance(p[i * 2], m * fi.width, p[j * 2], m * fj.width);
		const double dy = interval_distance(p[i * 2 + 1], m * fi.height, p[j * 2 + 1], m * fj.height);
		const double d2 = dx * dx + dy * dy;
		const double md = m * dist;
		if(d2 >= md * md) continue; // Skip the square root for the (majority of) non-overlapping pairs
		const double d = sqrt(d2);
		const double overlap = md - d;
		e += overlap * overlap;
		if(d > 1e-12) {
			// d(dx)/d(x_i) = 1 and d(dx)/d(x_j) = -1 whenever dx != 0
			const double c = -2 * overlap / d;
			grad[i * 2] += c * dx;
			grad[j * 2] -= c * dx;
			grad[i * 2 + 1] += c * dy;
			grad[j * 2 + 1] -= c * dy;
		} else {
			// Coincident; push them apart in an arbitrary (but deterministic) direction.
			grad[i * 2] -= 2 * overlap;
			grad[j * 2] += 2 * overlap;
		}
	}

	const double norm = 1 / (m * m);
	for(int k = 0; k < dim; k++) grad[k] *= norm;
	return e * norm;
}

bool Relaxer::settle(vector<double> &p, const double m) const {
	LbfgsParams params{
		.target = TARGET,
		.initial_step = 0.5 * m,
		.max_iter = MAX_ITER,
		.stall_tol = STALL_TOL,
		.stall_limit = STALL_LIMIT,
	};
	auto result = lbfgs(p, [this, m](const double *x, double *grad) {
		return energy(x, m, grad);
	},
		params);
	return result.reached;
}

OptimizeResult Relaxer::solve(vector<double> x, cfunc callback) const {
	const double min_m = 1.0 / MAX_SHEET_SIZE;
	const double max_m = 1.0 / MIN_SHEET_SIZE;
	double m = clamp(x.back(), min_m, max_m);
	vector<double> p(x.begin(), x.end() - 1);
	int step_count = 0;

	// Phase 1: find an attainable scale.
	bool feasible = false;
	while(true) {
		if(callback) callback(++step_count);
		if(settle(p, m)) {
			feasible = true;
			break;
		}
		if(m == min_m) break;
		m = max(m * SHRINK, min_m);
	}

	// Phase 2: increase the scale as much as possible.
	double step = INITIAL_STEP;
	while(feasible && step >= MIN_STEP && m < max_m) {
		if(callback) callback(++step_count);
		const double trial = min(m * (1 + step), max_m);
		auto q = p;
		if(settle(q, trial)) {
			p = std::move(q);
			m = trial;
		} else {
			step *= 0.5;
		}
	}

	p.push_back(m);
	return {
		.x = std::move(p),
		.success = feasible,
		.status = feasible ? 1 : -1,
		.fun = -m,
	};
}
