
#pragma once

#include "class/hierarchy.h"
#include "optimizeResult.h"

#include <functional>
#include <vector>

using namespace std;

/** A local solver for the continuous problem. */
using Minimizer = function<OptimizeResult(const vector<double> &)>;

// These are the default values in SciPy, for the record.
struct AdaptiveStepSizeParam {
	double accept_rate = 0.5;
	int interval = 50;
	double factor = 0.9;
};

struct BasinHoppingParams {
	int niter = 100;
	int niter_success = 102;
	/** The temperature, in grid units of the sheet size; 0 means accepting improvements only. */
	double T = 1.0;
	/** The initial stepsize of jiggling. */
	double stepsize = 0.5;
	AdaptiveStepSizeParam step;
	/** Swap only the branches of the nodes with at most this many flaps below (0 for unlimited). */
	int branch_max = 0;
	/** Whether to alternate randomly between swapping branches and jiggling (otherwise always swapping). */
	bool mixed = false;
};

/**
 * Find the global minimum of a function using the basin-hopping algorithm.
 *
 * Basin-hopping is a two-phase method that combines a global stepping algorithm with local minimization at each step.
 * Designed to mimic the natural process of energy minimization of clusters of atoms,
 * it works well for similar problems with "funnel-like, but rugged" energy landscapes.
 *
 * Based on the implementation of SciPy:
 * https://github.com/scipy/scipy/blob/main/scipy/optimize/_basinhopping.py
 */
OptimizeResult basin_hopping(vector<double> x0, const Minimizer &minimizer, const Hierarchy *hierarchy, const int trials, const BasinHoppingParams &params, const double best_s, bool &interrupted);
